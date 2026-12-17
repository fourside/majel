import type { StartSession } from "./llm.ts";
import { type Endpoint, startChatSession } from "./local-llm.ts";

export interface WorkersAiModel {
  id: string;
  body: Readonly<Record<string, unknown>>;
  maxTokens: number;
}

const NO_THINKING = { chat_template_kwargs: { enable_thinking: false } };

export const WORKERS_AI_MODELS: Readonly<Record<string, WorkersAiModel>> = {
  "glm-4.7-flash": {
    id: "@cf/zai-org/glm-4.7-flash",
    body: NO_THINKING,
    maxTokens: 100,
  },
  "gemma-4-26b": {
    id: "@cf/google/gemma-4-26b-a4b-it",
    body: NO_THINKING,
    maxTokens: 100,
  },
};

const TIMEOUT_MS = 30_000;

export function workersAiEndpoint(
  accountId: string,
  token: string,
  model: WorkersAiModel,
): Endpoint {
  return {
    name: `workers-ai ${model.id}`,
    url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`,
    headers: { Authorization: `Bearer ${token}` },
    body: { model: model.id, temperature: 0, ...model.body },
    maxTokens: model.maxTokens,
    timeoutMs: TIMEOUT_MS,
  };
}

export function workersAiSessions(
  accountId: string,
  token: string,
  model: WorkersAiModel,
): StartSession {
  const endpoint = workersAiEndpoint(accountId, token, model);
  return (request) => startChatSession(request, endpoint);
}
