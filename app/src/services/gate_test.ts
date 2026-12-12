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

test("gate > the power direction must match what was said", () => {
  assert.equal(gate("画面消して", "set_display", { power: true }).allow, false);
  assert.equal(
    gate("画面つけて", "set_display", { power: false }).allow,
    false,
  );
  assert.equal(gate("画面消して", "set_display", { power: false }).allow, true);
  // 'lower the brightness' is not about power
  assert.equal(
    gate("明るさ落として", "set_display", { brightness_change: "down" }).allow,
    true,
  );
});

test("gate > an absolute brightness is the number the user said", () => {
  assert.deepEqual(
    gate("明るさを50%にして", "set_display", { brightness: 100 }),
    {
      allow: true,
      args: { brightness: 50 },
      rewritten: "brightness=50",
    },
  );
  const d = gate("明るさ五十パーセントで", "set_display", { brightness: 50 });
  assert.deepEqual(d, { allow: true, args: { brightness: 50 } });
});

test("gate > a compound duration is one duration", () => {
  for (const [text, want] of [
    ["1分30秒のタイマー", "1分30秒"],
    ["1時間15分のタイマー", "1時間15分"],
    ["1時間15分30秒計って", "1時間15分30秒"],
    ["5分、いや3分", "3分"],
  ] as const) {
    const d = gate(text, "set_timer", { duration: "10分" });
    assert.equal(
      d.allow && (d.args as { duration: string }).duration,
      want,
      text,
    );
  }
});

test("gate > an audio or cancel operation needs words that ask for it", () => {
  assert.equal(gate("この曲が好き", "stop_audio", {}).allow, false);
  assert.equal(gate("はい、続きお願い", "resume_audio", {}).allow, true);
  assert.equal(
    gate("タイマーは何分残ってる？", "cancel_timer", {}).allow,
    false,
  );
});
