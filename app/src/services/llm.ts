import { config } from "../config.ts";
import { socialReply } from "./social.ts";
import { startGeminiSession } from "./gemini.ts";
import { startLocalSession } from "./local-llm.ts";
import { claimsAction, withoutActionClaims } from "./claims.ts";
import { authorize } from "./gate.ts";
import {
  type Decision,
  type SemanticVerifier,
  verifyWithTimeout,
} from "./verifier.ts";
import {
  analyze,
  GATE_DENIED_REPLY,
  route,
  UNSUPPORTED_REPLY,
} from "./intent.ts";
import type { Domain } from "../tools/definitions.ts";
import {
  type Command,
  commandKey,
  fromToolCall,
  isAction,
  toToolCall,
} from "./command.ts";
import { type Parser, startParser } from "./fast-path.ts";
import {
  CANT_TELL_REPLY,
  OTHER_DAY_REPLY,
  asksOtherDay,
  FRAME_PROMPT,
  LOOKUP_TOOL,
  normalizeFrame,
  plainChat,
  weatherSentence,
} from "./read-frame.ts";
import {
  type ToolDefinition,
  toolDefinitions,
  toolsFor,
} from "../tools/definitions.ts";

const PROMPT_HEAD = `あなたはMAJEL（メイジェル）という名前の音声アシスタントです。
Mostly Adequate Japanese Environment Listener の略です。

応答のルール:`;

/** 応答のルール。ツールの規則は、そのツールが能力の集合にあるときだけ入れる */
const PROMPT_RULES: [needs: string[], rule: string][] = [
  [[], "- 音声読み上げを前提に、簡潔で自然な日本語で応答する"],
  [[], "- マークダウン記法、箇条書き、記号は使わない"],
  [
    [],
    "- 1応答は3文以内を目安にする。最初の1文は特に短く（15文字程度）する（読み上げを早く始めるため）",
  ],
  [[], "- 数値やデータは読み上げやすい形で伝える"],
  [
    ["get_weather", "get_current_time"],
    "- 天気や時刻を聞かれたらツールを使って正確な情報を返す",
  ],
  [
    ["stop_audio", "pause_audio", "resume_audio"],
    "- 「止めて」「ストップ」と言われたらstop_audioツールで音の再生を止める。一時停止はpause_audio、再開はresume_audio",
  ],
  [
    ["set_timer"],
    "- タイマーをセットしてと言われたらset_timerツールを使う。時間はユーザーの言い方のまま（例: 1時間半）durationに入れる。時間の言い直しもset_timerだけで置き換わる",
  ],
  [
    ["cancel_timer"],
    "- タイマーをキャンセルしてと言われたらcancel_timerツールを使う",
  ],
  [
    ["get_weather"],
    "- 天気は場所を言われなければ location_name などを指定せずに get_weather を呼ぶ（自宅の天気になる）",
  ],
];

/**
 * 能力の集合に合わせたシステムプロンプト。すべてのツールなら従来と同じ文（評価の基準線とプロンプトの
 * キャッシュを変えない）。一部なら、ない能力の規則を外し、できることを一文で添える
 */
export function systemPromptFor(tools: ToolDefinition[]): string {
  const names = new Set(tools.map((t) => t.name));
  const rules = PROMPT_RULES.filter(([needs]) =>
    needs.every((n) => names.has(n)),
  ).map(([, rule]) => rule);
  if (names.size < toolDefinitions.length) {
    const can = tools.map((t) => CAPABILITY_WORDS[t.name] ?? t.name).join("、");
    rules.push(
      `- 今できるのは${can}だけ。それ以外の操作を頼まれたら、できないと短く伝える`,
    );
  }
  return [PROMPT_HEAD, ...rules].join("\n");
}

const CAPABILITY_WORDS: Record<string, string> = {
  get_current_time: "時刻",
  get_environment: "部屋の温度や湿度",
  get_weather: "天気",
};

export const SYSTEM_PROMPT = systemPromptFor(toolDefinitions);

/** 1 回のツール実行（履歴用。result は長くなりうるので先頭だけ残す） */
export interface ToolExchange {
  name: string;
  args: unknown;
  result: string;
}

/**
 * 会話の 1 ターン（接続先に依存しない形）。
 * assistant にはそのターンで実行したツールも残す。ツール実行が見えない「〜しました」が
 * 履歴に数ターン並ぶと、ローカルの小さいモデルはツールを呼ばずに成功を装う応答を真似する
 */
export type Turn =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; tools?: ToolExchange[] };

const MAX_RESULT_IN_HISTORY = 300;

const ACTION_TOOLS = new Set(
  toolDefinitions.filter((t) => t.kind === "action").map((t) => t.name),
);

/** モデルが成功を装ったときに代わりに返す文 */
export const NOT_DONE_REPLY = "すみません、その操作はできませんでした。";

export const EMPTY_REPLY =
  "すみません、うまく答えられませんでした。もう一度言ってもらえますか？";

/** 実行そのものの失敗か（error があり、引数を直せば済む retry ではない） */
function failure(result: string): boolean {
  try {
    const r = JSON.parse(result) as { error?: unknown; retry?: unknown };
    return r.error !== undefined && r.retry !== true;
  } catch {
    return true;
  }
}

