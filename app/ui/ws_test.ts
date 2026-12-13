import { test } from "node:test";
import { timerView } from "./timer.ts";
import assert from "node:assert/strict";
import { handleWsClose, handleWsMessage, handleWsOpen } from "./ws.ts";
import {
  isDisconnected,
  lastTranscription,
  resetSignals,
  responseError,
  responseText,
  sensorData,
  statusPhase,
} from "./signals.ts";

function setup() {
  resetSignals();
}

test("handleWsMessage > sensors message updates sensorData", () => {
  setup();
  const data = { temperature: 22.5, humidity: 60 };
  handleWsMessage({ type: "sensors", data });
  assert.deepStrictEqual(sensorData.value, data);
});

test("handleWsMessage > status message updates phase", () => {
  setup();
  handleWsMessage({ type: "status", data: { phase: "thinking" } });
  assert.deepStrictEqual(statusPhase.value, "thinking");
});

test("handleWsMessage > status with transcription updates signals", () => {
  setup();
  handleWsMessage({
    type: "status",
    data: { phase: "transcribing", transcription: "hello" },
  });
  assert.deepStrictEqual(lastTranscription.value, "hello");
  assert.deepStrictEqual(responseText.value, null);
});

test("handleWsMessage > status with response updates responseText", () => {
  setup();
  handleWsMessage({
    type: "status",
    data: { phase: "speaking", response: "world" },
  });
  assert.deepStrictEqual(responseText.value, "world");
});

test("handleWsMessage > done phase keeps lastTranscription", () => {
  setup();
  lastTranscription.value = "hello";
  handleWsMessage({ type: "status", data: { phase: "done" } });
  assert.deepStrictEqual(lastTranscription.value, "hello");
  assert.deepStrictEqual(statusPhase.value, "done");
});

test("handleWsMessage > invalid message is ignored", () => {
  setup();
  handleWsMessage(null);
  handleWsMessage("not an object");
  handleWsMessage({ type: "unknown" });
  assert.deepStrictEqual(statusPhase.value, "done");
  assert.deepStrictEqual(sensorData.value, null);
});

test("handleWsOpen > sets connected state", () => {
  setup();
  isDisconnected.value = true;
  statusPhase.value = "thinking";
  handleWsOpen();
  assert.deepStrictEqual(isDisconnected.value, false);
  assert.deepStrictEqual(statusPhase.value, "done");
});

test("handleWsClose > sets disconnected", () => {
  setup();
  handleWsClose();
  assert.deepStrictEqual(isDisconnected.value, true);
});

test("handleWsMessage > transcription clears previous response", () => {
  setup();
  responseText.value = "old response";
  responseError.value = "old error";
  handleWsMessage({
    type: "status",
    data: { phase: "transcribing", transcription: "new question" },
  });
  assert.deepStrictEqual(responseText.value, null);
  assert.deepStrictEqual(responseError.value, null);
});

test("handleWsMessage > a timer message shows the countdown; a malformed one leaves it as it was", () => {
  handleWsMessage({
    type: "timer",
    data: { kind: "running", remainingMs: 60_000 },
  });
  assert.equal(timerView.value.kind, "running");
  handleWsMessage({ type: "timer", data: { kind: "running" } });
  assert.equal(timerView.value.kind, "running");
  handleWsMessage({ type: "timer", data: { kind: "idle" } });
  assert.deepEqual(timerView.value, { kind: "idle" });
});
