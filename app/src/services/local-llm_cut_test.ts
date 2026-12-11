import { test } from "node:test";
import assert from "node:assert/strict";
import { cutAtSentence } from "./local-llm.ts";

test("cutAtSentence > drops the unfinished tail of a truncated reply", () => {
  assert.equal(
    cutAtSentence("晴れです。最高気温は12度で、明日は"),
    "晴れです。",
  );
});

test("cutAtSentence > keeps text with no sentence end", () => {
  assert.equal(cutAtSentence("晴れ"), "晴れ");
});