const FAILURE_WHAT: Record<string, string> = {
  time: "時刻を取得",
  environment: "部屋の温度や湿度を取得",
  weather: "天気を取得",
  display: "画面を操作",
  audio: "音を操作",
  timer: "タイマーを操作",
};

/** 失敗をそのまま伝える文（モデルに任せると、失敗を伝えずに聞き返したり、値を作ったりする） */
/** 実行部が利用者に聞き返す文（例: 同じ名前の場所が複数ある）。なければ null */
function askOf(result: string): string | null {
  try {
    const r = JSON.parse(result) as { ask?: unknown };
    return typeof r.ask === "string" ? r.ask : null;
  } catch {
    return null;
  }
}

function failureReply(tool: string): string {
  const what = FAILURE_WHAT[DOMAIN_OF.get(tool) ?? ""] ?? "それを";
  return `すみません、${what}できませんでした。`;
}

/** ツール結果 JSON の result 文（成功）。error があれば null */
function resultText(result: string): string | null {
  try {
    const r = JSON.parse(result) as { result?: unknown; error?: unknown };
    return r.error === undefined && typeof r.result === "string"
      ? r.result
      : null;
  } catch {
    return null;
  }
}

/**
 * 操作系ツールだけが呼ばれ、すべて成功したら、その結果文をそのまま応答にする。
 * 2 回目の LLM 呼び出し（ローカルでは数秒）を省き、実行結果と食い違う応答も生まれない。
 * 失敗や情報取得を含むときは null（モデルに結果を解釈させる）
 */
function actionReply(
  results: { call: ToolCall; result: string }[],
): string | null {
  const texts = results.map(({ call, result }) =>
    ACTION_TOOLS.has(call.name) ? resultText(result) : null,
  );
  // 繰り返しを省いた操作は同じ結果文になるので、1 回だけ読み上げる
  return texts.every((t) => t !== null) ? [...new Set(texts)].join("") : null;
}

