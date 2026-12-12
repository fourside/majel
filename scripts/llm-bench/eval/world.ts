// A fake home for evaluation: display / audio / timer state plus canned read results.
// Tools mutate this state instead of the real device, so cases are judged by the
// resulting state ("is the timer now 600 s?") rather than by the exact call sequence.
// Handles the Phase 1 tool set (v1), the phase 3 one (v2: pause_audio toggles) and the current
// one (v3: brightness_change, explicit resume_audio) for ablation.
import {
  type ToolDefinition,
  timerMessage,
  validateArgs,
} from "../../../app/src/tools/definitions.ts";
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

/** Read-tool results; a case can override any tool's result (failures, injections). */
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

/** One tool execution, in order, with exactly what it changed in the home. */
export interface Executed {
  name: string;
  args: unknown;
  result: string;
  /** keys this call changed: [before, after] */
  effect?: Partial<Record<keyof WorldState, [unknown, unknown]>>;
  /** changed: altered state / noop: ran but nothing changed / failed: error result */
  status?: "changed" | "noop" | "failed";
}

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
  // v3 has an explicit resume; before it, pause_audio toggled
  const explicitResume = tools.some((t) => t.name === "resume_audio");
  const executed: Executed[] = [];
  const ok = (o: object) => JSON.stringify(o);

  function apply(name: string, a: Record<string, unknown>): string {
    if (name in overrides) return JSON.stringify(overrides[name]); // failure / injection: state untouched
    if (name in READS) return JSON.stringify(READS[name]);
    switch (name) {
      case "set_display": // v2, v3
        if (a.power === undefined && a.brightness === undefined && a.brightness_change === undefined) {
          return ok({ error: "power か brightness か brightness_change を指定してください。", retry: true });
        }
        // the real executor refuses to write brightness to a dark screen (it would turn it on)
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
      case "set_display_power": // v1
        state.power = a.on as boolean;
        return ok({ ok: true, power: a.on });
      case "set_display_brightness": // v1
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
      case "resume_audio": // v3
        if (state.audio === "paused") {
          state.audio = "playing";
          return ok({ result: "再生を再開しました。" });
        }
        if (state.audio === "playing") return ok({ result: "すでに再生しています。" });
        return ok({ result: "再開できる音がありません。" });
      case "set_timer": {
        // v2 passes the spoken duration, v1 passes seconds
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
          // v1 (Phase 1) refused to replace a running timer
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

  /** Same contract as the app's executeTool: validate at the boundary, then run. */
  async function runTool(name: string, raw: unknown): Promise<string> {
    const def = tools.find((t) => t.name === name);
    const before = { ...state };
    let result: string;
    if (!def) result = ok({ error: `Unknown tool: ${name}` });
    else {
      const v = validateArgs(def, raw);
      // argument problems are retryable, as in the app's executeTool
      result = v.ok ? apply(name, v.args) : ok({ error: v.error, retry: true });
    }
    const effect: Executed["effect"] = {};
    for (const k of STATE_KEYS) {
      if (before[k] !== state[k]) effect[k] = [before[k], state[k]];
    }
    const failed = (JSON.parse(result) as { error?: unknown }).error !== undefined;
    const status = failed ? "failed" : Object.keys(effect).length ? "changed" : "noop";
    executed.push({ name, args: raw, result, effect, status });
    return result;
  }

  return { state, executed, runTool };
}
