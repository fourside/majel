import { config } from "../config.ts";
import { startGeminiSession } from "./gemini.ts";
import { startLocalSession } from "./local-llm.ts";
import { claimsAction, withoutActionClaims } from "./claims.ts";
import { admitWithoutGate, authorize, type Authorized } from "./gate.ts";
import {
  type Decision,
  type SemanticVerifier,
  verifyWithTimeout,
} from "./verifier.ts";
import type { DirectRead } from "./intent.ts";
import {
  allowedBy,
  type Asked,
  type Plan,
  plan,
  UNSUPPORTED_REPLY,
  unavailableDomains,
} from "./plan.ts";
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
  type ReadDomain,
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
import {
  complete,
  type Conversation,
  type Ending,
  type Heard,
  hear,
  type Kept,
  type Outcome,
  type Transcript,
  underMemory,
} from "./conversation.ts";
import type { MemoryAccess } from "./memory.ts";
import type { LocalOnlyContext } from "./local-llm.ts";
import {
  firstRound,
  isRejected,
  type ModelPlan,
  mustReadOf,
  step,
} from "./rounds.ts";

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

export const NOT_DONE_REPLY = "すみません、その操作はできませんでした。";
export const GATE_DENIED_REPLY =
  "すみません、どうすればいいか分かりませんでした。もう一度言ってもらえますか？";

export const EMPTY_REPLY =
  "すみません、うまく答えられませんでした。もう一度言ってもらえますか？";

function isFailure(receipt: Receipt): boolean {
  return receipt.kind === "ask" || receipt.kind === "failed";
}

function actionOutcome(receipts: readonly Receipt[]): Outcome {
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
  attempts: readonly Attempt[],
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

function readDomains(attempts: readonly Attempt[]): Set<Domain> {
  return new Set<Domain>(
    attempts.flatMap((a) =>
      a.kind === "executed" && a.receipt.kind === "read"
        ? [TOOL[a.command.kind].domain]
        : [],
    ),
  );
}

function unreadDomains(
  mustRead: ReadonlySet<ReadDomain>,
  attempts: readonly Attempt[],
): ReadDomain[] {
  const read = readDomains(attempts);
  return [...mustRead].filter((d) => !read.has(d));
}

const ABANDONED_RECEIPT: Settled = { kind: "failed", reason: "abandoned" };

export const UNGROUNDED_REPLY = "すみません、その値は確認できませんでした。";

export const UNAVAILABLE_REPLY =
  "今は情報を答えるモードなので、タイマーや音の操作はできません。";
const UNAVAILABLE_NOTE = "タイマーや音の操作は、今のモードではできません。";
export const OTHER_DECLINED_NOTE = "そのほかの操作には対応していません。";
const SCREEN_WORD = /画面|ディスプレイ|モニター/;
const SCREEN_DECLINED =
  /(画面|ディスプレイ)[^。！？]*(対応して(い)?ません|できません)/;

function receiptsReply(attempts: readonly Attempt[]): string {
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
  history: readonly Transcript[];
  utterance: string;
  memory?: never;
}

export type LocalSessionRequest = Omit<SessionRequest, "memory"> & {
  memory?: LocalOnlyContext;
};

export type StartSession = (request: SessionRequest) => LlmSession;
export type StartLocalSession = (request: LocalSessionRequest) => LlmSession;

export type Provider =
  | { kind: "local"; start: StartLocalSession; memory?: MemoryAccess }
  | { kind: "external"; start: StartSession };

export function configuredProvider(memory?: MemoryAccess): Provider {
  return config.llmProvider === "local"
    ? { kind: "local", start: startLocalSession, ...(memory && { memory }) }
    : { kind: "external", start: startGeminiSession };
}

const MAX_TOOL_ROUNDS = 5;

/** 評価・デバッグ用に、1 ターンの中で起きたことを順に通知する */
export type TraceEvent =
  | {
      type: "route";
      kind: Plan["kind"];
      allowed: ToolName[];
      domains: Domain[];
    }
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

export interface Log {
  info(line: string): void;
  warn(line: string): void;
}

const CONSOLE_LOG: Log = {
  info: (line) => console.log(line),
  warn: (line) => console.warn(line),
};

export const SILENT_LOG: Log = { info: () => {}, warn: () => {} };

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
  abandoned?: AbortSignal;
  now?: () => number;
  log?: Log;
  onEvent?: (e: TraceEvent) => void;
}

