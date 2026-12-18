import { describe, expect, it } from 'vitest';
import type { AiChatMessage } from '$lib/ai/client';
import {
  COMPACT_MIN_TAIL,
  capText,
  compactConversation,
  conversationTokens,
  ensurePairing,
  mechanicalLedger,
  messageTokens,
  snipOldTurns,
} from '$lib/ai/compact';

function turn(role: AiChatMessage['role'], content: string): AiChatMessage {
  return { role, content };
}

function toolResult(id: string, name: string, summary: string, ok = true): AiChatMessage {
  return {
    role: 'tool',
    tool_call_id: id,
    name,
    content: JSON.stringify({ ok, summary, data: { path: `/tmp/${id}.txt` } }),
  };
}

function callRequest(id: string, name = 'read_thing'): AiChatMessage {
  return {
    role: 'assistant',
    content: '',
    tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }],
  };
}

describe('capText', () => {
  it('keeps the head and tail with a visible marker', () => {
    const text = 'a'.repeat(1000);
    const capped = capText(text, 400);
    expect(capped.length).toBeLessThan(text.length);
    expect(capped).toContain('chars truncated');
    expect(capped.startsWith('a'.repeat(200))).toBe(true);
    expect(capped.endsWith('a'.repeat(100))).toBe(true);
  });

  it('leaves short text untouched', () => {
    expect(capText('short', 400)).toBe('short');
  });
});

describe('snipOldTurns', () => {
  it('crops old turns but never the first message or the recent tail', () => {
    const messages: AiChatMessage[] = [
      turn('system', 'system'),
      turn('user', 'x'.repeat(5000)),
      ...Array.from({ length: 6 }, (_, index) => turn(index % 2 ? 'assistant' : 'user', 'y'.repeat(5000))),
    ];
    const snipped = snipOldTurns(messages);
    expect(snipped[0]).toBe(messages[0]);
    expect(snipped[1].content.length).toBeLessThan(2000);
    expect(snipped.at(-1)?.content).toBe('y'.repeat(5000));
  });
});

describe('ensurePairing', () => {
  it('drops a tool result with no request and keeps the first duplicate', () => {
    const messages: AiChatMessage[] = [
      toolResult('orphan', 'read_thing', 'stray'),
      callRequest('a'),
      toolResult('a', 'read_thing', 'first'),
      toolResult('a', 'read_thing', 'second'),
    ];
    const paired = ensurePairing(messages);
    expect(paired).toHaveLength(2);
    expect(paired[1].content).toContain('first');
  });

  it('strips a folded call but keeps the pending call on the last turn', () => {
    const folded: AiChatMessage[] = [
      turn('user', 'old question'),
      callRequest('gone'),
      turn('user', 'new question'),
    ];
    const paired = ensurePairing(folded);
    expect(paired.some((message) => message.role === 'assistant')).toBe(false);

    const pending: AiChatMessage[] = [turn('user', 'edit it'), callRequest('pending', 'edit_gene_workspace')];
    expect(ensurePairing(pending).at(-1)?.tool_calls).toHaveLength(1);
  });
});

describe('mechanicalLedger', () => {
  it('indexes verbs, artifacts and errors without inventing material', () => {
    const ledger = mechanicalLedger([
      turn('user', 'Change the construct to GGCC'),
      callRequest('a', 'analyze_dna'),
      toolResult('a', 'analyze_dna', 'DNA 4 bp, GC 100%'),
      callRequest('b', 'edit_gene_workspace'),
      toolResult('b', 'edit_gene_workspace', 'stale_workspace', false),
      turn('assistant', 'The workspace changed before the edit.'),
    ]);
    expect(ledger).toContain('REQUEST');
    expect(ledger).toContain('Change the construct');
    expect(ledger).toContain('ARTIFACTS');
    expect(ledger).toContain('/tmp/a.txt');
    expect(ledger).toContain('ERRORS');
    expect(ledger).toContain('stale_workspace');
    expect(ledger).toContain('DECISIONS');
    expect(ledger).not.toContain('model-written summary');
  });

  it('stays bounded however long the transcript is', () => {
    const messages: AiChatMessage[] = [turn('user', 'task')];
    for (let index = 0; index < 200; index += 1) {
      messages.push(callRequest(`c${index}`));
      messages.push(toolResult(`c${index}`, 'read_thing', `summary ${index} ${'z'.repeat(500)}`));
      messages.push(turn('assistant', `thought ${index} ${'q'.repeat(500)}`));
    }
    expect(mechanicalLedger(messages).length).toBeLessThan(12_000);
  });
});

describe('compactConversation', () => {
  it('folds the middle into a ledger and keeps an anchor plus a verbatim tail', () => {
    const messages: AiChatMessage[] = [turn('system', 'system prompt'), turn('user', 'original task')];
    for (let index = 0; index < 40; index += 1) {
      messages.push(callRequest(`c${index}`));
      messages.push(toolResult(`c${index}`, 'read_thing', `result ${index} ${'x'.repeat(900)}`));
      messages.push(turn('assistant', `step ${index} ${'y'.repeat(900)}`));
    }
    // A parked approval leaves the assistant tool call as the last message.
    messages.push(callRequest('pending', 'edit_gene_workspace'));

    const before = conversationTokens(messages);
    const result = compactConversation(messages, { contextTokens: 4000, reserveTokens: 500 });

    expect(result.compacted).toBe(true);
    expect(result.tokens).toBeLessThan(before);
    expect(result.tokens).toBeLessThanOrEqual(3500);
    expect(result.messages[0].role).toBe('system');
    expect(result.messages[1].content).toBe('original task');
    expect(result.messages.some((message) => message.content.includes('COMPACTED CONTEXT'))).toBe(true);
    expect(result.messages.at(-1)?.tool_calls?.[0].id).toBe('pending');
    expect(result.messages.filter((message) => message.role === 'tool').length).toBeGreaterThanOrEqual(2);
  });

  it('does not fold a conversation that fits', () => {
    const messages = [turn('system', 'system'), turn('user', 'hi'), turn('assistant', 'hello')];
    const result = compactConversation(messages, { contextTokens: 8192, reserveTokens: 1024 });
    expect(result.compacted).toBe(false);
    expect(result.messages).toEqual(messages);
  });

  it('forces a fold after an overflow even below the trigger', () => {
    const messages: AiChatMessage[] = [turn('system', 'system'), turn('user', 'task')];
    for (let index = 0; index < 20; index += 1) {
      messages.push(turn(index % 2 ? 'assistant' : 'user', `turn ${index} ${'w'.repeat(200)}`));
    }
    const result = compactConversation(messages, {
      contextTokens: 8192,
      reserveTokens: 1024,
      force: true,
    });
    expect(result.compacted).toBe(true);
  });

  it('never exceeds the window even when a single message dominates', () => {
    const messages = [
      turn('system', 'system'),
      turn('user', 'huge'),
      turn('assistant', 'a'.repeat(80_000)),
      turn('user', 'next'),
    ];
    const result = compactConversation(messages, { contextTokens: 2048, reserveTokens: 256 });
    expect(result.tokens).toBeLessThanOrEqual(2048);
    expect(messageTokens(result.messages[0])).toBeGreaterThan(0);
  });
});
