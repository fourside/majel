import { test } from "node:test";
import assert from "node:assert/strict";
import { authorize } from "./gate.ts";
import { analyze } from "./intent.ts";
import { allowedBy, plan } from "./plan.ts";
import type { Proposal } from "./command.ts";

function gate(text: string, command: Proposal, previousUtterance?: string) {
  const analysis = analyze(text);
  return authorize(command, {
    analysis,
    allowed: allowedBy(plan(text, analysis, "full", false)),
    utterance: text,
    previousUtterance,
  });
}

function authorized(text: string, command: Proposal, previous?: string) {
  const d = gate(text, command, previous);
  return d.allow ? d.authorized.command : null;
}

const said = (words: string, label: string | null = null): Proposal => ({
  kind: "set_timer",
  duration: { kind: "words", words },
  label,
});
const parsed = (seconds: number): Proposal => ({
  kind: "set_timer",
  duration: { kind: "seconds", seconds },
  label: null,
});
const timer = (seconds: number, label: string | null = null) => ({
  kind: "set_timer",
  seconds,
  label,
});

test("gate > a tool outside the request is denied", () => {
  assert.equal(gate("いま何時", { kind: "stop_audio" }).allow, false);
  assert.equal(gate("いま何時", said("5分")).allow, false);
});

test("gate > an operation the user said not to do is denied, the rest runs; a negation about another device does not block it", () => {
  const text = "タイマーは止めないで、音楽は一時停止して";
  assert.equal(gate(text, { kind: "cancel_timer" }).allow, false);
  assert.equal(gate(text, { kind: "pause_audio" }).allow, true);
  assert.equal(
    gate("画面は消さないで、音楽だけ止めて", { kind: "stop_audio" }).allow,
    true,
  );
  const keepMusic = "音楽は消さないで、タイマーを止めて";
  assert.equal(gate(keepMusic, { kind: "stop_audio" }).allow, false);
  assert.equal(gate(keepMusic, { kind: "cancel_timer" }).allow, true);
});

test("gate > a negated stop forbids only what was not asked for after it", () => {
  const instead = "止めないで、むしろ一時停止して";
  assert.equal(gate(instead, { kind: "pause_audio" }).allow, true);
  assert.equal(gate(instead, { kind: "stop_audio" }).allow, false);
  assert.equal(gate(instead, { kind: "cancel_timer" }).allow, false);
  assert.equal(gate("止めないで", { kind: "stop_audio" }).allow, false);
  assert.equal(gate("止めないで", { kind: "pause_audio" }).allow, false);
  assert.equal(gate("一時停止しないで", { kind: "pause_audio" }).allow, false);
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

test("gate > the timer's seconds come from the user's words, whatever words the model proposed", () => {
  const d = gate("5分、いや3分のタイマーで", said("5分"));
  assert.deepEqual(d.allow && d.authorized.command, timer(180));
  assert.equal(d.allow && d.rewritten, "duration=3分");
  for (const [text, seconds] of [
    ["1分30秒のタイマー", 90],
    ["1時間15分のタイマー", 4500],
    ["1時間15分30秒計って", 4530],
    ["3ぷんのタイマー", 180],
    ["1時間と30分のタイマー", 5400],
    ["0.5時間のタイマー", 1800],
    ["1時間 と 30分のタイマー", 5400],
    ["2時間半と10分のタイマー", 9600],
    ["3分半と10秒のタイマー", 220],
  ] as const) {
    assert.deepEqual(authorized(text, said("3")), timer(seconds), text);
  }
});

test("gate > a timer with no duration said is refused so that the model asks back", () => {
  assert.equal(gate("タイマーお願い", said("5分")).allow, false);
});

test("gate > the grammar's seconds run only when they are the seconds the user said", () => {
  assert.deepEqual(authorized("3分のタイマー", parsed(180)), timer(180));
  assert.equal(gate("3分のタイマー", parsed(300)).allow, false);
});

test("gate > a timer label is kept only if the user said it", () => {
  const kept = gate("パスタのタイマー8分", said("8分", "パスタ"));
  assert.deepEqual(kept.allow && kept.authorized.command, timer(480, "パスタ"));
  assert.equal(kept.allow && kept.rewritten, undefined);
  const dropped = gate("8分のタイマー", said("8分", "卵"));
  assert.deepEqual(dropped.allow && dropped.authorized.command, timer(480));
  assert.equal(
    dropped.allow && dropped.rewritten,
    "duration=8分, label dropped",
  );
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
    authorized("8分で", said("8分", "パスタ"), "パスタのタイマーかけて"),
    timer(480, "パスタ"),
  );
  assert.deepEqual(
    authorized("明るさ30にして、タイマー10分", said("10分", "明るさ30")),
    timer(600),
  );
});

test("gate > a timer label comes from the timer's clause, never from another request in the same utterance", () => {
  const label = (u: string, l: string) => {
    const c = authorized(u, said("10分", l));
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