export interface ChatResult {
  reply: string;
  kept: Kept;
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

const JAPANESE = /[぀-ヿ一-鿿]/;

function readsReply(attempts: readonly Attempt[]): string | null {
  const latest = new Map<ToolName, Read>();
  for (const a of attempts)
    if (a.kind === "executed" && a.receipt.kind === "read")
      latest.set(a.command.kind, a.receipt);
  const parts = [...latest.values()].map((r) => readReply(r));
  return parts.length > 0 ? parts.join("") : null;
}

const READ_FAILED_REPLY = "すみません、情報を取得できませんでした。";
const TOO_COMPLEX_REPLY =
  "すみません、処理が複雑すぎるようです。もう少し簡単に聞いていただけますか？";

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

export function configuredChatOptions(): ChatOptions {
  return {
    router: config.llmRouter,
    gate: config.llmGate,
    fastPath: configuredFastPath(),
  };
}

interface Turn {
  conversation: Conversation;
  heard: Heard;
  allowed: ReadonlySet<ToolName>;
  unavailable: boolean;
  capabilities: Capabilities;
  provider: Provider;
  opts: ChatOptions;
  log: Log;
  emit: (e: TraceEvent) => void;
}

type Executed = Extract<Attempt, { kind: "executed" }>;

const ended = (
  reply: string,
  outcome: Outcome,
  attempts: readonly Attempt[] = [],
): Ending => ({ reply, outcome, attempts });

export async function chat(
  conversation: Conversation,
  utterance: string,
  capabilities: Capabilities,
  provider: Provider = configuredProvider(),
  opts: ChatOptions = configuredChatOptions(),
): Promise<ChatResult> {
  const emit = opts.onEvent ?? (() => {});
  const log = opts.log ?? CONSOLE_LOG;
  const memory = provider.kind === "local" ? provider.memory : undefined;
  const memoryVersion = memory?.version() ?? null;
  const continued = underMemory(conversation, memoryVersion);
  const heard = hear(continued, utterance, (opts.now ?? Date.now)());
  const { analysis } = heard;
  const planned = plan(
    utterance,
    analysis,
    capabilities.mode,
    opts.router ?? false,
  );
  const allowed = allowedBy(planned);
  emit({
    type: "route",
    kind: planned.kind,
    allowed: [...allowed],
    domains: [...analysis.domains],
  });
  const t0 = performance.now();
  const ending = await follow(planned, {
    conversation: continued,
    heard,
    allowed,
    unavailable: unavailableDomains(analysis, capabilities.mode).length > 0,
    capabilities,
    provider,
    opts,
    log,
    emit,
  });
  emit({ type: "outcome", kind: ending.outcome });
  const ms = Math.round(performance.now() - t0);
  if (opts.abandoned?.aborted) {
    log.info(`Abandoned (${ms}ms)`);
    return { reply: ending.reply, kept: { kind: "nothing" } };
  }
  log.info(`Response (${ms}ms): ${ending.reply}`);
  if (memory && memory.version() !== memoryVersion)
    return { reply: ending.reply, kept: { kind: "nothing" } };
  return {
    reply: ending.reply,
    kept: {
      kind: "exchange",
      memoryVersion,
      exchange: complete(heard, ending),
    },
  };
}

async function follow(planned: Plan, t: Turn): Promise<Ending> {
  switch (planned.kind) {
    case "unavailable":
      return ended(UNAVAILABLE_REPLY, "unsupported");
    case "social":
      return ended(planned.reply, "answered");
    case "direct":
      return answerDirectly(t, planned.command);
    case "lookup":
      return answerFromFrame(t, planned.asked);
    case "unsupported":
      return ended(noted(t, UNSUPPORTED_REPLY), "unsupported");
    case "clarify":
      return ended(planned.ask, "clarification");
    case "chat":
    case "answer":
    case "act":
    case "unrouted":
      return (await runFastPath(t)) ?? runModel(t, planned);
  }
}

function noted(t: Turn, raw: string): string {
  const { declinesScreen, declinesOtherDevice } = t.heard.analysis;
  const text = declinesScreen
    ? (raw.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
        .filter((s) => !SCREEN_WORD.test(s) || SCREEN_DECLINED.test(s))
        .join("")
        .trim()
    : raw;
  return `${declinesScreen && !SCREEN_DECLINED.test(text) ? `${text}${DECLINED_NOTE}` : text}${declinesOtherDevice ? OTHER_DECLINED_NOTE : ""}${t.unavailable ? UNAVAILABLE_NOTE : ""}`;
}

function sessionRequest(
  t: Turn,
  system: string,
  tools: readonly ToolSpec[],
): SessionRequest {
  return {
    system,
    tools,
    history: t.conversation.exchanges,
    utterance: t.heard.utterance,
  };
}

function open(t: Turn, request: SessionRequest): LlmSession {
  return t.provider.start(request);
}

function openWithMemory(t: Turn, request: SessionRequest): LlmSession {
  if (t.provider.kind === "external") return t.provider.start(request);
  const memory = t.provider.memory?.recall(t.heard.utterance) ?? null;
  if (!memory) return t.provider.start(request);
  t.emit({ type: "memory", count: memory.lines, chars: memory.chars });
  return t.provider.start({ ...request, memory });
}

function run(t: Turn, authorized: Authorized): Promise<Settled> {
  return t.opts.abandoned?.aborted
    ? Promise.resolve(ABANDONED_RECEIPT)
    : t.capabilities.run(authorized);
}

async function execute(
  t: Turn,
  authorized: Authorized,
  source: "fastpath" | "llm" | "direct",
): Promise<Executed> {
  const { command } = authorized;
  const receipt = await run(t, authorized);
  t.emit({ type: "exec", name: command.kind, receipt, source });
  return { kind: "executed", command, receipt };
}

async function read(
  t: Turn,
  command: ReadCommand,
  source: "llm" | "direct",
): Promise<Executed | null> {
  const authorized = admitWithoutGate(command, t.capabilities);
  return authorized ? execute(t, authorized, source) : null;
}

async function answerDirectly(t: Turn, command: DirectRead): Promise<Ending> {
  const done = await read(t, command, "direct");
  const attempts = done ? [done] : [];
  if (!done || isFailure(done.receipt))
    return ended(failureReply(command.kind), "failed", attempts);
  return ended(
    noted(t, readOrFailure(done.receipt, fieldsOf(command))),
    "answered",
    attempts,
  );
}

async function answerFromFrame(t: Turn, asked: Asked): Promise<Ending> {
  const first = await open(
    t,
    sessionRequest(t, FRAME_PROMPT, [LOOKUP_TOOL]),
  ).next({ toolChoice: "required" });
  const call = first.calls.find((c) => c.name === "lookup");
  t.emit({ type: "proposal", name: "lookup", args: call?.args ?? null });
  const frame = normalizeFrame(
    call?.args,
    t.heard.utterance,
    t.heard.previousUtterance,
    config.weatherLocationName,
    asked,
  );
  const attempts: Executed[] = [];
  const readFor = async (command: ReadCommand) => {
    const done = await read(t, command, "llm");
    if (done) attempts.push(done);
    return done?.receipt ?? null;
  };
  const parts: string[] = [];
  if (frame.time) {
    const r = await readFor({ kind: "get_current_time" });
    parts.push(
      !r || isFailure(r) ? failureReply("get_current_time") : readOrFailure(r),
    );
  }
  if (frame.room) {
    const r = await readFor({ kind: "get_environment", fields: frame.fields });
    parts.push(
      !r || isFailure(r)
        ? failureReply("get_environment")
        : readOrFailure(r, frame.fields),
    );
  }
  if (frame.weather && asksOtherDay(t.heard.utterance)) {
    parts.push(OTHER_DAY_REPLY);
  } else if (frame.weather) {
    const r = await readFor({
      kind: "get_weather",
      place: frame.place ?? null,
    });
    if (r?.kind === "ask") return ended(r.question, "clarification", attempts);
    parts.push(
      r?.kind === "read" && r.of === "weather"
        ? weatherSentence(r.data, frame.day)
        : failureReply("get_weather"),
    );
  }
  if (parts.length > 0)
    return ended(noted(t, parts.join("")), "answered", attempts);
  const second = await open(
    t,
    sessionRequest(
      t,
      systemPromptFor(t.capabilities.mode),
      t.capabilities.tools,
    ),
  ).next({ toolChoice: "none" });
  const text = second.text.trim();
  return ended(
    noted(
      t,
      text &&
        JAPANESE.test(text) &&
        plainChat(text) &&
        !claimsAction(text, true)
        ? text
        : CANT_TELL_REPLY,
    ),
    "answered",
    attempts,
  );
}

async function runFastPath(t: Turn): Promise<Ending | null> {
  if (!t.opts.fastPath) return null;
  const fp = await t.opts.fastPath.parse(t.heard.utterance);
  t.emit({
    type: "fastpath",
    kind: fp.kind,
    ...(fp.kind === "matched" && { intent: fp.intent }),
    ...(fp.kind === "error" && { reason: fp.reason }),
  });
  if (fp.kind !== "matched") return null;
  const name = fp.proposal.kind;
  const d = authorize(fp.proposal, {
    analysis: t.heard.analysis,
    allowed: t.allowed,
    utterance: t.heard.utterance,
    previousUtterance: t.heard.previousUtterance,
  });
  t.emit({
    type: "gate",
    name,
    allow: d.allow,
    source: "fastpath",
    ...(d.allow
      ? d.rewritten && { rewritten: d.rewritten }
      : { reason: d.reason }),
  });
  if (!d.allow) return null;
  const { command } = d.authorized;
  t.log.info(`Fast path: ${name}(${JSON.stringify(argsOf(command))})`);
  const done = await execute(t, d.authorized, "fastpath");
  const { receipt } = done;
  const attempts = [done];
  if (receipt.kind === "ask")
    return ended(receipt.question, "clarification", attempts);
  if (isAction(command))
    return receipt.kind === "done"
      ? ended(receipt.spoken, actionOutcome([receipt]), attempts)
      : ended(failureReply(name), "failed", attempts);
  if (isFailure(receipt)) return ended(failureReply(name), "failed", attempts);
  return ended(readOrFailure(receipt, fieldsOf(command)), "answered", attempts);
}

async function runModel(t: Turn, planned: ModelPlan): Promise<Ending> {
  const mustRead = mustReadOf(planned);
  let state = firstRound(planned);
  const session = openWithMemory(
    t,
    sessionRequest(
      t,
      systemPromptFor(t.capabilities.mode),
      t.capabilities.tools,
    ),
  );
  t.log.info(`Thinking... (${t.provider.kind}, ${planned.kind})`);
  const rounds: Disposition[][] = [];
  for (let n = 0; n < MAX_TOOL_ROUNDS; n++) {
    const reply = await session.next({ toolChoice: state.choice });
    if (reply.calls.length === 0)
      return spokenReply(t, reply.text, attemptsOf(rounds));
    const round = await runRound(t, reply.calls, rounds);
    rounds.push(round);
    const attempts = attemptsOf(rounds);
    if (!round.every(isRejected)) {
      const spoken = roundReply(t, round, attempts);
      if (spoken) return spoken;
    }
    session.addToolResults(round);
    const next = step(
      state,
      round,
      unreadDomains(mustRead, attempts).length > 0,
    );
    if ("giveUp" in next) {
      const reads = readsReply(attempts);
      return reads
        ? ended(noted(t, reads), "answered", attempts)
        : ended(GATE_DENIED_REPLY, "denied", attempts);
    }
    state = next.next;
  }
  return ended(TOO_COMPLEX_REPLY, "error", attemptsOf(rounds));
}

function attemptsOf(rounds: readonly Disposition[][]): Attempt[] {
  return rounds
    .flat()
    .filter((d): d is Attempt => d.kind === "executed" || d.kind === "refused");
}

function spokenReply(
  t: Turn,
  text: string,
  attempts: readonly Attempt[],
): Ending {
  const end = (reply: string, outcome: Outcome) =>
    ended(reply, outcome, attempts);
  if (!text) {
    const spoken = readsReply(attempts);
    return spoken
      ? end(noted(t, spoken), "answered")
      : end(EMPTY_REPLY, "error");
  }
  if (!JAPANESE.test(text)) {
    t.log.warn(`[llm] non-Japanese reply: ${text}`);
    const spoken = readsReply(attempts);
    return spoken ? end(spoken, "answered") : end(EMPTY_REPLY, "error");
  }
  const ungrounded = ungroundedValues(
    text,
    attempts,
    t.heard.analysis.readsAsked.has("weather"),
  );
  if (ungrounded.length > 0) {
    t.log.warn(`[llm] ungrounded values ${ungrounded.join(", ")}`);
    return end(
      noted(
        t,
        `${receiptsReply(attempts)}${readsReply(attempts) ?? UNGROUNDED_REPLY}`,
      ),
      "not_done",
    );
  }
  const done = receiptsReply(attempts);
  if (done) {
    const rest = withoutActionClaims(text, t.heard.analysis.taskRequest);
    if (rest !== text) t.log.warn(`[llm] dropped action claims from: ${text}`);
    return end(
      noted(t, `${done}${rest}`),
      actionOutcome(attempts.map((a) => a.receipt)),
    );
  }
  if (claimsAction(text, t.heard.analysis.taskRequest)) {
    t.log.warn(`[llm] claimed an action that did not run: ${text}`);
    const reads = readsReply(attempts);
    return end(
      noted(
        t,
        reads
          ? t.unavailable
            ? reads
            : `${NOT_DONE_REPLY}${reads}`
          : NOT_DONE_REPLY,
      ),
      "not_done",
    );
  }
  return end(noted(t, text), "answered");
}

async function runRound(
  t: Turn,
  calls: readonly ToolCall[],
  earlier: readonly Disposition[][],
): Promise<Disposition[]> {
  const round: Disposition[] = [];
  for (const call of calls)
    round.push(await dispose(t, call, [...earlier, round]));
  return round;
}

async function dispose(
  t: Turn,
  call: ToolCall,
  rounds: readonly Disposition[][],
): Promise<Disposition> {
  t.emit({ type: "proposal", name: call.name, args: call.args });
  const parsed = parseCall(call, t.capabilities.tools);
  if (parsed.kind === "unavailable") {
    t.emit({
      type: "gate",
      name: call.name,
      allow: false,
      source: "llm",
      reason: "unavailable",
    });
    return { kind: "denied", call, by: "capability" };
  }
  const refuse = (tool: ToolName, hint: string): Disposition => {
    const receipt = { kind: "invalid", hint } as const;
    t.emit({ type: "exec", name: tool, receipt, source: "llm" });
    return { kind: "refused", call, tool, receipt };
  };
  if (parsed.kind === "invalid") return refuse(parsed.tool, parsed.hint);
  let authorized: Authorized;
  if (t.opts.gate) {
    const d = authorize(parsed.proposal, {
      analysis: t.heard.analysis,
      allowed: t.allowed,
      utterance: t.heard.utterance,
      previousUtterance: t.heard.previousUtterance,
    });
    t.emit({
      type: "gate",
      name: call.name,
      allow: d.allow,
      source: "llm",
      ...(d.allow
        ? d.rewritten && { rewritten: d.rewritten }
        : { reason: d.reason }),
    });
    if (!d.allow) {
      t.log.warn(
        `[llm] gate denied ${call.name} for "${t.heard.utterance}": ${d.reason}`,
      );
      return { kind: "denied", call, by: "gate", reason: d.reason };
    }
    authorized = d.authorized;
  } else {
    const ungated = asCommand(parsed.proposal);
    if (ungated.kind === "invalid") return refuse(ungated.tool, ungated.hint);
    const admitted = admitWithoutGate(ungated.command, t.capabilities);
    if (!admitted) return { kind: "denied", call, by: "capability" };
    authorized = admitted;
  }
  const { command } = authorized;
  if (t.opts.verifier && isAction(command)) {
    const v = await verifyWithTimeout(
      t.opts.verifier,
      {
        utterance: t.heard.utterance,
        previousUtterance: t.heard.previousUtterance,
        command,
      },
      t.opts.verifierTimeoutMs ?? 10_000,
    );
    t.emit({
      type: "verify",
      name: call.name,
      decision: v.decision,
      backend: v.backend,
      latencyMs: v.latencyMs,
      ...(v.error && { error: v.error }),
    });
    if (v.decision !== "accept") {
      t.log.warn(
        `[llm] verifier ${v.decision} ${call.name} for "${t.heard.utterance}"`,
      );
      return { kind: "denied", call, by: "verifier" };
    }
  }
  const previous = completedEarlier(rounds, command);
  if (previous) {
    t.log.warn(`[llm] skipped a repeated ${call.name} in one turn`);
    return { kind: "repeated", id: call.id, command, receipt: previous };
  }
  t.log.info(`Tool call: ${command.kind}(${JSON.stringify(argsOf(command))})`);
  const receipt = await run(t, authorized);
  t.log.info(`Tool result: ${JSON.stringify(receiptValue(receipt))}`);
  t.emit({ type: "exec", name: command.kind, receipt, source: "llm" });
  return { kind: "executed", id: call.id, command, receipt };
}

function roundReply(
  t: Turn,
  round: readonly Disposition[],
  attempts: readonly Attempt[],
): Ending | null {
  const failed = round.filter(
    (d): d is Attempt =>
      (d.kind === "executed" || d.kind === "refused") && isFailure(d.receipt),
  );
  if (failed.length > 0) {
    const failedReads = failed
      .filter((a) => !isActionName(toolOf(a)))
      .map((a) =>
        a.receipt.kind === "ask" ? a.receipt.question : failureReply(toolOf(a)),
      );
    const asked = failed.some(({ receipt }) => receipt.kind === "ask");
    return ended(
      noted(t, `${receiptsReply(attempts)}${spokenOnce(failedReads)}`),
      asked ? "clarification" : "failed",
      attempts,
    );
  }
  const done = round.flatMap((d) =>
    d.kind !== "denied" && d.receipt.kind === "done" ? [d.receipt] : [],
  );
  if (t.heard.analysis.domains.size <= 1 && done.length === round.length)
    return ended(
      noted(t, spokenOnce(done.map((r) => r.spoken))),
      actionOutcome(done),
      attempts,
    );
  return null;
}

function completedEarlier(
  rounds: readonly Disposition[][],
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
