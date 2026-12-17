import type { Analysis, DirectRead } from "./intent.ts";
import { asksCapabilities, capabilityReply, socialReply } from "./social.ts";
import {
  type Domain,
  isActionName,
  type Mode,
  type ReadDomain,
  type ReadName,
  type ToolDefinition,
  type ToolName,
  toolsFor,
} from "../tools/definitions.ts";

export interface Asked {
  time: boolean;
  room: boolean;
  weather: boolean;
}

export type Scope =
  | { kind: "chat" }
  | { kind: "answer"; allowed: ReadonlySet<ReadName> }
  | { kind: "act"; allowed: ReadonlySet<ToolName> }
  | { kind: "unsupported" }
  | { kind: "clarify"; ask: string };

export type Plan =
  | { kind: "unavailable" }
  | { kind: "social"; reply: string }
  | { kind: "direct"; command: DirectRead }
  | { kind: "lookup"; asked: Asked }
  | { kind: "unsupported" }
  | { kind: "clarify"; ask: string }
  | { kind: "chat" }
  | {
      kind: "answer";
      allowed: ReadonlySet<ReadName>;
      mustRead: ReadonlySet<ReadDomain>;
    }
  | {
      kind: "act";
      allowed: ReadonlySet<ToolName>;
      mustRead: ReadonlySet<ReadDomain>;
    }
  | { kind: "unrouted"; scope: Scope };

export const UNSUPPORTED_REPLY = "すみません、その操作はできません。";
export const CLARIFY_REPLY = "どれのことですか？もう少し詳しく教えてください。";
export const TIMER_ASK = "何分のタイマーにしますか？";

const ACTION_DOMAINS: Domain[] = ["audio", "timer"];

function allowedIn(scope: Scope): ReadonlySet<ToolName> {
  return scope.kind === "answer" || scope.kind === "act"
    ? scope.allowed
    : new Set();
}

export function allowedBy(p: Plan): ReadonlySet<ToolName> {
  if (p.kind === "unrouted") return allowedIn(p.scope);
  return p.kind === "answer" || p.kind === "act" ? p.allowed : new Set();
}

export function unavailableDomains(a: Analysis, mode: Mode): Domain[] {
  const tools = toolsFor(mode);
  return [...a.domains].filter((d) => !tools.some((t) => t.domain === d));
}

const toolsIn = (domains: Domain[], tools: readonly ToolDefinition[]) =>
  new Set<ToolName>(
    tools.filter((t) => domains.includes(t.domain)).map((t) => t.name),
  );

const readTools = (domains: Domain[], tools: readonly ToolDefinition[]) =>
  new Set<ReadName>(
    tools.flatMap((t) =>
      domains.includes(t.domain) && !isActionName(t.name) ? [t.name] : [],
    ),
  );

function asksTimerWithoutDuration(a: Analysis): boolean {
  return (
    a.domains.size === 1 &&
    a.domains.has("timer") &&
    a.lastDuration === null &&
    !a.stopsTimer
  );
}

function scopeOf(a: Analysis, mode: Mode): Scope {
  const tools = toolsFor(mode);
  const actions = ACTION_DOMAINS.filter((d) => a.domains.has(d));
  const reads = [...a.domains].filter((d) => !ACTION_DOMAINS.includes(d));
  const readsAllowed = readTools(reads, tools);
  if (a.canAct.kind === "no")
    return readsAllowed.size > 0
      ? { kind: "answer", allowed: readsAllowed }
      : { kind: "chat" };
  if (asksTimerWithoutDuration(a)) return { kind: "clarify", ask: TIMER_ASK };
  if (actions.length > 0)
    return { kind: "act", allowed: toolsIn([...actions, ...reads], tools) };
  if (a.scope === "unsupported") return { kind: "unsupported" };
  if (a.scope === "vague") return { kind: "clarify", ask: CLARIFY_REPLY };
  if (reads.length > 0) return { kind: "act", allowed: toolsIn(reads, tools) };
  return { kind: "chat" };
}

function routed(scope: Scope, a: Analysis): Plan {
  switch (scope.kind) {
    case "answer":
    case "act":
      return { ...scope, mustRead: a.readsAsked };
    case "chat":
    case "unsupported":
    case "clarify":
      return scope;
  }
}

export function plan(
  utterance: string,
  a: Analysis,
  mode: Mode,
  router: boolean,
  previousReply = "",
): Plan {
  const unavailable = unavailableDomains(a, mode);
  if (unavailable.length > 0 && unavailable.length === a.domains.size)
    return { kind: "unavailable" };
  const scope = scopeOf(a, mode);
  if (!router) return { kind: "unrouted", scope };
  const social = socialReply(utterance, previousReply);
  if (social) return { kind: "social", reply: social };
  if (a.domains.size === 0 && asksCapabilities(utterance))
    return { kind: "social", reply: capabilityReply(mode) };
  if (a.directRead) return { kind: "direct", command: a.directRead };
  if (mode === "read-only")
    return scope.kind === "unsupported"
      ? scope
      : {
          kind: "lookup",
          asked: {
            time: a.readsAsked.has("time"),
            room: a.readsAsked.has("environment") && a.roomNamed,
            weather: a.readsAsked.has("weather"),
          },
        };
  return routed(scope, a);
}
