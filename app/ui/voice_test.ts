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
  type Exchange,
  type Step,
  type Tail,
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

const FIRST = { asked: "てんきは？", reply: "はれです。" };
const talk = (log: Exchange[], tail: Tail): Voice => ({
  view: "talk",
  log,
  tail,
});
const ANSWER = talk([FIRST], { kind: "quiet" });
const WAITING = talk([], { kind: "listening" });

test("voice > the wake word opens an empty conversation that listens", () => {
  assert.deepEqual(run(LISTENING), {
    state: WAITING,
    closeAfterMs: PHASE_MAX_MS,
  });
});

test("voice > the transcript shows at once while MAJEL thinks; the reply completes the exchange", () => {
  assert.deepEqual(
    run(LISTENING, ASK).state,
    talk([], { kind: "thinking", asked: "てんきは？" }),
  );
  assert.deepEqual(run(LISTENING, ASK, REPLY), {
    state: ANSWER,
    closeAfterMs: PHASE_MAX_MS,
  });
});

test("voice > earlier exchanges stay on screen through every follow-up, the new request below them", () => {
  const second = { phase: "thinking", transcription: "あしたは？" } as const;
  const secondReply = { phase: "speaking", response: "くもりです。" } as const;
  assert.deepEqual(
    run(LISTENING, ASK, REPLY, FOLLOWUP).state,
    talk([FIRST], { kind: "listening" }),
  );
  assert.deepEqual(
    run(LISTENING, ASK, REPLY, FOLLOWUP, second).state,
    talk([FIRST], { kind: "thinking", asked: "あしたは？" }),
  );
  assert.deepEqual(
    run(LISTENING, ASK, REPLY, FOLLOWUP, second, secondReply, DONE),
    {
      state: talk([FIRST, { asked: "あしたは？", reply: "くもりです。" }], {
        kind: "quiet",
      }),
      closeAfterMs: DONE_HOLD_MS,
    },
  );
});

test("voice > a new wake word starts a fresh conversation", () => {
  assert.deepEqual(run(ASK, REPLY, DONE, LISTENING).state, WAITING);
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
    state: talk([], { kind: "quiet" }),
    closeAfterMs: null,
  });
  assert.deepEqual(reduce(IDLE, REPLY), { state: IDLE, closeAfterMs: null });
});

test("voice > a reply with no request heard since the wake word is ignored", () => {
  assert.deepEqual(run(ASK, REPLY, DONE, LISTENING, REPLY).state, WAITING);
  assert.deepEqual(run(ASK, REPLY, REPLY).closeAfterMs, null);
});

test("voice > a follow-up with nothing on screen listens", () => {
  assert.deepEqual(run(FOLLOWUP).state, WAITING);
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
