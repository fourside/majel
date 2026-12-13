import { test } from "node:test";
import assert from "node:assert/strict";
import { timerFace, timerViewFrom } from "./timer.ts";

test("timer view > a running timer counts down from the moment it was received", () => {
  const view = timerViewFrom({ kind: "running", remainingMs: 180_000 }, 1_000);
  assert.deepEqual(view, { kind: "running", endsAt: 181_000 });
});

test("timer view > idle and ringing pass through; anything malformed is ignored", () => {
  assert.deepEqual(timerViewFrom({ kind: "idle" }, 0), { kind: "idle" });
  assert.deepEqual(timerViewFrom({ kind: "ringing" }, 0), { kind: "ringing" });
  for (const raw of [
    null,
    { kind: "running" },
    { kind: "running", remainingMs: -1 },
    { kind: "running", remainingMs: "180000" },
    { active: true, label: "", remainingSec: 30 },
  ]) {
    assert.equal(timerViewFrom(raw, 0), null, JSON.stringify(raw));
  }
});

test("timer face > nothing is shown without a timer", () => {
  assert.equal(timerFace({ kind: "idle" }, 0), null);
});

test("timer face > the remaining time is shown as minutes and seconds, rounding up", () => {
  const running = { kind: "running", endsAt: 180_000 } as const;
  assert.deepEqual(timerFace(running, 0), { text: "03:00", ringing: false });
  assert.deepEqual(timerFace(running, 500), { text: "03:00", ringing: false });
  assert.deepEqual(timerFace(running, 1_000), {
    text: "02:59",
    ringing: false,
  });
  assert.deepEqual(timerFace(running, 179_001), {
    text: "00:01",
    ringing: false,
  });
});

test("timer face > an hour or more adds hours; a timer past its end shows zero until it rings", () => {
  assert.equal(
    timerFace({ kind: "running", endsAt: 5_400_000 }, 0)!.text,
    "1:30:00",
  );
  assert.equal(timerFace({ kind: "running", endsAt: 0 }, 9_000)!.text, "00:00");
});

test("timer face > a ringing timer shows zero and rings", () => {
  assert.deepEqual(timerFace({ kind: "ringing" }, 0), {
    text: "00:00",
    ringing: true,
  });
});
