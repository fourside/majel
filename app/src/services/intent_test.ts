import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, route } from "./intent.ts";

const kindOf = (text: string, prev?: Set<"display" | "audio" | "timer">) =>
  route(analyze(text, { actions: prev })).kind;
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
    [...route(analyze("もっと", { actions: new Set(["display"]) })).allowed],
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

// ── 4C: what the utterance says about the operation, not only the domain ──

test("intent > a negation followed by a request is a reason, not a refusal", () => {
  assert.equal(kindOf("タイマーもういらないから取り消して"), "act");
  const a = analyze("暗くしないで、むしろもっと明るくして");
  assert.equal(a.negated, false);
  assert.equal(a.direction, "up");
  assert.ok(a.negatedOps.has("darker"));
  assert.equal(kindOf("消さなくていいからね"), "answer");
  assert.equal(kindOf("タイマーはまだ止めないでね"), "answer");
});

test("intent > a partly negated request keeps the negated operation", () => {
  const a = analyze("画面は消さないで、明るさだけ落として");
  assert.equal(a.negated, false);
  assert.ok(a.negatedOps.has("power_off"));
  assert.equal(route(a).kind, "act");
});

test("intent > questions and 'what if' are not requests", () => {
  for (const t of [
    "例えばさ、画面暗くしたら電気代って安くなるのかな",
    "画面を消したいときって、なんて言えばいい？",
    "タイマーって何分まで設定できるの？",
    "画面消してもいい？",
  ]) {
    assert.equal(kindOf(t), "answer", t);
    assert.deepEqual(allowedOf(t), [], t);
  }
  for (const t of [
    "音楽止めてくれる？",
    "画面暗くできる？",
    "画面消してくれないか",
    "3分のタイマーお願い",
  ]) {
    assert.equal(kindOf(t), "act", t);
  }
});

test("intent > 'not X but Y' takes Y", () => {
  assert.deepEqual(
    [...analyze("天気じゃなくて、時間が知りたいの").domains],
    ["time"],
  );
});

test("intent > 'that' with nothing before it asks back; with a previous action it follows", () => {
  assert.equal(kindOf("それ止めといて"), "clarify");
  assert.equal(kindOf("いつものやつお願い"), "clarify");
  assert.equal(kindOf("ちょっと消しといて"), "clarify");
  assert.equal(kindOf("それ止めといて", new Set(["audio"])), "act");
});

test("intent > a short follow-up question reuses what was just read", () => {
  const a = analyze("明日は？", { reads: new Set(["weather"]) });
  assert.deepEqual([...route(a).allowed], ["get_weather"]);
  assert.deepEqual([...analyze("明日は？").domains], []);
});

test("intent > the last duration wins in a corrected request", () => {
  assert.equal(analyze("5分、いや3分のタイマーで").lastDuration, "3分");
  assert.equal(analyze("1時間半のタイマー").lastDuration, "1時間半");
  assert.equal(analyze("タイマーかけて").lastDuration, null);
});

test("intent > stop, pause and resume are told apart", () => {
  assert.equal(
    analyze("あとで続き聞くから、いったん止めといて").audioOp,
    "pause_audio",
  );
  assert.equal(
    analyze("もう聞かないから音楽終わりにして").audioOp,
    "stop_audio",
  );
  assert.equal(analyze("さっきの続き流して").audioOp, "resume_audio");
  assert.equal(analyze("音楽止めて").audioOp, "stop_audio");
});

test("intent > 'never mind' after a timer cancels it", () => {
  assert.equal(
    analyze("やっぱりなしで", { actions: new Set(["timer"]) }).stopsTimer,
    true,
  );
  assert.equal(kindOf("やっぱりなしで", new Set(["timer"])), "act");
});

test("intent > devices and music features MAJEL lacks win over a similar domain word", () => {
  for (const t of [
    "照明を明るくして",
    "電気を暗く",
    "部屋を暗くする",
    "あいみょんの曲をかけて",
    "プレイリストを再生して",
    "次の曲にして",
    "音を上げて",
  ]) {
    assert.equal(kindOf(t), "unsupported", t);
  }
  // naming the screen or the timer keeps MAJEL's own target
  assert.equal(kindOf("部屋が暗いから画面を明るくして"), "act");
  assert.equal(kindOf("3分のタイマーかけて、それと音楽止めといて"), "act");
  assert.equal(kindOf("この曲はなに"), "answer");
});

test("intent > a clock alarm is unsupported, but stopping a ringing alarm is audio", () => {
  assert.equal(kindOf("明日午前六時にアラームを設定"), "unsupported");
  assert.equal(kindOf("十時に起こして"), "unsupported");
  assert.equal(kindOf("アラーム止めて"), "act");
});
