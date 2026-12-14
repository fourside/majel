import { isActionName, TOOL, type Domain } from "../tools/definitions.ts";
import { type Attempt, toolOf } from "./disposition.ts";
import { type Analysis, NO_PREVIOUS, type Previous } from "./intent.ts";
import type { MemoryVersion } from "./memory.ts";

export type Outcome =
  | "answered"
  | "executed"
  | "unchanged"
  | "clarification"
  | "unsupported"
  | "denied"
  | "not_done"
  | "failed"
  | "error";

export interface Exchange {
  utterance: string;
  analysis: Analysis;
  attempts: readonly Attempt[];
  reply: string;
  outcome: Outcome;
}

export type Transcript = Pick<Exchange, "utterance" | "attempts" | "reply">;

export interface Conversation {
  memoryVersion: MemoryVersion | null;
  exchanges: readonly Exchange[];
}

export const NEW_CONVERSATION: Conversation = {
  memoryVersion: null,
  exchanges: [],
};

export const MAX_EXCHANGES = 10;

export type Kept =
  | {
      kind: "exchange";
      memoryVersion: MemoryVersion | null;
      exchange: Exchange;
    }
  | { kind: "nothing" };

export function underMemory(
  conversation: Conversation,
  memoryVersion: MemoryVersion | null,
): Conversation {
  return conversation.memoryVersion === memoryVersion
    ? conversation
    : { memoryVersion, exchanges: [] };
}

export function record(conversation: Conversation, kept: Kept): Conversation {
  if (kept.kind === "nothing") return conversation;
  const current = underMemory(conversation, kept.memoryVersion);
  return {
    memoryVersion: current.memoryVersion,
    exchanges: [...current.exchanges, kept.exchange].slice(-MAX_EXCHANGES),
  };
}

export function previousOf(conversation: Conversation): Previous {
  const last = conversation.exchanges.at(-1);
  if (!last) return NO_PREVIOUS;
  const actions = new Set<Domain>();
  const reads = new Set<Domain>();
  for (const a of last.attempts) {
    const tool = toolOf(a);
    (isActionName(tool) ? actions : reads).add(TOOL[tool].domain);
  }
  return {
    actions,
    reads,
    declinedScreen: last.analysis.declinesScreen,
  };
}

export function previousUtterance(conversation: Conversation): string {
  return conversation.exchanges.at(-1)?.utterance ?? "";
}
