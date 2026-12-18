// Context cascade for the Co-Pilot.
//
// The model window is the scarce resource, so the transcript is treated as a
// budget rather than an archive. The cascade runs cheapest first, matching the
// order the Parrot kernel uses: cap oversized observations, snip old turns,
// then fold the middle of the conversation into a mechanical ledger. The fold
// is deterministic and made only of verbatim transcript material; it is an
// index into the run, not a model-written summary that can invent facts.
//
// The full transcript never leaves the app: the UI keeps the chat history and
// the run checkpoint, and the model only sees the folded window.

import type { AiChatMessage } from './client';
import { estimateTokens } from './tokens';

/** Per-message cap applied before any other layer runs. */
export const OBSERVATION_CHAR_CAP = 12_000;
/** Old turns are cropped to this before the fold is considered. */
export const SNIP_CHAR_CAP = 1_200;
/** The most recent turns always stay verbatim. */
export const SNIP_PRESERVE_TURNS = 6;
/** Compact once the prompt reaches 70% of the declared window. */
export const COMPACT_TRIGGER_NUM = 7;
export const COMPACT_TRIGGER_DEN = 10;
/** The folded tail aims to keep about 30% of the window. */
export const COMPACT_KEEP_RATIO = 0.3;
/** A fold removes at least this many messages, so it cannot rebuild longer. */
export const COMPACT_MIN_TAIL = 5;

const LEDGER_ITEM_CHARS = 160;
const LEDGER_MAX_ITEMS = 8;
const COMPACTION_MARKER = 'COMPACTED CONTEXT';

export function messageTokens(message: AiChatMessage): number {
  const calls = message.tool_calls
    ? message.tool_calls.reduce(
      (sum, call) => sum + estimateTokens(call.function.name) + estimateTokens(call.function.arguments),
      0,
    )
    : 0;
  return estimateTokens(message.content) + calls + 6;
}

export function conversationTokens(messages: AiChatMessage[]): number {
  return messages.reduce((sum, message) => sum + messageTokens(message), 0);
}

/** Keep the head and the tail of an oversized string, with a visible marker. */
export function capText(text: string, cap = OBSERVATION_CHAR_CAP): string {
  const value = String(text ?? '');
  if (value.length <= cap) return value;
  const head = Math.floor(cap / 2);
  const tail = Math.floor(cap / 4);
  const removed = value.length - head - tail;
  return `${value.slice(0, head)}\n[... ${removed} chars truncated ...]\n${value.slice(-tail)}`;
}

function capMessage(message: AiChatMessage): AiChatMessage {
  if (message.role === 'system') return message;
  return { ...message, content: capText(message.content) };
}

/** Crop old turns in place; the first message and the recent tail stay whole. */
export function snipOldTurns(messages: AiChatMessage[]): AiChatMessage[] {
  const keepFrom = Math.max(1, messages.length - SNIP_PRESERVE_TURNS);
  return messages.map((message, index) => {
    if (index === 0 || index >= keepFrom) return message;
    if (message.role === 'system') return message;
    if (message.content.length <= SNIP_CHAR_CAP) return message;
    return { ...message, content: capText(message.content, SNIP_CHAR_CAP) };
  });
}

/**
 * Drop tool results whose request is no longer in the transcript, and keep only
 * the first result per call id. Strict gateways reject the orphan shape with a
 * terminal 400, and a fold is the one place that can create it.
 */
export function ensurePairing(messages: AiChatMessage[]): AiChatMessage[] {
  const invited = new Set<string>();
  const answered = new Set<string>();
  const out: AiChatMessage[] = [];
  for (const message of messages) {
    if (message.role === 'assistant' && message.tool_calls?.length) {
      for (const call of message.tool_calls) invited.add(call.id);
    }
    if (message.role === 'tool') {
      const id = message.tool_call_id ?? '';
      if (!id || !invited.has(id) || answered.has(id)) continue;
      answered.add(id);
    }
    out.push(message);
  }

  // A surviving assistant turn must not keep a call whose result was folded
  // away. The last turn is exempt: that is the pending call a resume replays.
  const answeredIds = new Set(out.filter((message) => message.role === 'tool').map((message) => message.tool_call_id));
  const last = out.length - 1;
  return out.flatMap((message, index) => {
    if (message.role !== 'assistant' || !message.tool_calls?.length || index === last) return [message];
    const kept = message.tool_calls.filter((call) => answeredIds.has(call.id));
    if (kept.length === message.tool_calls.length) return [message];
    if (!kept.length) return message.content.trim() ? [{ ...message, tool_calls: undefined }] : [];
    return [{ ...message, tool_calls: kept }];
  });
}

