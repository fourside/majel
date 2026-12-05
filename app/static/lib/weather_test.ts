import { test } from "node:test";
import assert from "node:assert/strict";
import { wmoCodeToIcon, formatTemperature } from "./weather.ts";

// ── wmoCodeToIcon ──

test("wmoCodeToIcon > known code returns image path", () => {
  assert.deepStrictEqual(wmoCodeToIcon(0), "/images/weather/sunny.gif");
});

test("wmoCodeToIcon > thunderstorm code", () => {
  assert.deepStrictEqual(wmoCodeToIcon(95), "/images/weather/thunder.gif");
});

test("wmoCodeToIcon > unknown code returns unknown", () => {
  assert.deepStrictEqual(wmoCodeToIcon(999), "/images/weather/cloudy.gif");
});

// ── formatTemperature ──

test("formatTemperature > rounds to integer", () => {
  assert.deepStrictEqual(formatTemperature(25.7), "26°C");
});

test("formatTemperature > negative temperature", () => {
  assert.deepStrictEqual(formatTemperature(-3.2), "-3°C");
});

test("formatTemperature > zero", () => {
  assert.deepStrictEqual(formatTemperature(0), "0°C");
});
