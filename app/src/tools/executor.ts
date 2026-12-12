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

/**
 * ツール呼び出しを検証・実行する。アシスタントのすべての経路（ローカル LLM、Gemini、高速パス）の実行の入口。
 * 実行できるのは toolDefinitions にある能力だけ（それ以外は既定で拒否。capability-policy.md）
 */
export async function executeTool(
  name: string,
  rawArgs: unknown,
): Promise<string> {
  const def = toolDefinitions.find((t) => t.name === name);
  if (!def) return JSON.stringify({ error: `Unknown tool: ${name}` });
  const v = validateArgs(def, rawArgs);
  // 引数の不備はモデルが直せる（retry）。それ以外の error は実行そのものの失敗
  if (!v.ok) return JSON.stringify({ error: v.error, retry: true });
  return runTool(name, v.args);
}

async function runTool(name: string, args: Args): Promise<string> {
  switch (name) {
    case "get_weather": {
      // 座標はモデルから受け取らない。場所の名前から決め、決まらなければ聞き返す
      const resolved = await resolvePlace(
        args.location_name as string | undefined,
      );
      if (!resolved.ok)
        return JSON.stringify({
          error: "place not resolved",
          ask: resolved.ask,
        });
      // 現在の天気に、今日と明日の予報の要約を添える（予報が取れなくても現在の天気は返す）
      const now = await getWeather(resolved.place);
      const days = await getForecast(resolved.place).catch(() => []);
      return JSON.stringify({
        ...now,
        ...(days[0] && { today: forecastSummary(days[0]) }),
        ...(days[1] && { tomorrow: forecastSummary(days[1]) }),
      });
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
      return JSON.stringify({ datetime: formatted });
    }
    case "get_environment": {
      const env = getSensorData();
      if (env.temperature === null) {
        return JSON.stringify({
          error: "環境センサーのデータが取得できませんでした。",
        });
      }
      const result: Record<string, unknown> = {
        temperature: env.temperature,
        humidity: env.humidity,
        pressure: env.pressure,
        light: env.light,
        timestamp: env.timestamp,
      };
      if (env.co2 !== null) result.co2_ppm = env.co2;
      return JSON.stringify(result);
    }
    case "stop_audio": {
      if (audioPlayer.getPlaybackState() === "idle") {
        return JSON.stringify({ result: "現在、何も再生していません。" });
      }
      await audioPlayer.stop();
      return JSON.stringify({ result: "再生を停止しました。" });
    }
    case "pause_audio": {
      const state = audioPlayer.getPlaybackState();
      if (state === "playing") {
        await audioPlayer.pause();
        return JSON.stringify({ result: "一時停止しました。" });
      }
      if (state === "paused") {
        return JSON.stringify({ result: "すでに一時停止しています。" });
      }
      return JSON.stringify({ result: "現在、何も再生していません。" });
    }
    case "resume_audio": {
      const state = audioPlayer.getPlaybackState();
      if (state === "paused") {
        await audioPlayer.resume();
        return JSON.stringify({ result: "再生を再開しました。" });
      }
      if (state === "playing") {
        return JSON.stringify({ result: "すでに再生しています。" });
      }
      return JSON.stringify({ result: "再開できる音がありません。" });
    }
    case "set_timer": {
      const durationSec = parseDuration(args.duration as string);
      if (durationSec === null) {
        return JSON.stringify({
          error: `「${args.duration}」を時間として解釈できませんでした。何分か聞き返してください。`,
          retry: true,
        });
      }
      const label = args.label as string | undefined;
      const { replaced } = setTimer(durationSec, label ?? "タイマー");
      return JSON.stringify({
        result: timerMessage(durationSec, label, replaced),
      });
    }
    case "cancel_timer": {
      const result = cancelTimer();
      if (!result.ok) {
        return JSON.stringify({ result: result.reason });
      }
      return JSON.stringify({ result: "タイマーをキャンセルしました。" });
    }
    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

/**
 * 能力の集合に限った実行部。集合にないツールは、名前が正しくても実行しない（モデルにも見せていない
 * はずのツールを、プロンプトの外から呼ばれても届かない）
 */
export function executorFor(
  tools: ToolDefinition[],
): (name: string, rawArgs: unknown) => Promise<string> {
  const allowed = new Set(tools.map((t) => t.name));
  return async (name, rawArgs) =>
    allowed.has(name)
      ? executeTool(name, rawArgs)
      : JSON.stringify({ error: `Unknown tool: ${name}` });
}
