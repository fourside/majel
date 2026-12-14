interface ParamSchema {
  readonly type: "string" | "number" | "boolean";
  readonly description: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly enum?: readonly string[];
}

export type Domain =
  | "time"
  | "environment"
  | "weather"
  | "display"
  | "audio"
  | "timer";

export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: {
    readonly type: "object";
    readonly properties: Readonly<Record<string, ParamSchema>>;
    readonly required: readonly string[];
  };
}

interface RegistryEntry extends ToolSpec {
  /**
   * read: 情報を取ってくる（結果の解釈をモデルに任せる）。
   * action: 家の状態を変える。成功時の結果文（result）はそのまま読み上げられる文にする
   */
  readonly kind: "read" | "action";
  /** 何についてのツールか（意図の判定と実行前の確認で、発話の内容と突き合わせる） */
  readonly domain: Domain;
}

export const toolDefinitions = [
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
] as const satisfies readonly RegistryEntry[];

export type ToolDefinition = (typeof toolDefinitions)[number];
export type ToolName = ToolDefinition["name"];
export type ReadName = Extract<ToolDefinition, { kind: "read" }>["name"];
export type ActionName = Extract<ToolDefinition, { kind: "action" }>["name"];
export type AudioActionName = Extract<
  ToolDefinition,
  { domain: "audio" }
>["name"];
export type ReadDomain = Extract<ToolDefinition, { kind: "read" }>["domain"];
export type Mode = "full" | "read-only";

export const TOOL = Object.fromEntries(
  toolDefinitions.map((t) => [t.name, t]),
) as { readonly [N in ToolName]: Extract<ToolDefinition, { name: N }> };

export function isActionName(name: ToolName): name is ActionName {
  return TOOL[name].kind === "action";
}

export type Args = Record<string, unknown>;

export function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (
    [h && `${h}時間`, m && `${m}分`, s && `${s}秒`].filter(Boolean).join("") ||
    "0秒"
  );
}

export function timerMessage(
  sec: number,
  label: string | null,
  replaced: boolean,
): string {
  const name =
    label && label !== "タイマー" ? `${label}のタイマー` : "タイマー";
  return `${name}を${formatDuration(sec)}に${replaced ? "変更" : "セット"}しました。`;
}

export function validateArgs(
  def: ToolSpec,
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
export function toolsFor(mode: Mode): readonly ToolDefinition[] {
  return mode === "full"
    ? toolDefinitions
    : toolDefinitions.filter((t) => t.kind === "read");
}
