import type { LlmSession, LocalSessionRequest, ToolChoice } from "./llm.ts";
import { failureOf, ProviderError } from "./provider-error.ts";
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

export interface Endpoint {
  name: string;
  url: string;
  headers: Readonly<Record<string, string>>;
  body: Readonly<Record<string, unknown>>;
  maxTokens: number;
  timeoutMs: number;
}

export function localEndpoint(url: string): Endpoint {
  return {
    name: "local LLM",
    url: `${url}/v1/chat/completions`,
    headers: {},
    body: {
      model: "local",
      temperature: 0,
      chat_template_kwargs: { enable_thinking: false },
    },
    maxTokens: 100,
    timeoutMs: 30_000,
  };
}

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
    message?: { content?: string | null; tool_calls?: RawToolCall[] | null };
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

export function promptOf({
  system,
  tools,
  history,
  utterance,
  memory,
}: LocalSessionRequest) {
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
  return { messages, toolSpecs };
}

function chatBody(
  endpoint: Endpoint,
  messages: Message[],
  toolSpecs: object[],
  toolChoice: ToolChoice,
  maxTokens: number,
): string {
  return JSON.stringify({
    ...endpoint.body,
    messages,
    tools: toolSpecs,
    tool_choice: toolChoice,
    max_tokens: maxTokens,
  });
}

async function post(endpoint: Endpoint, body: string): Promise<Response> {
  try {
    return await fetch(endpoint.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...endpoint.headers },
      body,
      signal: AbortSignal.timeout(endpoint.timeoutMs),
    });
  } catch (e) {
    const kind =
      e instanceof DOMException && e.name === "TimeoutError"
        ? "timeout"
        : "network";
    throw new ProviderError(kind, `${endpoint.name} ${kind}: ${String(e)}`);
  }
}

export const WARM_TRIES = 60;
export const WARM_WAIT_MS = 5000;

export async function warmLocalSession(
  request: LocalSessionRequest,
  url: string,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  const { messages, toolSpecs } = promptOf(request);
  const endpoint = localEndpoint(url);
  for (let i = 1; ; i++) {
    const res = await post(
      endpoint,
      chatBody(endpoint, messages, toolSpecs, "auto", 1),
    ).catch(() => null);
    if (res?.ok) return;
    if (i >= WARM_TRIES)
      throw new Error(`local LLM not ready: ${res ? res.status : "no answer"}`);
    await wait(WARM_WAIT_MS);
  }
}

export function startLocalSession(
  request: LocalSessionRequest,
  url: string,
): LlmSession {
  return startChatSession(request, localEndpoint(url));
}

export function startChatSession(
  request: LocalSessionRequest,
  endpoint: Endpoint,
): LlmSession {
  const { messages, toolSpecs } = promptOf(request);
  return {
    async next(opts = {}) {
      const res = await post(
        endpoint,
        chatBody(
          endpoint,
          opts.toolChoice === "none" ? withNoToolHint(messages) : messages,
          toolSpecs,
          opts.toolChoice ?? "auto",
          endpoint.maxTokens,
        ),
      );
      if (!res.ok) {
        throw new ProviderError(
          failureOf(res.status),
          `${endpoint.name} ${res.status}: ${(await res.text()).slice(0, 300)}`,
        );
      }
      const choice = ((await res.json().catch(() => ({}))) as ChatResponse)
        .choices?.[0];
      const message = choice?.message;
      if (!message)
        throw new ProviderError(
          "bad_response",
          `${endpoint.name} returned no message`,
        );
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
