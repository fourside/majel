import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { _resetBusy, generateContent } from "./gemini.ts";

const ok = {
  candidates: [{ content: { role: "model", parts: [{ text: "hi" }] } }],
};
const req = { contents: [{ role: "user" as const, parts: [{ text: "x" }] }] };

function fakeFetch(statusFor: (model: string) => number) {
  _resetBusy();
  const calls: string[] = [];
  mock.method(globalThis, "fetch", async (url: string) => {
    const model = /models\/([^:]+):/.exec(url)![1];
    calls.push(model);
    const status = statusFor(model);
    return new Response(status === 200 ? JSON.stringify(ok) : "{}", { status });
  });
  return calls;
}

test("generateContent > falls back to the next model when one stays busy after one retry", async () => {
  const calls = fakeFetch((m) => (m === "busy" ? 503 : 200));
  const res = await generateContent("test-key", ["busy", "spare"], req);
  assert.equal(res.candidates?.[0]?.content?.parts[0].text, "hi");
  assert.deepEqual(calls, ["busy", "busy", "spare"]);
  mock.restoreAll();
});

test("generateContent > does not retry or fall back on a client error", async () => {
  const calls = fakeFetch(() => 400);
  await assert.rejects(
    generateContent("test-key", ["a", "b"], req),
    /Gemini a 400/,
  );
  assert.deepEqual(calls, ["a"]);
  mock.restoreAll();
});

test("generateContent > falls back to the next model on a timeout (a busy free tier may not answer at all)", async () => {
  _resetBusy();
  const calls: string[] = [];
  mock.method(globalThis, "fetch", async (url: string) => {
    const model = /models\/([^:]+):/.exec(url)![1];
    calls.push(model);
    if (model === "slow") throw new DOMException("timeout", "TimeoutError");
    return new Response(JSON.stringify(ok), { status: 200 });
  });
  const res = await generateContent("test-key", ["slow", "spare"], req);
  assert.equal(res.candidates?.[0]?.content?.parts[0].text, "hi");
  assert.deepEqual(calls, ["slow", "spare"]);
  mock.restoreAll();
});

test("generateContent > skips a model that was just busy", async () => {
  const calls = fakeFetch((m) => (m === "busy" ? 503 : 200));
  await generateContent("test-key", ["busy", "spare"], req);
  calls.length = 0;
  await generateContent("test-key", ["busy", "spare"], req);
  assert.deepEqual(calls, ["spare"]);
  mock.restoreAll();
});
