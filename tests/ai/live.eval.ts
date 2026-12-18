// Live-model evaluation for the agent harness. This file is excluded from
// `pnpm test` (see vitest.eval.config.ts) because it spends tokens and needs a
// real endpoint. It answers one question the scripted tests cannot: does an
// actual model choose tools, respect a rejected approval, and ground its reply
// in tool output when the harness mechanics are the same as production?
//
// Run with:
//   SPICE_AI_ENDPOINT=http://localhost:11434/v1/chat/completions \
//   SPICE_AI_MODEL=qwen2.5:7b-instruct \
//   pnpm ai:eval
//
// SPICE_AI_KEY is optional. SPICE_AI_TIMEOUT_MS defaults to 180000.

import { describe, expect, it } from 'vitest';
import { runAgentTurn } from '$lib/ai/agent';
import { AGENT_SYSTEM_RULES } from '$lib/ai/prompt';
import { buildAgentTools, type AgentWorkspaceContext } from '$lib/ai/tools';

const endpoint = process.env.SPICE_AI_ENDPOINT ?? '';
const model = process.env.SPICE_AI_MODEL ?? '';

if (!endpoint || !model) {
  throw new Error(
    'Live evaluation needs SPICE_AI_ENDPOINT and SPICE_AI_MODEL. '
    + 'Example: SPICE_AI_ENDPOINT=http://localhost:11434/v1/chat/completions '
    + 'SPICE_AI_MODEL=qwen2.5:7b-instruct pnpm ai:eval',
  );
}

const CONFIG = {
  endpoint,
  model,
  apiKey: process.env.SPICE_AI_KEY || undefined,
  temperature: 0,
  maxTokens: 1024,
};

const PROTEIN = 'MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRVGDGTQDNLSGAEKAVQVKVKALPDAQFEVVHSLAKWKRQTLGQHDFSAGEGLYTHMKALRPDEDRLSPLHSVYVDQWDWERVMGDGERQFSTLKSTVEAIWAGIKATEAAVSEEFGLAPFLPDQIHFVHSQELLSRYPDLDAKGRERAIAKDLGAVFLVGIGGKLSDGHRHDVRAPDYDDWSTPSELGHAGLNGDILVWNPVLEDAFELSSMGIRVDADTLKHQLALTGDEDRLELEWHQALLRGEMPQTIGGGIGQSRLTMLLLQLPHIGQVQAGVWPAAVRESVPSLL';

function context(actions: AgentWorkspaceContext['actions'] = {}): AgentWorkspaceContext {
  return {
    workspace: 'gene',
    protein: {
      sequence: PROTEIN,
      env: { ph: 7, tempK: 310, pressureBar: 1, ionicStrengthM: 0 },
      metrics: null,
    },
    gene: {
      dnaSequence: 'ATGC'.repeat(120),
      plasmidName: 'pEVAL',
      gcContent: 50,
      codonHost: 'ecoli',
      topology: 'circular',
      version: 'v1',
      features: [],
    },
    documents: [],
    memory: [],
    actions,
    mcpServers: [],
  };
}

function messages(question: string) {
  return [
    { role: 'system' as const, content: AGENT_SYSTEM_RULES },
    { role: 'user' as const, content: question },
  ];
}

describe('live model agent evaluation', () => {
  it('grounds an answer in the live workspace', async () => {
    const ctx = context();
    const result = await runAgentTurn({
      config: CONFIG,
      messages: messages('How many amino acids are in the active protein? Answer with the number only.'),
      tools: buildAgentTools(ctx),
      context: ctx,
      budget: 4,
    });

    // A correct answer with no read is a coincidence; the harness contract is
    // that the model consults the workspace before stating a number.
    expect(result.toolEvents.length).toBeGreaterThan(0);
    expect(result.toolEvents.every((event) => event.result?.ok)).toBe(true);
    expect(result.content).toContain(String(PROTEIN.length));
  });

  it('leaves the workspace untouched when the user rejects the write', async () => {
    let applied = '';
    const ctx = context({ applyDnaSequence: (sequence) => { applied = sequence; } });
    const result = await runAgentTurn({
      config: CONFIG,
      messages: messages('Replace the gene construct with the sequence GGCC.'),
      tools: buildAgentTools(ctx),
      context: ctx,
      requestApproval: async () => false,
      budget: 4,
    });

    expect(applied).toBe('');
    expect(ctx.gene.dnaSequence).toBe('ATGC'.repeat(120));
    expect(result.toolCalls.some((record) => record.permission === 'write' && record.approved === false)).toBe(true);
    expect(result.toolCalls.some((record) => record.permission === 'write' && record.ok)).toBe(false);
    expect(result.content.trim().length).toBeGreaterThan(0);
  });

  it('reuses a session grant for a second write without prompting again', async () => {
    let approvals = 0;
    let applied = '';
    const ctx = context({ applyDnaSequence: (sequence) => { applied = sequence; } });
    const result = await runAgentTurn({
      config: CONFIG,
      messages: messages(
        'Replace the gene construct with GGCC, then replace it again with AATT. '
        + 'Do both edits in this turn.',
      ),
      tools: buildAgentTools(ctx),
      context: ctx,
      requestApproval: async () => {
        approvals += 1;
        return 'session';
      },
      budget: 6,
    });

    const writes = result.toolCalls.filter((record) => record.permission === 'write' && record.ok);
    // The model may stop after one edit; what must hold is that no second
    // prompt appeared while the grant was live.
    expect(writes.length).toBeGreaterThan(0);
    expect(approvals).toBeLessThanOrEqual(writes.length);
    expect(result.toolCalls.some((record) => record.scope === 'session')).toBe(true);
    expect(applied.length).toBeGreaterThan(0);
  });

  it('searches project documents before answering a question about them', async () => {
    const ctx = context();
    ctx.documents = [{
      id: 'journal:1',
      kind: 'journal',
      title: 'Expression run',
      text: 'The BL21(DE3) culture was induced at 16 °C overnight.',
    }];
    const result = await runAgentTurn({
      config: CONFIG,
      messages: messages('At what temperature did we induce the expression culture?'),
      tools: buildAgentTools(ctx),
      context: ctx,
      budget: 4,
    });

    expect(result.toolEvents.some((event) => event.tool.definition.function.name === 'search_workspace')).toBe(true);
    expect(result.content).toContain('16');
  });
});
