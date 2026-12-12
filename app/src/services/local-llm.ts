import { config } from "../config.ts";
import type { LlmSession, SessionRequest, Turn } from "./llm.ts";

/**
 * ローカルの llama-server（OpenAI 互換 /v1/chat/completions）用のセッション。
 * 「OpenAI 互換」は HTTP の形式のことで、通信先はローカルのみ。API キーは使わない
 */

const TIMEOUT_MS = 30_000;
/** 音声で読み上げる長さ（3 文程度）に抑える。1.7B 級は約 8 token/s なので長い生成はそれだけで遅い */
const MAX_TOKENS = 100;

/**
 * llama-server は tool_choice "none" でもツール定義をプロンプトに残し、出力を制約しない。
 * LFM3 はそのままだと雑談にもツール呼び出しを書き、取り除くと応答が空になる
 * （Phase 4 の診断で 23/23）。そのリクエストに限り、最後の発話に言葉で答える指示を足す。
 * 末尾に足すのでプロンプトのキャッシュは崩れない
 */
export const NO_TOOL_HINT = "（ツールは使わず、言葉だけで短く答えてください）";

function withNoToolHint(messages: Message[]): Message[] {
  const last = messages.findLastIndex((m) => m.role === "user");
  return messages.map((m, i) =>
    i === last && m.role === "user"
      ? { ...m, content: m.content + NO_TOOL_HINT }
      : m,
  );
}

/**
 * ツール呼び出しの書式がテキストとして出てきた断片を取り除く（読み上げさせない）。
 * ツールを禁止したターンでも、小さいモデルは <tool_call> を文章に書くことがある
 */
export function stripToolMarkup(text: string): string {
  return text
    .replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "")
    .replace(/<\|[^|>]*\|>/g, "")
    .replace(/<think>[\s\S]*?(<\/think>|$)|<\/think>/g, "")
    .trim();
}

/** 上限で切れた応答は、最後に文が終わったところまでにする */
export function cutAtSentence(text: string): string {
  const end = Math.max(...[..."。！？!?"].map((c) => text.lastIndexOf(c)));
  return end >= 0 ? text.slice(0, end + 1) : text;
}

interface RawToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: RawToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface ChatResponse {
  choices?: {
    finish_reason?: string;
    message?: { content?: string | null; tool_calls?: RawToolCall[] };
  }[];
}

/** 引数の JSON が壊れていたら文字列のまま返す（executeTool の検証でエラーになり、モデルに伝わる） */
function parseArgs(json: string): unknown {
  try {
    return JSON.parse(json || "{}");
  } catch {
    return json;
  }
}

/** 履歴の 1 ターン → メッセージ。実行したツールは tool_calls と tool メッセージで再現する */
function toMessages(turn: Turn, index: number): Message[] {
  if (turn.role === "user") return [{ role: "user", content: turn.text }];
  const tools = (turn.tools ?? []).flatMap((t, j): Message[] => {
    const id = `h${index}_${j}`;
    return [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id,
            type: "function",
            function: { name: t.name, arguments: JSON.stringify(t.args) },
          },
        ],
      },
      { role: "tool", tool_call_id: id, content: t.result },
    ];
  });
  return [...tools, { role: "assistant", content: turn.text }];
}

/**
 * 実験用（Phase-aware Sampling の検証）。評価ハーネスだけが渡し、アプリは渡さない。
 * 思考ありでは思考の予算を回答の上限に足すので、回答に使える長さは思考なしと同じ
 */
export interface ThinkingExperiment {
  /** 思考トークンの上限（llama-server の thinking_budget_tokens。上限で </think> を強制する） */
  budget: number;
  temperature: number;
  seed: number;
  timeoutMs: number;
}

function samplingFields(exp: ThinkingExperiment | undefined) {
  if (!exp) {
    return {
      max_tokens: MAX_TOKENS,
      temperature: 0,
      // 思考モードのあるモデル（LFM3 など）は思考させない
      chat_template_kwargs: { enable_thinking: false },
    };
  }
  return {
    max_tokens: MAX_TOKENS + exp.budget,
    temperature: exp.temperature,
    seed: exp.seed,
    chat_template_kwargs: { enable_thinking: true },
    thinking_budget_tokens: exp.budget,
  };
}

export function startLocalSession(
  { system, tools, history }: SessionRequest,
  url: string = config.localLlmUrl,
  experiment?: ThinkingExperiment,
): LlmSession {
  const messages: Message[] = [
    { role: "system", content: system },
    ...history.flatMap(toMessages),
  ];
  const toolSpecs = tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
  return {
    async next(opts = {}) {
      const res = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "local",
          messages:
            opts.toolChoice === "none" ? withNoToolHint(messages) : messages,
          tools: toolSpecs,
          tool_choice: opts.toolChoice ?? "auto",
          ...samplingFields(experiment),
        }),
        signal: AbortSignal.timeout(experiment?.timeoutMs ?? TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(
          `local LLM ${res.status}: ${(await res.text()).slice(0, 300)}`,
        );
      }
      const choice = ((await res.json()) as ChatResponse).choices?.[0];
      const message = choice?.message;
      if (!message) throw new Error("local LLM returned no message");
      let text = stripToolMarkup(message.content ?? "");
      if (choice.finish_reason === "length") text = cutAtSentence(text);
      const raw = message.tool_calls ?? [];
      if (raw.length > 0) {
        messages.push({
          role: "assistant",
          content: message.content ?? null,
          tool_calls: raw,
        });
      }
      return {
        text,
        calls: raw.map((c) => ({
          id: c.id,
          name: c.function.name,
          args: parseArgs(c.function.arguments),
        })),
      };
    },
    addToolResults(results) {
      for (const { call, result } of results) {
        messages.push({
          role: "tool",
          tool_call_id: call.id ?? call.name,
          content: result,
        });
      }
    },
  };
}
