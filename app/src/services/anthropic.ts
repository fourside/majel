import type {
  LlmSession,
  SessionRequest,
  StartSession,
  ToolChoice,
} from "./llm.ts";
import type { Transcript } from "./conversation.ts";
import { callOf, pastToolResultText, toolResultValue } from "./disposition.ts";
import { cutAtSentence, NO_TOOL_HINT } from "./local-llm.ts";
import { failureOf, ProviderError } from "./provider-error.ts";

const URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2026-10-21";

export interface AnthropicModel {
  model: string;
  options: Readonly<Record<string, unknown>>;
  maxTokens: number;
  timeoutMs: number;
}

export const HAIKU: AnthropicModel = {
  model: "claude-haiku-5-5",
  options: { thinking: { type: "disabled" } },
  maxTokens: 100,
  timeoutMs: 30_000,
};

type Block =
  | { type: "text"; text: string }
  | { type: "thinking" | "redacted_thinking" }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string };

interface Message {
  role: "user" | "assistant";
  content: string | Block[];
}

interface MessagesResponse {
  content?: Block[];
  stop_reason?: string;
}

function messagesOf(e: Transcript, index: number): Message[] {
  const tools = e.attempts.flatMap((attempt, j): Message[] => {
    const id = `h${index}_${j}`;
    const call = callOf(attempt);
    return [
      {
        role: "assistant",
        content: [{ type: "tool_use", id, name: call.name, input: call.args }],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            content: pastToolResultText(attempt),
          },
        ],
      },
    ];
  });
  return [
    { role: "user", content: e.utterance },
    ...tools,
    { role: "assistant", content: e.reply },
  ];
}

const CHOICE: Record<ToolChoice, { type: string }> = {
  auto: { type: "auto" },
  none: { type: "none" },
  required: { type: "any" },
};

function withNoToolHint(messages: Message[]): Message[] {
  const last = messages.findLastIndex(
    (m) => m.role === "user" && typeof m.content === "string",
  );
  return messages.map((m, i) =>
    i === last ? { ...m, content: m.content + NO_TOOL_HINT } : m,
  );
}

export function anthropicSessions(
  apiKey: string,
  model: AnthropicModel,
): StartSession {
  return (request) => startAnthropicSession(request, apiKey, model);
}

export function startAnthropicSession(
  { system, tools, history, utterance }: SessionRequest,
  apiKey: string,
  model: AnthropicModel,
): LlmSession {
  const messages: Message[] = [
    ...history.flatMap((e, i) => messagesOf(e, i + 1)),
    { role: "user", content: utterance },
  ];
  const toolSpecs = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
  const name = `anthropic ${model.model}`;
  return {
    async next(opts = {}) {
      const choice = opts.toolChoice ?? "auto";
      let res: Response;
      try {
        res = await fetch(URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": API_VERSION,
          },
          body: JSON.stringify({
            ...model.options,
            model: model.model,
            max_tokens: model.maxTokens,
            system,
            messages: choice === "none" ? withNoToolHint(messages) : messages,
            tools: toolSpecs,
            tool_choice: CHOICE[choice],
          }),
          signal: AbortSignal.timeout(model.timeoutMs),
        });
      } catch (e) {
        const kind =
          e instanceof DOMException && e.name === "TimeoutError"
            ? "timeout"
            : "network";
        throw new ProviderError(kind, `${name} ${kind}: ${String(e)}`);
      }
      if (!res.ok)
        throw new ProviderError(
          failureOf(res.status),
          `${name} ${res.status}: ${(await res.text()).slice(0, 300)}`,
        );
      const body = (await res.json().catch(() => ({}))) as MessagesResponse;
      if (body.stop_reason === "refusal")
        throw new ProviderError("refused", `${name} refused`);
      if (!body.content)
        throw new ProviderError("bad_response", `${name} returned no content`);
      const { content } = body;
      const uses = content.flatMap((b) => (b.type === "tool_use" ? [b] : []));
      let text = content
        .flatMap((b) => (b.type === "text" ? [b.text] : []))
        .join("")
        .trim();
      if (body.stop_reason === "max_tokens") text = cutAtSentence(text);
      if (uses.length > 0) messages.push({ role: "assistant", content });
      return {
        text,
        calls: uses.map((u) => ({ id: u.id, name: u.name, args: u.input })),
      };
    },
    addToolResults(dispositions) {
      if (dispositions.length === 0) return;
      messages.push({
        role: "user",
        content: dispositions.map((d) => ({
          type: "tool_result",
          tool_use_id: callOf(d).id ?? callOf(d).name,
          content: JSON.stringify(toolResultValue(d)),
        })),
      });
    },
  };
}
