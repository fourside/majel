import { config } from "../config.ts";
import { socialReply } from "./social.ts";
import { startGeminiSession } from "./gemini.ts";
import { startLocalSession } from "./local-llm.ts";
import { claimsAction, withoutActionClaims } from "./claims.ts";
import { admitWithoutGate, authorize, type Authorized } from "./gate.ts";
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
import {
  argsOf,
  asCommand,
  type Command,
  commandKey,
  type EnvFields,
  type EnvironmentField,
  isAction,
  parseCall,
  type ReadCommand,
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
  type Domain,
  isActionName,
  type Mode,
  TOOL,
  type ToolName,
  type ToolSpec,
  toolsFor,
} from "../tools/definitions.ts";
import type { Capabilities } from "../tools/capabilities.ts";
import {
  type Done,
  type Read,
  type Receipt,
  receiptValue,
  type Settled,
} from "../tools/receipt.ts";
import { type Attempt, type Disposition, toolOf } from "./disposition.ts";

const PROMPT_HEAD = `あなたはMAJEL（メイジェル）という名前の音声アシスタントです。
Mostly Adequate Japanese Environment Listener の略です。

応答のルール:`;

const PROMPT_RULES: [needs: ToolName[], rule: string][] = [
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

export function systemPromptFor(mode: Mode): string {
  const tools = toolsFor(mode);
  const names = new Set<ToolName>(tools.map((t) => t.name));
  const rules = PROMPT_RULES.filter(([needs]) =>
    needs.every((n) => names.has(n)),
  ).map(([, rule]) => rule);
  if (mode === "read-only") {
    const can = tools.map((t) => CAPABILITY_WORDS[t.name] ?? t.name).join("、");
    rules.push(
      `- 今できるのは${can}だけ。それ以外の操作を頼まれたら、できないと短く伝える`,
    );
  }
  return [PROMPT_HEAD, ...rules].join("\n");
}

const CAPABILITY_WORDS: Partial<Record<ToolName, string>> = {
  get_current_time: "時刻",
  get_environment: "部屋の温度や湿度",
  get_weather: "天気",
};

export const SYSTEM_PROMPT = systemPromptFor("full");

/**
 * 会話の 1 ターン（接続先に依存しない形）。
 * assistant にはそのターンで実行したツールも残す。ツール実行が見えない「〜しました」が
 * 履歴に数ターン並ぶと、ローカルの小さいモデルはツールを呼ばずに成功を装う応答を真似する
 */
export type Turn =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; tools?: Attempt[] };

export const NOT_DONE_REPLY = "すみません、その操作はできませんでした。";

export const EMPTY_REPLY =
  "すみません、うまく答えられませんでした。もう一度言ってもらえますか？";

function isFailure(receipt: Receipt): boolean {
  return receipt.kind === "ask" || receipt.kind === "failed";
}

function actionOutcome(receipts: Receipt[]): Outcome {
  return receipts.some((r) => r.kind === "done" && r.changed)
    ? "executed"
    : "unchanged";
}

const FAILURE_WHAT: Record<Domain, string> = {
  time: "時刻を取得",
  environment: "部屋の温度や湿度を取得",
  weather: "天気を取得",
  display: "画面を操作",
  audio: "音を操作",
  timer: "タイマーを操作",
};

function failureReply(tool: ToolName): string {
  return `すみません、${FAILURE_WHAT[TOOL[tool].domain]}できませんでした。`;
}

function spokenOnce(texts: string[]): string {
  return [...new Set(texts)].join("");
}

