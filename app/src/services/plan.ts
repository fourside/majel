import type { Analysis, DirectRead } from "./intent.ts";
import { socialReply } from "./social.ts";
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

export type Plan =
  | { kind: "unavailable" }
  | { kind: "social"; reply: string }
  | { kind: "direct"; command: DirectRead }
  | { kind: "lookup"; asked: Asked }
  | { kind: "unsupported"; stage: "frame" | "model" }
  | { kind: "clarify"; ask: string }
  | { kind: "chat"; tools: "withheld" | "offered" }
  | {
      kind: "consult";
      allowed: ReadonlySet<ReadName>;
      mustRead: ReadonlySet<ReadDomain>;
    }
  | {
      kind: "tools";
      allowed: ReadonlySet<ToolName>;
      mustRead: ReadonlySet<ReadDomain>;
    };

export const UNSUPPORTED_REPLY = "すみません、その操作はできません。";
export const CLARIFY_REPLY = "どれのことですか？もう少し詳しく教えてください。";
export const TIMER_ASK = "何分のタイマーにしますか？";

const ACTION_DOMAINS: Domain[] = ["audio", "timer"];

export function allowedBy(p: Plan): ReadonlySet<ToolName> {
  return p.kind === "consult" || p.kind === "tools" ? p.allowed : new Set();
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

function modelPlan(a: Analysis, mode: Mode, router: boolean): Plan {
  const tools = toolsFor(mode);
  const mustRead: ReadonlySet<ReadDomain> = router ? a.readsAsked : new Set();
  const chat: Plan = { kind: "chat", tools: router ? "withheld" : "offered" };
  const gateOnly: Plan = { kind: "tools", allowed: new Set(), mustRead };
  const actions = ACTION_DOMAINS.filter((d) => a.domains.has(d));
  const reads = [...a.domains].filter((d) => !ACTION_DOMAINS.includes(d));
  const consulted = readTools(reads, tools);
  if (a.speech.kind === "remark")
    return consulted.size > 0
      ? { kind: "consult", allowed: consulted, mustRead }
      : chat;
  if (asksTimerWithoutDuration(a))
    return router ? { kind: "clarify", ask: TIMER_ASK } : gateOnly;
  if (actions.length > 0)
    return {
      kind: "tools",
      allowed: toolsIn([...actions, ...reads], tools),
      mustRead,
    };
  if (a.unsupported)
    return router ? { kind: "unsupported", stage: "model" } : gateOnly;
  if (a.vagueAction)
    return router ? { kind: "clarify", ask: CLARIFY_REPLY } : gateOnly;
  if (reads.length > 0)
    return { kind: "tools", allowed: toolsIn(reads, tools), mustRead };
  return chat;
}

export function plan(
  utterance: string,
  a: Analysis,
  mode: Mode,
  router: boolean,
): Plan {
  const unavailable = unavailableDomains(a, mode);
  if (unavailable.length > 0 && unavailable.length === a.domains.size)
    return { kind: "unavailable" };
  if (!router) return modelPlan(a, mode, router);
  const social = socialReply(utterance);
  if (social) return { kind: "social", reply: social };
  if (a.directRead) return { kind: "direct", command: a.directRead };
  if (mode === "read-only")
    return a.speech.kind === "request" && a.unsupported
      ? { kind: "unsupported", stage: "frame" }
      : {
          kind: "lookup",
          asked: {
            time: a.readsAsked.has("time"),
            room: a.readsAsked.has("environment") && a.roomNamed,
            weather: a.readsAsked.has("weather"),
          },
        };
  return modelPlan(a, mode, router);
}
