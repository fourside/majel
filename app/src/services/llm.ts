import { config } from "../config.ts";
import { startGeminiSession } from "./gemini.ts";
import { startLocalSession } from "./local-llm.ts";
import { claimsAction } from "./claims.ts";
import { authorize } from "./gate.ts";
import {
  analyze,
  GATE_DENIED_REPLY,
  route,
  UNSUPPORTED_REPLY,
} from "./intent.ts";
import type { Domain } from "../tools/definitions.ts";
import {
  executeTool,
  type ToolDefinition,
  toolDefinitions,
} from "../tools/definitions.ts";

export const SYSTEM_PROMPT = `あなたはMAJEL（メイジェル）という名前の音声アシスタントです。
Mostly Adequate Japanese Environment Listener の略です。

応答のルール:
- 音声読み上げを前提に、簡潔で自然な日本語で応答する
- マークダウン記法、箇条書き、記号は使わない
- 1応答は3文以内を目安にする。最初の1文は特に短く（15文字程度）する（読み上げを早く始めるため）
- 数値やデータは読み上げやすい形で伝える
- 天気や時刻を聞かれたらツールを使って正確な情報を返す
- 「止めて」「ストップ」と言われたらstop_audioツールで音の再生を止める。一時停止はpause_audio、再開はresume_audio。画面を消すときはset_displayを使う
- 数値のない「明るくして」「暗くして」はset_displayのbrightness_changeを使う
- タイマーをセットしてと言われたらset_timerツールを使う。時間はユーザーの言い方のまま（例: 1時間半）durationに入れる。時間の言い直しもset_timerだけで置き換わる
- タイマーをキャンセルしてと言われたらcancel_timerツールを使う
- 天気は場所を言われなければ location_name などを指定せずに get_weather を呼ぶ（自宅の天気になる）`;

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

/** 1 回の依頼の間だけ続く、接続先ごとのやり取り（メッセージ形式は接続先が持つ） */
export interface LlmSession {
  /** toolChoice "none": このターンはツールを呼ばせない（ツール定義はプロンプトに残すのでキャッシュは崩れない） */
  next(opts?: { toolChoice?: "auto" | "none" }): Promise<ModelReply>;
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
  | { type: "proposal"; name: string; args: unknown }
  | {
      type: "gate";
      name: string;
      allow: boolean;
      reason?: string;
      rewritten?: string;
    }
  | { type: "exec"; name: string; result: string }
  | { type: "outcome"; kind: Outcome };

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
  onEvent?: (e: TraceEvent) => void;
}

const DOMAIN_OF = new Map(toolDefinitions.map((t) => [t.name, t.domain]));

/**
 * 直前のターンから引き継げること: 操作した領域（「やっぱりつけて」）、読み取った領域（「明日は？」）、
 * 明るさの向き（「もっと」）
 */
function previousContext(history: Turn[]): {
  actions: Set<Domain>;
  reads: Set<Domain>;
  direction: "up" | "down" | null;
} {
  const actions = new Set<Domain>();
  const reads = new Set<Domain>();
  const last = history.findLast((t) => t.role === "assistant");
  for (const e of last?.role === "assistant" ? (last.tools ?? []) : []) {
    const d = DOMAIN_OF.get(e.name);
    if (d) (ACTION_TOOLS.has(e.name) ? actions : reads).add(d);
  }
  const lastUser = history.findLast((t) => t.role === "user");
  const direction =
    lastUser && actions.has("display")
      ? analyze(lastUser.text).direction
      : null;
  return { actions, reads, direction };
}

/** 「もっと」「さらに」: 向きを言わない続きは直前の向き */
const MORE = /もっと|さらに|もう少し|もうちょっと/;

