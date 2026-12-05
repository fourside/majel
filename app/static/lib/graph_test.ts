import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateBars } from "./graph.ts";

test("calculateBars > null returns 24 dim bars", () => {
  const bars = calculateBars(null);
  assert.deepStrictEqual(bars.length, 24);
  assert.deepStrictEqual(bars[0].dim, true);
  assert.deepStrictEqual(bars[0].height, 6);
});

test("calculateBars > empty array returns 24 dim bars", () => {
  const bars = calculateBars([]);
  assert.deepStrictEqual(bars.length, 24);
  assert.deepStrictEqual(bars[0].dim, true);
});

test("calculateBars > single value scales to max + min", () => {
  const bars = calculateBars([100]);
  assert.deepStrictEqual(bars.length, 1);
  assert.deepStrictEqual(bars[0].dim, false);
  assert.deepStrictEqual(bars[0].height, 32 + 8); // maxHeight + minHeight
});

test("calculateBars > zero value gets minHeight", () => {
  const bars = calculateBars([0, 100]);
  assert.deepStrictEqual(bars[0].height, 8); // 0/100 * 32 + 8
  assert.deepStrictEqual(bars[1].height, 40); // 100/100 * 32 + 8
});

test("calculateBars > custom dimensions", () => {
  const bars = calculateBars([50, 100], 20, 4, 3);
  assert.deepStrictEqual(bars[0].height, 14); // 50/100 * 20 + 4
  assert.deepStrictEqual(bars[1].height, 24); // 100/100 * 20 + 4
});

test("calculateBars > all zeros uses minimum of 1 for max", () => {
  const bars = calculateBars([0, 0, 0]);
  assert.deepStrictEqual(bars.length, 3);
  assert.deepStrictEqual(bars[0].dim, false);
  assert.deepStrictEqual(bars[0].height, 8); // 0/1 * 32 + 8
});
