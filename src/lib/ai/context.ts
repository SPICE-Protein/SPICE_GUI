// Token-budgeted context assembly for the Co-Pilot.
//
// The estimate lives in tokens.ts so the pricing, compaction and prompt lanes
// cannot disagree about how big a prompt is. Agent conversations are trimmed by
// the compaction cascade in compact.ts; this module keeps the one-shot chat
// payload builder.

import type { AiChatMessage } from './client';
import { estimateTokens } from './tokens';
import { compactConversation } from './compact';

export { estimateTokens } from './tokens';
export const DEFAULT_CONTEXT_TOKENS = 8192;

export interface BuildChatPayloadOptions {
  systemPrompt: string;
  /** Older turns, oldest first. */
  history: AiChatMessage[];
  /** The current user turn, already wrapped with workspace context. */
  userContent: string;
  /** Total prompt+completion window exposed by the model. */
  contextTokens?: number;
  /** Tokens reserved for the model's reply. */
  reserveTokens?: number;
}

export interface BuiltChatPayload {
  messages: AiChatMessage[];
  estimatedTokens: number;
  droppedMessages: number;
}

/** Trim an in-progress tool-calling conversation. Newest turns win, but the
 *  system prompt and the assistant message that owns a kept tool result are
 *  always preserved. */
export function trimAgentConversation(
  messages: AiChatMessage[],
  contextTokens = DEFAULT_CONTEXT_TOKENS,
  reserveTokens = 1024,
): AiChatMessage[] {
  return compactConversation(messages, { contextTokens, reserveTokens }).messages;
}

export function buildChatPayload(options: BuildChatPayloadOptions): BuiltChatPayload {
  const contextTokens = Math.max(512, options.contextTokens ?? DEFAULT_CONTEXT_TOKENS);
  const reserveTokens = Math.max(0, Math.min(options.reserveTokens ?? 1024, contextTokens - 256));
  const budget = Math.max(256, contextTokens - reserveTokens);

  const system: AiChatMessage = { role: 'system', content: options.systemPrompt };
  const current: AiChatMessage = { role: 'user', content: options.userContent };
  const history = options.history.filter((message) => message.content.trim());

  const fixedTokens = estimateTokens(system.content) + estimateTokens(current.content);
  let used = fixedTokens;
  const kept: AiChatMessage[] = [];

  for (let i = history.length - 1; i >= 0; i -= 1) {
    const message = history[i];
    const cost = estimateTokens(message.content) + 4;
    if (used + cost > budget) break;
    kept.unshift(message);
    used += cost;
  }

  return {
    messages: [system, ...kept, current],
    estimatedTokens: used,
    droppedMessages: history.length - kept.length,
  };
}
