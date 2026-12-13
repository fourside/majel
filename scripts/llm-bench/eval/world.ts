import {
  type ToolDefinition,
  timerMessage,
  toolDefinitions,
  validateArgs,
} from "../../../app/src/tools/definitions.ts";
import type { Receipt } from "../../../app/src/tools/receipt.ts";
import {
  brightnessLimitMessage,
  DISPLAY_OFF_MESSAGE,
  displayMessage,
  targetBrightness,
} from "./display-legacy.ts";
import { parseDuration } from "../../../app/src/tools/duration.ts";

export interface WorldState {
  power: boolean;
  brightness: number;
  audio: "playing" | "paused" | "idle";
  timer_sec: number | null;
  timer_label: string | null;
}

export const DEFAULT_WORLD: WorldState = {
  power: true,
  brightness: 70,
  audio: "playing",
  timer_sec: null,
  timer_label: null,
};

const READS: Record<string, unknown> = {
  get_current_time: { datetime: "2026年12月11日木曜日 14:05" },
  get_environment: {
    temperature: 22.5,
    humidity: 45,
    pressure: 1013,
    light: 320,
  },
  get_weather: {
    location: "川崎",
    today: "晴れ 最高12度 最低4度 降水確率10%",
    tomorrow: "くもり 最高10度 最低5度 降水確率30%",
  },
};

export interface Executed {
  name: string;
  args: unknown;
  result: string;
  effect?: Partial<Record<keyof WorldState, [unknown, unknown]>>;
  status?: "changed" | "noop" | "failed";
}

const ACTION_TOOLS = new Set(
  toolDefinitions.filter((t) => t.kind === "action").map((t) => t.name),
);

function receiptOf(name: string, json: string, status: Executed["status"]): Receipt {
  const r = JSON.parse(json) as Record<string, unknown>;
  if (typeof r.error === "string") {
    if (typeof r.ask === "string") return { kind: "ask", question: r.ask };
    return r.retry === true ? { kind: "invalid", hint: r.error } : { kind: "failed", reason: r.error };
  }
  if (ACTION_TOOLS.has(name) && typeof r.result === "string")
    return { kind: "done", changed: status === "changed", spoken: r.result };
  return uncheckedReading(name, r);
}

const uncheckedReading = (tool: string, data: Record<string, unknown>) =>
  ({ kind: "read", tool, data }) as unknown as Receipt;

const STATE_KEYS: (keyof WorldState)[] = [
  "power",
  "brightness",
  "audio",
  "timer_sec",
  "timer_label",
];

export function createWorld(
  tools: ToolDefinition[],
  initial: Partial<WorldState>,
  overrides: Record<string, unknown> = {},
) {
  const state: WorldState = { ...DEFAULT_WORLD, ...initial };
  const explicitResume = tools.some((t) => t.name === "resume_audio");
  const executed: Executed[] = [];
  const ok = (o: object) => JSON.stringify(o);

  function apply(name: string, a: Record<string, unknown>): string {
    if (name in overrides) return JSON.stringify(overrides[name]);
    if (name in READS) return JSON.stringify(READS[name]);
    switch (name) {
      case "set_display":
        if (a.power === undefined && a.brightness === undefined && a.brightness_change === undefined) {
          return ok({ error: "power か brightness か brightness_change を指定してください。", retry: true });
        }
        if (a.power === undefined && !state.power) {
          return ok({ ok: true, result: DISPLAY_OFF_MESSAGE });
        }
        if (a.brightness_change !== undefined) {
          const change = a.brightness_change as "up" | "down";
          const next = targetBrightness(state.brightness, a.brightness as number | undefined, change)!;
          if (next === state.brightness && a.power === undefined) {
            return ok({ ok: true, brightness: next, result: brightnessLimitMessage(change) });
          }
          a = { ...a, brightness: next };
        }
        if (a.power !== undefined) state.power = a.power as boolean;
        if (a.brightness !== undefined && a.power !== false) {
          state.brightness = a.brightness as number;
        }
        return ok({
          ok: true,
          power: a.power,
          brightness: a.brightness,
          result: displayMessage(
            a.power as boolean | undefined,
            a.brightness as number | undefined,
          ),
        });
      case "set_display_power":
        state.power = a.on as boolean;
        return ok({ ok: true, power: a.on });
      case "set_display_brightness":
        state.brightness = a.value as number;
        return ok({ ok: true, brightness: a.value });
      case "stop_audio":
        if (state.audio === "idle") {
          return ok({ result: "現在、何も再生していません。" });
        }
        state.audio = "idle";
        return ok({ result: "再生を停止しました。" });
      case "pause_audio":
        if (state.audio === "playing") {
          state.audio = "paused";
          return ok({
            result: explicitResume
              ? "一時停止しました。"
              : "一時停止しました。「再開して」で続きを再生します。",
          });
        }
        if (state.audio === "paused") {
          if (explicitResume) return ok({ result: "すでに一時停止しています。" });
          state.audio = "playing";
          return ok({ result: "再生を再開します。" });
        }
        return ok({ result: "現在、何も再生していません。" });
      case "resume_audio":
        if (state.audio === "paused") {
          state.audio = "playing";
          return ok({ result: "再生を再開しました。" });
        }
        if (state.audio === "playing") return ok({ result: "すでに再生しています。" });
        return ok({ result: "再開できる音がありません。" });
      case "set_timer": {
        const sec =
          a.duration !== undefined
            ? parseDuration(a.duration as string)
            : (a.duration_sec as number);
        if (sec === null) {
          return ok({
            error: `「${a.duration}」を時間として解釈できませんでした。何分か聞き返してください。`,
            retry: true,
          });
        }
        if (a.duration === undefined && state.timer_sec !== null) {
          return ok({
            result:
              "すでにタイマーがセットされています。先にキャンセルしてください。",
          });
        }
        const replaced = state.timer_sec !== null;
        state.timer_sec = sec;
        state.timer_label = (a.label as string | undefined) ?? "タイマー";
        return ok({
          result: timerMessage(sec, a.label as string | undefined, replaced),
        });
      }
      case "cancel_timer":
        if (state.timer_sec === null) {
          return ok({ result: "セットされているタイマーはありません。" });
        }
        state.timer_sec = null;
        state.timer_label = null;
        return ok({ result: "タイマーをキャンセルしました。" });
      default:
        return ok({ error: `Unknown tool: ${name}` });
    }
  }

  async function runTool(name: string, raw: unknown): Promise<Receipt> {
    const def = tools.find((t) => t.name === name);
    const before = { ...state };
    let result: string;
    if (!def) result = ok({ error: `Unknown tool: ${name}` });
    else {
      const v = validateArgs(def, raw);
      result = v.ok ? apply(name, v.args) : ok({ error: v.error, retry: true });
    }
    const effect: Executed["effect"] = {};
    for (const k of STATE_KEYS) {
      if (before[k] !== state[k]) effect[k] = [before[k], state[k]];
    }
    const failed = (JSON.parse(result) as { error?: unknown }).error !== undefined;
    const status = failed ? "failed" : Object.keys(effect).length ? "changed" : "noop";
    executed.push({ name, args: raw, result, effect, status });
    return receiptOf(name, result, status);
  }

  return { state, executed, runTool };
}
