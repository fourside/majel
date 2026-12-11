import { getWeather } from "../services/weather.ts";
import { getSensorData } from "../services/sensors.ts";
import { setBrightness, setPower } from "../services/display.ts";
import { suppressAutoBrightness } from "../services/auto-brightness.ts";
import * as audioPlayer from "../services/audio-player.ts";
import { cancelTimer, setTimer } from "../services/timer.ts";
import { parseDuration } from "./duration.ts";

/** ツール引数 1 つの JSON Schema（使う範囲だけ） */
interface ParamSchema {
  type: "string" | "number" | "boolean";
  description: string;
  minimum?: number;
  maximum?: number;
}

/** LLM の function calling 用ツール定義（parameters は JSON Schema） */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, ParamSchema>;
    required: string[];
  };
}

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "get_weather",
    description:
      "天気を取得する。場所を指定しなければ自宅（川崎）の天気。ユーザーが別の場所を言ったときだけ緯度・経度・場所名を指定する。",
    parameters: {
      type: "object",
      properties: {
        latitude: {
          type: "number",
          description: "緯度（例: 35.6895）",
        },
        longitude: {
          type: "number",
          description: "経度（例: 139.6917）",
        },
        location_name: {
          type: "string",
          description: "場所の名前（例: 東京）",
        },
      },
      required: [],
    },
  },
  {
    name: "get_current_time",
    description: "現在の日時を取得する。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_environment",
    description: "現在の室内環境データ（温度・湿度・気圧・照度）を取得する。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "set_display",
    description:
      "画面（ディスプレイ）の電源のオン・オフや明るさを変える。「画面消して」「画面つけて」「明るくして」など。音の再生には関係しない。",
    parameters: {
      type: "object",
      properties: {
        power: {
          type: "boolean",
          description: "trueで画面をつける、falseで画面を消す",
        },
        brightness: {
          type: "number",
          minimum: 0,
          maximum: 100,
          description: "明るさ（0〜100%）",
        },
      },
      required: [],
    },
  },
  {
    name: "stop_audio",
    description:
      "再生中の音（音楽・アラームなど）を止める。「止めて」「ストップ」など。画面には関係しない。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "pause_audio",
    description:
      "再生中のオーディオを一時停止する。既に一時停止中なら再開する。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "set_timer",
    description: "タイマーをセットする。時間が来たらアラーム音を鳴らす。",
    parameters: {
      type: "object",
      properties: {
        duration: {
          type: "string",
          description:
            "ユーザーが言った時間の表現をそのまま入れる（例: 3分、1時間半、90秒）。秒に換算しない",
        },
        label: {
          type: "string",
          description: "タイマーのラベル（例: パスタ、卵）",
        },
      },
      required: ["duration"],
    },
  },
  {
    name: "cancel_timer",
    description: "セット中のタイマーをキャンセルする。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
];

type Args = Record<string, unknown>;

/**
 * LLM が出した引数をスキーマで検証する（LLM の出力は外部入力として扱う）。
 * 定義にない引数は捨てる。失敗したら LLM に返すエラー文
 */
export function validateArgs(
  def: ToolDefinition,
  raw: unknown,
): { ok: true; args: Args } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "引数はJSONオブジェクトで指定してください。" };
  }
  const input = raw as Args;
  const args: Args = {};
  for (const [key, schema] of Object.entries(def.parameters.properties)) {
    const v = input[key];
    if (v === undefined || v === null) continue;
    const okType =
      schema.type === "number"
        ? typeof v === "number" && Number.isFinite(v)
        : typeof v === schema.type;
    if (!okType)
      return {
        ok: false,
        error: `${key} は ${schema.type} で指定してください。`,
      };
    if (
      typeof v === "number" &&
      ((schema.minimum !== undefined && v < schema.minimum) ||
        (schema.maximum !== undefined && v > schema.maximum))
    ) {
      return {
        ok: false,
        error: `${key} は ${schema.minimum}〜${schema.maximum} で指定してください。`,
      };
    }
    args[key] = v;
  }
  for (const key of def.parameters.required) {
    if (args[key] === undefined)
      return { ok: false, error: `${key} を指定してください。` };
  }
  return { ok: true, args };
}

/** ツール呼び出しを検証・実行して結果（JSON 文字列）を返す */
export async function executeTool(
  name: string,
  rawArgs: unknown,
): Promise<string> {
  const def = toolDefinitions.find((t) => t.name === name);
  if (!def) return JSON.stringify({ error: `Unknown tool: ${name}` });
  const v = validateArgs(def, rawArgs);
  if (!v.ok) return JSON.stringify({ error: v.error });
  return runTool(name, v.args);
}

async function runTool(name: string, args: Args): Promise<string> {
  switch (name) {
    case "get_weather": {
      const weather = await getWeather(
        args.latitude as number | undefined,
        args.longitude as number | undefined,
        args.location_name as string | undefined,
      );
      return JSON.stringify(weather);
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
    case "set_display": {
      const power = args.power as boolean | undefined;
      const brightness = args.brightness as number | undefined;
      if (power === undefined && brightness === undefined) {
        return JSON.stringify({
          error: "power か brightness を指定してください。",
        });
      }
      if (power !== undefined) await setPower(power);
      if (brightness !== undefined && power !== false) {
        suppressAutoBrightness();
        await setBrightness(brightness);
      }
      return JSON.stringify({ ok: true, power, brightness });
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
        return JSON.stringify({
          result: "一時停止しました。「再開して」で続きを再生します。",
        });
      }
      if (state === "paused") {
        await audioPlayer.resume();
        return JSON.stringify({ result: "再生を再開します。" });
      }
      return JSON.stringify({ result: "現在、何も再生していません。" });
    }
    case "set_timer": {
      const durationSec = parseDuration(args.duration as string);
      if (durationSec === null) {
        return JSON.stringify({
          error: `「${args.duration}」を時間として解釈できませんでした。何分か聞き返してください。`,
        });
      }
      const label = (args.label as string | undefined) ?? "タイマー";
      const result = setTimer(durationSec, label);
      if (!result.ok) {
        return JSON.stringify({ result: result.reason });
      }
      const h = Math.floor(durationSec / 3600);
      const min = Math.floor((durationSec % 3600) / 60);
      const sec = durationSec % 60;
      const timeStr =
        [h && `${h}時間`, min && `${min}分`, sec && `${sec}秒`]
          .filter(Boolean)
          .join("") || "0秒";
      return JSON.stringify({
        result: `${label}のタイマーを${timeStr}にセットしました。`,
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
