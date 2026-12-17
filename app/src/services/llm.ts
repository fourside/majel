import { type Config, HOME_PLACE, type Llm } from "../config.ts";
import { geminiSessions } from "./gemini.ts";
import { startLocalSession } from "./local-llm.ts";
import {
  type Ask,
  claimsAction,
  namesDevice,
  withoutActionClaims,
  withoutFailureClaims,
} from "./claims.ts";
import {
  admitWithoutGate,
  authorize,
  type Authorized,
  type GateDecision,
} from "./gate.ts";
import {
  type Decision,
  type SemanticVerifier,
  verifyWithTimeout,
} from "./verifier.ts";
import type { Analysis, DirectRead } from "./intent.ts";
import {
  allowedBy,
  type Asked,
  type Plan,
  plan,
  unavailableDomains,
} from "./plan.ts";
import {
  argsOf,
  asCommand,
  type Command,
  commandKey,
  type EnvFields,
  isAction,
  parseCall,
  type ReadCommand,
} from "./command.ts";
import { type ParseResult, type Parser, startParser } from "./fast-path.ts";
import {
  CANT_TELL_REPLY,
  asksOtherDay,
  FRAME_PROMPT,
  LOOKUP_TOOL,
  normalizeFrame,
  plainChat,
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
  type Receipt,
  receiptValue,
  type Settled,
} from "../tools/receipt.ts";
import {
  type Attempt,
  callOf,
  type Disposition,
  toolOf,
} from "./disposition.ts";
import {
  complete,
  type Conversation,
  type Heard,
  hear,
  type Kept,
  type Transcript,
  underMemory,
} from "./conversation.ts";
import {
  type Executed,
  isFailure,
  type ReadAttempt,
  isNonEmpty,
  type Outcome,
  type TurnResult,
  type Undone,
} from "./turn-result.ts";
import { type MemoryAccess, MemoryStore, memoryAccess } from "./memory.ts";
import { groundingText, type LocalOnlyContext } from "./local-llm.ts";
import { capabilityWords, endsConversation } from "./social.ts";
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
    const can = capabilityWords(mode, "read").join("、");
    rules.push(
      `- 今できるのは${can}だけ。それ以外の操作を頼まれたら、できないと短く伝える`,
    );
  }
  return [PROMPT_HEAD, ...rules].join("\n");
}

export const SYSTEM_PROMPT = systemPromptFor("full");

export const WARM_UTTERANCE = "こんにちは";

export function warmRequest(capabilities: Capabilities): LocalSessionRequest {
  return {
    system: systemPromptFor(capabilities.mode),
    tools: capabilities.tools,
    history: [],
    utterance: WARM_UTTERANCE,
  };
}

