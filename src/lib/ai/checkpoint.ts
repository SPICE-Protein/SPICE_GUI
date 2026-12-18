// Durable checkpoint for one Co-Pilot agent run.
//
// The model loop can stop for four reasons: it finished, it hit the step
// budget, the user cancelled, or the app closed while an approval was pending.
// Only the first is disposable. This module keeps the other three on disk so
// the next session can resume the same conversation instead of starting over,
// and so an interrupted write is never silently lost.
//
// The checkpoint is local-only, holds no credentials, and is covered by the
// same clear-history action as the chat transcript.

import type { AiChatMessage } from './client';
import type { AgentToolRecord } from './agent';
import type { AgentPlan, SubagentResult } from './planner';
import { capText, ensurePairing } from './compact';

export type AgentRunStatus = 'running' | 'awaiting-approval' | 'paused' | 'done';

export interface AgentPendingCall {
  callId: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AgentRunCheckpoint {
  version: 1;
  id: string;
  startedAt: string;
  updatedAt: string;
  status: AgentRunStatus;
  stepsUsed: number;
  budget: number;
  messages: AiChatMessage[];
  records: AgentToolRecord[];
  granted: string[];
  pending?: AgentPendingCall;
  plan?: AgentPlan | null;
  subagents?: SubagentResult[];
}

const STORAGE_KEY = 'spice_ai_run_v1';
const KEEP_MESSAGES = 80;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function makeId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizePlan(raw: unknown): AgentPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { summary?: unknown; steps?: unknown };
  if (!Array.isArray(value.steps)) return null;
  const steps = value.steps
    .filter((step): step is { id: string; title: string; instruction: string } => (
      !!step
      && typeof step === 'object'
      && typeof (step as { id?: unknown }).id === 'string'
      && typeof (step as { title?: unknown }).title === 'string'
      && typeof (step as { instruction?: unknown }).instruction === 'string'
    ))
    .map((step) => ({
      id: step.id,
      title: step.title.slice(0, 120),
      instruction: step.instruction.slice(0, 800),
    }));
  if (!steps.length) return null;
  return {
    summary: typeof value.summary === 'string' ? value.summary.slice(0, 240) : '',
    steps,
  };
}

function normalizeSubagents(raw: unknown): SubagentResult[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is SubagentResult => (
      !!entry
      && typeof entry === 'object'
      && typeof (entry as { stepId?: unknown }).stepId === 'string'
      && typeof (entry as { title?: unknown }).title === 'string'
      && typeof (entry as { content?: unknown }).content === 'string'
    ))
    .slice(0, 4)
    .map((entry) => ({
      stepId: entry.stepId,
      title: entry.title.slice(0, 120),
      ok: entry.ok === true,
      content: entry.content.slice(0, 8000),
      steps: Number.isFinite(entry.steps) ? Math.max(0, Number(entry.steps)) : 0,
      tools: Array.isArray(entry.tools)
        ? entry.tools.filter((name): name is string => typeof name === 'string').slice(0, 20)
        : [],
    }));
}

function normalize(raw: unknown): AgentRunCheckpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (value.version !== 1) return null;
  if (typeof value.id !== 'string' || !value.id) return null;
  if (!Array.isArray(value.messages) || value.messages.length === 0) return null;
  const status = value.status;
  if (status !== 'running' && status !== 'awaiting-approval' && status !== 'paused' && status !== 'done') return null;
  const messages = value.messages
    .filter((message) => message
      && typeof message === 'object'
      && ['system', 'user', 'assistant', 'tool'].includes(String((message as { role?: unknown }).role))
      && typeof (message as { content?: unknown }).content === 'string')
    .map((message) => message as AiChatMessage);
  if (!messages.length) return null;
  return {
    version: 1,
    id: value.id,
    startedAt: typeof value.startedAt === 'string' ? value.startedAt : new Date().toISOString(),
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
    status,
    stepsUsed: Number.isFinite(value.stepsUsed) ? Math.max(0, Number(value.stepsUsed)) : 0,
    budget: Number.isFinite(value.budget) ? Math.max(1, Number(value.budget)) : 6,
    messages,
    records: Array.isArray(value.records) ? value.records as AgentToolRecord[] : [],
    granted: Array.isArray(value.granted) ? value.granted.filter((name): name is string => typeof name === 'string') : [],
    pending: value.pending && typeof value.pending === 'object'
      ? value.pending as AgentPendingCall
      : undefined,
    plan: normalizePlan(value.plan),
    subagents: normalizeSubagents(value.subagents),
  };
}

export function newCheckpoint(budget: number, messages: AiChatMessage[]): AgentRunCheckpoint {
  const now = new Date().toISOString();
  return {
    version: 1,
    id: makeId(),
    startedAt: now,
    updatedAt: now,
    status: 'running',
    stepsUsed: 0,
    budget,
    messages,
    records: [],
    granted: [],
  };
}

export function loadCheckpoint(): AgentRunCheckpoint | null {
  const store = storage();
  if (!store) return null;
  try {
    const parsed = JSON.parse(store.getItem(STORAGE_KEY) ?? 'null');
    const checkpoint = normalize(parsed);
    if (!checkpoint || checkpoint.status === 'done') return null;
    return checkpoint;
  } catch {
    return null;
  }
}

/** Persist the checkpoint, shedding payload if localStorage is near quota. */
export function saveCheckpoint(checkpoint: AgentRunCheckpoint): boolean {
  const store = storage();
  if (!store) return false;
  const stamp: AgentRunCheckpoint = { ...checkpoint, updatedAt: new Date().toISOString() };
  for (const cap of [8_000, 4_000, 1_500]) {
    const messages = ensurePairing(shedMessages(stamp.messages, cap));
    try {
      store.setItem(STORAGE_KEY, JSON.stringify({ ...stamp, messages }));
      return true;
    } catch {
      // Quota or serialization failure: try a smaller body.
    }
  }
  return false;
}

export function clearCheckpoint(): void {
  const store = storage();
  try {
    store?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

function shedMessages(messages: AiChatMessage[], cap: number): AiChatMessage[] {
  const tail = messages.slice(-KEEP_MESSAGES).map((message) => ({
    ...message,
    content: capText(message.content, cap),
  }));
  return tail;
}
