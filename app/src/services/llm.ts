import { config } from "../config.ts";
import { startGeminiSession } from "./gemini.ts";
import { startLocalSession } from "./local-llm.ts";
import { claimsAction } from "./claims.ts";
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
- 「止めて」「ストップ」と言われたらstop_audioツールで音の再生を止める。画面を消すときはset_displayを使う
- タイマーをセットしてと言われたらset_timerツールを使う。時間はユーザーの言い方のまま（例: 1時間半）durationに入れる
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
  return texts.every((t) => t !== null) ? texts.join("") : null;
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
  next(): Promise<ModelReply>;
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

/** function calling 対応のチャット。ツール呼び出しがあれば実行して結果を返す。 */
export async function chat(
  userMessage: string,
  runTool: (name: string, args: unknown) => Promise<string> = executeTool,
  start: StartSession = startSession,
): Promise<string> {
  conversationHistory.push({ role: "user", text: userMessage });
  trimHistory(conversationHistory, MAX_HISTORY);
  // 先頭は user でなければならない
  while (conversationHistory[0]?.role === "assistant") {
    conversationHistory.shift();
  }

  const session = start({
    system: SYSTEM_PROMPT,
    tools: toolDefinitions,
    history: [...conversationHistory],
  });
  console.log(`Thinking... (${config.llmProvider})`);
  const t0 = performance.now();

  const exchanges: ToolExchange[] = [];
  const finish = (text: string) => {
    conversationHistory.push({
      role: "assistant",
      text,
      ...(exchanges.length > 0 && { tools: exchanges }),
    });
    console.log(`Response (${Math.round(performance.now() - t0)}ms): ${text}`);
    return text;
  };
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const reply = await session.next();
    if (reply.calls.length === 0) {
      // 操作が 1 つも成功していないのに「〜しました」と言う応答は、そのまま読み上げない
      const acted = exchanges.some(
        (e) => ACTION_TOOLS.has(e.name) && resultText(e.result) !== null,
      );
      if (!acted && claimsAction(reply.text)) {
        console.warn(`[llm] claimed an action that did not run: ${reply.text}`);
        return finish(NOT_DONE_REPLY);
      }
      return finish(reply.text);
    }
    const results = await Promise.all(
      reply.calls.map(async (call) => {
        console.log(`Tool call: ${call.name}(${JSON.stringify(call.args)})`);
        const result = await runTool(call.name, call.args);
        console.log(`Tool result: ${result}`);
        return { call, result };
      }),
    );
    for (const { call, result } of results) {
      exchanges.push({
        name: call.name,
        args: call.args,
        result: result.slice(0, MAX_RESULT_IN_HISTORY),
      });
    }
    const spoken = actionReply(results);
    if (spoken !== null) return finish(spoken);
    session.addToolResults(results);
  }

  // MAX_TOOL_ROUNDS に達した場合のフォールバック
  const fallback =
    "すみません、処理が複雑すぎるようです。もう少し簡単に聞いていただけますか？";
  conversationHistory.push({
    role: "assistant",
    text: fallback,
    tools: exchanges,
  });
  return fallback;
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
