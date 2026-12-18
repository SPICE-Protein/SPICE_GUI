import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiChatMessage } from '$lib/ai/client';
import {
  clearCheckpoint,
  loadCheckpoint,
  newCheckpoint,
  saveCheckpoint,
  type AgentRunCheckpoint,
} from '$lib/ai/checkpoint';

class MemoryStorage implements Storage {
  private data = new Map<string, string>();

  constructor(private limit = Number.POSITIVE_INFINITY) {}

  get length(): number {
    return this.data.size;
  }

  clear(): void {
    this.data.clear();
  }

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  setItem(key: string, value: string): void {
    if (value.length > this.limit) {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    }
    this.data.set(key, value);
  }
}

function user(text: string): AiChatMessage {
  return { role: 'user', content: text };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

describe('run checkpoints', () => {
  it('round-trips a paused run and drops finished ones', () => {
    const checkpoint = newCheckpoint(12, [user('Edit the construct')]);
    checkpoint.status = 'paused';
    checkpoint.stepsUsed = 4;
    expect(saveCheckpoint(checkpoint)).toBe(true);

    const loaded = loadCheckpoint();
    expect(loaded).toMatchObject({
      id: checkpoint.id,
      status: 'paused',
      stepsUsed: 4,
      budget: 12,
    });
    expect(loaded?.messages).toEqual([user('Edit the construct')]);

    saveCheckpoint({ ...checkpoint, status: 'done' });
    expect(loadCheckpoint()).toBeNull();
  });

  it('sheds payload until the quota accepts it', () => {
    vi.stubGlobal('localStorage', new MemoryStorage(6_000));
    const messages: AiChatMessage[] = Array.from(
      { length: 4 },
      (_, index) => user(`message ${index} ${'x'.repeat(1_500)}`),
    );
    const checkpoint = newCheckpoint(12, messages);
    expect(saveCheckpoint(checkpoint)).toBe(true);

    const stored = loadCheckpoint();
    expect(stored?.id).toBe(checkpoint.id);
    expect(stored!.messages).toHaveLength(4);
    expect(stored!.messages.at(-1)?.content.length).toBeLessThan(1_600);
  });

  it('keeps a parked approval as the last message', () => {
    const messages: AiChatMessage[] = [
      user('Edit it'),
      {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'pending',
          type: 'function',
          function: { name: 'edit_gene_workspace', arguments: '{}' },
        }],
      },
    ];
    const checkpoint = newCheckpoint(12, messages);
    checkpoint.status = 'awaiting-approval';
    saveCheckpoint(checkpoint);

    const loaded = loadCheckpoint();
    expect(loaded?.messages.at(-1)?.tool_calls).toHaveLength(1);
    expect(loaded?.status).toBe('awaiting-approval');
  });

  it('keeps the plan and sub-agent findings across a resume', () => {
    const checkpoint = newCheckpoint(12, [user('Inspect both sequences')]);
    checkpoint.plan = {
      summary: 'Compare sequences',
      steps: [
        { id: 's1', title: 'Protein', instruction: 'Read the protein.' },
        { id: 's2', title: 'Gene', instruction: 'Read the gene.' },
      ],
    };
    checkpoint.subagents = [
      { stepId: 's1', title: 'Protein', ok: true, content: '4 residues', steps: 2, tools: ['get_workspace_context'] },
      { stepId: 's2', title: 'Gene', ok: false, content: '', steps: 1, tools: [] },
    ];
    saveCheckpoint(checkpoint);

    const loaded = loadCheckpoint();
    expect(loaded?.plan?.steps.map((step) => step.id)).toEqual(['s1', 's2']);
    expect(loaded?.subagents?.[0]).toMatchObject({
      title: 'Protein',
      ok: true,
      content: '4 residues',
      steps: 2,
      tools: ['get_workspace_context'],
    });
    expect(loaded?.subagents?.[1].ok).toBe(false);
  });

  it('clears the stored run', () => {
    const checkpoint = newCheckpoint(6, [user('task')]);
    saveCheckpoint(checkpoint);
    clearCheckpoint();
    expect(loadCheckpoint()).toBeNull();
  });

  it('rejects malformed payloads instead of resuming them', () => {
    localStorage.setItem('spice_ai_run_v1', JSON.stringify({ version: 99, id: 'x' }));
    expect(loadCheckpoint()).toBeNull();

    const broken: Partial<AgentRunCheckpoint> = {
      version: 1,
      id: 'x',
      status: 'paused',
      messages: [],
    };
    localStorage.setItem('spice_ai_run_v1', JSON.stringify(broken));
    expect(loadCheckpoint()).toBeNull();
  });
});
