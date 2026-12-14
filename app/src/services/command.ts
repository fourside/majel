import { parseDuration } from "../tools/duration.ts";
import {
  type ActionName,
  formatDuration,
  isActionName,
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

export type Parsed =
  | { kind: "command"; command: Command }
  | { kind: "invalid"; tool: ToolName; hint: string }
  | { kind: "unavailable" };

const command = (c: Command): Parsed => ({ kind: "command", command: c });

export function parseCall(
  call: { name: string; args: unknown },
  tools: readonly ToolDefinition[],
): Parsed {
  const def = tools.find((t) => t.name === call.name);
  if (!def) return { kind: "unavailable" };
  const v = validateArgs(def, call.args);
  if (!v.ok) return { kind: "invalid", tool: def.name, hint: v.error };
  const a = v.args;
  switch (def.name) {
    case "get_current_time":
      return command({ kind: "get_current_time" });
    case "get_environment":
      return command({ kind: "get_environment", fields: "default" });
    case "get_weather":
      return command({
        kind: "get_weather",
        place: typeof a.location_name === "string" ? a.location_name : null,
      });
    case "set_timer": {
      const said = String(a.duration);
      const seconds = parseDuration(said);
      if (seconds === null) {
        return {
          kind: "invalid",
          tool: def.name,
          hint: `「${said}」を時間として解釈できませんでした。何分か聞き返してください。`,
        };
      }
      return command({
        kind: "set_timer",
        seconds,
        label: typeof a.label === "string" ? a.label : null,
      });
    }
    case "cancel_timer":
    case "stop_audio":
    case "pause_audio":
    case "resume_audio":
      return command({ kind: def.name });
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
