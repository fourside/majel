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
      "天気を取得する。場所を指定しなければ自宅（川崎）の天気。ユーザーが別の場所を言ったときだけ、その場所の名前を指定する。",
    parameters: {
      type: "object",
      properties: {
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

export type Args = Record<string, unknown>;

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
 * 定義にない引数は拒否する（黙って捨てると、意図しない引数が混ざった提案を通してしまう）。
 * 失敗したら LLM に返すエラー文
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
  const unknown = Object.keys(input).filter(
    (k) => !(k in def.parameters.properties),
  );
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `${unknown.join(", ")} という引数はありません。`,
    };
  }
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

/**
 * モードごとの能力の集合。read-only は読み取りだけ: 時刻（副作用なし）、室内環境（センサーの最新値を読む
 * だけ）、天気（Open-Meteo に場所の名前と座標を送って読む。家の中の状態は変えない）
 */
export function toolsFor(mode: "full" | "read-only"): ToolDefinition[] {
  return mode === "full"
    ? toolDefinitions
    : toolDefinitions.filter((t) => t.kind === "read");
}
