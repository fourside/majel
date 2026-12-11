import { config } from "../config.ts";
import type { LlmSession, SessionRequest, Turn } from "./llm.ts";

/**
 * ローカルの llama-server（OpenAI 互換 /v1/chat/completions）用のセッション。
 * 「OpenAI 互換」は HTTP の形式のことで、通信先はローカルのみ。API キーは使わない
 */

const TIMEOUT_MS = 30_000;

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

export function startLocalSession(
  { system, tools, history }: SessionRequest,
  url: string = config.localLlmUrl,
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
    async next() {
      const res = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "local",
          messages,
          tools: toolSpecs,
          max_tokens: 256,
          temperature: 0,
          // 思考モードのあるモデル（LFM3 など）は思考させない
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(
          `local LLM ${res.status}: ${(await res.text()).slice(0, 300)}`,
        );
      }
      const message = ((await res.json()) as ChatResponse).choices?.[0]
        ?.message;
      if (!message) throw new Error("local LLM returned no message");
      const raw = message.tool_calls ?? [];
      if (raw.length > 0) {
        messages.push({
          role: "assistant",
          content: message.content ?? null,
          tool_calls: raw,
        });
      }
      return {
        text: (message.content ?? "").trim(),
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
