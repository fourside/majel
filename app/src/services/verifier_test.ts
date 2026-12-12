import { test, mock } from "node:test";
import assert from "node:assert/strict";
import {
  describe,
  llamaVerifier,
  parseDecision,
  type SemanticVerifier,
  verifyWithTimeout,
} from "./verifier.ts";

test("verifier > only a clear yes accepts; anything else is not an accept", () => {
  assert.equal(parseDecision("はい"), "accept");
  assert.equal(parseDecision("はい。"), "accept");
  assert.equal(parseDecision("いいえ"), "reject");
  assert.equal(parseDecision("わからない"), "abstain");
  assert.equal(parseDecision(""), "abstain");
  assert.equal(parseDecision("たぶんはい"), "abstain");
});

test("verifier > the judge sees the operation in words, not tool names", () => {
  assert.equal(
    describe({ name: "stop_audio", args: {} }),
    "再生中の音楽や音を止める",
  );
  assert.equal(
    describe({ name: "set_timer", args: { duration: "5分", label: "パスタ" } }),
    "パスタのタイマーを5分でセットする",
  );
});

test("verifier > asks a llama-server with no tools and reads the one-word answer", async () => {
  const bodies: Record<string, unknown>[] = [];
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "いいえ" } }] }),
    );
  });
  const r = await llamaVerifier("http://llm.test").verify(
    {
      utterance: "5分のタイマーって言われた",
      call: { name: "set_timer", args: { duration: "5分" } },
    },
    AbortSignal.timeout(1000),
  );
  mock.restoreAll();
  assert.equal(r.decision, "reject");
  assert.equal(bodies[0]!.tools, undefined);
  assert.match(
    JSON.stringify(bodies[0]!.messages),
    /5分のタイマーって言われた/,
  );
});

test("verifier > an error or a timeout is an abstain (never an accept)", async () => {
  const broken: SemanticVerifier = {
    verify: async () => {
      throw new Error("down");
    },
  };
  const slow: SemanticVerifier = {
    verify: (_i, signal) =>
      new Promise((_r, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted"))),
      ),
  };
  const input = {
    utterance: "音楽止めて",
    call: { name: "stop_audio", args: {} },
  };
  assert.equal(
    (await verifyWithTimeout(broken, input, 1000)).decision,
    "abstain",
  );
  assert.equal((await verifyWithTimeout(slow, input, 20)).decision, "abstain");
});
