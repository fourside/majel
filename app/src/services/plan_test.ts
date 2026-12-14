import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, NO_PREVIOUS, type Previous } from "./intent.ts";
import {
  allowedBy,
  CLARIFY_REPLY,
  type Plan,
  plan,
  TIMER_ASK,
} from "./plan.ts";
import type { Domain, Mode } from "../tools/definitions.ts";

const planOf = (
  text: string,
  previous: Partial<Previous> = {},
  mode: Mode = "full",
  router = true,
): Plan =>
  plan(text, analyze(text, { ...NO_PREVIOUS, ...previous }), mode, router);
const kindOf = (text: string, previous: Partial<Previous> = {}) =>
  planOf(text, previous).kind;
const allowedOf = (text: string, previous: Partial<Previous> = {}) =>
  [...allowedBy(planOf(text, previous))].sort();
const after = (...actions: Domain[]): Partial<Previous> => ({
  actions: new Set(actions),
});

const TIMER_TOOLS = ["cancel_timer", "set_timer"];
const AUDIO_TOOLS = ["pause_audio", "resume_audio", "stop_audio"];

test("plan > a clear request offers its own tools only", () => {
  for (const [text, tools] of [
    ["10分のタイマー", TIMER_TOOLS],
    ["カップ麺用に3分お願い", TIMER_TOOLS],
    ["音楽止めて", AUDIO_TOOLS],
    ["止めて", AUDIO_TOOLS],
    ["タイマー止めて", TIMER_TOOLS],
    ["おんがく とめて", AUDIO_TOOLS],
    ["タイマー 3ぷん", TIMER_TOOLS],
    ["画面はそのままで音だけ止めて", AUDIO_TOOLS],
    ["画面消して、5分のタイマーかけて", TIMER_TOOLS],
    [
      "5分のタイマーをセットして、今日の天気も教えて",
      [...TIMER_TOOLS, "get_weather"],
    ],
  ] as const) {
    assert.equal(kindOf(text), "tools", text);
    assert.deepEqual(allowedOf(text), [...tools].sort(), text);
  }
});

test("plan > the time or the room alone is read directly, naming only the fields asked", () => {
  assert.deepEqual(planOf("いま何時"), {
    kind: "direct",
    command: { kind: "get_current_time" },
  });
  assert.deepEqual(planOf("部屋の湿度は？"), {
    kind: "direct",
    command: { kind: "get_environment", fields: ["humidity"] },
  });
  assert.deepEqual(planOf("部屋の気圧と明るさも知りたい"), {
    kind: "direct",
    command: { kind: "get_environment", fields: ["pressure", "light"] },
  });
  assert.deepEqual(planOf("部屋の明るさどれくらい"), {
    kind: "direct",
    command: { kind: "get_environment", fields: ["light"] },
  });
  assert.deepEqual(planOf("部屋どう？"), {
    kind: "direct",
    command: { kind: "get_environment", fields: "default" },
  });
  for (const text of ["札幌は今何時", "外は寒い？", "明日の天気"])
    assert.notEqual(kindOf(text), "direct", text);
});

test("plan > a greeting, thanks or goodbye on its own gets a fixed reply", () => {
  assert.deepEqual(planOf("おはよう"), {
    kind: "social",
    reply: "おはようございます！",
  });
  assert.deepEqual(planOf("メイジェル、ありがとう"), {
    kind: "social",
    reply: "どういたしまして。",
  });
  assert.equal(kindOf("ストップ"), "tools");
});

test("plan > small talk is chat with tools withheld", () => {
  for (const text of ["すごいね", "君の名前は？", "今日は疲れたなあ"])
    assert.deepEqual(planOf(text), { kind: "chat", tools: "withheld" }, text);
});

test("plan > devices and features MAJEL lacks are unsupported, even next to a similar word", () => {
  for (const text of [
    "エアコンつけて",
    "テレビの音量上げて",
    "カーテン開けて",
    "キッチンの電気消して",
    "照明を明るくして",
    "電気を暗く",
    "部屋を暗くする",
    "あいみょんの曲をかけて",
    "プレイリストを再生して",
    "次の曲にして",
    "音を上げて",
    "明日午前六時にアラームを設定",
    "十時に起こして",
    "この部屋の明るさを上げる",
  ])
    assert.deepEqual(
      planOf(text),
      { kind: "unsupported", stage: "model" },
      text,
    );
  assert.equal(kindOf("3分のタイマーかけて、それと音楽止めといて"), "tools");
  assert.equal(kindOf("アラーム止めて"), "tools");
  assert.equal(kindOf("この曲はなに"), "chat");
});

