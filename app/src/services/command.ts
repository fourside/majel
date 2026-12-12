import { parseDuration } from "../tools/duration.ts";
import { toolDefinitions, validateArgs } from "../tools/definitions.ts";

/**
 * 型付きのコマンド。高速パス（hassil の Intent）はこれを経てツール呼び出しになり、LLM の提案と同じ
 * Gate（gate.ts の authorize）を通って実行される。Intent やツール呼び出しそのものを実行の根拠にしない
 */
export type EnvironmentField =
  | "temperature"
  | "humidity"
  | "pressure"
  | "light";

export type Command =
  | { kind: "read_time" }
  /** fields: 質問された項目（空なら全部） */
  | { kind: "read_environment"; fields: EnvironmentField[] }
  | { kind: "read_weather"; args: Record<string, unknown> }
  | {
      kind: "display";
      power?: boolean;
      brightness?: number;
      change?: "up" | "down";
    }
  | { kind: "stop_audio" }
  | { kind: "pause_audio" }
  | { kind: "resume_audio" }
  | { kind: "set_timer"; seconds: number; label?: string }
  | { kind: "cancel_timer" };

/** 実行するツール呼び出し（executor はツール単位で、ここが唯一の入口） */
export function toToolCall(c: Command): {
  name: string;
  args: Record<string, unknown>;
} {
  switch (c.kind) {
    case "read_time":
      return { name: "get_current_time", args: {} };
    case "read_environment":
      return { name: "get_environment", args: {} };
    case "read_weather":
      return { name: "get_weather", args: c.args };
    case "display": {
      const args: Record<string, unknown> = {};
      if (c.power !== undefined) args.power = c.power;
      if (c.brightness !== undefined) args.brightness = c.brightness;
      if (c.change !== undefined) args.brightness_change = c.change;
      return { name: "set_display", args };
    }
    case "set_timer":
      return {
        name: "set_timer",
        args: {
          duration: `${c.seconds}秒`,
          ...(c.label !== undefined && { label: c.label }),
        },
      };
    case "stop_audio":
    case "pause_audio":
    case "resume_audio":
    case "cancel_timer":
      return { name: c.kind, args: {} };
  }
}

export type FromToolCall =
  | { ok: true; command: Command }
  /** retry: 引数を直せば通る（モデルに返して選び直させる） */
  | { ok: false; error: string; retry: boolean };

/** LLM のツール呼び出し → コマンド。スキーマと値域を確かめ、時間はここで秒に直す */
export function fromToolCall(name: string, raw: unknown): FromToolCall {
  const def = toolDefinitions.find((t) => t.name === name);
  if (!def) return { ok: false, error: `Unknown tool: ${name}`, retry: false };
  const v = validateArgs(def, raw);
  if (!v.ok) return { ok: false, error: v.error, retry: true };
  const a = v.args;
  switch (name) {
    case "get_current_time":
      return { ok: true, command: { kind: "read_time" } };
    case "get_environment":
      return { ok: true, command: { kind: "read_environment", fields: [] } };
    case "get_weather":
      return { ok: true, command: { kind: "read_weather", args: a } };
    case "set_display": {
      if (
        a.power === undefined &&
        a.brightness === undefined &&
        a.brightness_change === undefined
      ) {
        return {
          ok: false,
          error:
            "power か brightness か brightness_change を指定してください。",
          retry: true,
        };
      }
      return {
        ok: true,
        command: {
          kind: "display",
          ...(a.power !== undefined && { power: a.power as boolean }),
          ...(a.brightness !== undefined && {
            brightness: a.brightness as number,
          }),
          ...(a.brightness_change !== undefined && {
            change: a.brightness_change as "up" | "down",
          }),
        },
      };
    }
    case "set_timer": {
      const seconds = parseDuration(a.duration as string);
      if (seconds === null) {
        return {
          ok: false,
          error: `「${a.duration}」を時間として解釈できませんでした。何分か聞き返してください。`,
          retry: true,
        };
      }
      return {
        ok: true,
        command: {
          kind: "set_timer",
          seconds,
          ...(a.label !== undefined && { label: a.label as string }),
        },
      };
    }
    case "stop_audio":
    case "pause_audio":
    case "resume_audio":
    case "cancel_timer":
      return { ok: true, command: { kind: name } };
  }
  return { ok: false, error: `Unknown tool: ${name}`, retry: false };
}

/** 意味が同じコマンドは同じ文字列（キーの順序や「3分」「180秒」の違いを消す） */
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

const KIND_OF = new Map(toolDefinitions.map((t) => [t.name, t.kind]));

export function isAction(c: Command): boolean {
  return KIND_OF.get(toToolCall(c).name) === "action";
}
