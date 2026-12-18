// Bounded tool-calling loop for the Co-Pilot.
//
// The loop is small and auditable on purpose. It borrows four mechanics from
// the Parrot kernel: a step budget that accumulates across resumed segments,
// a context cascade that folds the transcript instead of dropping it, a
// single-action write policy, and a durable checkpoint written before an
// approval waits. Read-only calls may fan out in parallel; writes run one at a
// time and any extra write in the same model turn is answered with an explicit
// NOT_EXECUTED result instead of being silently dropped.

import {
  AiRequestError,
  streamChatCompletion,
  type AiChatConfig,
  type AiChatMessage,
  type AiToolCall,
} from './client';
import { compactConversation } from './compact';
import { estimateTokens } from './tokens';
import { redactForAudit, type AuditEntry } from './audit';
import { FAILURE_NUDGE } from './prompt';
import {
  planAgentTask,
  renderSubagentFindings,
  shouldPlan,
  SUBAGENT_BUDGET,
  SUBAGENT_SYSTEM_PROMPT,
  type AgentPlan,
  type AgentPlanStep,
  type SubagentResult,
} from './planner';
import type { AgentPendingCall } from './checkpoint';
import type {
  AgentTool,
  AgentToolPermission,
  AgentToolResult,
  AgentWorkspaceContext,
} from './tools';

export type AgentApprovalDecision = boolean | 'session';

export interface AgentApprovalRequest {
  tool: AgentTool;
  title: string;
  permission: AgentToolPermission;
  args: Record<string, unknown>;
  preview: string;
}

export interface AgentToolEvent {
  tool: AgentTool;
  approved?: boolean;
  result?: AgentToolResult;
}

export interface AgentToolRecord {
  name: string;
  args: Record<string, unknown>;
  permission: AgentToolPermission;
  approved?: boolean;
  scope?: 'once' | 'session';
  ok: boolean;
  summary: string;
  undoAvailable: boolean;
}

export type AgentAuditRecord = Omit<AuditEntry, 'id' | 'at'> & { at?: string };

export interface AgentCheckpointState {
  messages: AiChatMessage[];
  stepsUsed: number;
  budget: number;
  records: AgentToolRecord[];
  status: 'running' | 'awaiting-approval' | 'paused';
  pending?: AgentPendingCall;
  /** Plan and sub-agent findings already injected into `messages`. */
  plan?: AgentPlan | null;
  subagents?: SubagentResult[];
}

export interface AgentRunOptions {
  config: AiChatConfig;
  messages: AiChatMessage[];
  tools: AgentTool[];
  context: AgentWorkspaceContext;
  /** Model calls allowed in this segment. Ignored when `budget` is set. */
  maxSteps?: number;
  /** Total model calls allowed for the whole task, across resumed segments. */
  budget?: number;
  /** Budget already spent by earlier segments. */
  stepsUsed?: number;
  /** Tool records produced by earlier segments. */
  initialRecords?: AgentToolRecord[];
  /** Tools the user allowed for this session; they skip the approval prompt. */
  grantedTools?: string[];
  /** Replay an unanswered tool call left by an interrupted run. */
  resume?: boolean;
  /** Run the planner and delegate independent read-only steps to sub-agents. */
  planning?: boolean;
  /** Plan already produced by an earlier segment of this run. */
  plan?: AgentPlan | null;
  /** Sub-agent findings already injected by an earlier segment. */
  subagentResults?: SubagentResult[];
  contextTokens?: number;
  reserveTokens?: number;
  signal?: AbortSignal;
  requestApproval?: (request: AgentApprovalRequest) => Promise<AgentApprovalDecision>;
  onGrant?: (toolName: string) => void;
  onCheckpoint?: (state: AgentCheckpointState) => void;
  onPlanStart?: () => void;
  onPlan?: (plan: AgentPlan) => void;
  onSubagentStart?: (step: AgentPlanStep) => void;
  onSubagentEnd?: (result: SubagentResult) => void;
  onStepStart?: (step: number) => void;
  onToken?: (delta: string, full: string) => void;
  onToolStart?: (event: AgentToolEvent) => void;
  onToolEnd?: (event: AgentToolEvent) => void;
  audit?: (record: AgentAuditRecord) => void;
}