/** function calling 対応のチャット。ツール呼び出しがあれば実行して結果を返す。 */
export async function chat(
  userMessage: string,
  runTool: (name: string, args: unknown) => Promise<string> = executeTool,
  start: StartSession = startSession,
  opts: ChatOptions = { router: config.llmRouter, gate: config.llmGate },
): Promise<string> {
  const emit = opts.onEvent ?? (() => {});
  const previous = previousContext(conversationHistory);
  const analysis = analyze(userMessage, previous);
  const direction =
    analysis.direction ?? (MORE.test(userMessage) ? previous.direction : null);
  const plan = route(analysis);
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
  const exchanges: ToolExchange[] = [];
  const finish = (text: string, outcome: Outcome) => {
    emit({ type: "outcome", kind: outcome });
    conversationHistory.push({
      role: "assistant",
      text,
      ...(exchanges.length > 0 && { tools: exchanges }),
    });
    console.log(`Response (${Math.round(performance.now() - t0)}ms): ${text}`);
    return text;
  };

  if (opts.router && plan.kind === "unsupported")
    return finish(UNSUPPORTED_REPLY, "unsupported");
  if (opts.router && plan.kind === "clarify")
    return finish(plan.ask, "clarification");
  let toolChoice: "auto" | "none" =
    opts.router && plan.kind === "answer" && plan.allowed.size === 0
      ? "none"
      : "auto";

  const session = start({
    system: SYSTEM_PROMPT,
    tools: toolDefinitions,
    history: [...conversationHistory],
  });
  console.log(`Thinking... (${config.llmProvider}, ${plan.kind})`);

  let deniedRounds = 0;
  // 同じターンで同じ操作をもう一度提案されたら、実行せずに前の結果を返す（相対操作の二重適用を防ぐ）
  const done = new Map<string, string>();
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const reply = await session.next({ toolChoice });
    if (reply.calls.length === 0) {
      if (!reply.text) return finish(EMPTY_REPLY, "error");
      // 操作が 1 つも成功していないのに「〜しました」と言う応答は、そのまま読み上げない
      const acted = exchanges.some(
        (e) => ACTION_TOOLS.has(e.name) && resultText(e.result) !== null,
      );
      if (!acted && claimsAction(reply.text)) {
        console.warn(`[llm] claimed an action that did not run: ${reply.text}`);
        return finish(NOT_DONE_REPLY, "not_done");
      }
      return finish(reply.text, "answered");
    }
    // 依存する操作（キャンセルしてからセット）があるので、提案された順に 1 つずつ実行する
    const results: { call: ToolCall; result: string }[] = [];
    let executed = 0;
    for (const call of reply.calls) {
      emit({ type: "proposal", name: call.name, args: call.args });
      if (opts.gate) {
        const d = authorize(call, {
          analysis,
          allowed: plan.allowed,
          direction,
        });
        emit({
          type: "gate",
          name: call.name,
          allow: d.allow,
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
      const key = `${call.name} ${JSON.stringify(call.args)}`;
      const previous = ACTION_TOOLS.has(call.name) ? done.get(key) : undefined;
      if (previous !== undefined) {
        console.warn(`[llm] skipped a repeated ${call.name} in one turn`);
        results.push({ call, result: previous });
        executed++;
        continue;
      }
      console.log(`Tool call: ${call.name}(${JSON.stringify(call.args)})`);
      const result = await runTool(call.name, call.args);
      done.set(key, result);
      console.log(`Tool result: ${result}`);
      emit({ type: "exec", name: call.name, result });
      exchanges.push({
        name: call.name,
        args: call.args,
        result: result.slice(0, MAX_RESULT_IN_HISTORY),
      });
      results.push({ call, result });
      executed++;
    }
    if (executed === 0) {
      // すべて拒否: 答えるだけの依頼ならツールなしで答えさせる。
      // 操作の依頼なら、拒否されたことを伝えて 1 回だけ選び直させ、だめなら聞き返す
      session.addToolResults(results);
      if (plan.kind === "answer") toolChoice = "none";
      else if (deniedRounds++ > 0) return finish(GATE_DENIED_REPLY, "denied");
      continue;
    }
    // 実行そのものが失敗した（センサーや API、機器の失敗）なら、モデルに言い換えさせずに伝える
    const failed = results.filter(({ result }) => failure(result));
    if (failed.length > 0) {
      const done = results
        .filter(({ call }) => ACTION_TOOLS.has(call.name))
        .map(({ result }) => resultText(result))
        .filter((t) => t !== null);
      return finish(
        [...done, ...failed.map(({ call }) => failureReply(call.name))].join(
          "",
        ),
        "failed",
      );
    }
    // 1 つの領域の依頼で、操作がすべて成功したら結果文を読み上げる。
    // 複数の依頼（「タイマーと天気」）なら、残りをモデルに続けさせる
    const spoken =
      analysis.domains.size <= 1 && executed === results.length
        ? actionReply(results)
        : null;
    if (spoken !== null) return finish(spoken, "executed");
    session.addToolResults(results);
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
}

// テスト用にexport
export {
  conversationHistory as _conversationHistory,
  trimHistory as _trimHistory,
};