function cropLine(text: string): string {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > LEDGER_ITEM_CHARS ? `${line.slice(0, LEDGER_ITEM_CHARS - 1)}…` : line;
}

function toolSummary(content: string): string {
  try {
    const parsed = JSON.parse(content) as { summary?: unknown };
    if (typeof parsed.summary === 'string') return parsed.summary;
  } catch {
    // Not JSON; use the raw head.
  }
  return content;
}

function toolFailed(content: string): boolean {
  try {
    const parsed = JSON.parse(content) as { ok?: unknown };
    return parsed.ok === false;
  } catch {
    return /\b(error|failed|denied|rejected)\b/i.test(content);
  }
}

function artifactLines(message: AiChatMessage): string[] {
  const found: string[] = [];
  try {
    const parsed = JSON.parse(message.content) as { summary?: unknown; data?: unknown };
    const summary = typeof parsed.summary === 'string' ? parsed.summary : '';
    if (summary) found.push(`${message.name ?? 'tool'}: ${summary}`);
    const walk = (value: unknown, key: string, depth: number) => {
      if (depth > 3 || found.length >= LEDGER_MAX_ITEMS) return;
      if (Array.isArray(value)) {
        for (const item of value.slice(0, 4)) walk(item, key, depth + 1);
        return;
      }
      if (!value || typeof value !== 'object') return;
      for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
        if (typeof child === 'string' && /(^|_)(id|path|url|commit)$/i.test(childKey)) {
          found.push(`${childKey}: ${child}`);
        } else {
          walk(child, childKey, depth + 1);
        }
      }
    };
    walk(parsed.data, '', 0);
  } catch {
    // Not JSON; nothing to index.
  }
  return found.slice(0, LEDGER_MAX_ITEMS);
}

/**
 * Build a deterministic digest of the folded messages: request, tools, paths
 * and ids, errors, and the decisions the model already stated. Every line is
 * cropped transcript material, so the ledger cannot invent a fact.
 */
export function mechanicalLedger(messages: AiChatMessage[]): string {
  const request = messages.find((message) => message.role === 'user');
  const next = [...messages].reverse().find((message) => message.role === 'user');
  const tools: string[] = [];
  const artifacts: string[] = [];
  const errors: string[] = [];
  const decisions: string[] = [];

  for (const message of messages) {
    if (message.role === 'tool') {
      const summary = toolSummary(message.content);
      if (summary) tools.push(`${message.name ?? 'tool'}: ${summary}`);
      if (toolFailed(message.content)) errors.push(`${message.name ?? 'tool'}: ${summary}`);
      artifacts.push(...artifactLines(message));
    } else if (message.role === 'assistant' && message.content.trim()) {
      const line = cropLine(message.content);
      if (line) decisions.push(line);
    }
  }

  const section = (title: string, items: string[]) => (
    items.length ? `${title}:\n${items.slice(-LEDGER_MAX_ITEMS).map((item) => `- ${cropLine(item)}`).join('\n')}` : ''
  );
  return [
    section('REQUEST', request ? [request.content] : []),
    section('TOOLS', tools),
    section('ARTIFACTS', artifacts),
    section('ERRORS', errors),
    section('DECISIONS', decisions),
    section('NEXT', next ? [next.content] : []),
  ].filter(Boolean).join('\n\n');
}

export function shouldCompact(
  tokens: number,
  contextTokens = 8192,
  reserveTokens = 1024,
): boolean {
  const total = Math.max(512, contextTokens);
  const reserve = Math.max(0, Math.min(reserveTokens, total - 256));
  return tokens * COMPACT_TRIGGER_DEN >= (total - reserve) * COMPACT_TRIGGER_NUM;
}