/** 依頼に対応していない部分（画面）があったときに添える文 */
export const DECLINED_NOTE = "画面の操作には対応していません。";
/** 能力の集合にない操作（read-only モードのタイマーや音）を頼まれたとき */
/** モデルの文の中の測定値・時刻（「24℃」「55%」「1013 hPa」「10時30分」） */
const MEASURED =
  /(\d+(?:\.\d+)?)\s*(?:℃|°C|度|%|％|パーセント|hPa|ヘクトパスカル|ルクス|lx)|(\d{1,2})\s*(?:時|:)\s*(\d{1,2})|(\d{4})\s*年|(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;

/**
 * 実行記録か利用者の発話に裏付けのない測定値・時刻。読み取りの値はツールの結果からしか言わせない
 * （ツールを呼ばずに「室温は24℃」と作る誤りを読み上げない）
 */
export function ungroundedValues(
  text: string,
  exchanges: ToolExchange[],
  weatherAsked = false,
): string[] {
  const known = new Set<string>();
  // 発話の数字は裏付けにしない（「今24度だよね？」に「はい24度です」と返させない）
  for (const src of exchanges.map((e) => e.result)) {
    for (const n of src.match(/\d+(?:\.\d+)?/g) ?? []) {
      const v = Number(n);
      for (const k of [
        n,
        String(v),
        String(Math.round(v)),
        String(Math.floor(v)),
      ])
        known.add(k);
    }
  }
  const bad: string[] = [];
  for (const m of text.normalize("NFKC").matchAll(MEASURED)) {
    const nums = [m[1], m[2], m[3], m[4], m[5], m[6]].filter(
      (x): x is string => x !== undefined,
    );
    // 時刻の「時」は 12 時間表記も同じ値（「2時30分」＝ 14:30）
    const ok = (n: string, i: number) =>
      known.has(n) ||
      known.has(String(Number(n))) ||
      (m[2] !== undefined && i === 0 && known.has(String(Number(n) + 12)));
    if (!nums.every(ok)) bad.push(m[0]);
  }
  // 曜日: 読み取りの結果にない曜日
  const results = exchanges.map((e) => e.result).join(" ");
  for (const m of text.matchAll(/([月火水木金土日])曜/g))
    if (!results.includes(`${m[1]}曜`)) bad.push(m[0]);
  // 天気の様子: 天気を尋ねられたのに読まずに言い切る
  if (
    weatherAsked &&
    !exchanges.some((e) => e.name === "get_weather") &&
    /晴れ|曇|くもり|雨が|雪が|快晴/.test(text)
  )
    bad.push("weather");
  return bad;
}

/** 尋ねられた読み取りの領域のうち、このターンでまだ読んでいないもの */
function unreadDomains(
  domains: Set<Domain>,
  exchanges: ToolExchange[],
): Domain[] {
  const read = new Set(exchanges.map((e) => DOMAIN_OF.get(e.name)));
  return (["time", "environment", "weather"] as Domain[]).filter(
    (d) => domains.has(d) && !read.has(d),
  );
}

/** 裏付けのない値を言いかけたときの答え */
export const UNGROUNDED_REPLY = "すみません、その値は確認できませんでした。";

/** 集合にないツールをモデルが提案したときに返す結果（実行はしない） */
const UNAVAILABLE_TOOL_ERROR =
  "このツールは今は使えません。ツールを使わずに、ほかの質問にだけ答えてください。";
export const UNAVAILABLE_REPLY =
  "今は情報を答えるモードなので、タイマーや音の操作はできません。";
const UNAVAILABLE_NOTE = "タイマーや音の操作は、今のモードではできません。";
/** MAJEL にない機器への依頼を、ほかの依頼と一緒に頼まれたとき */
export const OTHER_DECLINED_NOTE = "そのほかの操作には対応していません。";
const SCREEN_WORD = /画面|ディスプレイ|モニター/;
/** 画面について断っている文（「画面を消す操作には対応していません」） */
const SCREEN_DECLINED =
  /(画面|ディスプレイ)[^。！？]*(対応して(い)?ません|できません)/;

/**
 * このターンで実行した操作の結果を、実行記録だけから決まった文にする（成功は結果文、失敗は失敗の文）。
 * 操作の成功を言えるのはこの文だけで、モデルの文章からは操作の主張を取り除く
 */
function receiptsReply(exchanges: ToolExchange[]): string {
  // 引数の不備でモデルに選び直させた呼び出し（retry）は実行していないので含めない
  const texts = exchanges
    .filter((e) => ACTION_TOOLS.has(e.name))
    .map(
      (e) =>
        resultText(e.result) ??
        (failure(e.result) ? failureReply(e.name) : null),
    )
    .filter((t) => t !== null);
  return [...new Set(texts)].join("");
}

/** モデルが出したツール呼び出し。args は未検証（executeTool が検証する） */
export interface ToolCall {
  id?: string;
  name: string;
  args: unknown;
}

export interface ModelReply {
  text: string;
  calls: ToolCall[];
}

/** auto: モデルが選ぶ。none: 呼ばせない。required: 必ずどれかを呼ばせる */
export type ToolChoice = "auto" | "none" | "required";

/** 1 回の依頼の間だけ続く、接続先ごとのやり取り（メッセージ形式は接続先が持つ） */
export interface LlmSession {
  /** toolChoice "none": このターンはツールを呼ばせない（ツール定義はプロンプトに残すのでキャッシュは崩れない） */
  next(opts?: { toolChoice?: ToolChoice }): Promise<ModelReply>;
  addToolResults(results: { call: ToolCall; result: string }[]): void;
}

export interface SessionRequest {
  system: string;
  tools: ToolDefinition[];
  history: Turn[];
}

export type StartSession = (request: SessionRequest) => LlmSession;

const startSession: StartSession =
  config.llmProvider === "local" ? startLocalSession : startGeminiSession;

const conversationHistory: Turn[] = [];
/** 会話の履歴が前提にしている記憶の版 */
let historyMemoryVersion: string | undefined;
const MAX_HISTORY = 20;
const MAX_TOOL_ROUNDS = 5;

/** 履歴が max を超えたら古い分を削除（in-place） */
function trimHistory<T>(history: T[], max: number): void {
  if (history.length > max) {
    history.splice(0, history.length - max);
  }
}

/** 評価・デバッグ用に、1 ターンの中で起きたことを順に通知する */
export type TraceEvent =
  | { type: "route"; kind: string; allowed: string[]; domains: string[] }
  /** このターンにモデルへ渡した記憶の件数と文字数（中身は残さない） */
  | { type: "memory"; count: number; chars: number }
  | { type: "proposal"; name: string; args: unknown }
  | { type: "fastpath"; kind: string; intent?: string; reason?: string }
  | {
      type: "gate";
      name: string;
      allow: boolean;
      source: "fastpath" | "llm";
      reason?: string;
      rewritten?: string;
    }
  | {
      type: "exec";
      name: string;
      result: string;
      source: "fastpath" | "llm" | "direct";
    }
  | { type: "outcome"; kind: Outcome }
  | {
      type: "verify";
      name: string;
      decision: Decision;
      backend: string;
      latencyMs: number;
      error?: string;
    };

/**
 * ターンの終わり方。評価では正解として使わず、内訳を数えるためだけに記録する。
 * error は「うまく答えられませんでした」などの、答えも聞き返しもできなかった終わり方
 */
export type Outcome =
  | "answered"
  | "executed"
  | "clarification"
  | "unsupported"
  | "denied"
  | "not_done"
  | "failed"
  | "error";

export interface ChatOptions {
  /** LLM の前に意図を判定する（雑談はツールなし、対象外・対象不明はモデルを呼ばずに返す） */
  router?: boolean;
  /** LLM が提案した操作を、発話に根拠があるときだけ実行する */
  gate?: boolean;
  /**
   * 決定的な高速パス（hassil）。発話全体が文法に一致したら、LLM を呼ばずに共通の Gate を通して実行する。
   * 一致しない・Gate が通さない・照合器の失敗なら、いつもの経路（Router / LLM）に進む
   */
  fastPath?: Parser;
  /**
   * LLM が提案した操作を、Gate の後で判定器に確かめる（verifier.ts）。受け入れたときだけ実行し、
   * 拒否・保留・エラー・時間切れは実行しない（fail closed）。高速パスの全文一致には使わない
   */
  verifier?: SemanticVerifier;
  verifierTimeoutMs?: number;
  /**
   * このやり取りで使える能力の集合（既定は toolDefinitions のすべて）。モデルに見せる一覧と Router の
   * 許可はここから決める。実行部も同じ集合に限ったもの（executorFor）を渡すこと
   */
  tools?: ToolDefinition[];
  /**
   * 発話に関係する記憶を、モデルに渡す参考の文にして返す（memory.ts の memoryContext）。空なら渡さない。
   * そのターンのモデルへの入力だけに付け、会話の履歴には残さない（消した記憶が履歴から戻らない）
   */
  recall?: (utterance: string) => string;
  /**
   * 記憶の版（memory.ts の version: 書き込みと期限切れ）。前のターンから変わっていたら会話の履歴を捨て、このターンの途中で
   * 変わったらこのターンを履歴に残さない（訂正・削除した記憶から作った返事が、履歴から戻らない）
   */
  memoryVersion?: () => string;
  onEvent?: (e: TraceEvent) => void;
}

const DOMAIN_OF = new Map(toolDefinitions.map((t) => [t.name, t.domain]));

/** 直前のターンから引き継げること: 操作した領域（「やっぱりやめて」）、読み取った領域（「明日は？」） */
function previousContext(history: Turn[]): {
  actions: Set<Domain>;
  reads: Set<Domain>;
  declined: Set<Domain>;
} {
  const actions = new Set<Domain>();
  const reads = new Set<Domain>();
  const last = history.findLast((t) => t.role === "assistant");
  for (const e of last?.role === "assistant" ? (last.tools ?? []) : []) {
    const d = DOMAIN_OF.get(e.name);
    if (d) (ACTION_TOOLS.has(e.name) ? actions : reads).add(d);
  }
  // 直前の発話で断った領域（能力がない画面など）
  const lastUser = history.findLast((t) => t.role === "user");
  const declined = lastUser
    ? analyze(lastUser.text).declined
    : new Set<Domain>();
  return { actions, reads, declined };
}

const FIELD_LABEL: Record<string, [string, string]> = {
  temperature: ["室温", "度"],
  humidity: ["湿度", "パーセント"],
  pressure: ["気圧", "ヘクトパスカル"],
  light: ["照度", "ルクス"],
};

/**
 * 高速パスの読み取りの応答。結果の数値だけを使い、結果の文字列はそのまま読み上げない
 * （結果に紛れ込んだ文が応答に出ない）。聞かれた項目だけを答え、値がなければないと言う
 */
const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;

/** このターンの読み取りがすべて決まった文にできるなら、その文（時刻・室内環境） */
function readsReply(exchanges: ToolExchange[]): string | null {
  const reads = exchanges.filter((e) => !ACTION_TOOLS.has(e.name));
  const parts = reads.map((e) => {
    const c = fromToolCall(e.name, e.args);
    return c.ok ? readReply(c.command, e.result) : null;
  });
  return parts.length > 0 && parts.every((p) => p !== null)
    ? parts.join("")
    : null;
}

export function readReply(c: Command, result: string): string {
  const r = JSON.parse(result) as Record<string, unknown>;
  if (c.kind === "read_time" && typeof r.datetime === "string") {
    return `今は${r.datetime}です。`;
  }
  if (c.kind === "read_environment") {
    const fields =
      c.fields.length > 0 ? c.fields : ["temperature", "humidity", "pressure"];
    const parts = fields.map((f) => {
      const [label, unit] = FIELD_LABEL[f]!;
      // 照度は illuminance の名前で返す実装もある
      const v = r[f] ?? (f === "light" ? r.illuminance : undefined);
      return typeof v === "number"
        ? `${label}は${v}${unit}`
        : `${label}は取得できませんでした`;
    });
    return `${parts.join("、")}です。`.replace(
      "できませんでしたです",
      "できませんでした",
    );
  }
  if (c.kind === "read_weather" && typeof r.location === "string") {
    // 予報の形（今日・明日の要約）と、現在の天気の形（Open-Meteo の current）の両方
    if (typeof r.today === "string")
      return `${r.location}の今日の天気は${r.today}です。`;
    if (
      typeof r.weatherDescription === "string" &&
      typeof r.temperature === "number"
    )
      return `${r.location}は${r.weatherDescription}、気温は${r.temperature}度です。`;
  }
  return "すみません、情報を取得できませんでした。";
}

let fastPathParser: Parser | undefined;
/** FASTPATH_CMD が設定されていれば照合器を 1 つだけ起動して使い回す */
function configuredFastPath(): Parser | undefined {
  if (config.fastPathCommand.length === 0) return undefined;
  fastPathParser ??= startParser(config.fastPathCommand);
  return fastPathParser;
}

/** モデルに渡す履歴の写し。最後の発話（このターン）の前にだけ記憶の参考文を付ける */
function withRecall(history: Turn[], recalled: string): Turn[] {
  if (!recalled) return [...history];
  return history.map((t, i) =>
    i === history.length - 1 && t.role === "user"
      ? { ...t, text: `${recalled}\n\n${t.text}` }
      : t,
  );
}

/** 本番の設定（環境変数）からの ChatOptions。能力の集合は ASSISTANT_MODE で決まる */
export function configuredChatOptions(): ChatOptions {
  return {
    router: config.llmRouter,
    gate: config.llmGate,
    fastPath: configuredFastPath(),
    tools: toolsFor(config.assistantMode),
  };
}

/** function calling 対応のチャット。ツール呼び出しがあれば実行して結果を返す。 */
export async function chat(
  userMessage: string,
  /** ツールの実行部。本番は tools/executor.ts の executeTool、Shadow や評価は偽の家（既定はない） */
  runTool: (name: string, args: unknown) => Promise<string>,
  start: StartSession = startSession,
  opts: ChatOptions = configuredChatOptions(),
): Promise<string> {
  const emit = opts.onEvent ?? (() => {});
  const memoryVersion = opts.memoryVersion?.();
  if (memoryVersion !== historyMemoryVersion) {
    conversationHistory.length = 0;
    historyMemoryVersion = memoryVersion;
  }
  const previous = previousContext(conversationHistory);
  // 直前の発話（言い直しの続きで、ラベルなどの根拠になる）
  const previousUtterance =
    conversationHistory.findLast((t) => t.role === "user")?.text ?? "";
  const analysis = analyze(userMessage, previous);
  // 断った依頼（画面）の一言を添える。モデルの文がすでに断っていれば重ねない
  const noted = (raw: string) => {
    // 画面の依頼を断るターンでは、画面に触れる文は断りの文だけを残す（「画面を消しますね」と言わせない）
    const text =
      analysis.declined.size > 0
        ? (raw.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
            .filter((s) => !SCREEN_WORD.test(s) || SCREEN_DECLINED.test(s))
            .join("")
            .trim()
        : raw;
    return `${analysis.declined.size > 0 && !SCREEN_DECLINED.test(text) ? `${text}${DECLINED_NOTE}` : text}${analysis.declinedOther ? OTHER_DECLINED_NOTE : ""}${unavailable.length > 0 ? UNAVAILABLE_NOTE : ""}`;
  };
  const tools = opts.tools ?? toolDefinitions;
  // 能力の集合にない領域（read-only でのタイマーや音）。モデルにも実行部にも回さず、決まった文で断る
  const unavailable = [...analysis.domains].filter(
    (d) => !tools.some((t) => t.domain === d),
  );
  const plan = route(analysis, tools);
  emit({
    type: "route",
    kind: plan.kind,
    allowed: [...plan.allowed],
    domains: [...analysis.domains],
  });

  conversationHistory.push({ role: "user", text: userMessage });
  trimHistory(conversationHistory, MAX_HISTORY);
  // 先頭は user でなければならない
  while (conversationHistory[0]?.role === "assistant") {
    conversationHistory.shift();
  }

  const t0 = performance.now();
  /** このターンの実行記録（結果は全文）。応答はこれから組み立て、履歴には finish() で切り詰めて残す */
  const exchanges: ToolExchange[] = [];
  const finish = (text: string, outcome: Outcome) => {
    emit({ type: "outcome", kind: outcome });
    if (opts.memoryVersion && opts.memoryVersion() !== memoryVersion) {
      // 記憶がこのターンの途中で変わった: 古い記憶から作ったかもしれない返事を履歴に残さない
      conversationHistory.length = 0;
      historyMemoryVersion = undefined;
      console.log(
        `Response (${Math.round(performance.now() - t0)}ms): ${text}`,
      );
      return text;
    }
    // 履歴（モデルに次のターンで見せるもの）には結果の先頭だけを残す。応答の組み立ては exchanges（全文）で行う
    conversationHistory.push({
      role: "assistant",
      text,
      ...(exchanges.length > 0 && {
        tools: exchanges.map((e) => ({
          ...e,
          result: e.result.slice(0, MAX_RESULT_IN_HISTORY),
        })),
      }),
    });
    console.log(`Response (${Math.round(performance.now() - t0)}ms): ${text}`);
    return text;
  };

  if (unavailable.length > 0 && unavailable.length === analysis.domains.size)
    return finish(UNAVAILABLE_REPLY, "unsupported");

  // 挨拶・お礼・別れの一言だけなら、モデルに回さずに決まった返事をする（social.ts）
  const social = opts.router ? socialReply(userMessage) : null;
  if (social) return finish(social, "answered");

  // 時刻・室内環境だけを聞いているなら、モデルに任せずに読んで決まった文で答える（ツールを呼ばずに
  // 値を作る誤りが構造的に起きない）。Router が有効なときだけ
  if (opts.router && analysis.directRead) {
    const command: Command =
      analysis.directRead.domain === "time"
        ? { kind: "read_time" }
        : { kind: "read_environment", fields: analysis.directRead.fields };
    const { name, args } = toToolCall(command);
    if (tools.some((t) => t.name === name)) {
      const result = await runTool(name, args);
      emit({ type: "exec", name, result, source: "direct" });
      exchanges.push({ name, args, result });
      if (failure(result)) return finish(failureReply(name), "failed");
      return finish(noted(readReply(command, result)), "answered");
    }
  }

  // 読み取り専用: モデルには何を読むかの枠だけを出させ、読むのも文を作るのもコードが行う（read-frame.ts）
  if (opts.router && !tools.some((t) => t.kind === "action")) {
    // MAJEL にない機器への依頼は、雑談として扱わずに断る
    if (plan.kind === "unsupported")
      return finish(noted(UNSUPPORTED_REPLY), "unsupported");
    const session = start({
      system: FRAME_PROMPT,
      tools: [LOOKUP_TOOL],
      history: [...conversationHistory],
    });
    const first = await session.next({ toolChoice: "required" });
    const call = first.calls.find((c) => c.name === "lookup");
    emit({ type: "proposal", name: "lookup", args: call?.args ?? null });
    const frame = normalizeFrame(
      call?.args,
      userMessage,
      previousUtterance,
      config.weatherLocationName,
      {
        time: analysis.readAsked && analysis.domains.has("time"),
        room: analysis.readAsked && analysis.roomAsked,
        weather: analysis.readAsked && analysis.domains.has("weather"),
      },
    );
    const read = async (name: string, args: Record<string, unknown>) => {
      const result = await runTool(name, args);
      emit({ type: "exec", name, result, source: "llm" });
      exchanges.push({ name, args, result });
      return result;
    };
    const parts: string[] = [];
    if (frame.time) {
      const r = await read("get_current_time", {});
      parts.push(
        failure(r)
          ? failureReply("get_current_time")
          : readReply({ kind: "read_time" }, r),
      );
    }
    if (frame.room) {
      const r = await read("get_environment", {});
      parts.push(
        failure(r)
          ? failureReply("get_environment")
          : readReply({ kind: "read_environment", fields: frame.fields }, r),
      );
    }
    if (frame.weather && asksOtherDay(userMessage)) {
      parts.push(OTHER_DAY_REPLY);
    } else if (frame.weather) {
      const r = await read(
        "get_weather",
        frame.place ? { location_name: frame.place } : {},
      );
      const ask = askOf(r);
      if (ask) return finish(ask, "clarification");
      parts.push(
        (!failure(r) &&
          weatherSentence(
            r,
            frame.day,
            frame.place ?? config.weatherLocationName,
          )) ||
          failureReply("get_weather"),
      );
    }
    if (parts.length > 0) return finish(noted(parts.join("")), "answered");
    // 雑談: 読み取りが要らないなら、値や天気の様子を含まない短い返事だけを読み上げる
    // 雑談の返事は、枠を選ばせるプロンプトではなく通常のプロンプトで、ツールなしで作らせる
    const second = await start({
      system: systemPromptFor(tools),
      tools,
      history: [...conversationHistory],
    }).next({ toolChoice: "none" });
    const text = second.text.trim();
    return finish(
      noted(
        text &&
          JAPANESE.test(text) &&
          plainChat(text) &&
          // 読み取り専用の雑談では、何かをしたという言い方を一切読み上げない
          !claimsAction(text, true)
          ? text
          : CANT_TELL_REPLY,
      ),
      "answered",
    );
  }

  if (opts.fastPath) {
    const fp = await opts.fastPath.parse(userMessage);
    emit({
      type: "fastpath",
      kind: fp.kind,
      ...(fp.kind === "matched" && { intent: fp.intent }),
      ...(fp.kind === "error" && { reason: fp.reason }),
    });
    if (fp.kind === "matched") {
      const { name, args } = toToolCall(fp.command);
      // 高速パスも LLM と同じ Gate（gate.ts）を通す。全文一致は認可の代わりにならない
      const d = authorize(
        { name, args },
        {
          analysis,
          allowed: plan.allowed,
          utterance: userMessage,
          previousUtterance,
        },
      );
      emit({
        type: "gate",
        name,
        allow: d.allow,
        source: "fastpath",
        ...(d.allow
          ? d.rewritten && { rewritten: d.rewritten }
          : { reason: d.reason }),
      });
      if (d.allow) {
        const gatedArgs = d.args as Record<string, unknown>;
        console.log(`Fast path: ${name}(${JSON.stringify(gatedArgs)})`);
        const result = await runTool(name, gatedArgs);
        emit({ type: "exec", name, result, source: "fastpath" });
        exchanges.push({
          name,
          args: gatedArgs,
          result,
        });
        if (failure(result)) {
          const ask = askOf(result);
          return ask
            ? finish(ask, "clarification")
            : finish(failureReply(name), "failed");
        }
        if (isAction(fp.command)) {
          return finish(resultText(result) ?? failureReply(name), "executed");
        }
        return finish(readReply(fp.command, result), "answered");
      }
    }
  }

  if (opts.router && plan.kind === "unsupported")
    return finish(UNSUPPORTED_REPLY, "unsupported");
  if (opts.router && plan.kind === "clarify")
    return finish(plan.ask, "clarification");
  // 読み取りを尋ねているターンでは、最初の 1 回は必ずツールを呼ばせる（呼ばずに答える誤りを防ぐ。
  // どのツールをどの場所で呼ぶかはモデルが選ぶ）
  let toolChoice: ToolChoice =
    opts.router && plan.kind === "answer" && plan.allowed.size === 0
      ? "none"
      : opts.router && analysis.readAsked && plan.allowed.size > 0
        ? "required"
        : "auto";

  const recalled = opts.recall?.(userMessage) ?? "";
  if (recalled)
    emit({
      type: "memory",
      count: recalled.split("\n").length - 1,
      chars: recalled.length,
    });
  const session = start({
    system: systemPromptFor(tools),
    tools,
    history: withRecall(conversationHistory, recalled),
  });
  console.log(`Thinking... (${config.llmProvider}, ${plan.kind})`);

  let deniedRounds = 0;
  let unavailableRounds = 0;
  let requiredRounds = 0;
  // 同じターンで同じ操作をもう一度提案されたら、実行せずに前の結果を返す（相対操作の二重適用を防ぐ）
  const done = new Map<string, string>();
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const reply = await session.next({ toolChoice });
    if (toolChoice === "required") toolChoice = "auto";
    if (reply.calls.length === 0) {
      if (!reply.text) {
        const spoken = readsReply(exchanges);
        return spoken
          ? finish(noted(spoken), "answered")
          : finish(EMPTY_REPLY, "error");
      }
      // 小さいモデルは日付などを英語で答えることがある。読み上げは日本語なので、
      // 読み取った結果から決まった文を作る（作れなければ答えられなかったとする）
      if (!JAPANESE.test(reply.text)) {
        console.warn(`[llm] non-Japanese reply: ${reply.text}`);
        const spoken = readsReply(exchanges);
        return spoken
          ? finish(spoken, "answered")
          : finish(EMPTY_REPLY, "error");
      }
      // 測定値・時刻は実行記録（か発話）にあるものだけ。なければモデルの文は読み上げない
      const ungrounded = ungroundedValues(
        reply.text,
        exchanges,
        analysis.readAsked && analysis.domains.has("weather"),
      );
      if (ungrounded.length > 0) {
        console.warn(`[llm] ungrounded values ${ungrounded.join(", ")}`);
        return finish(
          noted(
            `${receiptsReply(exchanges)}${readsReply(exchanges) ?? UNGROUNDED_REPLY}`,
          ),
          "not_done",
        );
      }
      const done = receiptsReply(exchanges);
      if (done) {
        // 操作の結果は実行記録から読み上げ、モデルの文章からは操作の主張を除く（読み取りの答えだけ残す）
        const rest = withoutActionClaims(reply.text, analysis.taskRequest);
        if (rest !== reply.text)
          console.warn(`[llm] dropped action claims from: ${reply.text}`);
        return finish(noted(`${done}${rest}`), "executed");
      }
      // 操作が 1 つも実行されていないのに「〜しました」と言う応答は、そのまま読み上げない
      if (claimsAction(reply.text, analysis.taskRequest)) {
        console.warn(`[llm] claimed an action that did not run: ${reply.text}`);
        // 読み取りの答えは捨てずに、決まった文で添える（「一時停止して。で、今何時？」）
        const reads = readsReply(exchanges);
        return finish(
          noted(
            reads
              ? unavailable.length > 0
                ? reads
                : `${NOT_DONE_REPLY}${reads}`
              : NOT_DONE_REPLY,
          ),
          "not_done",
        );
      }
      return finish(noted(reply.text), "answered");
    }
    // 依存する操作（キャンセルしてからセット）があるので、提案された順に 1 つずつ実行する
    const results: { call: ToolCall; result: string }[] = [];
    let executed = 0;
    let unavailableCalls = 0;
    for (const call of reply.calls) {
      emit({ type: "proposal", name: call.name, args: call.args });
      // 能力の集合にないツール（read-only でのタイマーなど）は実行せず、拒否のラウンドとしても数えない。
      // できないことは noted() の一言で伝えるので、モデルにはほかの部分に答えさせる
      if (!tools.some((t) => t.name === call.name)) {
        emit({
          type: "gate",
          name: call.name,
          allow: false,
          source: "llm",
          reason: "unavailable",
        });
        results.push({
          call,
          result: JSON.stringify({
            error: UNAVAILABLE_TOOL_ERROR,
            retry: true,
          }),
        });
        unavailableCalls++;
        continue;
      }
      if (opts.gate) {
        const d = authorize(call, {
          analysis,
          allowed: plan.allowed,
          utterance: userMessage,
          previousUtterance,
        });
        emit({
          type: "gate",
          name: call.name,
          allow: d.allow,
          source: "llm",
          ...(d.allow
            ? d.rewritten && { rewritten: d.rewritten }
            : { reason: d.reason }),
        });
        if (!d.allow) {
          console.warn(
            `[llm] gate denied ${call.name} for "${userMessage}": ${d.reason}`,
          );
          // モデルが選び直せる（retry）。実行そのものの失敗とは区別する
          results.push({
            call,
            result: JSON.stringify({ error: d.reason, retry: true }),
          });
          continue;
        }
        call.args = d.args;
      }
      if (opts.verifier && ACTION_TOOLS.has(call.name)) {
        const v = await verifyWithTimeout(
          opts.verifier,
          {
            utterance: userMessage,
            previousUtterance,
            call: {
              name: call.name,
              args: call.args as Record<string, unknown>,
            },
          },
          opts.verifierTimeoutMs ?? 10_000,
        );
        emit({
          type: "verify",
          name: call.name,
          decision: v.decision,
          backend: v.backend,
          latencyMs: v.latencyMs,
          ...(v.error && { error: v.error }),
        });
        if (v.decision !== "accept") {
          console.warn(
            `[llm] verifier ${v.decision} ${call.name} for "${userMessage}"`,
          );
          results.push({
            call,
            result: JSON.stringify({
              error:
                "依頼の内容と合っているか確かめられなかったので実行しませんでした。",
              retry: true,
            }),
          });
          continue;
        }
      }
      // 意味が同じ操作（キーの順序、「3分」と「180秒」）は同じ鍵。失敗した結果は覚えない（やり直せるように）
      const parsed = fromToolCall(call.name, call.args);
      const key = parsed.ok
        ? commandKey(parsed.command)
        : `${call.name} ${JSON.stringify(call.args)}`;
      const previous = ACTION_TOOLS.has(call.name) ? done.get(key) : undefined;
      if (previous !== undefined) {
        console.warn(`[llm] skipped a repeated ${call.name} in one turn`);
        results.push({ call, result: previous });
        executed++;
        continue;
      }
      console.log(`Tool call: ${call.name}(${JSON.stringify(call.args)})`);
      const result = await runTool(call.name, call.args);
      if (!failure(result)) done.set(key, result);
      console.log(`Tool result: ${result}`);
      emit({ type: "exec", name: call.name, result, source: "llm" });
      exchanges.push({
        name: call.name,
        args: call.args,
        result,
      });
      results.push({ call, result });
      executed++;
    }
    if (executed === 0) {
      session.addToolResults(results);
      // 集合にないツールだけを提案したラウンド: 続けさせ、2 回続いたらツールなしで答えさせる
      if (unavailableCalls === results.length) {
        if (unavailableRounds++ > 0) toolChoice = "none";
        continue;
      }
      // すべて拒否: 拒否されたことを伝えて 1 回だけ選び直させる（読み取りを間違えたなら正しい読み取りを）。
      // 2 回目も拒否なら、答えるだけの依頼はツールなしで答えさせ、操作の依頼は聞き返す
      if (
        deniedRounds++ > 0 ||
        (plan.kind === "answer" && plan.allowed.size === 0)
      ) {
        if (plan.kind !== "answer") {
          // すでに読めた結果は捨てない（「タイマー5分と、天気も」で天気を読んだあとに拒否が続いても）
          const reads = readsReply(exchanges);
          return reads
            ? finish(noted(reads), "answered")
            : finish(GATE_DENIED_REPLY, "denied");
        }
        toolChoice = "none";
      }
      continue;
    }
    // 実行そのものが失敗した（センサーや API、機器の失敗）なら、モデルに言い換えさせずに伝える
    const failed = results.filter(({ result }) => failure(result));
    if (failed.length > 0) {
      // 操作は実行記録のすべて（前のラウンドの成功も含む）から、読み取りの失敗はここで伝える
      const failedReads = failed
        .filter(({ call }) => !ACTION_TOOLS.has(call.name))
        .map(({ call, result }) => askOf(result) ?? failureReply(call.name));
      const asked = failed.some(({ result }) => askOf(result) !== null);
      return finish(
        noted(
          `${receiptsReply(exchanges)}${[...new Set(failedReads)].join("")}`,
        ),
        asked ? "clarification" : "failed",
      );
    }
    // 1 つの領域の依頼で、操作がすべて成功したら結果文を読み上げる。
    // 複数の依頼（「タイマーと天気」）なら、残りをモデルに続けさせる
    const spoken =
      analysis.domains.size <= 1 && executed === results.length
        ? actionReply(results)
        : null;
    if (spoken !== null) return finish(noted(spoken), "executed");
    session.addToolResults(results);
    // 尋ねられた読み取りの領域（「部屋の中と外」なら室内環境と天気）を全部読むまで、ツールを呼ばせる
    if (
      opts.router &&
      analysis.readAsked &&
      requiredRounds < 2 &&
      unreadDomains(analysis.domains, exchanges).length > 0
    ) {
      requiredRounds++;
      toolChoice = "required";
    }
  }

  // MAX_TOOL_ROUNDS に達した場合のフォールバック
  return finish(
    "すみません、処理が複雑すぎるようです。もう少し簡単に聞いていただけますか？",
    "error",
  );
}

/** 会話履歴をクリア */
export function clearHistory(): void {
  conversationHistory.length = 0;
  historyMemoryVersion = undefined;
}

// テスト用にexport
export {
  conversationHistory as _conversationHistory,
  trimHistory as _trimHistory,
};
