import { test } from "node:test";
import assert from "node:assert/strict";
import { cutAtSentence, stripToolMarkup } from "./local-llm.ts";

test("cutAtSentence > drops the unfinished tail of a truncated reply", () => {
  assert.equal(
    cutAtSentence("晴れです。最高気温は12度で、明日は"),
    "晴れです。",
  );
});

test("cutAtSentence > keeps text with no sentence end", () => {
  assert.equal(cutAtSentence("晴れ"), "晴れ");
});

test("stripToolMarkup > removes tool-call markup written as text (small models write <tool_call> even on a no-tool turn)", () => {
  assert.equal(
    stripToolMarkup(
      "<tool_call>\n<function=pause_audio>\n</function>\n</tool_call>",
    ),
    "",
  );
  assert.equal(
    stripToolMarkup("再開します。<tool_call><function=pause_audio>"),
    "再開します。",
  );
  assert.equal(stripToolMarkup("<|im_end|>はい。"), "はい。");
});
