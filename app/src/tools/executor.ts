/**
 * ツールの実行部（唯一の入口は executeTool）。機器・外部 API を読み込むのはこのモジュールだけで、
 * 本番の API（routes/api.ts）だけがこれを chat() に渡す。Shadow や評価は偽の家を渡すので、
 * ここに届かない（scripts/shadow/shadow_test.ts で import をたどって確かめる）
 */
import {
  forecastSummary,
  getForecast,
  getWeather,
  resolvePlace,
} from "../services/weather.ts";
import { getSensorData } from "../services/sensors.ts";
import * as audioPlayer from "../services/audio-player.ts";
import { cancelTimer, setTimer } from "../services/timer.ts";
import { parseDuration } from "./duration.ts";
import {
  type ToolDefinition,
  timerMessage,
  toolDefinitions,
  validateArgs,
  type Args,
} from "./definitions.ts";
import type { EnvironmentReading, Receipt } from "./receipt.ts";

export async function executeTool(
  name: string,
  rawArgs: unknown,
): Promise<Receipt> {
  const def = toolDefinitions.find((t) => t.name === name);
  if (!def) return { kind: "unknown", tool: name };
  const v = validateArgs(def, rawArgs);
  if (!v.ok) return { kind: "invalid", hint: v.error };
  return runTool(name, v.args);
}

const done = (changed: boolean, spoken: string): Receipt => ({
  kind: "done",
  changed,
  spoken,
});

async function runTool(name: string, args: Args): Promise<Receipt> {
  switch (name) {
    case "get_weather": {
      const resolved = await resolvePlace(
        args.location_name as string | undefined,
      );
      if (!resolved.ok) return { kind: "ask", question: resolved.ask };
      const now = await getWeather(resolved.place);
      const days = await getForecast(resolved.place).catch(() => []);
      return {
        kind: "read",
        tool: "get_weather",
        data: {
          ...now,
          ...(days[0] && { today: forecastSummary(days[0]) }),
          ...(days[1] && { tomorrow: forecastSummary(days[1]) }),
        },
      };
    }
    case "get_current_time": {
      const now = new Date();
      const formatted = now.toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "long",
        hour: "2-digit",
        minute: "2-digit",
      });
      return {
        kind: "read",
        tool: "get_current_time",
        data: { datetime: formatted },
      };
    }
    case "get_environment": {
      const env = getSensorData();
      if (env.temperature === null) {
        return {
          kind: "failed",
          reason: "環境センサーのデータが取得できませんでした。",
        };
      }
      const data: EnvironmentReading = {
        temperature: env.temperature,
        humidity: env.humidity,
        pressure: env.pressure,
        light: env.light,
        timestamp: env.timestamp,
        ...(env.co2 !== null && { co2_ppm: env.co2 }),
      };
      return { kind: "read", tool: "get_environment", data };
    }
    case "stop_audio": {
      if (audioPlayer.getPlaybackState() === "idle") {
        return done(false, "現在、何も再生していません。");
      }
      await audioPlayer.stop();
      return done(true, "再生を停止しました。");
    }
    case "pause_audio": {
      const state = audioPlayer.getPlaybackState();
      if (state === "playing") {
        await audioPlayer.pause();
        return done(true, "一時停止しました。");
      }
      if (state === "paused") {
        return done(false, "すでに一時停止しています。");
      }
      return done(false, "現在、何も再生していません。");
    }
    case "resume_audio": {
      const state = audioPlayer.getPlaybackState();
      if (state === "paused") {
        await audioPlayer.resume();
        return done(true, "再生を再開しました。");
      }
      if (state === "playing") {
        return done(false, "すでに再生しています。");
      }
      return done(false, "再開できる音がありません。");
    }
    case "set_timer": {
      const durationSec = parseDuration(args.duration as string);
      if (durationSec === null) {
        return {
          kind: "invalid",
          hint: `「${args.duration}」を時間として解釈できませんでした。何分か聞き返してください。`,
        };
      }
      const label = args.label as string | undefined;
      const { replaced } = setTimer(durationSec, label ?? "タイマー");
      return done(true, timerMessage(durationSec, label, replaced));
    }
    case "cancel_timer": {
      const result = cancelTimer();
      if (!result.ok) return done(false, result.reason);
      return done(true, "タイマーをキャンセルしました。");
    }
    default:
      return { kind: "unknown", tool: name };
  }
}

export function executorFor(
  tools: ToolDefinition[],
): (name: string, rawArgs: unknown) => Promise<Receipt> {
  const allowed = new Set(tools.map((t) => t.name));
  return async (name, rawArgs) =>
    allowed.has(name)
      ? executeTool(name, rawArgs)
      : { kind: "unknown", tool: name };
}
