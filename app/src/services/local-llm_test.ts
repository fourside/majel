import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { NO_TOOL_HINT, startLocalSession } from "./local-llm.ts";
import { toolDefinitions } from "../tools/definitions.ts";

/** llama-server の代わり。受け取ったリクエスト本文を記録し、決まった message を返す */
function fakeServer(messages: object[], status = 200) {
  const bodies: Record<string, any>[] = [];
  let i = 0;
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "http://llm.test/v1/chat/completions");
    bodies.push(JSON.parse(init.body as string));
    const message = messages[Math.min(i++, messages.length - 1)];
    return new Response(
      status === 200 ? JSON.stringify({ choices: [{ message }] }) : "boom",
      { status },
    );
  });
  return bodies;
}

const request = {
  system: "SYS",
  tools: toolDefinitions,
  history: [
    { role: "user" as const, text: "前の質問" },
    { role: "assistant" as const, text: "前の答え" },
    { role: "user" as const, text: "おはよう" },
  ],
};

test("local LLM > sends system, history and tools; returns the text", async () => {
  const bodies = fakeServer([{ content: " おはようございます。 " }]);

  const reply = await startLocalSession(request, "http://llm.test").next();

  assert.deepEqual(reply, { text: "おはようございます。", calls: [] });
  assert.deepEqual(bodies[0]!.messages, [
    { role: "system", content: "SYS" },
    { role: "user", content: "前の質問" },
    { role: "assistant", content: "前の答え" },
    { role: "user", content: "おはよう" },
  ]);
  assert.equal(bodies[0]!.tools.length, toolDefinitions.length);
  assert.deepEqual(bodies[0]!.chat_template_kwargs, { enable_thinking: false });
  assert.equal(bodies[0]!.temperature, 0);
  assert.equal(bodies[0]!.max_tokens, 100);
  assert.equal(bodies[0]!.thinking_budget_tokens, undefined);
  mock.restoreAll();
});

test("local LLM > the thinking experiment turns thinking on and keeps the answer budget", async () => {
  const bodies = fakeServer([{ content: "はい。" }]);
  const exp = { budget: 64, temperature: 0.5, seed: 3, timeoutMs: 60_000 };

  await startLocalSession(request, "http://llm.test", exp).next();

  assert.deepEqual(bodies[0]!.chat_template_kwargs, { enable_thinking: true });
  assert.equal(bodies[0]!.thinking_budget_tokens, 64);
  assert.equal(bodies[0]!.max_tokens, 164);
  assert.equal(bodies[0]!.temperature, 0.5);
  assert.equal(bodies[0]!.seed, 3);
  mock.restoreAll();
});

test("local LLM > returns tool calls and sends tool results back in OpenAI form", async () => {
  const toolCall = {
    id: "call_1",
    type: "function",
    function: { name: "set_timer", arguments: '{"duration":"3分"}' },
  };
  const bodies = fakeServer([
    { content: null, tool_calls: [toolCall] },
    { content: "セットしました。" },
  ]);
  const session = startLocalSession(request, "http://llm.test");

  const first = await session.next();
  assert.deepEqual(first.calls, [
    { id: "call_1", name: "set_timer", args: { duration: "3分" } },
  ]);
  session.addToolResults([
    { call: first.calls[0]!, result: '{"result":"ok"}' },
  ]);
  const second = await session.next();

  assert.equal(second.text, "セットしました。");
  assert.deepEqual(bodies[1]!.messages.slice(-2), [
    { role: "assistant", content: null, tool_calls: [toolCall] },
    { role: "tool", tool_call_id: "call_1", content: '{"result":"ok"}' },
  ]);
  mock.restoreAll();
});

test("local LLM > keeps broken argument JSON as a string so validation rejects it", async () => {
  fakeServer([
    {
      content: null,
      tool_calls: [
        {
          id: "c",
          type: "function",
          function: { name: "set_display", arguments: "{power:" },
        },
      ],
    },
  ]);

  const reply = await startLocalSession(request, "http://llm.test").next();

  assert.equal(reply.calls[0]!.args, "{power:");
  mock.restoreAll();
});

test("local LLM > throws on a server error", async () => {
  fakeServer([{}], 500);

  await assert.rejects(
    startLocalSession(request, "http://llm.test").next(),
    /local LLM 500/,
  );
  mock.restoreAll();
});

test("local LLM > replays tools from earlier turns as tool_calls + tool messages", async () => {
  const bodies = fakeServer([{ content: "はい。" }]);
  const session = startLocalSession(
    {
      system: "SYS",
      tools: toolDefinitions,
      history: [
        { role: "user", text: "3分のタイマー" },
        {
          role: "assistant",
          text: "セットしました。",
          tools: [
            {
              name: "set_timer",
              args: { duration: "3分" },
              result: '{"result":"ok"}',
            },
          ],
        },
        { role: "user", text: "キャンセルして" },
      ],
    },
    "http://llm.test",
  );

  await session.next();

  assert.deepEqual(bodies[0]!.messages.slice(1), [
    { role: "user", content: "3分のタイマー" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "h1_0",
          type: "function",
          function: { name: "set_timer", arguments: '{"duration":"3分"}' },
        },
      ],
    },
    { role: "tool", tool_call_id: "h1_0", content: '{"result":"ok"}' },
    { role: "assistant", content: "セットしました。" },
    { role: "user", content: "キャンセルして" },
  ]);
  mock.restoreAll();
});

test("local LLM > a no-tool request asks for words on the last utterance only, not in later requests", async () => {
  const bodies = fakeServer([
    {
      content: null,
      tool_calls: [
        {
          id: "c1",
          type: "function",
          function: { name: "get_current_time", arguments: "{}" },
        },
      ],
    },
    { content: "おつかれさま。" },
  ]);
  const s = startLocalSession(request, "http://llm.test");
  await s.next();
  s.addToolResults([
    { call: { id: "c1", name: "get_current_time", args: {} }, result: "{}" },
  ]);
  const reply = await s.next({ toolChoice: "none" });

  assert.equal(reply.text, "おつかれさま。");
  assert.equal(bodies[0]!.messages.at(-1).content, "おはよう");
  const users = bodies[1]!.messages.filter(
    (m: { role: string }) => m.role === "user",
  );
  assert.equal(users.at(-1).content, `おはよう${NO_TOOL_HINT}`);
  assert.equal(users[0].content, "前の質問");
  assert.equal(bodies[1]!.tool_choice, "none");
});

test("local LLM > strips leaked think tags from the text", async () => {
  fakeServer([{ content: "外は晴れです。</think>外は晴れです。" }]);
  const reply = await startLocalSession(request, "http://llm.test").next();
  assert.equal(reply.text, "外は晴れです。外は晴れです。");
});
