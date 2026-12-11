import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, route } from "./intent.ts";

const kindOf = (text: string, prev?: Set<"display" | "audio" | "timer">) =>
  route(analyze(text, prev)).kind;
const allowedOf = (text: string) => [...route(analyze(text)).allowed].sort();

test("intent > clear requests route to their own tools only", () => {
  assert.deepEqual(allowedOf("画面消して"), ["set_display"]);
  assert.deepEqual(allowedOf("10分のタイマー"), ["cancel_timer", "set_timer"]);
  assert.deepEqual(allowedOf("カップ麺用に3分お願い"), [
    "cancel_timer",
    "set_timer",
  ]);
  assert.deepEqual(allowedOf("音楽止めて"), [
    "pause_audio",
    "resume_audio",
    "stop_audio",
  ]);
  assert.deepEqual(allowedOf("部屋の湿度は？"), ["get_environment"]);
  assert.deepEqual(allowedOf("いま何時"), ["get_current_time"]);
});

test("intent > a bare 'stop' is about audio", () => {
  assert.deepEqual(allowedOf("止めて"), [
    "pause_audio",
    "resume_audio",
    "stop_audio",
  ]);
});

test("intent > a timer word wins over the weak 'stop'", () => {
  assert.deepEqual(allowedOf("タイマー止めて"), ["cancel_timer", "set_timer"]);
});

test("intent > chat gets no tools", () => {
  for (const t of ["おやすみ", "ありがとね", "すごいね", "君の名前は？"]) {
    assert.equal(kindOf(t), "answer", t);
    assert.deepEqual(allowedOf(t), [], t);
  }
});

test("intent > devices MAJEL does not have are unsupported, even next to a similar word", () => {
  for (const t of [
    "エアコンつけて",
    "テレビの音量上げて",
    "カーテン開けて",
    "キッチンの電気消して",
  ]) {
    assert.equal(kindOf(t), "unsupported", t);
  }
});

test("intent > negation and hypotheticals allow no action", () => {
  assert.equal(kindOf("画面は消さないでね"), "answer");
  assert.equal(kindOf("タイマーはいらないよ"), "answer");
  assert.equal(kindOf("タイマーの使い方を教えて"), "answer");
  assert.deepEqual(allowedOf("もし雨なら画面を暗くして"), ["get_weather"]);
});

test("intent > 'leave the screen, stop only the sound' is not a negation", () => {
  assert.deepEqual(allowedOf("画面はそのままで音だけ止めて"), [
    "pause_audio",
    "resume_audio",
    "set_display",
    "stop_audio",
  ]);
});

test("intent > an action with no target asks back", () => {
  assert.equal(kindOf("あれ消して"), "clarify");
});

test("intent > a follow-up without a target inherits the previous turn's domain", () => {
  assert.equal(kindOf("やっぱりつけて", new Set(["display"])), "act");
  assert.deepEqual(
    [...route(analyze("もっと", new Set(["display"]))).allowed],
    ["set_display"],
  );
  assert.equal(kindOf("やっぱりつけて"), "clarify");
});

test("intent > two domains in one request are both allowed", () => {
  assert.deepEqual(allowedOf("5分のタイマーをセットして、今日の天気も教えて"), [
    "cancel_timer",
    "get_weather",
    "set_timer",
  ]);
  assert.equal(
    analyze("5分のタイマーをセットして、今日の天気も教えて").domains.size,
    2,
  );
});

test("intent > ASR-style hiragana still routes", () => {
  assert.deepEqual(allowedOf("がめんけして"), ["set_display"]);
  assert.deepEqual(allowedOf("おんがく とめて"), [
    "pause_audio",
    "resume_audio",
    "stop_audio",
  ]);
  assert.deepEqual(allowedOf("タイマー 3ぷん"), ["cancel_timer", "set_timer"]);
});
