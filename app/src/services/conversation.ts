import { isActionName, TOOL, type Domain } from "../tools/definitions.ts";
import { type Attempt, toolOf } from "./disposition.ts";
import {
  type Analysis,
  analyze,
  NO_PREVIOUS,
  type Previous,
} from "./intent.ts";
import type { MemoryVersion } from "./memory.ts";
import {
  attemptsOf,
  type Declines,
  type Outcome,
  outcomeOf,
  speak,
  type TurnResult,
} from "./turn-result.ts";

declare const heard: unique symbol;

export interface Heard {
  readonly utterance: string;
  readonly analysis: Analysis;
  readonly previousUtterance: string;
  readonly previousReply: string;
  readonly [heard]: true;
}

export type Exchange = Omit<Heard, "previousUtterance" | "previousReply"> & {
  readonly reply: string;
  readonly outcome: Outcome;
  readonly attempts: readonly Attempt[];
  readonly completedAt: number;
};

export type Transcript = Pick<Exchange, "utterance" | "attempts" | "reply">;

export interface Conversation {
  readonly memoryVersion: MemoryVersion | null;
  readonly exchanges: readonly Exchange[];
}

export const NEW_CONVERSATION: Conversation = {
  memoryVersion: null,
  exchanges: [],
};

const MAX_EXCHANGES = 10;

export const CARRY_OVER_WINDOW_MS = 5 * 60_000;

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

function recentExchange(
  conversation: Conversation,
  at: number,
): Exchange | undefined {
  const last = conversation.exchanges.at(-1);
  return last && at - last.completedAt <= CARRY_OVER_WINDOW_MS
    ? last
    : undefined;
}

function previousOf(last: Exchange | undefined): Previous {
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

export function hear(
  conversation: Conversation,
  utterance: string,
  at: number,
): Heard {
  const last = recentExchange(conversation, at);
  return {
    utterance,
    analysis: analyze(utterance, previousOf(last)),
    previousUtterance: last?.utterance ?? "",
    previousReply: last?.reply ?? "",
  } as Heard;
}

export function complete(
  { utterance, analysis }: Heard,
  result: TurnResult,
  declines: Declines,
  completedAt: number,
): Exchange {
  return {
    utterance,
    analysis,
    completedAt,
    reply: speak(result, declines),
    outcome: outcomeOf(result, declines),
    attempts: attemptsOf(result),
  } as Exchange;
}
