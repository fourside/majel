import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { geminiClient, geminiSessions } from "./gemini.ts";

const ok = {
  candidates: [{ content: { role: "model", parts: [{ text: "hi" }] } }],
};
const req = { contents: [{ role: "user" as const, parts: [{ text: "x" }] }] };

function fakeFetch(statusFor: (model: string) => number) {
  const calls: string[] = [];
  mock.method(globalThis, "fetch", async (url: string) => {
    const model = /models\/([^:]+):/.exec(url)![1];
    calls.push(model);
    const status = statusFor(model);
    return new Response(status === 200 ? JSON.stringify(ok) : "{}", { status });
  });
  return calls;
}

test("geminiClient > falls back to the next model when one stays busy after one retry", async () => {
  const calls = fakeFetch((m) => (m === "busy" ? 503 : 200));
  const res = await geminiClient("test-key")(["busy", "spare"], req);
  assert.equal(res.candidates?.[0]?.content?.parts[0].text, "hi");
  assert.deepEqual(calls, ["busy", "busy", "spare"]);
  mock.restoreAll();
});

test("geminiClient > does not retry or fall back on a client error", async () => {
  const calls = fakeFetch(() => 400);
  await assert.rejects(
    geminiClient("test-key")(["a", "b"], req),
    /Gemini a 400/,
  );
  assert.deepEqual(calls, ["a"]);
  mock.restoreAll();
});

test("geminiClient > falls back to the next model on a timeout (a busy free tier may not answer at all)", async () => {
  const calls: string[] = [];
  mock.method(globalThis, "fetch", async (url: string) => {
    const model = /models\/([^:]+):/.exec(url)![1];
    calls.push(model);
    if (model === "slow") throw new DOMException("timeout", "TimeoutError");
    return new Response(JSON.stringify(ok), { status: 200 });
  });
  const res = await geminiClient("test-key")(["slow", "spare"], req);
  assert.equal(res.candidates?.[0]?.content?.parts[0].text, "hi");
  assert.deepEqual(calls, ["slow", "spare"]);
  mock.restoreAll();
});

test("geminiClient > skips a busy model for five minutes, then tries it again", async () => {
  const calls = fakeFetch((m) => (m === "busy" ? 503 : 200));
  let t = 0;
  const generate = geminiClient("test-key", () => t);
  await generate(["busy", "spare"], req);
  calls.length = 0;
  t = 5 * 60_000 - 1;
  await generate(["busy", "spare"], req);
  assert.deepEqual(calls, ["spare"]);
  calls.length = 0;
  t = 5 * 60_000;
  await generate(["busy", "spare"], req);
  assert.deepEqual(calls, ["busy", "busy", "spare"]);
  mock.restoreAll();
});

test("geminiClient > when every model is cooling down, it still tries the last one", async () => {
  let status = 503;
  const calls = fakeFetch(() => status);
  const generate = geminiClient("test-key", () => 0);
  await assert.rejects(generate(["a", "b"], req), /busy|503/);
  calls.length = 0;
  status = 200;
  const res = await generate(["a", "b"], req);
  assert.equal(res.candidates?.[0]?.content?.parts[0].text, "hi");
  assert.deepEqual(calls, ["b"]);
  mock.restoreAll();
});

test("geminiSessions > a model that was busy in one turn is skipped in the next", async () => {
  let first: string | undefined;
  const calls = fakeFetch((m) => {
    first ??= m;
    return m === first ? 503 : 200;
  });
  const start = geminiSessions("test-key");
  const request = { system: "s", tools: [], history: [], utterance: "u" };
  await start(request).next();
  calls.length = 0;
  await start(request).next();
  assert.equal(calls.includes(first!), false);
  assert.equal(calls.length, 1);
  mock.restoreAll();
});
