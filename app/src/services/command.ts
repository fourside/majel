import { parseDuration } from "../tools/duration.ts";
import {
  type ActionName,
  formatDuration,
  isActionName,
  TOOL,
  type ReadName,
  type ToolDefinition,
  type ToolName,
  validateArgs,
} from "../tools/definitions.ts";

export type EnvironmentField =
  | "temperature"
  | "humidity"
  | "pressure"
  | "light";

export type EnvFields =
  | "default"
  | readonly [EnvironmentField, ...EnvironmentField[]];

export type Command =
  | { kind: "get_current_time" }
  | { kind: "get_environment"; fields: EnvFields }
  | { kind: "get_weather"; place: string | null }
  | { kind: "set_timer"; seconds: number; label: string | null }
  | { kind: "cancel_timer" }
  | { kind: "stop_audio" }
  | { kind: "pause_audio" }
  | { kind: "resume_audio" };

export type ReadCommand = Extract<Command, { kind: ReadName }>;
export type ActionCommand = Extract<Command, { kind: ActionName }>;

export function envFields(fields: readonly EnvironmentField[]): EnvFields {
  const [first, ...rest] = fields;
  return first === undefined ? "default" : [first, ...rest];
}

export function toolOf(c: Command): ToolName {
  return c.kind;
}

export function isAction(c: Command): c is ActionCommand {
  return isActionName(toolOf(c));
}

export function argsOf(c: Command): Record<string, unknown> {
  switch (c.kind) {
    case "get_weather":
      return c.place === null ? {} : { location_name: c.place };
    case "set_timer":
      return {
        duration: formatDuration(c.seconds),
        ...(c.label !== null && { label: c.label }),
      };
    default:
      return {};
  }
}

export type Duration =
  | { kind: "words"; words: string }
  | { kind: "number"; value: number }
  | { kind: "absent" }
  | { kind: "seconds"; seconds: number };

export type TimerProposal = {
  kind: "set_timer";
  duration: Duration;
  label: string | null;
};

export type Proposal = Exclude<Command, { kind: "set_timer" }> | TimerProposal;

export type Parsed =
  | { kind: "proposal"; proposal: Proposal }
  | { kind: "invalid"; tool: ToolName; hint: string }
  | { kind: "unavailable" };

const proposal = (p: Proposal): Parsed => ({ kind: "proposal", proposal: p });

const TIMER_DURATION_TYPE = "duration は string で指定してください。";

function modelDuration(v: unknown): Duration | null {
  if (v === undefined || v === null) return { kind: "absent" };
  if (typeof v === "string") return { kind: "words", words: v };
  if (typeof v === "number" && Number.isFinite(v))
    return { kind: "number", value: v };
  return null;
}

function withoutDuration(raw: unknown): { args: unknown; duration: unknown } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { args: raw, duration: undefined };
  const { duration, ...args } = raw as Record<string, unknown>;
  return { args, duration };
}

export function parseCall(
  call: { name: string; args: unknown },
  tools: readonly ToolDefinition[],
): Parsed {
  const def = tools.find((t) => t.name === call.name);
  if (!def) return { kind: "unavailable" };
  const timer = def.name === "set_timer" ? withoutDuration(call.args) : null;
  const v = validateArgs(
    timer
      ? {
          ...def,
          parameters: {
            ...def.parameters,
            properties: { label: TOOL.set_timer.parameters.properties.label },
            required: [],
          },
        }
      : def,
    timer ? timer.args : call.args,
  );
  if (!v.ok) return { kind: "invalid", tool: def.name, hint: v.error };
  const a = v.args;
  switch (def.name) {
    case "get_current_time":
      return proposal({ kind: "get_current_time" });
    case "get_environment":
      return proposal({ kind: "get_environment", fields: "default" });
    case "get_weather":
      return proposal({
        kind: "get_weather",
        place: typeof a.location_name === "string" ? a.location_name : null,
      });
    case "set_timer": {
      const duration = modelDuration(timer?.duration);
      if (!duration)
        return { kind: "invalid", tool: def.name, hint: TIMER_DURATION_TYPE };
      return proposal({
        kind: "set_timer",
        duration,
        label: typeof a.label === "string" ? a.label : null,
      });
    }
    case "cancel_timer":
    case "stop_audio":
    case "pause_audio":
    case "resume_audio":
      return proposal({ kind: def.name });
  }
}

export function asCommand(
  p: Proposal,
):
  | { kind: "command"; command: Command }
  | { kind: "invalid"; tool: ToolName; hint: string } {
  if (p.kind !== "set_timer") return { kind: "command", command: p };
  const timer = (seconds: number) => ({
    kind: "command" as const,
    command: { kind: "set_timer" as const, seconds, label: p.label },
  });
  const invalid = (hint: string) => ({
    kind: "invalid" as const,
    tool: p.kind,
    hint,
  });
  switch (p.duration.kind) {
    case "seconds":
      return timer(p.duration.seconds);
    case "number":
      return invalid(TIMER_DURATION_TYPE);
    case "absent":
      return invalid("duration を指定してください。");
    case "words": {
      const seconds = parseDuration(p.duration.words);
      return seconds === null
        ? invalid(
            `「${p.duration.words}」を時間として解釈できませんでした。何分か聞き返してください。`,
          )
        : timer(seconds);
    }
  }
}

export function commandKey(c: Command): string {
  const sorted = (v: unknown): unknown =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
        )
      : v;
  return JSON.stringify(sorted(c));
}
