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
import { capabilityReply } from "./social.ts";
import type { Domain, Mode } from "../tools/definitions.ts";

const planOf = (
  text: string,
  previous: Partial<Previous> = {},
  mode: Mode = "full",
  router = true,
): Plan =>
  plan(text, analyze(text, { ...NO_PREVIOUS, ...previous }), mode, router);
const unrouted = (text: string, previous: Partial<Previous> = {}) =>
  planOf(text, previous, "full", false);
const kindOf = (text: string, previous: Partial<Previous> = {}) =>
  planOf(text, previous).kind;
const allowedOf = (text: string, previous: Partial<Previous> = {}) =>
  [...allowedBy(planOf(text, previous))].sort();
const gateOf = (p: Plan) => [...allowedBy(p)].sort();
const after = (...actions: Domain[]): Partial<Previous> => ({
  actions: new Set(actions),
});

const TIMER_TOOLS = ["cancel_timer", "set_timer"];
const AUDIO_TOOLS = ["pause_audio", "resume_audio", "stop_audio"];

test("plan > a clear request acts with its own tools only", () => {
  for (const [text, tools] of [
    ["10分のタイマー", TIMER_TOOLS],
    ["カップ麺用に3分お願い", TIMER_TOOLS],
    ["5分のタイマーを設定して", TIMER_TOOLS],
    ["5分タイマー", TIMER_TOOLS],
    ["音楽止めて", AUDIO_TOOLS],
    ["音楽を止めて", AUDIO_TOOLS],
    ["音楽止めといて", AUDIO_TOOLS],
    ["止めて", AUDIO_TOOLS],
    ["ストップして", AUDIO_TOOLS],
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
    assert.equal(kindOf(text), "act", text);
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
  assert.deepEqual(gateOf(unrouted("部屋の湿度は？")), ["get_environment"]);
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

test("plan > a declined screen request next to a read is not read directly", () => {
  for (const text of ["画面消して、今何時", "がめんけして、いま何時"])
    assert.deepEqual(
      planOf(text),
      {
        kind: "act",
        allowed: new Set(["get_current_time"]),
        mustRead: new Set(["time"]),
      },
      text,
    );
});

test("plan > naming the timer keeps MAJEL's own target next to a device it lacks", () => {
  assert.deepEqual(allowedOf("電話するから5分タイマーかけて"), TIMER_TOOLS);
  assert.equal(kindOf("電話するから5分待って"), "unsupported");
});

test("plan > 「…んだ」 explains rather than reports the past, so a request ending that way is still a request", () => {
  assert.deepEqual(allowedOf("音楽、止めてほしいんだ"), AUDIO_TOOLS);
  assert.equal(kindOf("音楽、止めた"), "chat");
});

test("plan > asking what MAJEL can do gets the fixed list for the mode, but a question about one domain still goes to that domain", () => {
  assert.deepEqual(planOf("なにができる？"), {
    kind: "social",
    reply: capabilityReply("full"),
  });
  assert.deepEqual(planOf("何ができますか", {}, "read-only"), {
    kind: "social",
    reply: capabilityReply("read-only"),
  });
  assert.notEqual(kindOf("タイマーで何ができる？"), "social");
});

test("plan > a greeting, thanks or goodbye gets a fixed reply; without the router it is chat with nothing the gate allows", () => {
  for (const [text, reply] of [
    ["おはよう", "おはようございます！"],
    ["メイジェル、ありがとう", "どういたしまして。"],
    ["おやすみ", "おやすみなさい。"],
    ["ありがとね", "どういたしまして。"],
  ] as const) {
    assert.deepEqual(planOf(text), { kind: "social", reply }, text);
    assert.deepEqual(
      unrouted(text),
      { kind: "unrouted", scope: { kind: "chat" } },
      text,
    );
    assert.deepEqual(gateOf(unrouted(text)), [], text);
  }
  assert.equal(kindOf("ストップ"), "act");
});

test("plan > small talk is chat, with no tool the gate allows", () => {
  for (const text of ["すごいね", "君の名前は？", "今日は疲れたなあ"]) {
    assert.deepEqual(planOf(text), { kind: "chat" }, text);
    assert.deepEqual(gateOf(planOf(text)), [], text);
  }
});

test("plan > devices and features MAJEL lacks are unsupported, even next to a similar word", () => {
  for (const text of [
    "エアコンつけて",
    "テレビの音量上げて",
    "カーテン開けて",
    "換気扇止めて",
    "扇風機つけて",
    "お風呂沸かして",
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
    assert.deepEqual(planOf(text), { kind: "unsupported" }, text);
  assert.equal(kindOf("3分のタイマーかけて、それと音楽止めといて"), "act");
  assert.equal(kindOf("アラーム止めて"), "act");
  assert.equal(kindOf("この曲はなに"), "chat");
});

test("plan > an appliance named only as the reason keeps the request it explains", () => {
  for (const [text, domains] of [
    ["お風呂上がりに3分計って", ["timer"]],
    ["電子レンジ使うから3分計って", ["timer"]],
    ["お風呂入るから音楽止めて", ["audio"]],
    ["ヒーターつけたから音楽止めて", ["audio"]],
    ["換気扇うるさいから音楽止めて", ["audio"]],
    ["お風呂の前に天気教えて", ["weather"]],
    ["床暖入れたから室温教えて", ["environment"]],
  ] as const) {
    assert.equal(kindOf(text), "act", text);
    assert.deepEqual([...analyze(text).domains], domains, text);
  }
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

const routesAsWithoutTheDecline = (text: string, actions: Domain[]) => {
  const declined = { declinedScreen: true, actions: new Set(actions) };
  const plain = { actions: new Set(actions) };
  assert.equal(
    analyze(text, { ...NO_PREVIOUS, ...declined }).declinesScreen,
    false,
    text,
  );
  for (const mode of ["full", "read-only"] as const)
    for (const router of [true, false])
      assert.deepEqual(
        planOf(text, declined, mode, router),
        planOf(text, plain, mode, router),
        `${text} ${mode} ${router}`,
      );
};

test("plan > after a declined screen request, a follow-up about sound or alarms, or one that can only point elsewhere, routes as it would without the decline", () => {
  for (const text of [
    "音消して",
    "音オフ",
    "BGM消して",
    "歌消して",
    "ミュージック消して",
    "めざまし消して",
    "鳴ってるの消して",
    "もっと静かに",
    "もう消して",
    "それ消して",
    "あれ消して",
    "取り消して",
  ])
    routesAsWithoutTheDecline(text, []);
});

test("plan > after a declined screen request, a retraction or a vaguer follow-up stays about the screen unless an earlier action is there to undo", () => {
  const screen = { declinedScreen: true };
  for (const text of [
    "やっぱりやめといて",
    "やっぱりキャンセル",
    "やっぱり停止",
    "もっと小さく",
    "もっと小さくして",
    "もうつけていいよ",
    "もう一回消して",
    "これも消して",
    "それ戻して",
  ]) {
    assert.equal(kindOf(text, screen), "unsupported", text);
    assert.equal(
      analyze(text, { ...NO_PREVIOUS, ...screen }).declinesScreen,
      true,
      text,
    );
  }
  for (const text of [
    "やっぱりやめといて",
    "やっぱりキャンセル",
    "やっぱり停止",
  ])
    routesAsWithoutTheDecline(text, ["audio"]);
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

test("plan > a short follow-up question reuses what was just read; a longer one does not", () => {
  const weather = { reads: new Set(["weather"] as const) };
  assert.deepEqual(allowedOf("明日は？", weather), ["get_weather"]);
  assert.deepEqual(allowedOf("大阪は？", weather), ["get_weather"]);
  assert.deepEqual(planOf("じゃあ大阪のほうは？", weather), { kind: "chat" });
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
    assert.equal(kindOf(text), "act", text);
});

test("plan > negations, questions, hypotheticals, reports and past tense are chat, with no tool the gate allows", () => {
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
    assert.deepEqual(planOf(text), { kind: "chat" }, text);
    assert.deepEqual(gateOf(unrouted(text)), [], text);
  }
});

test("plan > a question that needs a read is answered, reading what is needed and nothing that acts", () => {
  assert.deepEqual(planOf("もし雨なら画面を暗くして"), {
    kind: "answer",
    allowed: new Set(["get_weather"]),
    mustRead: new Set(["weather"]),
  });
  assert.deepEqual(planOf("今日の天気は？"), {
    kind: "answer",
    allowed: new Set(["get_weather"]),
    mustRead: new Set(["weather"]),
  });
  assert.deepEqual(planOf("天気って英語で何"), {
    kind: "answer",
    allowed: new Set(["get_weather"]),
    mustRead: new Set(),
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
    assert.equal(p.kind, "act", text);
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

test("plan > every read that was asked must be read before answering", () => {
  assert.deepEqual(planOf("部屋の中と外の温度を教えて"), {
    kind: "act",
    allowed: new Set(["get_weather", "get_environment"]),
    mustRead: new Set(["environment", "weather"]),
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
    kind: "unrouted",
    scope: { kind: "act", allowed: new Set(["get_weather"]) },
  });
});

test("plan > in read-only mode a frame is looked up, hinting the reads asked; a request MAJEL lacks is refused, a question about one is not", () => {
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
  });
  assert.deepEqual(planOf("エアコンってどうやって使うの", {}, "read-only"), {
    kind: "lookup",
    asked: { time: false, room: false, weather: false },
  });
  assert.equal(planOf("今何時？", {}, "read-only").kind, "direct");
});

test("plan > without the router the model always answers, and the gate allows only what the words support", () => {
  for (const [text, scope] of [
    ["今日は疲れたなあ", { kind: "chat" }],
    ["エアコンつけて", { kind: "unsupported" }],
    ["タイマーお願い", { kind: "clarify", ask: TIMER_ASK }],
    ["あれ消して", { kind: "clarify", ask: CLARIFY_REPLY }],
    ["いま何時", { kind: "act", allowed: new Set(["get_current_time"]) }],
    [
      "もし雨なら画面を暗くして",
      { kind: "answer", allowed: new Set(["get_weather"]) },
    ],
  ] as const)
    assert.deepEqual(unrouted(text), { kind: "unrouted", scope }, text);
  assert.deepEqual(gateOf(unrouted("エアコンつけて")), []);
});
