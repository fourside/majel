import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { HAIKU, startAnthropicSession } from "./anthropic.ts";
import { NO_TOOL_HINT } from "./local-llm.ts";
import { ProviderError } from "./provider-error.ts";
import { toolDefinitions } from "../tools/definitions.ts";
import type { Done } from "../tools/receipt.ts";

const okReceipt: Done = { kind: "done", changed: true, spoken: "ok" };

function fakeApi(responses: object[], status = 200) {
  const sent: { headers: Record<string, string>; body: Record<string, any> }[] =
    [];
  let i = 0;
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    sent.push({
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string),
    });
    const r = responses[Math.min(i++, responses.length - 1)];
    return new Response(status === 200 ? JSON.stringify(r) : "busy", {
      status,
    });
  });
  return sent;
}

const request = {
  system: "SYS",
  tools: toolDefinitions,
  history: [
    {
      utterance: "3分のタイマー",
      attempts: [
        {
          kind: "executed" as const,
          command: { kind: "set_timer" as const, seconds: 180, label: null },
          receipt: okReceipt,
        },
      ],
      reply: "セットしました。",
    },
  ],
  utterance: "おはよう",
};

test("anthropic > sends the same system, tools and history as the local model, in Messages form", async () => {
  const sent = fakeApi([
    {
      content: [{ type: "text", text: " おはようございます。 " }],
      stop_reason: "end_turn",
    },
  ]);

  const reply = await startAnthropicSession(request, "KEY", HAIKU).next({
    toolChoice: "required",
  });

  assert.deepEqual(reply, { text: "おはようございます。", calls: [] });
  const { headers, body } = sent[0]!;
  assert.equal(headers["x-api-key"], "KEY");
  assert.equal(body.system, "SYS");
  assert.equal(body.model, HAIKU.model);
  assert.deepEqual(body.tool_choice, { type: "any" });
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal(body.temperature, undefined);
  assert.equal(body.tools.length, toolDefinitions.length);
  assert.ok(body.tools.every((t: any) => t.input_schema && !t.parameters));
  assert.deepEqual(body.messages, [
    { role: "user", content: "3分のタイマー" },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "h1_0",
          name: "set_timer",
          input: { duration: "3分" },
        },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "h1_0",
          content: '{"result":"ok"}',
        },
      ],
    },
    { role: "assistant", content: "セットしました。" },
    { role: "user", content: "おはよう" },
  ]);
  mock.restoreAll();
});

test("anthropic > returns tool calls and sends every result of a round back in one user message", async () => {
  const uses = [
    { type: "tool_use", id: "tu_1", name: "get_current_time", input: {} },
    { type: "tool_use", id: "tu_2", name: "get_environment", input: {} },
  ];
  const sent = fakeApi([
    { content: uses, stop_reason: "tool_use" },
    { content: [{ type: "text", text: "2時です。" }], stop_reason: "end_turn" },
  ]);
  const session = startAnthropicSession(
    { ...request, history: [] },
    "KEY",
    HAIKU,
  );

  const first = await session.next();
  assert.deepEqual(
    first.calls.map((c) => c.id),
    ["tu_1", "tu_2"],
  );
  session.addToolResults([
    {
      kind: "executed",
      id: "tu_1",
      command: { kind: "get_current_time" },
      receipt: { kind: "read", of: "time", data: { datetime: "14:05" } },
    },
    { kind: "denied", call: first.calls[1]!, by: "gate", reason: "not asked" },
  ]);
  const second = await session.next({ toolChoice: "none" });

  assert.equal(second.text, "2時です。");
  const msgs = sent[1]!.body.messages;
  assert.deepEqual(msgs.at(-2), { role: "assistant", content: uses });
  assert.deepEqual(
    msgs.at(-1).content.map((b: any) => b.tool_use_id),
    ["tu_1", "tu_2"],
  );
  assert.equal(msgs[0].content, `おはよう${NO_TOOL_HINT}`);
  assert.deepEqual(sent[1]!.body.tool_choice, { type: "none" });
  mock.restoreAll();
});

test("anthropic > a refusal is a failure, never an empty answer", async () => {
  fakeApi([{ content: [], stop_reason: "refusal" }]);
  await assert.rejects(
    startAnthropicSession(request, "KEY", HAIKU).next(),
    (e) => e instanceof ProviderError && e.failure === "refused",
  );
  mock.restoreAll();
});

test("anthropic > HTTP failures are classified", async () => {
  for (const [status, failure] of [
    [429, "rate_limited"],
    [529, "server"],
    [401, "auth"],
    [400, "bad_request"],
  ] as const) {
    fakeApi([{}], status);
    await assert.rejects(
      startAnthropicSession(request, "KEY", HAIKU).next(),
      (e) => e instanceof ProviderError && e.failure === failure,
    );
    mock.restoreAll();
  }
});

test("anthropic > a reply cut by max_tokens ends at the last full sentence", async () => {
  fakeApi([
    {
      content: [{ type: "text", text: "晴れです。最高は12度で" }],
      stop_reason: "max_tokens",
    },
  ]);
  const reply = await startAnthropicSession(request, "KEY", HAIKU).next();
  assert.equal(reply.text, "晴れです。");
  mock.restoreAll();
});
