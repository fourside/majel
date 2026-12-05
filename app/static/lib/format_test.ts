import { test } from "node:test";
import assert from "node:assert/strict";
import { formatSensorValue } from "./format.ts";

// ── formatSensorValue ──

test("formatSensorValue > null returns placeholder", () => {
  assert.deepStrictEqual(formatSensorValue(null, "°C"), "--°C");
});

test("formatSensorValue > undefined returns placeholder", () => {
  assert.deepStrictEqual(formatSensorValue(undefined, "%"), "--%");
});

test("formatSensorValue > integer with 0 decimals", () => {
  assert.deepStrictEqual(formatSensorValue(25, "°C"), "25°C");
});

test("formatSensorValue > float with 1 decimal", () => {
  assert.deepStrictEqual(formatSensorValue(25.34, "°C", 1), "25.3°C");
});

test("formatSensorValue > zero value is valid", () => {
  assert.deepStrictEqual(formatSensorValue(0, "lx"), "0lx");
});
