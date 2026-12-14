import type { LlmSession, LocalSessionRequest } from "./llm.ts";
import type { Transcript } from "./conversation.ts";
import {
  type Attempt,
  callOf,
  pastToolResultText,
  toolResultValue,
} from "./disposition.ts";

let renderedWith!: (memory: LocalOnlyContext, utterance: string) => string;
let textOf!: (memory: LocalOnlyContext) => string;

export function groundingText(memory: LocalOnlyContext): string {
  return textOf(memory);
}

export class LocalOnlyContext {
  readonly #text: string;
  readonly lines: number;
  readonly chars: number;

  constructor(header: string, lines: readonly string[]) {
    this.#text = [header, ...lines].join("\n");
    this.lines = lines.length;
    this.chars = this.#text.length;
  }

  static {
    renderedWith = (memory, utterance) => `${memory.#text}\n\n${utterance}`;
    textOf = (memory) => memory.#text;
  }
}

const TIMEOUT_MS = 30_000;
const MAX_TOKENS = 100;

export const NO_TOOL_HINT = "（ツールは使わず、言葉だけで短く答えてください）";

function withNoToolHint(messages: Message[]): Message[] {
  const last = messages.findLastIndex((m) => m.role === "user");
  return messages.map((m, i) =>
    i === last && m.role === "user"
      ? { ...m, content: m.content + NO_TOOL_HINT }
      : m,
  );
}

export function stripToolMarkup(text: string): string {
  return text
    .replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "")
    .replace(/<\|[^|>]*\|>/g, "")
    .replace(/<think>[\s\S]*?(<\/think>|$)|<\/think>/g, "")
    .trim();
}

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

function parseArgs(json: string): unknown {
  try {
    return JSON.parse(json || "{}");
  } catch {
    return json;
  }
}

type Turn =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; tools: readonly Attempt[] };

function turnsOf(e: Transcript): Turn[] {
  return [
    { role: "user", text: e.utterance },
    { role: "assistant", text: e.reply, tools: e.attempts },
  ];
}

function toMessages(turn: Turn, index: number): Message[] {
  if (turn.role === "user") return [{ role: "user", content: turn.text }];
  const tools = turn.tools.flatMap((attempt, j): Message[] => {
    const id = `h${index}_${j}`;
    const call = callOf(attempt);
    return [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id,
            type: "function",
            function: {
              name: call.name,
              arguments: JSON.stringify(call.args),
            },
          },
        ],
      },
      { role: "tool", tool_call_id: id, content: pastToolResultText(attempt) },
    ];
  });
  return [...tools, { role: "assistant", content: turn.text }];
}

export function startLocalSession(
  { system, tools, history, utterance, memory }: LocalSessionRequest,
  url: string,
): LlmSession {
  const messages: Message[] = [
    { role: "system", content: system },
    ...history.flatMap(turnsOf).flatMap(toMessages),
    {
      role: "user",
      content: memory ? renderedWith(memory, utterance) : utterance,
    },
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
          max_tokens: MAX_TOKENS,
          temperature: 0,
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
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
    addToolResults(dispositions) {
      for (const d of dispositions) {
        messages.push({
          role: "tool",
          tool_call_id: callOf(d).id ?? callOf(d).name,
          content: JSON.stringify(toolResultValue(d)),
        });
      }
    },
  };
}