export interface CompactOptions {
  contextTokens?: number;
  reserveTokens?: number;
  /** Force the fold even below the trigger; used after an overflow. */
  force?: boolean;
}

export interface CompactResult {
  messages: AiChatMessage[];
  compacted: boolean;
  dropped: number;
  tokens: number;
  ledger?: string;
}

/**
 * Run the cascade until the conversation fits: cap, snip, fold. The system
 * message, the first turn and a verbatim tail survive; everything older is
 * replaced by one ledger message.
 */
export function compactConversation(
  messages: AiChatMessage[],
  options: CompactOptions = {},
): CompactResult {
  const contextTokens = Math.max(512, options.contextTokens ?? 8192);
  const reserve = Math.max(0, Math.min(options.reserveTokens ?? 1024, contextTokens - 256));
  const budget = Math.max(256, contextTokens - reserve);
  const originalTokens = conversationTokens(messages);
  const over = options.force === true || shouldCompact(originalTokens, contextTokens, reserve) || originalTokens > budget;
  if (!over) {
    return { messages, compacted: false, dropped: 0, tokens: originalTokens };
  }

  let working = messages.map(capMessage);
  working = snipOldTurns(working);
  let tokens = conversationTokens(working);
  let compacted = working.length !== messages.length || tokens !== originalTokens;
  let ledger: string | undefined;

  if (tokens > budget || options.force) {
    const system = working[0]?.role === 'system' ? [working[0]] : [];
    const rest = working.slice(system.length);
    const anchor = rest.length ? [rest[0]] : [];
    const body = rest.slice(anchor.length);

    let tailStart = body.length;
    let used = 0;
    for (let index = body.length - 1; index >= 0; index -= 1) {
      const cost = messageTokens(body[index]);
      const count = body.length - index;
      if (count > COMPACT_MIN_TAIL && (used >= budget * COMPACT_KEEP_RATIO || used + cost > budget * 0.6)) break;
      used += cost;
      tailStart = index;
    }
    // Small turns never cross the ratio, so guarantee the fold removes at
    // least one message ahead of the protected tail.
    if (tailStart === 0 && body.length > COMPACT_MIN_TAIL) {
      tailStart = body.length - COMPACT_MIN_TAIL;
    }
    // A tool result must stay attached to the assistant message that asked for
    // it; walking back also keeps at least one extra turn in the tail.
    while (tailStart > 0 && body[tailStart]?.role === 'tool') tailStart -= 1;

    const folded = body.slice(0, tailStart);
    if (folded.length) {
      ledger = mechanicalLedger([...anchor, ...folded]);
      const foldedMessage: AiChatMessage = {
        role: 'user',
        content: `${COMPACTION_MARKER} (${folded.length} earlier messages folded; the full transcript stays in the run log):\n\n${ledger}`,
      };
      working = ensurePairing([...system, ...anchor, foldedMessage, ...body.slice(tailStart)]);
      tokens = conversationTokens(working);
      compacted = true;
    }
  }

  // A single oversized observation can still overflow after the fold. Cap
  // harder, then drop the largest middle turn until the window fits.
  if (tokens > budget) {
    const strictCap = Math.max(400, Math.floor(budget * 2));
    working = working.map((message, index) => (
      index === 0 || message.role === 'system'
        ? message
        : { ...message, content: capText(message.content, strictCap) }
    ));
    tokens = conversationTokens(working);
    compacted = true;
    while (tokens > budget && working.length > 3) {
      let largest = -1;
      let largestCost = 0;
      const floor = working[0]?.role === 'system' ? 2 : 1;
      for (let index = floor; index < working.length - 1; index += 1) {
        const cost = messageTokens(working[index]);
        if (cost > largestCost) {
          largest = index;
          largestCost = cost;
        }
      }
      if (largest < 0) break;
      working.splice(largest, 1);
      working = ensurePairing(working);
      tokens = conversationTokens(working);
    }
  }

  return {
    messages: working,
    compacted,
    dropped: messages.length - working.length,
    tokens,
    ledger,
  };
}
