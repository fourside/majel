import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { ServerMessage } from "../src/messages.ts";
import { sensorData } from "./signals.ts";
import { timerView } from "./timer.ts";
import { IDLE, PHASE_MAX_MS, voice } from "./voice.ts";
import { handleWsMessage } from "./ws.ts";

const send = (message: ServerMessage) =>
  handleWsMessage(JSON.stringify(message));

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => {
  mock.timers.tick(PHASE_MAX_MS);
  mock.timers.reset();
});

test("ws > a sensors message shows the readings", () => {
  const data = {
    temperature: 22.5,
    humidity: 60,
    pressure: 1013,
    light: 150,
    lightHistory: [100, 150],
  };
  send({ type: "sensors", data });
  assert.deepStrictEqual(sensorData.value, data);
});

test("ws > a sensor that failed this time shows as unavailable while the others still update", () => {
  const data = {
    temperature: 21.0,
    humidity: 55,
    pressure: 1009,
    light: null,
    lightHistory: [100, 150],
  };
  send({ type: "sensors", data });
  assert.deepStrictEqual(sensorData.value, data);
});

test("ws > a timer message shows the countdown", () => {
  send({ type: "timer", data: { kind: "running", remainingMs: 60_000 } });
  assert.equal(timerView.value.kind, "running");
  send({ type: "timer", data: { kind: "idle" } });
  assert.deepEqual(timerView.value, { kind: "idle" });
});

test("ws > status messages drive the conversation view", () => {
  send({
    type: "status",
    data: { phase: "thinking", transcription: "てんきは？" },
  });
  send({ type: "status", data: { phase: "speaking", response: "はれです。" } });
  assert.deepStrictEqual(voice.value, {
    view: "talk",
    log: [{ asked: "てんきは？", reply: "はれです。" }],
    tail: { kind: "quiet" },
  });
});

test("ws > a malformed message changes nothing", () => {
  sensorData.value = null;
  for (const text of [
    "not json",
    JSON.stringify({ type: "status", data: { phase: "speaking" } }),
    JSON.stringify({ type: "sensors", data: { temperature: 22.5 } }),
  ]) {
    handleWsMessage(text);
  }
  assert.deepStrictEqual(voice.value, IDLE);
  assert.equal(sensorData.value, null);
});