test("plan > the screen is not a capability: a request only about it is unsupported, others still run", () => {
  for (const text of [
    "画面消して",
    "画面を暗くして",
    "がめんけして",
    "明るさを50%にして",
    "部屋が暗いから画面を明るくして",
    "画面の明るさ上げて",
    "暗いほうに",
  ])
    assert.equal(kindOf(text), "unsupported", text);
  assert.deepEqual(allowedOf("画面消して、明日の天気だけ教えて"), [
    "get_weather",
  ]);
});

test("plan > a follow-up to a declined screen request is declined too; without that context it asks back", () => {
  const screen = { declinedScreen: true };
  assert.equal(kindOf("やっぱりつけて", screen), "unsupported");
  assert.equal(kindOf("あ、やっぱりつけて", screen), "unsupported");
  assert.deepEqual(planOf("やっぱりつけて"), {
    kind: "clarify",
    ask: CLARIFY_REPLY,
  });
});

test("plan > an action with no target asks back; after an action it follows that action", () => {
  for (const text of [
    "あれ消して",
    "それ止めといて",
    "いつものやつお願い",
    "ちょっと消しといて",
  ])
    assert.deepEqual(
      planOf(text),
      { kind: "clarify", ask: CLARIFY_REPLY },
      text,
    );
  assert.deepEqual(allowedOf("それ止めといて", after("audio")), AUDIO_TOOLS);
  assert.deepEqual(allowedOf("やっぱり止めて", after("audio")), AUDIO_TOOLS);
  assert.deepEqual(allowedOf("やっぱりなしで", after("timer")), TIMER_TOOLS);
});

test("plan > a short follow-up question reuses what was just read", () => {
  assert.deepEqual(allowedOf("明日は？", { reads: new Set(["weather"]) }), [
    "get_weather",
  ]);
  assert.equal(kindOf("明日は？"), "chat");
});

test("plan > a timer request without a usable duration asks for one, even with 半 or 分 in other words", () => {
  for (const text of [
    "タイマー半分にして",
    "タイマー半熟卵用にお願い",
    "タイマーお願い",
  ])
    assert.deepEqual(planOf(text), { kind: "clarify", ask: TIMER_ASK }, text);
  for (const text of [
    "タイマー1時間半",
    "30分後にタイマー",
    "2時間半と10分のタイマー",
  ])
    assert.equal(kindOf(text), "tools", text);
});

test("plan > negations, questions, hypotheticals, reports and past tense offer no action", () => {
  for (const text of [
    "画面は消さないでね",
    "タイマーはいらないよ",
    "タイマーの使い方を教えて",
    "消さなくていいからね",
    "タイマーはまだ止めないでね",
    "例えばさ、画面暗くしたら電気代って安くなるのかな",
    "画面を消したいときって、なんて言えばいい？",
    "タイマーって何分まで設定できるの？",
    "画面消してもいい？",
    "5分のタイマーを設定してって言われた",
    "5分タイマーを設定したらどうなる？",
    "5分のタイマーを設定して、いややっぱりいい",
    "友達が「タイマー10分かけて」って頼んでたよ",
    "さっきお母さんが「画面消しなさい」って言ってたんだよね",
    "子どもが音楽止めてって言ってた",
    "昨日、音楽を止めるのを忘れた",
    "タイマーを止めたよ",
    "昨日の夜、音楽止め忘れて寝ちゃった",
    "さっき自分でタイマー止めといたよ",
    "音楽止めた",
    "タイマー止めといた",
    "5分のタイマー、さっき鳴ったけど",
  ]) {
    const p = planOf(text);
    assert.ok(p.kind === "chat" || p.kind === "consult", `${text}: ${p.kind}`);
  }
  assert.deepEqual(planOf("もし雨なら画面を暗くして"), {
    kind: "consult",
    allowed: new Set(["get_weather"]),
    mustRead: new Set(["weather"]),
  });
});

