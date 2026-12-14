import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createTimer, RING_MAX_MS } from "./timer.ts";
import type { TimerStatus } from "../messages.ts";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
afterEach(() => mock.timers.reset());

function setup(ring?: () => Promise<void>) {
  const seen: TimerStatus[] = [];
  let finishRing = () => {};
  let silenced = 0;
  const timer = createTimer({
    notify: (s) => seen.push(s),
    ring:
      ring ?? (() => new Promise<void>((resolve) => (finishRing = resolve))),
    silence: async () => {
      silenced++;
    },
  });
  return {
    timer,
    seen,
    finishRing: () => finishRing(),
    silenced: () => silenced,
  };
}

const settle = () => new Promise<void>((r) => setImmediate(r));

test("timer > a set timer reports the time left and counts down", () => {
  const { timer, seen } = setup();
  timer.set(180, "タイマー");
  assert.deepEqual(seen.at(-1), { kind: "running", remainingMs: 180_000 });
  mock.timers.tick(60_000);
  assert.deepEqual(timer.status(), { kind: "running", remainingMs: 120_000 });
});

test("timer > when time is up it rings until the alarm ends, then is idle", async () => {
  const { timer, seen, finishRing } = setup();
  timer.set(3, "タイマー");
  mock.timers.tick(3_000);
  assert.deepEqual(timer.status(), { kind: "ringing" });
  finishRing();
  await settle();
  assert.deepEqual(timer.status(), { kind: "idle" });
  assert.deepEqual(
    seen.map((s) => s.kind),
    ["running", "ringing", "idle"],
  );
});

test("timer > setting again replaces the running timer", () => {
  const { timer } = setup();
  assert.deepEqual(timer.set(60, "タイマー"), { replaced: false });
  assert.deepEqual(timer.set(300, "タイマー"), { replaced: true });
  mock.timers.tick(60_000);
  assert.equal(timer.status().kind, "running");
});

test("timer > cancelling stops it; cancelling with no timer says so", () => {
  const { timer, seen } = setup();
  assert.equal(timer.cancel().ok, false);
  timer.set(60, "タイマー");
  assert.deepEqual(timer.cancel(), { ok: true });
  assert.deepEqual(seen.at(-1), { kind: "idle" });
  mock.timers.tick(60_000);
  assert.deepEqual(timer.status(), { kind: "idle" });
});

test("timer > a new timer set while the alarm rings is not cleared when that alarm ends", async () => {
  const { timer, finishRing } = setup();
  timer.set(1, "タイマー");
  mock.timers.tick(1_000);
  timer.set(120, "タイマー");
  finishRing();
  await settle();
  assert.equal(timer.status().kind, "running");
});

test("timer > cancelling while it rings silences the alarm", () => {
  const { timer, silenced } = setup();
  timer.set(1, "タイマー");
  mock.timers.tick(1_000);
  assert.deepEqual(timer.cancel(), { ok: true });
  assert.equal(silenced(), 1);
  assert.deepEqual(timer.status(), { kind: "idle" });
});

test("timer > setting a new timer while the alarm rings silences the alarm", () => {
  const { timer, silenced } = setup();
  timer.set(1, "タイマー");
  mock.timers.tick(1_000);
  timer.set(60, "タイマー");
  assert.equal(silenced(), 1);
});

test("timer > an alarm that never ends (paused) stops ringing after the longest ring", () => {
  const { timer, silenced } = setup();
  timer.set(1, "タイマー");
  mock.timers.tick(1_000);
  mock.timers.tick(RING_MAX_MS - 1);
  assert.deepEqual(timer.status(), { kind: "ringing" });
  mock.timers.tick(1);
  assert.deepEqual(timer.status(), { kind: "idle" });
  assert.equal(silenced(), 1);
});

test("timer > an alarm that cannot play still ends the ringing", async () => {
  const { timer } = setup(() => Promise.reject(new Error("no mpv")));
  timer.set(1, "タイマー");
  mock.timers.tick(1_000);
  await settle();
  assert.deepEqual(timer.status(), { kind: "idle" });
});
