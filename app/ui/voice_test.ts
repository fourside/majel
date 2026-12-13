import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  _resetVoice,
  DONE_HOLD_MS,
  EMPTY_HOLD_MS,
  onVoicePhase,
  PHASE_MAX_MS,
  voiceView,
} from "./voice.ts";

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
});

// clear the pending close under the mock that made it, then restore the real timers
afterEach(() => {
  _resetVoice();
  mock.timers.reset();
});

test("voice > wake word opens the waiting view", () => {
  onVoicePhase("listening");
  assert.equal(voiceView.value, "waiting");
});

test("voice > transcript alone keeps waiting; the reply switches to answer", () => {
  onVoicePhase("listening");
  onVoicePhase("thinking");
  assert.equal(voiceView.value, "waiting");
  onVoicePhase("speaking");
  assert.equal(voiceView.value, "answer");
});

test("voice > the reply stays up while it is read aloud, and closes shortly after done", () => {
  onVoicePhase("thinking");
  onVoicePhase("speaking");
  mock.timers.tick(PHASE_MAX_MS - 1);
  assert.equal(voiceView.value, "answer");
  onVoicePhase("done");
  mock.timers.tick(DONE_HOLD_MS - 1);
  assert.equal(voiceView.value, "answer");
  mock.timers.tick(1);
  assert.equal(voiceView.value, "idle");
});

test("voice > woken with no request closes quickly", () => {
  onVoicePhase("listening");
  onVoicePhase("done");
  mock.timers.tick(EMPTY_HOLD_MS);
  assert.equal(voiceView.value, "idle");
});

test("voice > a follow-up after done cancels the close", () => {
  onVoicePhase("thinking");
  onVoicePhase("speaking");
  onVoicePhase("done");
  onVoicePhase("thinking");
  mock.timers.tick(DONE_HOLD_MS * 2);
  assert.equal(voiceView.value, "waiting");
});

test("voice > a reply that arrives after done does not reopen the pane", () => {
  onVoicePhase("listening");
  onVoicePhase("thinking");
  onVoicePhase("done"); // voice gave up waiting for the reply
  mock.timers.tick(EMPTY_HOLD_MS);
  onVoicePhase("speaking"); // the late reply
  assert.equal(voiceView.value, "idle");
});

test("voice > without done, any view closes after the longest wait", () => {
  for (const phase of ["listening", "thinking"] as const) {
    onVoicePhase(phase);
    if (phase === "thinking") onVoicePhase("speaking");
    mock.timers.tick(PHASE_MAX_MS);
    assert.equal(voiceView.value, "idle", phase);
  }
});

test("voice > while MAJEL listens for a follow-up, the reply stays up", () => {
  onVoicePhase("thinking");
  onVoicePhase("speaking");
  onVoicePhase("followup");
  assert.equal(voiceView.value, "answer");
  mock.timers.tick(PHASE_MAX_MS - 1);
  assert.equal(voiceView.value, "answer");
  onVoicePhase("thinking");
  assert.equal(voiceView.value, "waiting");
});

test("voice > a follow-up with no reply on screen waits", () => {
  onVoicePhase("followup");
  assert.equal(voiceView.value, "waiting");
});
