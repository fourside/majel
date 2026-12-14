import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { signal } from "@preact/signals";
import type { VoiceStatus } from "../src/messages.ts";
import {
  DONE_HOLD_MS,
  EMPTY_HOLD_MS,
  IDLE,
  PHASE_MAX_MS,
  reduce,
  type Step,
  type Voice,
  voiceDriver,
} from "./voice.ts";

const LISTENING: VoiceStatus = { phase: "listening" };
const ASK: VoiceStatus = { phase: "thinking", transcription: "てんきは？" };
const REPLY: VoiceStatus = { phase: "speaking", response: "はれです。" };
const FOLLOWUP: VoiceStatus = { phase: "followup" };
const DONE: VoiceStatus = { phase: "done" };

function run(...statuses: VoiceStatus[]): Step {
  return statuses.reduce<Step>((step, s) => reduce(step.state, s), {
    state: IDLE,
    closeAfterMs: null,
  });
}

const ANSWER: Voice = {
  view: "answer",
  transcript: "てんきは？",
  reply: "はれです。",
  listening: false,
};

test("voice > the wake word opens the waiting view", () => {
  assert.deepEqual(run(LISTENING), {
    state: { view: "waiting", asked: null },
    closeAfterMs: PHASE_MAX_MS,
  });
});

test("voice > the transcript alone keeps waiting; the reply shows the answer", () => {
  assert.equal(run(LISTENING, ASK).state.view, "waiting");
  assert.deepEqual(run(LISTENING, ASK, REPLY), {
    state: ANSWER,
    closeAfterMs: PHASE_MAX_MS,
  });
});

test("voice > done closes the answer after the hold, and a request with no answer quickly", () => {
  assert.deepEqual(run(ASK, REPLY, DONE), {
    state: ANSWER,
    closeAfterMs: DONE_HOLD_MS,
  });
  assert.equal(run(LISTENING, DONE).closeAfterMs, EMPTY_HOLD_MS);
  assert.equal(run(LISTENING, ASK, DONE).closeAfterMs, EMPTY_HOLD_MS);
});

test("voice > done with nothing on screen changes nothing", () => {
  assert.deepEqual(run(DONE), { state: IDLE, closeAfterMs: null });
});

test("voice > a reply after voice gave up waiting and said done is ignored", () => {
  assert.deepEqual(run(LISTENING, ASK, DONE, REPLY), {
    state: { view: "waiting", asked: null },
    closeAfterMs: null,
  });
  assert.deepEqual(reduce(IDLE, REPLY), { state: IDLE, closeAfterMs: null });
});

test("voice > a reply with no request heard since the wake word is ignored", () => {
  assert.deepEqual(run(ASK, REPLY, DONE, LISTENING, REPLY).state, {
    view: "waiting",
    asked: null,
  });
  assert.deepEqual(run(ASK, REPLY, REPLY).closeAfterMs, null);
});

test("voice > a follow-up keeps the answer and shows that MAJEL listens", () => {
  assert.deepEqual(run(ASK, REPLY, FOLLOWUP), {
    state: { ...ANSWER, listening: true },
    closeAfterMs: PHASE_MAX_MS,
  });
  assert.deepEqual(run(ASK, REPLY, FOLLOWUP, DONE).state, ANSWER);
  assert.deepEqual(run(ASK, REPLY, FOLLOWUP, ASK).state, {
    view: "waiting",
    asked: "てんきは？",
  });
});

test("voice > a follow-up with no answer on screen waits", () => {
  assert.deepEqual(run(FOLLOWUP).state, { view: "waiting", asked: null });
});

test("voice > a new request after done cancels the close", () => {
  assert.equal(run(ASK, REPLY, DONE, ASK).closeAfterMs, PHASE_MAX_MS);
});

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

test("voice driver > every view closes after the longest wait without done", () => {
  for (const statuses of [
    [LISTENING],
    [ASK],
    [ASK, REPLY],
    [ASK, REPLY, FOLLOWUP],
  ]) {
    const voice = signal<Voice>(IDLE);
    const on = voiceDriver(voice);
    statuses.forEach(on);
    mock.timers.tick(PHASE_MAX_MS - 1);
    assert.notEqual(voice.value.view, "idle");
    mock.timers.tick(1);
    assert.deepEqual(voice.value, IDLE);
  }
});

test("voice driver > the answer stays while it is read aloud, then closes after the hold", () => {
  const voice = signal<Voice>(IDLE);
  const on = voiceDriver(voice);
  [ASK, REPLY].forEach(on);
  mock.timers.tick(PHASE_MAX_MS - 1);
  on(DONE);
  mock.timers.tick(DONE_HOLD_MS - 1);
  assert.deepEqual(voice.value, ANSWER);
  mock.timers.tick(1);
  assert.deepEqual(voice.value, IDLE);
});

test("voice driver > an ignored reply leaves the pending close as it was", () => {
  const voice = signal<Voice>(IDLE);
  const on = voiceDriver(voice);
  [LISTENING, ASK, DONE].forEach(on);
  on(REPLY);
  mock.timers.tick(EMPTY_HOLD_MS);
  assert.deepEqual(voice.value, IDLE);
});