const MEASURED =
  /(\d+(?:\.\d+)?)\s*(?:℃|°C|度|%|％|パーセント|hPa|ヘクトパスカル|ルクス|lx)|(\d{1,2})\s*(?:時|:)\s*(\d{1,2})|(\d{4})\s*年|(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;

export function ungroundedValues(
  text: string,
  attempts: readonly Attempt[],
  weatherAsked = false,
  recalled: LocalOnlyContext | null = null,
): string[] {
  const contents = attempts
    .filter((a) => a.kind === "executed")
    .map((a) => JSON.stringify(receiptValue(a.receipt)));
  const memory = recalled ? groundingText(recalled).normalize("NFKC") : "";
  const remembered = new Set([...memory.matchAll(MEASURED)].map((m) => m[0]));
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
    if (remembered.has(m[0])) continue;
    const ok = (n: string, i: number) =>
      known.has(n) ||
      known.has(String(Number(n))) ||
      (m[2] !== undefined && i === 0 && known.has(String(Number(n) + 12)));
    if (!nums.every(ok)) bad.push(m[0]);
  }
  const results = [...contents, memory].join(" ");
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
const UNADMITTED_RECEIPT: Settled = { kind: "failed", reason: "unavailable" };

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

export function providerFor(llm: Llm): Provider {
  if (llm.provider === "gemini")
    return { kind: "external", start: geminiSessions(llm.apiKey) };
  const start: StartLocalSession = (req) => startLocalSession(req, llm.url);
  return llm.memoryDb === null
    ? { kind: "local", start }
    : {
        kind: "local",
        start,
        memory: memoryAccess(new MemoryStore(llm.memoryDb)),
      };
}

const MAX_TOOL_ROUNDS = 5;

type Parsed = ParseResult extends infer P
  ? P extends ParseResult
    ? Omit<P, "proposal">
    : never
  : never;

type Verdict =
  | Omit<Extract<GateDecision, { allow: true }>, "authorized">
  | Extract<GateDecision, { allow: false }>;

export type TraceEvent =
  | {
      type: "route";
      kind: Plan["kind"];
      allowed: ToolName[];
      domains: Domain[];
    }
  | { type: "memory"; count: number; chars: number }
  | { type: "proposal"; name: string; args: unknown }
  | { type: "fastpath"; parsed: Parsed }
  | {
      type: "gate";
      name: string;
      source: "fastpath" | "llm";
      verdict: Verdict;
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
  router?: boolean;
  gate?: boolean;
  fastPath?: Parser;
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
  ends: boolean;
}

const JAPANESE = /[぀-ヿ一-鿿]/;

function fieldsOf(c: Command): EnvFields {
  return c.kind === "get_environment" ? c.fields : "default";
}

export function chatOptionsFor({
  router,
  gate,
  fastPathCommand,
}: Pick<Config, "router" | "gate" | "fastPathCommand">): () => ChatOptions {
  let fastPath: Parser | undefined;
  return () => {
    if (fastPathCommand !== null)
      fastPath ??= startParser([...fastPathCommand]);
    return { router, gate, fastPath };
  };
}

interface Turn {
  conversation: Conversation;
  heard: Heard;
  allowed: ReadonlySet<ToolName>;
  capabilities: Capabilities;
  provider: Provider;
  opts: ChatOptions;
  log: Log;
  emit: (e: TraceEvent) => void;
}

export async function chat(
  conversation: Conversation,
  utterance: string,
  capabilities: Capabilities,
  provider: Provider,
  opts: ChatOptions,
): Promise<ChatResult> {
  const emit = opts.onEvent ?? (() => {});
  const log = opts.log ?? CONSOLE_LOG;
  const memory = provider.kind === "local" ? provider.memory : undefined;
  const memoryVersion = memory?.version() ?? null;
  const continued = underMemory(conversation, memoryVersion);
  const now = opts.now ?? Date.now;
  const heard = hear(continued, utterance, now());
  const { analysis } = heard;
  const planned = plan(
    utterance,
    analysis,
    capabilities.mode,
    opts.router ?? false,
    heard.previousReply,
  );
  const allowed = allowedBy(planned);
  emit({
    type: "route",
    kind: planned.kind,
    allowed: [...allowed],
    domains: [...analysis.domains],
  });
  const t0 = performance.now();
  const result = await follow(planned, {
    conversation: continued,
    heard,
    allowed,
    capabilities,
    provider,
    opts,
    log,
    emit,
  });
  const exchange = complete(
    heard,
    result,
    {
      screen: analysis.declinesScreen,
      otherDevice: analysis.declinesOtherDevice,
      unavailable: unavailableDomains(analysis, capabilities.mode).length > 0,
    },
    now(),
  );
  emit({ type: "outcome", kind: exchange.outcome });
  const ends = endsConversation(utterance, heard.previousReply);
  const ms = Math.round(performance.now() - t0);
  if (opts.abandoned?.aborted) {
    log.info(`Abandoned (${ms}ms)`);
    return { reply: exchange.reply, kept: { kind: "nothing" }, ends };
  }
  log.info(`Response (${ms}ms): ${exchange.reply}`);
  if (memory && memory.version() !== memoryVersion)
    return { reply: exchange.reply, kept: { kind: "nothing" }, ends };
  return {
    reply: exchange.reply,
    ends,
    kept: { kind: "exchange", memoryVersion, exchange },
  };
}

async function follow(planned: Plan, t: Turn): Promise<TurnResult> {
  switch (planned.kind) {
    case "unavailable":
    case "unsupported":
      return { kind: planned.kind };
    case "social":
      return { kind: "social", reply: planned.reply };
    case "clarify":
      return { kind: "clarify", ask: planned.ask };
    case "direct":
      return answerDirectly(t, planned.command);
    case "lookup":
      return answerFromFrame(t, planned.asked);
    case "chat":
    case "answer":
    case "act":
    case "unrouted":
      return (await runFastPath(t)) ?? runModel(t, planned);
  }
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

function recall(t: Turn): LocalOnlyContext | null {
  if (t.provider.kind === "external") return null;
  const memory = t.provider.memory?.recall(t.heard.utterance) ?? null;
  if (memory)
    t.emit({ type: "memory", count: memory.lines, chars: memory.chars });
  return memory;
}

function openWithMemory(
  t: Turn,
  request: SessionRequest,
  memory: LocalOnlyContext | null,
): LlmSession {
  return t.provider.kind === "local" && memory
    ? t.provider.start({ ...request, memory })
    : t.provider.start(request);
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
): Promise<ReadAttempt> {
  const authorized = admitWithoutGate(command, t.capabilities);
  if (authorized) {
    const { receipt } = await execute(t, authorized, source);
    return { kind: "executed", command, receipt };
  }
  t.emit({
    type: "exec",
    name: command.kind,
    receipt: UNADMITTED_RECEIPT,
    source,
  });
  return { kind: "executed", command, receipt: UNADMITTED_RECEIPT };
}

async function answerDirectly(
  t: Turn,
  command: DirectRead,
): Promise<TurnResult> {
  const attempt = await read(t, command, "direct");
  return { kind: "read", attempt, fields: fieldsOf(command) };
}

async function answerFromFrame(t: Turn, asked: Asked): Promise<TurnResult> {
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
    HOME_PLACE.name,
    asked,
  );
  const otherDay = frame.weather && asksOtherDay(t.heard.utterance);
  const commands: ReadCommand[] = [
    ...(frame.time ? [{ kind: "get_current_time" } as const] : []),
    ...(frame.room
      ? [{ kind: "get_environment", fields: frame.fields } as const]
      : []),
    ...(frame.weather && !otherDay
      ? [{ kind: "get_weather", place: frame.place ?? null } as const]
      : []),
  ];
  const attempts: ReadAttempt[] = [];
  for (const command of commands) attempts.push(await read(t, command, "llm"));
  const { fields, day } = frame;
  if (isNonEmpty(attempts))
    return { kind: "frame", attempts, fields, day, otherDay };
  if (otherDay)
    return { kind: "frame", attempts: [], fields, day, otherDay: true };
  const second = await open(
    t,
    sessionRequest(
      t,
      systemPromptFor(t.capabilities.mode),
      t.capabilities.tools,
    ),
  ).next({ toolChoice: "none" });
  const text = second.text.trim();
  return {
    kind: "text",
    attempts: [],
    text:
      text &&
      JAPANESE.test(text) &&
      plainChat(text) &&
      !claimsAction(text, "task")
        ? text
        : CANT_TELL_REPLY,
  };
}

async function runFastPath(t: Turn): Promise<TurnResult | null> {
  if (!t.opts.fastPath) return null;
  const fp = await t.opts.fastPath.parse(t.heard.utterance);
  t.emit({ type: "fastpath", parsed: withoutProposal(fp) });
  if (fp.kind !== "matched") return null;
  const name = fp.proposal.kind;
  const d = authorize(fp.proposal, {
    analysis: t.heard.analysis,
    allowed: t.allowed,
    utterance: t.heard.utterance,
    previousUtterance: t.heard.previousUtterance,
  });
  t.emit({ type: "gate", name, source: "fastpath", verdict: verdictOf(d) });
  if (!d.allow) return null;
  const { command } = d.authorized;
  t.log.info(`Fast path: ${name}(${JSON.stringify(argsOf(command))})`);
  const attempt = await execute(t, d.authorized, "fastpath");
  return isAction(command)
    ? { kind: "acted", attempts: [attempt] }
    : {
        kind: "read",
        attempt: { ...attempt, command },
        fields: fieldsOf(command),
      };
}

function withoutProposal(fp: ParseResult): Parsed {
  if (fp.kind !== "matched") return fp;
  const { proposal: _, ...parsed } = fp;
  return parsed;
}

function verdictOf(d: GateDecision): Verdict {
  if (!d.allow) return d;
  const { authorized: _, ...verdict } = d;
  return verdict;
}

async function runModel(t: Turn, planned: ModelPlan): Promise<TurnResult> {
  const mustRead = mustReadOf(planned);
  let state = firstRound(planned);
  const memory = recall(t);
  const session = openWithMemory(
    t,
    sessionRequest(
      t,
      systemPromptFor(t.capabilities.mode),
      t.capabilities.tools,
    ),
    memory,
  );
  t.log.info(`Thinking... (${t.provider.kind}, ${planned.kind})`);
  const rounds: Disposition[][] = [];
  for (let n = 0; n < MAX_TOOL_ROUNDS; n++) {
    const reply = await nextOrStop(t, session, state.choice, rounds);
    if (reply === null)
      return {
        kind: "unanswered",
        attempts: attemptsIn(rounds),
        left: unproposed(t, rounds),
      };
    if (reply.calls.length === 0) return judge(t, reply.text, rounds, memory);
    const round = await runRound(t, reply.calls, rounds);
    rounds.push(round);
    const attempts = attemptsIn(rounds);
    if (
      !round.every(isRejected) &&
      endsTheTurn(t, round) &&
      isNonEmpty(attempts)
    )
      return { kind: "acted", attempts };
    session.addToolResults(round);
    const next = step(
      state,
      round,
      unreadDomains(mustRead, attempts).length > 0,
    );
    if ("giveUp" in next) return { kind: "gaveUp", attempts };
    state = next.next;
  }
  return {
    kind: "tooComplex",
    attempts: attemptsIn(rounds),
    left: unproposed(t, rounds),
  };
}

async function nextOrStop(
  t: Turn,
  session: LlmSession,
  choice: ToolChoice,
  rounds: readonly Disposition[][],
): Promise<ModelReply | null> {
  try {
    return await session.next({ toolChoice: choice });
  } catch (e) {
    if (!attemptsIn(rounds).some((a) => a.kind === "executed")) throw e;
    t.log.warn(`[llm] model failed after running tools: ${String(e)}`);
    return null;
  }
}

function attemptsIn(rounds: readonly Disposition[][]): Attempt[] {
  return rounds
    .flat()
    .filter((d): d is Attempt => d.kind === "executed" || d.kind === "refused");
}

function judge(
  t: Turn,
  text: string,
  rounds: readonly Disposition[][],
  memory: LocalOnlyContext | null,
): TurnResult {
  const attempts = attemptsIn(rounds);
  const { analysis } = t.heard;
  if (!text || !JAPANESE.test(text)) {
    if (text) t.log.warn(`[llm] non-Japanese reply: ${text}`);
    return { kind: "unanswered", attempts, left: unproposed(t, rounds) };
  }
  const ungrounded = ungroundedValues(
    text,
    attempts,
    analysis.readsAsked.has("weather"),
    memory,
  );
  if (ungrounded.length > 0) {
    t.log.warn(`[llm] ungrounded values ${ungrounded.join(", ")}`);
    return { kind: "ungrounded", attempts };
  }
  const undone = undoneOnly(attempts);
  if (!undone) {
    const ran = new Set(
      attempts.flatMap((a) => {
        const tool = toolOf(a);
        return a.receipt.kind === "done" && isActionName(tool) ? [tool] : [];
      }),
    );
    const rest = withoutFailureClaims(
      withoutActionClaims(text, askOf(analysis, t.heard.utterance)),
      ran,
    );
    if (rest !== text) t.log.warn(`[llm] dropped action claims from: ${text}`);
    return { kind: "text", attempts, text: rest };
  }
  if (claimsAction(text, askOf(analysis, t.heard.utterance))) {
    t.log.warn(`[llm] claimed an action that did not run: ${text}`);
    return { kind: "claimed", attempts: undone };
  }
  return { kind: "text", attempts, text };
}

function askOf(a: Analysis, utterance: string): Ask {
  if (a.taskRequest) return "task";
  return a.canAct.kind === "yes" &&
    (a.domains.size > 0 || namesDevice(utterance))
    ? "device"
    : "none";
}

function undoneOnly(attempts: readonly Attempt[]): Undone[] | null {
  const undone: Undone[] = [];
  for (const a of attempts) {
    if (a.kind === "refused") undone.push(a);
    else if (a.receipt.kind === "done") return null;
    else undone.push({ ...a, receipt: a.receipt });
  }
  return undone;
}

function unproposed(t: Turn, rounds: readonly Disposition[][]): Domain[] {
  const proposed = new Set<Domain>(
    rounds.flat().flatMap((d) => {
      const { name } = callOf(d);
      return name in TOOL ? [TOOL[name as ToolName].domain] : [];
    }),
  );
  const unavailable = unavailableDomains(t.heard.analysis, t.capabilities.mode);
  return requested(t.heard.analysis).filter(
    (d) => !proposed.has(d) && !unavailable.includes(d),
  );
}

function requested(a: Analysis): Domain[] {
  const reads = [...a.readsAsked];
  if (a.canAct.kind === "no") return reads;
  const { except } = a.canAct;
  const timer =
    a.domains.has("timer") &&
    (a.lastDuration !== null || (a.stopsTimer && !except.has("cancel_timer")));
  const audio =
    a.domains.has("audio") && a.audioOp !== null && !except.has(a.audioOp);
  return [
    ...reads,
    ...(timer ? (["timer"] as const) : []),
    ...(audio ? (["audio"] as const) : []),
  ];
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
      source: "llm",
      verdict: { allow: false, reason: "unavailable" },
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
      source: "llm",
      verdict: verdictOf(d),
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

function endsTheTurn(t: Turn, round: readonly Disposition[]): boolean {
  if (round.some((d) => d.kind !== "denied" && isFailure(d.receipt)))
    return true;
  return (
    t.heard.analysis.domains.size <= 1 &&
    round.every((d) => d.kind !== "denied" && d.receipt.kind === "done")
  );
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
