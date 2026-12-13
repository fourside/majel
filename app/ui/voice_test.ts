import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  _resetVoice,
  ANSWER_MAX_MS,
  EMPTY_HOLD_MS,
  onVoicePhase,
  READ_HOLD_MS,
  TYPE_MS_PER_CHAR,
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

test("voice > after the reply, closes once it is typed and read", () => {
  const reply = "晴れです。";
  onVoicePhase("speaking");
  onVoicePhase("done", reply);
  const hold = READ_HOLD_MS + reply.length * TYPE_MS_PER_CHAR;
  mock.timers.tick(hold - 1);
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

test("voice > a follow-up during the read hold cancels the close", () => {
  onVoicePhase("speaking");
  onVoicePhase("done", "はい");
  onVoicePhase("thinking");
  mock.timers.tick(READ_HOLD_MS * 10);
  assert.equal(voiceView.value, "waiting");
});

test("voice > the reply stays up while it is read aloud, until voice reports done", () => {
  onVoicePhase("speaking", "長い返事");
  mock.timers.tick(ANSWER_MAX_MS - 1);
  assert.equal(voiceView.value, "answer");
  onVoicePhase("done", "長い返事");
  mock.timers.tick(READ_HOLD_MS + 4 * TYPE_MS_PER_CHAR);
  assert.equal(voiceView.value, "idle");
});

test("voice > without done, the reply closes after the longest wait", () => {
  onVoicePhase("speaking", "返事");
  mock.timers.tick(ANSWER_MAX_MS);
  assert.equal(voiceView.value, "idle");
});
