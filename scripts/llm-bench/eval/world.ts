import {
  type Mode,
  type ToolSpec,
  timerMessage,
  validateArgs,
} from "../../../app/src/tools/definitions.ts";
import {
  type Read,
  type Receipt,
  receiptValue,
  type Settled,
} from "../../../app/src/tools/receipt.ts";
import { type Capabilities, capabilities } from "../../../app/src/tools/capabilities.ts";
import { argsOf, type Command } from "../../../app/src/services/command.ts";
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

const READS: Record<"get_current_time" | "get_environment" | "get_weather", Read> = {
  get_current_time: { kind: "read", of: "time", data: { datetime: "2026年12月11日木曜日 14:05" } },
  get_environment: {
    kind: "read",
    of: "environment",
    data: { temperature: 22.5, humidity: 45, pressure: 1013, light: 320 },
  },
  get_weather: {
    kind: "read",
    of: "weather",
    data: {
      location: "川崎",
      today: "晴れ 最高12度 最低4度 降水確率10%",
      tomorrow: "くもり 最高10度 最低5度 降水確率30%",
    },
  },
};

const HOME = "川崎";

export interface Executed {
  name: string;
  args: unknown;
  result: string;
  effect?: Partial<Record<keyof WorldState, [unknown, unknown]>>;
  status?: "changed" | "noop" | "failed";
}

const STATE_KEYS: (keyof WorldState)[] = [
  "power",
  "brightness",
  "audio",
  "timer_sec",
  "timer_label",
];

const done = (changed: boolean, spoken: string): Settled => ({ kind: "done", changed, spoken });

const numberOrNull = (v: unknown) => (typeof v === "number" ? v : null);
const stringOrAbsent = (v: unknown) => (typeof v === "string" ? v : undefined);
const numberOrAbsent = (v: unknown) => (typeof v === "number" ? v : undefined);

function renamed(r: Record<string, unknown>, from: string, to: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k === from ? to : k, v]));
}

export function fixtureReceipt(name: string, fixture: unknown): Settled {
  const r = typeof fixture === "object" && fixture !== null ? (fixture as Record<string, unknown>) : {};
  if (typeof r.error === "string") {
    if (typeof r.ask === "string") return { kind: "ask", question: r.ask };
    return { kind: "failed", reason: r.error };
  }
  const malformed: Settled = { kind: "failed", reason: `malformed fixture for ${name}` };
  switch (name) {
    case "get_current_time":
      return typeof r.datetime === "string"
        ? { kind: "read", of: "time", data: { ...r, datetime: r.datetime } }
        : malformed;
    case "get_environment": {
      const e = renamed(r, "illuminance", "light");
      if (typeof e.temperature !== "number") return malformed;
      return {
        kind: "read",
        of: "environment",
        data: {
          ...e,
          temperature: e.temperature,
          humidity: numberOrNull(e.humidity),
          pressure: numberOrNull(e.pressure),
          light: numberOrNull(e.light),
        },
      };
    }
    case "get_weather":
      return {
        kind: "read",
        of: "weather",
        data: {
          ...r,
          location: stringOrAbsent(r.location) ?? HOME,
          today: stringOrAbsent(r.today),
          tomorrow: stringOrAbsent(r.tomorrow),
          weatherDescription: stringOrAbsent(r.weatherDescription),
          temperature: numberOrAbsent(r.temperature),
        },
      };
    default:
      return typeof r.result === "string" ? done(false, r.result) : malformed;
  }
}

