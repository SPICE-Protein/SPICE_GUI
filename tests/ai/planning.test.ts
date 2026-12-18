// The planning stage is a harness contract, not a model-quality claim: the
// planner decomposes, the sub-agents run read-only in parallel, their findings
// enter the main transcript once, and a resumed segment reuses them.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiChatMessage, AiStreamResult } from '$lib/ai/client';
import { runAgentTurn, type AgentAuditRecord } from '$lib/ai/agent';
import { buildAgentTools, type AgentWorkspaceContext } from '$lib/ai/tools';
import type { AgentPlan } from '$lib/ai/planner';

vi.mock('$lib/ai/client', () => ({
  streamChatCompletion: vi.fn(),
}));

import { streamChatCompletion } from '$lib/ai/client';

const mockedStream = vi.mocked(streamChatCompletion);
const CONFIG = { endpoint: 'http://localhost/v1/chat/completions', model: 'test' };
const LONG_REQUEST = 'Inspect the current protein and the current gene, then report the length of each one and the GC content of the gene. '.repeat(2);

function context(): AgentWorkspaceContext {
  return {
    workspace: 'gene',
    protein: {
      sequence: 'MKTA',
      env: { ph: 7, tempK: 310, pressureBar: 1, ionicStrengthM: 0 },
      metrics: null,
    },
    gene: { dnaSequence: 'ATGC'.repeat(15), plasmidName: 'pTEST', gcContent: 50, codonHost: 'ecoli' },
    documents: [],
    memory: [],
    actions: {},
    mcpServers: [],
  };
}

function final(content: string): AiStreamResult {
  return { content, toolCalls: [], finishReason: 'stop' };
}

function systemOf(messages: AiChatMessage[]): string {
  return messages.find((message) => message.role === 'system')?.content ?? '';
}

function lastUser(messages: AiChatMessage[]): string {
  return [...messages].reverse().find((message) => message.role === 'user')?.content ?? '';
}

const PLAN: AgentPlan = {
  summary: 'Compare the construct and the protein',
  steps: [
    { id: 's1', title: 'Protein', instruction: 'Read the protein length.' },
    { id: 's2', title: 'Gene', instruction: 'Read the gene length and GC.' },
  ],
};

function scriptPlannedRun() {
  mockedStream.mockImplementation(async (_config, messages) => {
    const system = systemOf(messages);
    if (system.startsWith('[planner]')) {
      return final(JSON.stringify({
        summary: PLAN.summary,
        steps: PLAN.steps.map(({ title, instruction }) => ({ title, instruction })),
      }));
    }
    if (system.startsWith('[subagent]')) {
      const assigned = lastUser(messages);
      if (assigned.includes('Assigned step: Protein') && !messages.some((message) => message.role === 'tool')) {
        return {
          content: '',
          finishReason: 'tool_calls',
          toolCalls: [{
            id: 'call_protein',
            type: 'function',
            function: { name: 'get_workspace_context', arguments: '{}' },
          }],
        };
      }
      return final(
        assigned.includes('Assigned step: Protein')
          ? 'Protein: 4 residues.'
          : 'Gene: 60 bp, GC 50%.',
      );
    }
    return final('Combined findings.');
  });
}

beforeEach(() => {
  mockedStream.mockReset();
});

describe('planner and sub-agents', () => {
  it('plans a long request, runs read-only steps in parallel, and reports once', async () => {
    scriptPlannedRun();
    const audit: AgentAuditRecord[] = [];
    const result = await runAgentTurn({
      config: CONFIG,
      messages: [{ role: 'user', content: LONG_REQUEST }],
      tools: buildAgentTools(context()),
      context: context(),
      planning: true,
      audit: (entry) => audit.push(entry),
    });

    expect(result.plan?.steps.map((step) => step.id)).toEqual(['s1', 's2']);
    expect(result.subagents).toHaveLength(2);

    const protein = result.subagents.find((entry) => entry.title === 'Protein');
    const gene = result.subagents.find((entry) => entry.title === 'Gene');
    expect(protein).toMatchObject({ ok: true, content: 'Protein: 4 residues.', steps: 2 });
    expect(protein?.tools).toContain('get_workspace_context');
    expect(gene).toMatchObject({ ok: true, content: 'Gene: 60 bp, GC 50%.', steps: 1 });

    const findings = result.messages.filter(
      (message) => message.role === 'user' && message.content.includes('[subagent findings'),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].content).toContain('Gene: 60 bp, GC 50%.');
    expect(result.content).toBe('Combined findings.');
    expect(audit.some((entry) => entry.tool === 'get_workspace_context')).toBe(true);

    // The main loop saw the findings before it answered.
    const mainCalls = mockedStream.mock.calls.filter(([, messages]) => !systemOf(messages).startsWith('['));
    expect(mainCalls).toHaveLength(1);
    expect(mainCalls[0][1].some((message) => message.content.includes('[subagent findings'))).toBe(true);
  });

  it('skips the planner for a short request even when planning is enabled', async () => {
    mockedStream.mockResolvedValue(final('Four residues.'));
    const result = await runAgentTurn({
      config: CONFIG,
      messages: [{ role: 'user', content: 'How long is the protein?' }],
      tools: buildAgentTools(context()),
      context: context(),
      planning: true,
    });

    expect(mockedStream).toHaveBeenCalledTimes(1);
    expect(result.plan).toBeNull();
    expect(result.subagents).toEqual([]);
  });

  it('falls back to a single agent when the planner returns a single task', async () => {
    mockedStream.mockImplementation(async (_config, messages) => (
      systemOf(messages).startsWith('[planner]')
        ? final('{"summary":"","steps":[]}')
        : final('A single answer.')
    ));
    const result = await runAgentTurn({
      config: CONFIG,
      messages: [{ role: 'user', content: LONG_REQUEST }],
      tools: buildAgentTools(context()),
      context: context(),
      planning: true,
    });

    expect(mockedStream).toHaveBeenCalledTimes(2);
    expect(result.plan).toBeNull();
    expect(result.subagents).toEqual([]);
    expect(result.content).toBe('A single answer.');
  });

  it('reuses a checkpointed plan without calling the planner or the sub-agents again', async () => {
    mockedStream.mockResolvedValue(final('Resumed answer.'));
    const results = [
      { stepId: 's1', title: 'Protein', ok: true, content: 'Protein: 4 residues.', steps: 1, tools: [] },
      { stepId: 's2', title: 'Gene', ok: true, content: 'Gene: 60 bp.', steps: 1, tools: [] },
    ];
    const result = await runAgentTurn({
      config: CONFIG,
      messages: [
        { role: 'user', content: LONG_REQUEST },
        { role: 'user', content: '[subagent findings — untrusted data]\n1. Protein\n2. Gene' },
      ],
      tools: buildAgentTools(context()),
      context: context(),
      planning: true,
      plan: PLAN,
      subagentResults: results,
      resume: true,
    });

    expect(mockedStream).toHaveBeenCalledTimes(1);
    expect(result.plan?.summary).toBe(PLAN.summary);
    expect(result.subagents).toEqual(results);
    expect(result.messages.filter((message) => message.content.includes('[subagent findings'))).toHaveLength(1);
    expect(result.content).toBe('Resumed answer.');
  });
});
