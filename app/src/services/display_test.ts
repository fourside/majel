import { test } from "node:test";
import assert from "node:assert/strict";
import { _evaluateSchedule, _isInRange, _timeToMinutes } from "./display.ts";

// ── timeToMinutes ──

test("timeToMinutes > 00:00 → 0", () => {
  assert.deepStrictEqual(_timeToMinutes("00:00"), 0);
});

test("timeToMinutes > 06:00 → 360", () => {
  assert.deepStrictEqual(_timeToMinutes("06:00"), 360);
});

test("timeToMinutes > 12:30 → 750", () => {
  assert.deepStrictEqual(_timeToMinutes("12:30"), 750);
});

test("timeToMinutes > 23:59 → 1439", () => {
  assert.deepStrictEqual(_timeToMinutes("23:59"), 1439);
});

// ── isInRange ──

test("isInRange > normal range: inside → true", () => {
  assert.deepStrictEqual(_isInRange(600, 360, 1320), true);
});

test("isInRange > normal range: outside → false", () => {
  assert.deepStrictEqual(_isInRange(100, 360, 1320), false);
});

test("isInRange > wrap-around range: midnight → true", () => {
  assert.deepStrictEqual(_isInRange(0, 1320, 360), true);
});

test("isInRange > wrap-around range: early morning → true", () => {
  assert.deepStrictEqual(_isInRange(180, 1320, 360), true);
});

test("isInRange > wrap-around range: daytime → false", () => {
  assert.deepStrictEqual(_isInRange(600, 1320, 360), false);
});

test("isInRange > boundary: start → true", () => {
  assert.deepStrictEqual(_isInRange(360, 360, 1320), true);
});

test("isInRange > boundary: end → false", () => {
  assert.deepStrictEqual(_isInRange(1320, 360, 1320), false);
});

// ── evaluateSchedule ──
// config: OFF 01:00-06:00, ON otherwise (brightness handled by auto-brightness)

test("evaluateSchedule > daytime 12:00 → power on", () => {
  assert.deepStrictEqual(_evaluateSchedule(720), { power: true });
});

test("evaluateSchedule > off period 03:00 → power off", () => {
  assert.deepStrictEqual(_evaluateSchedule(180), { power: false });
});

test("evaluateSchedule > evening 22:00 → power on", () => {
  assert.deepStrictEqual(_evaluateSchedule(1320), { power: true });
});

test("evaluateSchedule > late night 00:30 → power on", () => {
  assert.deepStrictEqual(_evaluateSchedule(30), { power: true });
});

// 境界テスト

test("evaluateSchedule > boundary 00:59 → ON", () => {
  assert.deepStrictEqual(_evaluateSchedule(59), { power: true });
});

test("evaluateSchedule > boundary 01:00 → OFF", () => {
  assert.deepStrictEqual(_evaluateSchedule(60), { power: false });
});

test("evaluateSchedule > boundary 05:59 → OFF", () => {
  assert.deepStrictEqual(_evaluateSchedule(359), { power: false });
});

test("evaluateSchedule > boundary 06:00 → ON", () => {
  assert.deepStrictEqual(_evaluateSchedule(360), { power: true });
});

test("evaluateSchedule > boundary 23:59 → ON", () => {
  assert.deepStrictEqual(_evaluateSchedule(1439), { power: true });
});

test("evaluateSchedule > boundary 00:00 → ON", () => {
  assert.deepStrictEqual(_evaluateSchedule(0), { power: true });
});