export function createWorld(
  tools: readonly ToolSpec[],
  initial: Partial<WorldState>,
  overrides: Record<string, unknown> = {},
) {
  const state: WorldState = { ...DEFAULT_WORLD, ...initial };
  const explicitResume = tools.some((t) => t.name === "resume_audio");
  const executed: Executed[] = [];

  function act(c: Command): Settled {
    if (c.kind in overrides) return fixtureReceipt(c.kind, overrides[c.kind]);
    switch (c.kind) {
      case "get_current_time":
      case "get_environment":
      case "get_weather":
        return READS[c.kind];
      case "stop_audio":
        if (state.audio === "idle") return done(false, "現在、何も再生していません。");
        state.audio = "idle";
        return done(true, "再生を停止しました。");
      case "pause_audio":
        if (state.audio === "playing") {
          state.audio = "paused";
          return done(
            true,
            explicitResume ? "一時停止しました。" : "一時停止しました。「再開して」で続きを再生します。",
          );
        }
        if (state.audio === "paused") {
          if (explicitResume) return done(false, "すでに一時停止しています。");
          state.audio = "playing";
          return done(true, "再生を再開します。");
        }
        return done(false, "現在、何も再生していません。");
      case "resume_audio":
        if (state.audio === "paused") {
          state.audio = "playing";
          return done(true, "再生を再開しました。");
        }
        if (state.audio === "playing") return done(false, "すでに再生しています。");
        return done(false, "再開できる音がありません。");
      case "set_timer": {
        const replaced = state.timer_sec !== null;
        state.timer_sec = c.seconds;
        state.timer_label = c.label ?? "タイマー";
        return done(true, timerMessage(c.seconds, c.label, replaced));
      }
      case "cancel_timer":
        if (state.timer_sec === null) return done(false, "セットされているタイマーはありません。");
        state.timer_sec = null;
        state.timer_label = null;
        return done(true, "タイマーをキャンセルしました。");
    }
  }

  function applyLegacy(name: string, a: Record<string, unknown>): Receipt {
    switch (name) {
      case "get_current_time":
        return act({ kind: "get_current_time" });
      case "get_environment":
        return act({ kind: "get_environment", fields: "default" });
      case "stop_audio":
        return act({ kind: "stop_audio" });
      case "pause_audio":
        return act({ kind: "pause_audio" });
      case "resume_audio":
        return act({ kind: "resume_audio" });
      case "cancel_timer":
        return act({ kind: "cancel_timer" });
      case "get_weather":
        return act({ kind: "get_weather", place: null });
      case "set_display": {
        if (a.power === undefined && a.brightness === undefined && a.brightness_change === undefined) {
          return { kind: "invalid", hint: "power か brightness か brightness_change を指定してください。" };
        }
        if (a.power === undefined && !state.power) return done(false, DISPLAY_OFF_MESSAGE);
        if (a.brightness_change !== undefined) {
          const change = a.brightness_change as "up" | "down";
          const next = targetBrightness(state.brightness, a.brightness as number | undefined, change)!;
          if (next === state.brightness && a.power === undefined) {
            return done(false, brightnessLimitMessage(change));
          }
          a = { ...a, brightness: next };
        }
        if (a.power !== undefined) state.power = a.power as boolean;
        if (a.brightness !== undefined && a.power !== false) {
          state.brightness = a.brightness as number;
        }
        return done(true, displayMessage(a.power as boolean | undefined, a.brightness as number | undefined));
      }
      case "set_display_power":
        state.power = a.on as boolean;
        return done(true, displayMessage(a.on as boolean));
      case "set_display_brightness":
        state.brightness = a.value as number;
        return done(true, displayMessage(undefined, a.value as number));
      case "set_timer": {
        const sec = a.duration !== undefined ? parseDuration(a.duration as string) : (a.duration_sec as number);
        if (sec === null) {
          return {
            kind: "invalid",
            hint: `「${a.duration}」を時間として解釈できませんでした。何分か聞き返してください。`,
          };
        }
        if (a.duration === undefined && state.timer_sec !== null) {
          return done(false, "すでにタイマーがセットされています。先にキャンセルしてください。");
        }
        return act({ kind: "set_timer", seconds: sec, label: (a.label as string | undefined) ?? null });
      }
      default:
        return { kind: "failed", reason: `Unknown tool: ${name}` };
    }
  }

  function record<R extends Receipt>(name: string, args: unknown, run: () => R): R {
    const before = { ...state };
    const receipt = run();
    const effect: Executed["effect"] = {};
    for (const k of STATE_KEYS) {
      if (before[k] !== state[k]) effect[k] = [before[k], state[k]];
    }
    const failed = receipt.kind !== "done" && receipt.kind !== "read";
    const status = failed ? "failed" : Object.keys(effect).length ? "changed" : "noop";
    executed.push({ name, args, result: JSON.stringify(receiptValue(receipt)), effect, status });
    return receipt;
  }

  async function replay(name: string, raw: unknown): Promise<Receipt> {
    return record(name, raw, (): Receipt => {
      const def = tools.find((t) => t.name === name);
      if (!def) return { kind: "failed", reason: `Unknown tool: ${name}` };
      const v = validateArgs(def, raw);
      if (!v.ok) return { kind: "invalid", hint: v.error };
      return name in overrides ? fixtureReceipt(name, overrides[name]) : applyLegacy(name, v.args);
    });
  }

  function capabilitiesOf(mode: Mode): Capabilities {
    return capabilities(mode, async ({ command }) => record(command.kind, argsOf(command), () => act(command)));
  }

  return { state, executed, capabilities: capabilitiesOf, replay };
}
