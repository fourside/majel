import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { startLocalSession } from "./local-llm.ts";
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