test("plan > a request after a negation, a quotation or a past-tense clause is still a request", () => {
  for (const [text, tool] of [
    ["タイマーもういらないから取り消して", "cancel_timer"],
    ["止めないで、むしろ一時停止して", "pause_audio"],
    ["タイマーは止めないで、音楽は一時停止して", "pause_audio"],
    ["5分のタイマーを設定してって言われたから設定して", "set_timer"],
    ["子どもが音楽止めてって言ってるから止めて", "stop_audio"],
    ["タイマー止めたけど、また5分セットして", "set_timer"],
    ["音楽止めてくれる？", "stop_audio"],
    ["音楽止めてくれないか", "stop_audio"],
    ["一時停止できる？", "pause_audio"],
    ["3分のタイマーお願い", "set_timer"],
    ["音楽ストップ", "stop_audio"],
  ] as const) {
    const p = planOf(text);
    assert.equal(p.kind, "tools", text);
    assert.ok(allowedBy(p).has(tool), text);
  }
});

test("plan > a request for a device MAJEL lacks only declines its own clause", () => {
  for (const [text, tool] of [
    ["音楽止めて、ついでにエアコンもつけといて", "stop_audio"],
    ["ちょっと一時停止しといて、電話かかってきた", "pause_audio"],
    ["10分計って、あと照明も消して", "set_timer"],
    ["電気消して、あと天気は？", "get_weather"],
  ] as const)
    assert.ok(allowedBy(planOf(text)).has(tool), text);
});

test("plan > a read that was asked must be read before answering", () => {
  assert.deepEqual(planOf("部屋の中と外の温度を教えて"), {
    kind: "tools",
    allowed: new Set(["get_weather", "get_environment"]),
    mustRead: new Set(["environment", "weather"]),
  });
  assert.deepEqual(planOf("天気って英語で何"), {
    kind: "consult",
    allowed: new Set(["get_weather"]),
    mustRead: new Set(),
  });
});

test("plan > in read-only mode timers and audio are unavailable; mixed with a read, the read is looked up", () => {
  assert.equal(planOf("5分のタイマー", {}, "read-only").kind, "unavailable");
  assert.equal(
    planOf("音楽止めて", {}, "read-only", false).kind,
    "unavailable",
  );
  assert.deepEqual(planOf("音楽止めて、あと天気", {}, "read-only"), {
    kind: "lookup",
    asked: { time: false, room: false, weather: true },
  });
  assert.deepEqual(planOf("音楽止めて、あと天気", {}, "read-only", false), {
    kind: "tools",
    allowed: new Set(["get_weather"]),
    mustRead: new Set(),
  });
});

test("plan > in read-only mode a frame is looked up, hinting the reads asked; requests MAJEL lacks are refused first", () => {
  assert.deepEqual(planOf("部屋寒い？あと外の天気", {}, "read-only"), {
    kind: "lookup",
    asked: { time: false, room: true, weather: true },
  });
  assert.deepEqual(planOf("寒い？", {}, "read-only"), {
    kind: "lookup",
    asked: { time: false, room: false, weather: false },
  });
  assert.deepEqual(planOf("好きな色は？", {}, "read-only"), {
    kind: "lookup",
    asked: { time: false, room: false, weather: false },
  });
  assert.deepEqual(planOf("画面消して", {}, "read-only"), {
    kind: "unsupported",
    stage: "frame",
  });
  assert.equal(planOf("今何時？", {}, "read-only").kind, "direct");
});

test("plan > without the router the model always answers: tools are offered and the gate allows only what the words support", () => {
  const off = (text: string) => planOf(text, {}, "full", false);
  assert.deepEqual(off("おはよう"), { kind: "chat", tools: "offered" });
  assert.deepEqual(off("今日は疲れたなあ"), { kind: "chat", tools: "offered" });
  for (const text of ["エアコンつけて", "タイマーお願い", "あれ消して"])
    assert.deepEqual(
      off(text),
      { kind: "tools", allowed: new Set(), mustRead: new Set() },
      text,
    );
  assert.deepEqual(off("いま何時"), {
    kind: "tools",
    allowed: new Set(["get_current_time"]),
    mustRead: new Set(),
  });
  assert.deepEqual(off("もし雨なら画面を暗くして"), {
    kind: "consult",
    allowed: new Set(["get_weather"]),
    mustRead: new Set(),
  });
});
