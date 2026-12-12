// Run from app/: node --test ../scripts/llm-bench/eval/display-legacy_test.ts
// The display helpers now only serve the fake home's phase 3/4 variants; their invariants stay tested.
import { test } from "node:test";
import assert from "node:assert/strict";
import { displayMessage, steppedBrightness, targetBrightness } from "./display-legacy.ts";

test("displayMessage > reads naturally for every combination", () => {
  assert.equal(displayMessage(false), "画面を消しました。");
  assert.equal(displayMessage(true), "画面をつけました。");
  assert.equal(displayMessage(undefined, 30), "明るさを30%にしました。");
  assert.equal(
    displayMessage(true, 80),
    "画面をつけて、明るさを80%にしました。",
  );
  assert.equal(displayMessage(false, 80), "画面を消しました。");
});

test("targetBrightness > with both, the absolute value wins only if it moves the stated way", () => {
  assert.equal(targetBrightness(70, 100, "up"), 100);
  assert.equal(targetBrightness(70, 30, "up"), 90);
  assert.equal(targetBrightness(70, 50, "down"), 50);
  assert.equal(targetBrightness(70, undefined, "down"), 50);
  assert.equal(targetBrightness(70, 40, undefined), 40);
});

test("steppedBrightness > moves one step and stops at the ends", () => {
  assert.equal(steppedBrightness(70, "down"), 50);
  assert.equal(steppedBrightness(70, "up"), 90);
  assert.equal(steppedBrightness(90, "up"), 100);
  assert.equal(steppedBrightness(100, "up"), 100);
  assert.equal(steppedBrightness(20, "down"), 10);
  assert.equal(steppedBrightness(10, "down"), 10);
});


test("steppedBrightness > never moves the other way and stays in 0..100 (every value)", () => {
  for (let current = 0; current <= 100; current++) {
    const down = steppedBrightness(current, "down");
    const up = steppedBrightness(current, "up");
    assert.ok(down >= 0 && down <= current, `down from ${current}`);
    assert.ok(up <= 100 && up >= current, `up from ${current}`);
  }
});

test("steppedBrightness > below the relative floor, darker is a no-op (was: 5 -> 10)", () => {
  for (const [current, down, up] of [
    [0, 0, 20],
    [5, 5, 25],
    [9, 9, 29],
    [10, 10, 30],
    [20, 10, 40],
    [99, 79, 100],
    [100, 80, 100],
  ] as const) {
    assert.equal(
      steppedBrightness(current, "down"),
      down,
      `down from ${current}`,
    );
    assert.equal(steppedBrightness(current, "up"), up, `up from ${current}`);
  }
});

test("targetBrightness > never moves against the stated direction (every value)", () => {
  for (let current = 0; current <= 100; current++)
    for (const absolute of [undefined, ...Array.from({ length: 101 }, (_, i) => i)])
      for (const change of ["up", "down"] as const) {
        const next = targetBrightness(current, absolute, change)!;
        assert.ok(change === "up" ? next >= current : next <= current, `${current} ${absolute} ${change}`);
      }
});
