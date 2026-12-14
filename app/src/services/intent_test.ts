import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, route } from "./intent.ts";

const kindOf = (text: string, prev?: Set<"display" | "audio" | "timer">) =>
  route(analyze(text, { actions: prev })).kind;
const allowedOf = (text: string) => [...route(analyze(text)).allowed].sort();

test("intent > clear requests route to their own tools only", () => {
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
    "stop_audio",
  ]);
});

test("intent > the screen is not a capability: requests about it are declined, others still run", () => {
  for (const t of [
    "画面消して",
    "画面を暗くして",
    "がめんけして",
    "明るさを50%にして",
    "部屋が暗いから画面を明るくして",
  ]) {
    assert.equal(kindOf(t), "unsupported", t);
    assert.deepEqual(allowedOf(t), [], t);
  }
  const a = analyze("画面消して、5分のタイマーかけて");
  assert.deepEqual([...a.declined], ["display"]);
  assert.deepEqual(allowedOf("画面消して、5分のタイマーかけて"), [
    "cancel_timer",
    "set_timer",
  ]);
});

test("intent > an action with no target asks back", () => {
  assert.equal(kindOf("あれ消して"), "clarify");
});

test("intent > a follow-up without a target inherits the previous turn's domain", () => {
  assert.equal(kindOf("やっぱり止めて", new Set(["audio"])), "act");
  assert.deepEqual(
    [
      ...route(analyze("やっぱりなしで", { actions: new Set(["timer"]) }))
        .allowed,
    ].sort(),
    ["cancel_timer", "set_timer"],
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
  assert.deepEqual(allowedOf("おんがく とめて"), [
    "pause_audio",
    "resume_audio",
    "stop_audio",
  ]);
  assert.deepEqual(allowedOf("タイマー 3ぷん"), ["cancel_timer", "set_timer"]);
});

test("intent > a negation followed by a request is a reason, not a refusal", () => {
  assert.equal(kindOf("タイマーもういらないから取り消して"), "act");
  const a = analyze("止めないで、むしろ一時停止して");
  assert.equal(a.negated, false);
  assert.equal(a.audioOp, "pause_audio");
  assert.equal(kindOf("消さなくていいからね"), "answer");
  assert.equal(kindOf("タイマーはまだ止めないでね"), "answer");
});

test("intent > a partly negated request keeps the negated operation", () => {
  const a = analyze("タイマーは止めないで、音楽は一時停止して");
  assert.equal(a.negated, false);
  assert.ok(a.negatedOps.has("cancel_timer"));
  assert.ok(!a.negatedOps.has("pause_audio"));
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
    "音楽止めてくれないか",
    "一時停止できる？",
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

test("intent > 「1時間と30分」 is one duration and 「0.5時間」 is not read as 5時間", () => {
  assert.equal(analyze("1時間と30分のタイマー").lastDuration, "1時間と30分");
  assert.equal(analyze("0.5時間のタイマー").lastDuration, "0.5時間");
  assert.equal(
    analyze("1時間 と 30分のタイマー").lastDuration,
    "1時間 と 30分",
  );
  assert.equal(
    analyze("2時間半と10分のタイマー").lastDuration,
    "2時間半と10分",
  );
  assert.equal(analyze("3分半と10秒のタイマー").lastDuration, "3分半と10秒");
  assert.equal(route(analyze("2時間半と10分のタイマー")).kind, "act");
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

test("intent > devices and music features MAJEL lacks win over a similar domain word; naming the screen or the timer keeps MAJEL's own target", () => {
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
  assert.equal(kindOf("3分のタイマーかけて、それと音楽止めといて"), "act");
  assert.equal(kindOf("この曲はなに"), "answer");
});

test("intent > a clock alarm is unsupported, but stopping a ringing alarm is audio", () => {
  assert.equal(kindOf("明日午前六時にアラームを設定"), "unsupported");
  assert.equal(kindOf("十時に起こして"), "unsupported");
  assert.equal(kindOf("アラーム止めて"), "act");
});

test("intent > reported or quoted speech is not a request; a request after it is", () => {
  assert.equal(kindOf("5分のタイマーを設定して"), "act");
  for (const t of [
    "5分のタイマーを設定してって言われた",
    "5分タイマーを設定したらどうなる？",
    "5分のタイマーを設定して、いややっぱりいい",
    "友達が「タイマー10分かけて」って頼んでたよ",
    "さっきお母さんが「画面消しなさい」って言ってたんだよね",
    "子どもが音楽止めてって言ってた",
  ]) {
    assert.deepEqual(
      [...route(analyze(t)).allowed].filter((n) => !n.startsWith("get_")),
      [],
      t,
    );
  }
  assert.equal(
    kindOf("5分のタイマーを設定してって言われたから設定して"),
    "act",
  );
  assert.equal(kindOf("子どもが音楽止めてって言ってるから止めて"), "act");
});

test("intent > after 'not X but Y' the operation is read from Y", () => {
  assert.equal(
    analyze("一時停止じゃなくて、完全に止めて").audioOp,
    "stop_audio",
  );
});

test("intent > a follow-up to a declined screen request is declined too; without that context it asks back", () => {
  const previous = { declined: new Set(["display"] as const) };
  assert.equal(route(analyze("やっぱりつけて", previous)).kind, "unsupported");
  assert.equal(
    route(analyze("あ、やっぱりつけて", previous)).kind,
    "unsupported",
  );
  assert.equal(kindOf("やっぱりつけて"), "clarify");
  assert.equal(kindOf("暗いほうに"), "unsupported");
});

test("analyze > taskRequest: a request to do something, not to talk", () => {
  assert.equal(analyze("会議の通知を設定して").taskRequest, true);
  assert.equal(analyze("昔話をして").taskRequest, false);
  assert.equal(analyze("天気を教えて").taskRequest, false);
  assert.equal(analyze("今何時？").taskRequest, false);
  assert.equal(
    analyze("お母さんが「画面消して」って言ってた").taskRequest,
    false,
  );
});

test("route > reports in the past tense are answered, not acted on", () => {
  for (const t of [
    "昨日、音楽を止めるのを忘れた",
    "タイマーを止めたよ",
    "昨日の夜、音楽止め忘れて寝ちゃった",
    "さっき自分でタイマー止めといたよ",
    "音楽止めた",
    "タイマー止めといた",
    "5分のタイマー、さっき鳴ったけど",
  ]) {
    assert.equal(route(analyze(t)).kind, "answer", t);
  }
});

test("route > requests stay requests, including after a past-tense clause", () => {
  for (const [t, tool] of [
    ["音楽を止めて", "stop_audio"],
    ["音楽止めといて", "stop_audio"],
    ["タイマー止めたけど、また5分セットして", "set_timer"],
    ["5分タイマー", "set_timer"],
    ["音楽ストップ", "stop_audio"],
  ] as const) {
    const r = route(analyze(t));
    assert.equal(r.kind, "act", t);
    assert.ok(r.allowed.has(tool), t);
  }
});

test("route > a request for a device MAJEL lacks only declines its own clause (phase 6 review C2)", () => {
  const cases = [
    ["音楽止めて、ついでにエアコンもつけといて", "stop_audio", true],
    ["ちょっと一時停止しといて、電話かかってきた", "pause_audio", false],
    ["10分計って、あと照明も消して", "set_timer", true],
    ["電気消して、あと天気は？", "get_weather", true],
  ] as const;
  for (const [t, tool, note] of cases) {
    const a = analyze(t);
    assert.ok(route(a).allowed.has(tool), t);
    assert.equal(a.declinedOther, note, t);
  }
  assert.equal(route(analyze("エアコンつけて")).kind, "unsupported");
});

test("analyze > the room's brightness is a reading; changing it is a device request; the screen stays declined", () => {
  const a = analyze("部屋の気圧と明るさも知りたい");
  assert.equal(route(a).kind, "act");
  assert.deepEqual(a.directRead, {
    domain: "environment",
    fields: ["pressure", "light"],
  });
  assert.equal(route(analyze("この部屋の明るさを上げる")).kind, "unsupported");
  assert.equal(route(analyze("画面の明るさ上げて")).kind, "unsupported");
  assert.deepEqual(analyze("部屋の明るさどれくらい").directRead, {
    domain: "environment",
    fields: ["light"],
  });
});

test("route > a timer request without a usable duration asks for one, even with 半 or 分 in other words", () => {
  for (const t of [
    "タイマー半分にして",
    "タイマー半熟卵用にお願い",
    "タイマーお願い",
  ]) {
    const r = route(analyze(t));
    assert.equal(r.kind, "clarify", t);
  }
  assert.equal(route(analyze("タイマー1時間半")).kind, "act");
  assert.equal(route(analyze("30分後にタイマー")).kind, "act");
});
