import { test } from "node:test";
import assert from "node:assert/strict";
import { phaseLabels, phaseToLabel } from "./status.ts";

test("phaseToLabel > known phase returns label", () => {
  assert.deepStrictEqual(phaseToLabel("listening"), "ききとりちゅう...");
});

test("phaseToLabel > done returns たいきちゅう", () => {
  assert.deepStrictEqual(phaseToLabel("done"), "たいきちゅう");
});

test("phaseToLabel > unknown phase returns phase string", () => {
  assert.deepStrictEqual(phaseToLabel("unknown_phase"), "unknown_phase");
});

test("phaseLabels > has all 6 phases", () => {
  const keys = Object.keys(phaseLabels);
  assert.deepStrictEqual(keys.length, 6);
  assert.deepStrictEqual(keys.sort(), [
    "done",
    "followup",
    "listening",
    "speaking",
    "thinking",
    "transcribing",
  ]);
});
