import { test } from "node:test";
import assert from "node:assert/strict";
import { authorize } from "./gate.ts";
import { analyze, route } from "./intent.ts";

/** Gate the call as chat() does for this utterance */
function gate(
  text: string,
  name: string,
  args: object,
  direction?: "up" | "down",
) {
  const analysis = analyze(text);
  return authorize(
    { name, args },
    {
      analysis,
      allowed: route(analysis).allowed,
      direction: direction ?? analysis.direction,
    },
  );
}

test("gate > a tool outside the request is denied", () => {
  assert.equal(gate("いま何時", "set_display", { power: false }).allow, false);
});

test("gate > an operation the user said not to do is denied, the rest runs", () => {
  const text = "画面は消さないで、明るさだけ落として";
  assert.equal(gate(text, "set_display", { power: false }).allow, false);
  assert.equal(
    gate(text, "set_display", { brightness_change: "down" }).allow,
    true,
  );
});

test("gate > stop, pause and resume must match what was said", () => {
  assert.equal(
    gate("いったん止めといて、あとで続き聞くから", "stop_audio", {}).allow,
    false,
  );
  assert.equal(
    gate("いったん止めといて、あとで続き聞くから", "pause_audio", {}).allow,
    true,
  );
  assert.equal(
    gate("もう聞かないから音楽終わりにして", "resume_audio", {}).allow,
    false,
  );
});

test("gate > the brightness direction must match; a bare 'darker' gets a direction", () => {
  assert.equal(
    gate("画面暗くして", "set_display", { brightness_change: "up" }).allow,
    false,
  );
  const d = gate("画面暗くして", "set_display", { brightness: 100 });
  assert.deepEqual(d, {
    allow: true,
    args: { brightness: 100, brightness_change: "down" },
    rewritten: "brightness_change=down",
  });
  // a number the user said is kept as is
  assert.deepEqual(
    gate("明るさ30%に下げて", "set_display", { brightness: 30 }),
    {
      allow: true,
      args: { brightness: 30 },
    },
  );
  // 'more' follows the previous direction
  assert.equal(
    gate("もっと", "set_display", { brightness_change: "up" }, "down").allow,
    false,
  );
});

test("gate > the timer duration is the last one the user said; a correction is not a cancel", () => {
  const d = gate("5分、いや3分のタイマーで", "set_timer", { duration: "5分" });
  assert.equal(d.allow && (d.args as { duration: string }).duration, "3分");
  assert.equal(
    gate("ごめん、8分の間違いだった", "cancel_timer", {}).allow,
    false,
  );
  assert.equal(
    gate("タイマーもういらないから取り消して", "cancel_timer", {}).allow,
    true,
  );
});