export const DECLINED_NOTE = "画面の操作には対応していません。";
const MEASURED =
  /(\d+(?:\.\d+)?)\s*(?:℃|°C|度|%|％|パーセント|hPa|ヘクトパスカル|ルクス|lx)|(\d{1,2})\s*(?:時|:)\s*(\d{1,2})|(\d{4})\s*年|(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;

export function ungroundedValues(
  text: string,
  attempts: Attempt[],
  weatherAsked = false,
): string[] {
  const contents = attempts
    .filter((a) => a.kind === "executed")
    .map((a) => JSON.stringify(receiptValue(a.receipt)));
  const known = new Set<string>();
  for (const src of contents) {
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
    const ok = (n: string, i: number) =>
      known.has(n) ||
      known.has(String(Number(n))) ||
      (m[2] !== undefined && i === 0 && known.has(String(Number(n) + 12)));
    if (!nums.every(ok)) bad.push(m[0]);
  }
  const results = contents.join(" ");
  for (const m of text.matchAll(/([月火水木金土日])曜/g))
    if (!results.includes(`${m[1]}曜`)) bad.push(m[0]);
  if (
    weatherAsked &&
    !readDomains(attempts).has("weather") &&
    /晴れ|曇|くもり|雨が|雪が|快晴/.test(text)
  )
    bad.push("weather");
  return bad;
}

function readDomains(attempts: Attempt[]): Set<Domain> {
  return new Set<Domain>(
    attempts.flatMap((a) =>
      a.kind === "executed" && a.receipt.kind === "read"
        ? [TOOL[a.command.kind].domain]
        : [],
    ),
  );
}

function unreadDomains(domains: Set<Domain>, attempts: Attempt[]): Domain[] {
  const read = readDomains(attempts);
  return (["time", "environment", "weather"] as Domain[]).filter(
    (d) => domains.has(d) && !read.has(d),
  );
}

export const UNGROUNDED_REPLY = "すみません、その値は確認できませんでした。";

export const UNAVAILABLE_REPLY =
  "今は情報を答えるモードなので、タイマーや音の操作はできません。";
const UNAVAILABLE_NOTE = "タイマーや音の操作は、今のモードではできません。";
export const OTHER_DECLINED_NOTE = "そのほかの操作には対応していません。";
const SCREEN_WORD = /画面|ディスプレイ|モニター/;
const SCREEN_DECLINED =
  /(画面|ディスプレイ)[^。！？]*(対応して(い)?ません|できません)/;

function receiptsReply(attempts: Attempt[]): string {
  return spokenOnce(
    attempts
      .filter((a) => isActionName(toolOf(a)))
      .flatMap((a) =>
        a.receipt.kind === "done"
          ? [a.receipt.spoken]
          : isFailure(a.receipt)
            ? [failureReply(toolOf(a))]
            : [],
      ),
  );
}

export interface ToolCall {
  id?: string;
  name: string;
  args: unknown;
}

export interface ModelReply {
  text: string;
  calls: ToolCall[];
}

export type ToolChoice = "auto" | "none" | "required";

export interface LlmSession {
  /** toolChoice "none": このターンはツールを呼ばせない（ツール定義はプロンプトに残すのでキャッシュは崩れない） */
  next(opts?: { toolChoice?: ToolChoice }): Promise<ModelReply>;
  addToolResults(dispositions: Disposition[]): void;
}

export interface SessionRequest {
  system: string;
  tools: readonly ToolSpec[];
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
      name: ToolName;
      receipt: Receipt;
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
  | "unchanged"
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

function previousContext(history: Turn[]): {
  actions: Set<Domain>;
  reads: Set<Domain>;
  declined: Set<Domain>;
} {
  const actions = new Set<Domain>();
  const reads = new Set<Domain>();
  const last = history.findLast((t) => t.role === "assistant");
  for (const a of last?.role === "assistant" ? (last.tools ?? []) : []) {
    const tool = toolOf(a);
    (isActionName(tool) ? actions : reads).add(TOOL[tool].domain);
  }
  const lastUser = history.findLast((t) => t.role === "user");
  const declined = lastUser
    ? analyze(lastUser.text).declined
    : new Set<Domain>();
  return { actions, reads, declined };
}

const FIELD_LABEL: Record<EnvironmentField, [string, string]> = {
  temperature: ["室温", "度"],
  humidity: ["湿度", "パーセント"],
  pressure: ["気圧", "ヘクトパスカル"],
  light: ["照度", "ルクス"],
};

const DEFAULT_FIELDS: EnvironmentField[] = [
  "temperature",
  "humidity",
  "pressure",
];

const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;

function readsReply(attempts: Attempt[]): string | null {
  const latest = new Map<ToolName, Read>();
  for (const a of attempts)
    if (a.kind === "executed" && a.receipt.kind === "read")
      latest.set(a.command.kind, a.receipt);
  const parts = [...latest.values()].map((r) => readReply(r));
  return parts.length > 0 ? parts.join("") : null;
}

const READ_FAILED_REPLY = "すみません、情報を取得できませんでした。";

function fieldsOf(c: Command): EnvFields {
  return c.kind === "get_environment" ? c.fields : "default";
}

function readOrFailure(
  receipt: Receipt,
  fields: EnvFields = "default",
): string {
  return receipt.kind === "read"
    ? readReply(receipt, fields)
    : READ_FAILED_REPLY;
}

export function readReply(read: Read, fields: EnvFields = "default"): string {
  switch (read.of) {
    case "time":
      return `今は${read.data.datetime}です。`;
    case "environment": {
      const parts = (fields === "default" ? DEFAULT_FIELDS : fields).map(
        (f) => {
          const [label, unit] = FIELD_LABEL[f];
          const v = read.data[f];
          return v !== null
            ? `${label}は${v}${unit}`
            : `${label}は取得できませんでした`;
        },
      );
      return `${parts.join("、")}です。`.replace(
        "できませんでしたです",
        "できませんでした",
      );
    }
    case "weather": {
      const { location, today, weatherDescription, temperature } = read.data;
      if (today !== undefined) return `${location}の今日の天気は${today}です。`;
      if (weatherDescription !== undefined && temperature !== undefined)
        return `${location}は${weatherDescription}、気温は${temperature}度です。`;
      return READ_FAILED_REPLY;
    }
  }
}

let fastPathParser: Parser | undefined;
function configuredFastPath(): Parser | undefined {
  if (config.fastPathCommand.length === 0) return undefined;
  fastPathParser ??= startParser(config.fastPathCommand);
  return fastPathParser;
}

function withRecall(history: Turn[], recalled: string): Turn[] {
  if (!recalled) return [...history];
  return history.map((t, i) =>
    i === history.length - 1 && t.role === "user"
      ? { ...t, text: `${recalled}\n\n${t.text}` }
      : t,
  );
}

export function configuredChatOptions(): ChatOptions {
  return {
    router: config.llmRouter,
    gate: config.llmGate,
    fastPath: configuredFastPath(),
  };
}

export async function chat(
  userMessage: string,
  capabilities: Capabilities,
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
  const tools = capabilities.tools;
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
  const rounds: Disposition[][] = [];
  const attempts = () =>
    rounds
      .flat()
      .filter(
        (d): d is Attempt => d.kind === "executed" || d.kind === "refused",
      );
  const execute = async (
    authorized: Authorized,
    source: "fastpath" | "llm" | "direct",
  ): Promise<Settled> => {
    const { command } = authorized;
    const receipt = await capabilities.run(authorized);
    emit({ type: "exec", name: command.kind, receipt, source });
    rounds.push([{ kind: "executed", command, receipt }]);
    return receipt;
  };
  const read = async (
    command: ReadCommand,
    source: "llm" | "direct",
  ): Promise<Settled | null> => {
    const authorized = admitWithoutGate(command, capabilities);
    return authorized ? execute(authorized, source) : null;
  };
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
    const tools = attempts();
    conversationHistory.push({
      role: "assistant",
      text,
      ...(tools.length > 0 && { tools }),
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
    const command: ReadCommand =
      analysis.directRead.domain === "time"
        ? { kind: "get_current_time" }
        : { kind: "get_environment", fields: analysis.directRead.fields };
    const receipt = await read(command, "direct");
    if (receipt) {
      if (isFailure(receipt))
        return finish(failureReply(command.kind), "failed");
      return finish(
        noted(readOrFailure(receipt, fieldsOf(command))),
        "answered",
      );
    }
  }

  // 読み取り専用: モデルには何を読むかの枠だけを出させ、読むのも文を作るのもコードが行う（read-frame.ts）
  if (opts.router && capabilities.mode === "read-only") {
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
    const parts: string[] = [];
    if (frame.time) {
      const r = await read({ kind: "get_current_time" }, "llm");
      parts.push(
        !r || isFailure(r)
          ? failureReply("get_current_time")
          : readOrFailure(r),
      );
    }
    if (frame.room) {
      const r = await read(
        { kind: "get_environment", fields: frame.fields },
        "llm",
      );
      parts.push(
        !r || isFailure(r)
          ? failureReply("get_environment")
          : readOrFailure(r, frame.fields),
      );
    }
    if (frame.weather && asksOtherDay(userMessage)) {
      parts.push(OTHER_DAY_REPLY);
    } else if (frame.weather) {
      const r = await read(
        { kind: "get_weather", place: frame.place ?? null },
        "llm",
      );
      if (r?.kind === "ask") return finish(r.question, "clarification");
      parts.push(
        r?.kind === "read" && r.of === "weather"
          ? weatherSentence(r.data, frame.day)
          : failureReply("get_weather"),
      );
    }
    if (parts.length > 0) return finish(noted(parts.join("")), "answered");
    // 雑談: 読み取りが要らないなら、値や天気の様子を含まない短い返事だけを読み上げる
    // 雑談の返事は、枠を選ばせるプロンプトではなく通常のプロンプトで、ツールなしで作らせる
    const second = await start({
      system: systemPromptFor(capabilities.mode),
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
      const name = fp.proposal.kind;
      const d = authorize(fp.proposal, {
        analysis,
        allowed: plan.allowed,
        utterance: userMessage,
        previousUtterance,
      });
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
        const { command } = d.authorized;
        console.log(`Fast path: ${name}(${JSON.stringify(argsOf(command))})`);
        const receipt = await execute(d.authorized, "fastpath");
        if (receipt.kind === "ask")
          return finish(receipt.question, "clarification");
        if (isAction(command))
          return receipt.kind === "done"
            ? finish(receipt.spoken, actionOutcome([receipt]))
            : finish(failureReply(name), "failed");
        if (isFailure(receipt)) return finish(failureReply(name), "failed");
        return finish(readOrFailure(receipt, fieldsOf(command)), "answered");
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
    system: systemPromptFor(capabilities.mode),
    tools,
    history: withRecall(conversationHistory, recalled),
  });
  console.log(`Thinking... (${config.llmProvider}, ${plan.kind})`);

  let requiredRounds = 0;
  for (let n = 0; n < MAX_TOOL_ROUNDS; n++) {
    const reply = await session.next({ toolChoice });
    if (toolChoice === "required") toolChoice = "auto";
    if (reply.calls.length === 0) {
      if (!reply.text) {
        const spoken = readsReply(attempts());
        return spoken
          ? finish(noted(spoken), "answered")
          : finish(EMPTY_REPLY, "error");
      }
      // 小さいモデルは日付などを英語で答えることがある。読み上げは日本語なので、
      // 読み取った結果から決まった文を作る（作れなければ答えられなかったとする）
      if (!JAPANESE.test(reply.text)) {
        console.warn(`[llm] non-Japanese reply: ${reply.text}`);
        const spoken = readsReply(attempts());
        return spoken
          ? finish(spoken, "answered")
          : finish(EMPTY_REPLY, "error");
      }
      // 測定値・時刻は実行記録（か発話）にあるものだけ。なければモデルの文は読み上げない
      const ungrounded = ungroundedValues(
        reply.text,
        attempts(),
        analysis.readAsked && analysis.domains.has("weather"),
      );
      if (ungrounded.length > 0) {
        console.warn(`[llm] ungrounded values ${ungrounded.join(", ")}`);
        return finish(
          noted(
            `${receiptsReply(attempts())}${readsReply(attempts()) ?? UNGROUNDED_REPLY}`,
          ),
          "not_done",
        );
      }
      const done = receiptsReply(attempts());
      if (done) {
        // 操作の結果は実行記録から読み上げ、モデルの文章からは操作の主張を除く（読み取りの答えだけ残す）
        const rest = withoutActionClaims(reply.text, analysis.taskRequest);
        if (rest !== reply.text)
          console.warn(`[llm] dropped action claims from: ${reply.text}`);
        return finish(
          noted(`${done}${rest}`),
          actionOutcome(attempts().map((a) => a.receipt)),
        );
      }
      // 操作が 1 つも実行されていないのに「〜しました」と言う応答は、そのまま読み上げない
      if (claimsAction(reply.text, analysis.taskRequest)) {
        console.warn(`[llm] claimed an action that did not run: ${reply.text}`);
        // 読み取りの答えは捨てずに、決まった文で添える（「一時停止して。で、今何時？」）
        const reads = readsReply(attempts());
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
    const round: Disposition[] = [];
    rounds.push(round);
    for (const call of reply.calls) {
      emit({ type: "proposal", name: call.name, args: call.args });
      // 能力の集合にないツール（read-only でのタイマーなど）は実行せず、拒否のラウンドとしても数えない。
      // できないことは noted() の一言で伝えるので、モデルにはほかの部分に答えさせる
      const parsed = parseCall(call, tools);
      if (parsed.kind === "unavailable") {
        emit({
          type: "gate",
          name: call.name,
          allow: false,
          source: "llm",
          reason: "unavailable",
        });
        round.push({ kind: "denied", call, by: "capability" });
        continue;
      }
      const refuse = (tool: ToolName, hint: string) => {
        const receipt = { kind: "invalid", hint } as const;
        emit({ type: "exec", name: tool, receipt, source: "llm" });
        round.push({ kind: "refused", call, tool, receipt });
      };
      if (parsed.kind === "invalid") {
        refuse(parsed.tool, parsed.hint);
        continue;
      }
      let authorized: Authorized;
      if (opts.gate) {
        const d = authorize(parsed.proposal, {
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
          round.push({ kind: "denied", call, by: "gate", reason: d.reason });
          continue;
        }
        authorized = d.authorized;
      } else {
        const ungated = asCommand(parsed.proposal);
        if (ungated.kind === "invalid") {
          refuse(ungated.tool, ungated.hint);
          continue;
        }
        const admitted = admitWithoutGate(ungated.command, capabilities);
        if (!admitted) {
          round.push({ kind: "denied", call, by: "capability" });
          continue;
        }
        authorized = admitted;
      }
      const { command } = authorized;
      if (opts.verifier && isAction(command)) {
        const v = await verifyWithTimeout(
          opts.verifier,
          { utterance: userMessage, previousUtterance, command },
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
          round.push({ kind: "denied", call, by: "verifier" });
          continue;
        }
      }
      const previous = completedEarlier(rounds, command);
      if (previous) {
        console.warn(`[llm] skipped a repeated ${call.name} in one turn`);
        round.push({
          kind: "repeated",
          id: call.id,
          command,
          receipt: previous,
        });
        continue;
      }
      console.log(
        `Tool call: ${command.kind}(${JSON.stringify(argsOf(command))})`,
      );
      const receipt = await capabilities.run(authorized);
      console.log(`Tool result: ${JSON.stringify(receiptValue(receipt))}`);
      emit({ type: "exec", name: command.kind, receipt, source: "llm" });
      round.push({ kind: "executed", id: call.id, command, receipt });
    }
    const earlier = rounds.slice(0, -1);
    if (round.every(isRejected)) {
      session.addToolResults(round);
      // 集合にないツールだけを提案したラウンド: 続けさせ、2 回続いたらツールなしで答えさせる
      if (round.every(isUnavailable)) {
        if (earlier.some((r) => r.every(isUnavailable))) toolChoice = "none";
        continue;
      }
      // すべて拒否: 拒否されたことを伝えて 1 回だけ選び直させる（読み取りを間違えたなら正しい読み取りを）。
      // 2 回目も拒否なら、答えるだけの依頼はツールなしで答えさせ、操作の依頼は聞き返す
      if (
        earlier.some((r) => r.every(isRejected) && !r.every(isUnavailable)) ||
        (plan.kind === "answer" && plan.allowed.size === 0)
      ) {
        if (plan.kind !== "answer") {
          // すでに読めた結果は捨てない（「タイマー5分と、天気も」で天気を読んだあとに拒否が続いても）
          const reads = readsReply(attempts());
          return reads
            ? finish(noted(reads), "answered")
            : finish(GATE_DENIED_REPLY, "denied");
        }
        toolChoice = "none";
      }
      continue;
    }
    // 実行そのものが失敗した（センサーや API、機器の失敗）なら、モデルに言い換えさせずに伝える
    const failed = round.filter(
      (d): d is Attempt =>
        (d.kind === "executed" || d.kind === "refused") && isFailure(d.receipt),
    );
    if (failed.length > 0) {
      // 操作は実行記録のすべて（前のラウンドの成功も含む）から、読み取りの失敗はここで伝える
      const failedReads = failed
        .filter((a) => !isActionName(toolOf(a)))
        .map((a) =>
          a.receipt.kind === "ask"
            ? a.receipt.question
            : failureReply(toolOf(a)),
        );
      const asked = failed.some(({ receipt }) => receipt.kind === "ask");
      return finish(
        noted(`${receiptsReply(attempts())}${spokenOnce(failedReads)}`),
        asked ? "clarification" : "failed",
      );
    }
    // 1 つの領域の依頼で、操作がすべて成功したら結果文を読み上げる。
    // 複数の依頼（「タイマーと天気」）なら、残りをモデルに続けさせる
    const done = round.flatMap((d) =>
      d.kind !== "denied" && d.receipt.kind === "done" ? [d.receipt] : [],
    );
    if (analysis.domains.size <= 1 && done.length === round.length)
      return finish(
        noted(spokenOnce(done.map((r) => r.spoken))),
        actionOutcome(done),
      );
    session.addToolResults(round);
    // 尋ねられた読み取りの領域（「部屋の中と外」なら室内環境と天気）を全部読むまで、ツールを呼ばせる
    if (
      opts.router &&
      analysis.readAsked &&
      requiredRounds < 2 &&
      unreadDomains(analysis.domains, attempts()).length > 0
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

function isRejected(d: Disposition): boolean {
  return d.kind === "denied" || d.kind === "refused";
}

function isUnavailable(d: Disposition): boolean {
  return d.kind === "denied" && d.by === "capability";
}

function completedEarlier(
  rounds: Disposition[][],
  command: Command,
): Done | undefined {
  const key = commandKey(command);
  for (const d of rounds.flat())
    if (
      d.kind === "executed" &&
      d.receipt.kind === "done" &&
      commandKey(d.command) === key
    )
      return d.receipt;
  return undefined;
}

export function clearHistory(): void {
  conversationHistory.length = 0;
  historyMemoryVersion = undefined;
}

export {
  conversationHistory as _conversationHistory,
  trimHistory as _trimHistory,
};