export interface AgentRunResult {
  content: string;
  /** Model calls made by this segment. */
  steps: number;
  /** Model calls made by the whole task, including earlier segments. */
  stepsUsed: number;
  budget: number;
  toolCalls: AgentToolRecord[];
  toolEvents: AgentToolEvent[];
  messages: AiChatMessage[];
  stoppedReason: 'complete' | 'max-steps' | 'cancelled';
  plan: AgentPlan | null;
  subagents: SubagentResult[];
}

function parseArguments(raw: string): Record<string, unknown> | null {
  const text = raw.trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function toolResultPayload(result: AgentToolResult): string {
  return JSON.stringify({
    ok: result.ok,
    summary: result.summary,
    data: result.data ?? null,
  }).slice(0, 8000);
}

function failed(summary: string): AgentToolResult {
  return { ok: false, summary };
}

function unknownTool(name: string): AgentTool {
  return {
    name,
    definition: {
      type: 'function',
      function: { name, description: 'Unknown tool', parameters: { type: 'object', properties: {} } },
    },
    permission: 'read',
    execute: () => failed(`Unknown tool: ${name}`),
  };
}

interface ResolvedCall {
  call: AiToolCall;
  name: string;
  tool: AgentTool;
  args: Record<string, unknown> | null;
  permission: AgentToolPermission;
}

interface CallOutcome {
  approved?: boolean;
  scope?: 'once' | 'session';
  result: AgentToolResult;
}

/** Run one user turn to completion, allowing up to `budget` model calls in total. */
export async function runAgentTurn(options: AgentRunOptions): Promise<AgentRunResult> {
  const startSteps = Math.max(0, options.stepsUsed ?? 0);
  // `budget` is the task ceiling; `maxSteps` is one segment on top of what the
  // task already spent. A continuation therefore adds a segment, not a reset.
  const budget = Math.max(1, options.budget ?? (startSteps + (options.maxSteps ?? 6)));
  let stepsUsed = startSteps;
  const conversation: AiChatMessage[] = [...options.messages];
  const records: AgentToolRecord[] = [...(options.initialRecords ?? [])];
  const toolEvents: AgentToolEvent[] = [];
  const granted = new Set(options.grantedTools ?? []);
  const definitions = options.tools.map((tool) => tool.definition);
  // Tool schemas travel with every request and consume context budget too.
  const toolTokens = definitions.reduce(
    (sum, tool) => sum + estimateTokens(JSON.stringify(tool)) + 8,
    0,
  );
  let lastContent = '';
  let lastResultOk: boolean | null = null;
  let nudged = false;
  let plan = options.plan ?? null;
  let subagents = [...(options.subagentResults ?? [])];

  const checkpoint = (
    status: AgentCheckpointState['status'],
    pending?: AgentPendingCall,
  ) => {
    options.onCheckpoint?.({
      messages: [...conversation],
      stepsUsed,
      budget,
      records: [...records],
      status,
      pending,
      plan,
      subagents: [...subagents],
    });
  };

  const resolveCall = (call: AiToolCall): ResolvedCall => {
    const name = call.function.name;
    const tool = options.tools.find((candidate) => candidate.definition.function.name === name)
      ?? unknownTool(name);
    return {
      call,
      name,
      tool,
      args: parseArguments(call.function.arguments),
      permission: tool.permission,
    };
  };

  const executeOne = async (resolved: ResolvedCall): Promise<CallOutcome> => {
    const { name, tool, args, permission } = resolved;
    if (!args) {
      return { result: failed('Invalid arguments: tool arguments must be a JSON object') };
    }

    let approved: boolean | undefined;
    let scope: 'once' | 'session' | undefined;
    if (permission === 'write') {
      if (granted.has(name)) {
        approved = true;
        scope = 'session';
      } else {
        checkpoint('awaiting-approval', { callId: resolved.call.id, name, args });
        const decision: AgentApprovalDecision = options.requestApproval
          ? await options.requestApproval({
              tool,
              title: `Approve ${name}?`,
              permission,
              args,
              preview: tool.describe?.(args, options.context) ?? tool.preview?.(args, options.context) ?? JSON.stringify(args, null, 2),
            })
          : false;
        if (decision === 'session') {
          granted.add(name);
          options.onGrant?.(name);
          approved = true;
          scope = 'session';
        } else {
          approved = decision === true;
          scope = approved ? 'once' : undefined;
        }
        if (!approved) return { approved: false, result: failed('The user rejected this action.') };
        checkpoint('running');
      }
    }

    let result: AgentToolResult;
    try {
      result = await tool.execute(args, options.context);
    } catch (error) {
      result = failed(error instanceof Error ? error.message : String(error));
    }
    return { approved, scope, result };
  };

  const emit = (resolved: ResolvedCall, outcome: CallOutcome) => {
    const { name, tool, args, permission } = resolved;
    const { approved, scope, result } = outcome;
    records.push({
      name,
      args: args ?? {},
      permission,
      approved,
      scope,
      ok: result.ok,
      summary: result.summary,
      undoAvailable: result.undoAvailable === true,
    });
    toolEvents.push({ tool, approved, result });
    options.onToolEnd?.({ tool, approved, result });
    if (permission === 'write') {
      if (!approved) {
        options.audit?.({
          kind: 'approval',
          tool: name,
          permission,
          approved: false,
          ok: false,
          summary: result.summary,
          args: redactForAudit(args ?? {}),
        });
      } else {
        options.audit?.({
          kind: 'approval',
          tool: name,
          permission,
          approved: true,
          scope,
          ok: true,
          summary: 'Approved by user',
          args: redactForAudit(args ?? {}),
        });
        options.audit?.({
          kind: 'applied',
          tool: name,
          permission,
          approved: true,
          scope,
          ok: result.ok,
          summary: result.summary,
          args: redactForAudit(args ?? {}),
        });
      }
    } else {
      options.audit?.({
        kind: 'tool',
        tool: name,
        permission,
        approved,
        ok: result.ok,
        summary: result.summary,
        args: redactForAudit(args ?? {}),
      });
    }
    conversation.push({
      role: 'tool',
      tool_call_id: resolved.call.id,
      name,
      content: toolResultPayload(result),
    });
    // A user rejection is a decision, not a failure to retry. Nudging there
    // would override an explicit no.
    lastResultOk = !result.ok && permission === 'write' && approved === false
      ? null
      : result.ok;
  };

  /**
   * Read-only calls fan out; writes run one at a time. Results are emitted in
   * the order the model asked for them so the transcript stays deterministic.
   */
  const runCalls = async (calls: AiToolCall[]) => {
    const resolved = calls.map(resolveCall);
    const outcomes = new Map<string, CallOutcome>();

    const reads = resolved.filter((call) => call.args && call.permission === 'read');
    await Promise.all(reads.map(async (resolvedCall) => {
      options.onToolStart?.({ tool: resolvedCall.tool });
      outcomes.set(resolvedCall.call.id, await executeOne(resolvedCall));
    }));

    let writeStarted = false;
    for (const resolvedCall of resolved.filter((call) => call.args && call.permission === 'write')) {
      options.onToolStart?.({ tool: resolvedCall.tool });
      if (writeStarted) {
        outcomes.set(resolvedCall.call.id, {
          result: failed('NOT_EXECUTED_RESULT: only one write runs per turn; ask again on the next step.'),
        });
        continue;
      }
      writeStarted = true;
      outcomes.set(resolvedCall.call.id, await executeOne(resolvedCall));
    }

    for (const resolvedCall of resolved) {
      const known = outcomes.get(resolvedCall.call.id);
      if (!known) options.onToolStart?.({ tool: resolvedCall.tool });
      emit(resolvedCall, known ?? { result: failed('Invalid arguments: tool arguments must be a JSON object') });
    }
    checkpoint('running');
  };

  /**
   * Run one plan step as a read-only nested agent. It gets a fresh transcript
   * and its own small budget, and cannot plan or delegate further.
   */
  const runSubagent = async (
    step: AgentPlanStep,
    request: string,
    readTools: AgentTool[],
  ): Promise<SubagentResult> => {
    options.onSubagentStart?.(step);
    let outcome: SubagentResult;
    try {
      const result = await runAgentTurn({
        config: options.config,
        messages: [
          { role: 'system', content: SUBAGENT_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Parent request:\n${request.slice(0, 4000)}\n\nAssigned step: ${step.title}\n${step.instruction}`,
          },
        ],
        tools: readTools,
        context: options.context,
        budget: SUBAGENT_BUDGET,
        contextTokens: options.contextTokens,
        reserveTokens: options.reserveTokens,
        signal: options.signal,
        audit: options.audit,
      });
      outcome = {
        stepId: step.id,
        title: step.title,
        ok: result.stoppedReason !== 'cancelled' && result.content.trim().length > 0,
        content: result.content,
        steps: result.stepsUsed,
        tools: [...new Set(result.toolCalls.map((record) => record.name))],
      };
    } catch (error) {
      if (options.signal?.aborted) throw error;
      outcome = {
        stepId: step.id,
        title: step.title,
        ok: false,
        content: error instanceof Error ? error.message : String(error),
        steps: 0,
        tools: [],
      };
    }
    options.onSubagentEnd?.(outcome);
    return outcome;
  };

  const lastUser = [...conversation].reverse().find((message) => message.role === 'user');
  if (options.planning === true && !plan && lastUser && shouldPlan(lastUser.content)) {
    options.onPlanStart?.();
    const planned = await planAgentTask(options.config, lastUser.content, { signal: options.signal });
    if (planned) {
      plan = planned;
      options.onPlan?.(planned);
      checkpoint('running');
    }
  }

  // Findings are injected once. A checkpoint taken after this point carries
  // them, so a resume skips the planner and the sub-agents rather than
  // duplicating evidence.
  if (plan && plan.steps.length && !subagents.length) {
    const readTools = options.tools.filter((tool) => tool.permission === 'read');
    subagents = await Promise.all(
      plan.steps.map((step) => runSubagent(step, lastUser?.content ?? '', readTools)),
    );
    conversation.push({ role: 'user', content: renderSubagentFindings(plan, subagents) });
    checkpoint('running');
  }

  // A parked approval leaves the assistant tool call unanswered at the tail.
  // Replaying it here is what lets a closed app pick the run back up.
  if (options.resume) {
    const lastAssistant = [...conversation].reverse()
      .find((message) => message.role === 'assistant' && message.tool_calls?.length);
    if (lastAssistant?.tool_calls?.length) {
      const answered = new Set(
        conversation.filter((message) => message.role === 'tool').map((message) => message.tool_call_id),
      );
      const pending = lastAssistant.tool_calls.filter((call) => !answered.has(call.id));
      if (pending.length) {
        await runCalls(pending);
      }
    }
  }

  for (; stepsUsed < budget; stepsUsed += 1) {
    if (options.signal?.aborted) {
      checkpoint('paused');
      throw new AiRequestError('network', 'request cancelled');
    }

    options.onStepStart?.(stepsUsed);

    const window = compactConversation(conversation, {
      contextTokens: options.contextTokens,
      reserveTokens: (options.reserveTokens ?? 1024) + toolTokens,
    });
    const result = await streamChatCompletion(
      options.config,
      window.messages,
      {
        signal: options.signal,
        tools: definitions,
        toolChoice: 'auto',
        onToken: options.onToken,
      },
    );
    lastContent = result.content;

    if (!result.toolCalls.length) {
      if (!nudged && lastResultOk === false) {
        nudged = true;
        conversation.push({ role: 'user', content: FAILURE_NUDGE });
        checkpoint('running');
        continue;
      }
      return {
        content: result.content,
        steps: stepsUsed - startSteps + 1,
        stepsUsed: stepsUsed + 1,
        budget,
        toolCalls: records,
        toolEvents,
        messages: [...conversation],
        stoppedReason: 'complete',
        plan,
        subagents,
      };
    }

    conversation.push({
      role: 'assistant',
      content: result.content,
      tool_calls: result.toolCalls,
    });
    checkpoint('running');

    await runCalls(result.toolCalls);
  }

  checkpoint('paused');
  return {
    content: lastContent,
    steps: stepsUsed - startSteps,
    stepsUsed,
    budget,
    toolCalls: records,
    toolEvents,
    messages: [...conversation],
    stoppedReason: 'max-steps',
    plan,
    subagents,
  };
}
