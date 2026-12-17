import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { WORKERS_AI_MODELS, workersAiSessions } from "./workers-ai.ts";
import { ProviderError } from "./provider-error.ts";
import { toolDefinitions } from "../tools/definitions.ts";

const request = {
  system: "SYS",
  tools: toolDefinitions,
  history: [],
  utterance: "3分のタイマー",
};

function fakeCloudflare(status: number, body: object) {
  const sent: { url: string; init: RequestInit }[] = [];
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  });
  return sent;
}

test("workers-ai > calls the account's OpenAI-compatible endpoint with the token and the model's own options", async () => {
  const sent = fakeCloudflare(200, {
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          content: null,
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: { name: "set_timer", arguments: '{"duration":"3分"}' },
            },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 900, completion_tokens: 20 },
  });
  const model = WORKERS_AI_MODELS["glm-4.7-flash"]!;

  const reply = await workersAiSessions(
    "ACC",
    "TOKEN",
    model,
  )(request).next({
    toolChoice: "required",
  });

  assert.deepEqual(reply.calls, [
    { id: "call_1", name: "set_timer", args: { duration: "3分" } },
  ]);
  const { url, init } = sent[0]!;
  assert.equal(
    url,
    "https://api.cloudflare.com/client/v4/accounts/ACC/ai/v1/chat/completions",
  );
  assert.equal(
    (init.headers as Record<string, string>).Authorization,
    "Bearer TOKEN",
  );
  const body = JSON.parse(init.body as string);
  assert.equal(body.model, model.id);
  assert.equal(body.tool_choice, "required");
  assert.equal(body.temperature, 0);
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(body.max_tokens, model.maxTokens);
  mock.restoreAll();
});

test("workers-ai > a spent free allocation, a paid-only model and a bad token are told apart", async () => {
  for (const [status, failure] of [
    [429, "rate_limited"],
    [403, "auth"],
    [503, "server"],
  ] as const) {
    fakeCloudflare(status, { errors: [{ code: 5035 }] });
    await assert.rejects(
      workersAiSessions(
        "ACC",
        "T",
        WORKERS_AI_MODELS["gemma-4-26b"]!,
      )(request).next(),
      (e) => e instanceof ProviderError && e.failure === failure,
    );
    mock.restoreAll();
  }
});

test("workers-ai > a timeout is a failure of its own", async () => {
  mock.method(globalThis, "fetch", async () => {
    throw new DOMException("The operation timed out.", "TimeoutError");
  });
  await assert.rejects(
    workersAiSessions(
      "ACC",
      "T",
      WORKERS_AI_MODELS["gemma-4-26b"]!,
    )(request).next(),
    (e) => e instanceof ProviderError && e.failure === "timeout",
  );
  mock.restoreAll();
});

test("workers-ai > a response without a message is a bad response, not an empty answer", async () => {
  fakeCloudflare(200, { result: {}, success: true });
  await assert.rejects(
    workersAiSessions(
      "ACC",
      "T",
      WORKERS_AI_MODELS["gemma-4-26b"]!,
    )(request).next(),
    (e) => e instanceof ProviderError && e.failure === "bad_response",
  );
  mock.restoreAll();
});
