import { getWeather } from "../services/weather.ts";
import { getSensorData } from "../services/sensors.ts";
import {
  getBrightness,
  isDisplayOn,
  setBrightness,
  setPower,
} from "../services/display.ts";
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
  enum?: string[];
}

export type Domain =
  | "time"
  | "environment"
  | "weather"
  | "display"
  | "audio"
  | "timer";

/** LLM の function calling 用ツール定義（parameters は JSON Schema） */
export interface ToolDefinition {
  name: string;
  description: string;
  /**
   * read: 情報を取ってくる（結果の解釈をモデルに任せる）。
   * action: 家の状態を変える。成功時の結果文（result）はそのまま読み上げられる文にする
   */
  kind?: "read" | "action";
  /** 何についてのツールか（意図の判定と実行前の確認で、発話の内容と突き合わせる） */
  domain?: Domain;
  parameters: {
    type: "object";
    properties: Record<string, ParamSchema>;
    required: string[];
  };
}

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "get_weather",
    kind: "read",
    domain: "weather",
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
    kind: "read",
    domain: "time",
    description: "現在の日時を取得する。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_environment",
    kind: "read",
    domain: "environment",
    description: "現在の室内環境データ（温度・湿度・気圧・照度）を取得する。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "set_display",
    kind: "action",
    domain: "display",
    description:
      "画面（ディスプレイ）の電源のオン・オフや明るさを変える。「画面消して」「画面つけて」「明るくして」「暗くして」など。音の再生には関係しない。",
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
          description: "明るさ（0〜100%）。ユーザーが数値を言ったときだけ使う",
        },
        brightness_change: {
          type: "string",
          enum: ["up", "down"],
          description:
            "数値を言わずに「明るくして」「もっと明るく」なら up、「暗くして」「少し暗く」なら down",
        },
      },
      required: [],
    },
  },
  {
    name: "stop_audio",
    kind: "action",
    domain: "audio",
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
    kind: "action",
    domain: "audio",
    description:
      "再生中のオーディオを一時停止する。「一時停止」「ポーズ」など。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "resume_audio",
    kind: "action",
    domain: "audio",
    description: "一時停止中のオーディオを再開する。「再開して」「続き」など。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "set_timer",
    kind: "action",
    domain: "timer",
    description:
      "タイマーをセットする。時間が来たらアラーム音を鳴らす。セット中のタイマーがあれば新しい時間に置き換える（「やっぱり10分で」もこれだけを使い、先にキャンセルしない）。",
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
    kind: "action",
    domain: "timer",
    description:
      "セット中のタイマーを取り消す。新しい時間を言わずに「タイマー止めて」「もういらない」と言われたときだけ使う。",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
];

type Args = Record<string, unknown>;

/** 「明るくして」「暗くして」1 回分の変化量と、相対操作で行き着く範囲（%） */
export const BRIGHTNESS_STEP = 20;
export const BRIGHTNESS_MIN = 10;
export const BRIGHTNESS_MAX = 100;

/**
 * 相対的な明るさの変更先。逆向きには動かさない（down は current 以下、up は current 以上）。
 * 絶対値の指定では 10% 未満にもできるので、そこから「暗くして」なら今のまま（呼び出し側で何もしなかったと伝える）
 */
export function steppedBrightness(
  current: number,
  change: "up" | "down",
): number {
  if (change === "down") {
    return current <= BRIGHTNESS_MIN
      ? current
      : Math.max(BRIGHTNESS_MIN, current - BRIGHTNESS_STEP);
  }
  return current >= BRIGHTNESS_MAX
    ? current
    : Math.min(BRIGHTNESS_MAX, current + BRIGHTNESS_STEP);
}

/** 画面が消えているときに明るさだけを変えようとしたときの結果文（明るさを書くと画面がついてしまう） */
export const DISPLAY_OFF_MESSAGE =
  "画面が消えているので、明るさは変えていません。";

/**
 * 明るさの変更先。絶対値と相対の両方が来たら（「明るくして」に 100 と up など）、
 * 絶対値がその方向に動くときだけ絶対値を使い、そうでなければ 1 段だけ動かす
 */
export function targetBrightness(
  current: number,
  absolute: number | undefined,
  change: "up" | "down" | undefined,
): number | undefined {
  if (!change) return absolute;
  const agrees =
    absolute !== undefined &&
    (change === "up" ? absolute > current : absolute < current);
  return agrees ? absolute : steppedBrightness(current, change);
}

/** 範囲の端で変えられなかったときの結果文 */
export function brightnessLimitMessage(change: "up" | "down"): string {
  return change === "up"
    ? "明るさはすでに最大です。"
    : "明るさはすでに一番暗くしています。";
}

/** 秒 → 「1時間30分」 */
export function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (
    [h && `${h}時間`, m && `${m}分`, s && `${s}秒`].filter(Boolean).join("") ||
    "0秒"
  );
}

/** set_display の結果文 */
export function displayMessage(power?: boolean, brightness?: number): string {
  if (power === false) return "画面を消しました。";
  const level = brightness === undefined ? "" : `明るさを${brightness}%に`;
  if (power === true)
    return level ? `画面をつけて、${level}しました。` : "画面をつけました。";
  return `${level}しました。`;
}

/** タイマーの結果文。ラベルが既定のときは「タイマーのタイマー」にならないようにする */
export function timerMessage(
  sec: number,
  label: string | undefined,
  replaced: boolean,
): string {
  const name =
    label && label !== "タイマー" ? `${label}のタイマー` : "タイマー";
  return `${name}を${formatDuration(sec)}に${replaced ? "変更" : "セット"}しました。`;
}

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
    if (schema.enum && !schema.enum.includes(v as string)) {
      return {
        ok: false,
        error: `${key} は ${schema.enum.join(" か ")} で指定してください。`,
      };
    }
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
  // 引数の不備はモデルが直せる（retry）。それ以外の error は実行そのものの失敗
  if (!v.ok) return JSON.stringify({ error: v.error, retry: true });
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
      const change = args.brightness_change as "up" | "down" | undefined;
      let brightness = args.brightness as number | undefined;
      if (power === undefined && brightness === undefined && !change) {
        return JSON.stringify({
          error:
            "power か brightness か brightness_change を指定してください。",
          retry: true,
        });
      }
      // バックライトに明るさを書くと画面がつく。「暗くして」で画面がついてはいけない
      if (power === undefined && !isDisplayOn()) {
        return JSON.stringify({ ok: true, result: DISPLAY_OFF_MESSAGE });
      }
      if (change) {
        const current = await getBrightness();
        if (current === null) {
          return JSON.stringify({
            error: "現在の明るさを取得できませんでした。",
          });
        }
        const next = targetBrightness(current, brightness, change)!;
        if (next === current && power === undefined) {
          return JSON.stringify({
            ok: true,
            brightness: current,
            result: brightnessLimitMessage(change),
          });
        }
        brightness = next;
      }
      if (power !== undefined) await setPower(power);
      if (brightness !== undefined && power !== false) {
        suppressAutoBrightness();
        await setBrightness(brightness);
      }
      return JSON.stringify({
        ok: true,
        power,
        brightness,
        result: displayMessage(power, brightness),
      });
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
