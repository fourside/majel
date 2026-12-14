import { test } from "node:test";
import assert from "node:assert/strict";
import { authorize } from "./gate.ts";
import { analyze, route } from "./intent.ts";
import type { Command } from "./command.ts";

function gate(text: string, command: Command, previousUtterance?: string) {
  const analysis = analyze(text);
  return authorize(command, {
    analysis,
    allowed: route(analysis).allowed,
    utterance: text,
    previousUtterance,
  });
}

function authorized(text: string, command: Command, previous?: string) {
  const d = gate(text, command, previous);
  return d.allow ? d.authorized.command : null;
}

const timer = (seconds: number, label: string | null = null): Command => ({
  kind: "set_timer",
  seconds,
  label,
});

test("gate > a tool outside the request is denied", () => {
  assert.equal(gate("いま何時", { kind: "stop_audio" }).allow, false);
  assert.equal(gate("いま何時", timer(300)).allow, false);
});

test("gate > an operation the user said not to do is denied, the rest runs; a negation about another device does not block it", () => {
  const text = "タイマーは止めないで、音楽は一時停止して";
  assert.equal(gate(text, { kind: "cancel_timer" }).allow, false);
  assert.equal(gate(text, { kind: "pause_audio" }).allow, true);
  assert.equal(
    gate("画面は消さないで、音楽だけ止めて", { kind: "stop_audio" }).allow,
    true,
  );
});

test("gate > stop, pause and resume must match what was said", () => {
  const text = "いったん止めといて、あとで続き聞くから";
  assert.equal(gate(text, { kind: "stop_audio" }).allow, false);
  assert.equal(gate(text, { kind: "pause_audio" }).allow, true);
  assert.equal(
    gate("もう聞かないから音楽終わりにして", { kind: "resume_audio" }).allow,
    false,
  );
});

test("gate > an audio or cancel operation needs words that ask for it", () => {
  assert.equal(gate("この曲が好き", { kind: "stop_audio" }).allow, false);
  assert.equal(gate("はい、続きお願い", { kind: "resume_audio" }).allow, true);
  assert.equal(
    gate("タイマーは何分残ってる？", { kind: "cancel_timer" }).allow,
    false,
  );
});

test("gate > a timer whose seconds differ from what the user said is refused; the same seconds in other words run", () => {
  const d = gate("5分、いや3分のタイマーで", timer(300));
  assert.equal(d.allow, false);
  assert.match(d.allow ? "" : d.reason, /3分/);
  assert.deepEqual(
    authorized("5分、いや3分のタイマーで", timer(180)),
    timer(180),
  );
  for (const [text, seconds] of [
    ["1分30秒のタイマー", 90],
    ["1時間15分のタイマー", 4500],
    ["1時間15分30秒計って", 4530],
    ["三十分のタイマー", 1800],
  ] as const) {
    assert.deepEqual(authorized(text, timer(seconds)), timer(seconds), text);
    assert.equal(gate(text, timer(600)).allow, false, text);
  }
});

test("gate > a timer with no duration said is refused so that the model asks back", () => {
  assert.equal(gate("タイマーお願い", timer(300)).allow, false);
});

test("gate > a timer label is kept only if the user said it", () => {
  assert.deepEqual(
    authorized("パスタのタイマー8分", timer(480, "パスタ")),
    timer(480, "パスタ"),
  );
  const dropped = gate("8分のタイマー", timer(480, "卵"));
  assert.deepEqual(dropped.allow && dropped.authorized.command, timer(480));
  assert.equal(dropped.allow && dropped.rewritten, "label dropped");
});

test("gate > a correction is not a cancel", () => {
  assert.equal(
    gate("ごめん、8分の間違いだった", { kind: "cancel_timer" }).allow,
    false,
  );
  assert.equal(
    gate("タイマーもういらないから取り消して", { kind: "cancel_timer" }).allow,
    true,
  );
});

test("gate > a weather place is used only if the user said it; a blank place counts as none said", () => {
  const said = gate("東京の天気は？", { kind: "get_weather", place: "東京" });
  assert.deepEqual(said.allow && said.authorized.command, {
    kind: "get_weather",
    place: "東京",
  });
  assert.equal(said.allow && said.rewritten, undefined);
  for (const place of ["東京", " "]) {
    const d = gate("天気は？", { kind: "get_weather", place });
    assert.deepEqual(d.allow && d.authorized.command, {
      kind: "get_weather",
      place: null,
    });
    assert.equal(d.allow && d.rewritten, "location dropped");
  }
});

test("gate > a label from the previous turn is kept; a label that is a number or another domain is not", () => {
  assert.deepEqual(
    authorized("8分で", timer(480, "パスタ"), "パスタのタイマーかけて"),
    timer(480, "パスタ"),
  );
  assert.deepEqual(
    authorized("明るさ30にして、タイマー10分", timer(600, "明るさ30")),
    timer(600),
  );
});

test("gate > a timer label comes from the timer's clause, never from another request in the same utterance", () => {
  const label = (u: string, l: string) => {
    const c = authorized(u, timer(600, l));
    return c?.kind === "set_timer" ? c.label : "denied";
  };
  assert.equal(
    label("タイマー10分かけて、あとリビングの電気も消して", "リビングの電気"),
    null,
  );
  assert.equal(label("10分のタイマーお願い、あと照明も消して", "照明"), null);
  assert.equal(label("パスタ10分", "パスタ"), "パスタ");
  assert.equal(
    label("10分のタイマーを設定して、名前は料理にして", "料理"),
    "料理",
  );
});
