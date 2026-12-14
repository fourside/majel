import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, NO_PREVIOUS } from "./intent.ts";

test("analyze > the last duration said is the one used, and 「1時間と30分」 is one duration", () => {
  for (const [text, duration] of [
    ["5分、いや3分のタイマーで", "3分"],
    ["1時間半のタイマー", "1時間半"],
    ["タイマーかけて", null],
    ["1時間と30分のタイマー", "1時間と30分"],
    ["0.5時間のタイマー", "0.5時間"],
    ["1時間 と 30分のタイマー", "1時間 と 30分"],
    ["2時間半と10分のタイマー", "2時間半と10分"],
    ["3分半と10秒のタイマー", "3分半と10秒"],
  ] as const)
    assert.equal(analyze(text).lastDuration, duration, text);
});

test("analyze > stop, pause and resume are told apart, from what follows a correction or a negation", () => {
  for (const [text, op] of [
    ["あとで続き聞くから、いったん止めといて", "pause_audio"],
    ["もう聞かないから音楽終わりにして", "stop_audio"],
    ["さっきの続き流して", "resume_audio"],
    ["音楽止めて", "stop_audio"],
    ["音止めて", "stop_audio"],
    ["一時停止じゃなくて、完全に止めて", "stop_audio"],
    ["止めないで、むしろ一時停止して", "pause_audio"],
    ["タイマー5分", null],
  ] as const)
    assert.equal(analyze(text).audioOp, op, text);
});

test("analyze > another thing's sound is not the sound playing", () => {
  for (const text of [
    "着信音消して",
    "ゲームの音消して",
    "アラームの音消して",
    "タイマーの音消して",
    "音と映像",
  ])
    assert.equal(analyze(text).audioOp, null, text);
});

test("analyze > 「〜てほしくない」, 「〜てはいけない」 and 「〜るな」 refuse, with or without a particle or 音楽", () => {
  for (const text of [
    "音消してほしくない",
    "音を消してほしくない",
    "音楽消してほしくない",
    "音楽を消してはいけない",
    "音楽を止めてほしくない",
    "音楽を止めるな",
    "音楽消すな",
    "音楽止めたらだめ",
    "タイマー止めちゃだめ",
  ])
    assert.equal(analyze(text).canAct.kind, "no", text);
});

test("analyze > a refusal binds to the verb it follows: the other request still runs, and a reason clause negates nothing", () => {
  for (const [text, except] of [
    ["音楽は止めるな、タイマーは止めて", ["stop_audio", "pause_audio"]],
    ["音楽は止めてほしくない、タイマーは止めて", ["stop_audio", "pause_audio"]],
    ["タイマーを取り消してはいけない、音楽は止めて", ["cancel_timer"]],
    ["タイマー3分かけて、忘れたらいけないから", []],
    ["パスタ茹ですぎたらだめだから8分タイマー", []],
    ["止めるならタイマー止めて", []],
  ] as const) {
    const canAct = analyze(text).canAct;
    assert.ok(canAct.kind === "yes", text);
    assert.deepEqual([...canAct.except].sort(), [...except].sort(), text);
  }
  assert.deepEqual(
    [...analyze("明日の天気が気になるな。").readsAsked],
    ["weather"],
  );
});

test("analyze > 「音消して」 after another thing's name is that thing's sound", () => {
  assert.equal(analyze("テレビ、音消して").audioOp, null);
});

test("analyze > 「音消して」 is about the sound playing however the request ends", () => {
  for (const text of [
    "音消して",
    "音消して。",
    "音消してくれる？",
    "音消してよ",
    "音けして",
  ])
    assert.equal(analyze(text).audioOp, "stop_audio", text);
});

test("analyze > cancelling the timer needs words for it; 'never mind' after a timer is one", () => {
  const afterTimer = { ...NO_PREVIOUS, actions: new Set(["timer"] as const) };
  assert.equal(analyze("やっぱりなしで", afterTimer).stopsTimer, true);
  assert.equal(analyze("タイマー取り消して").stopsTimer, true);
  assert.equal(analyze("5分のタイマー").stopsTimer, false);
});

test("analyze > a negation followed by a request keeps the negated operations; a negation alone means the utterance cannot ground an action", () => {
  const partly = analyze("タイマーは止めないで、音楽は一時停止して").canAct;
  assert.deepEqual(partly, {
    kind: "yes",
    except: new Set(["cancel_timer"]),
  });
  assert.deepEqual(analyze("画面は消さないで、音楽だけ止めて").canAct, {
    kind: "yes",
    except: new Set(),
  });
  assert.deepEqual(analyze("音楽は止めないでね").canAct, { kind: "no" });
  assert.deepEqual(analyze("音楽止めて").canAct, {
    kind: "yes",
    except: new Set(),
  });
});

test("analyze > 'not X but Y' takes Y", () => {
  assert.deepEqual(
    [...analyze("天気じゃなくて、時間が知りたいの").domains],
    ["time"],
  );
});

test("analyze > the room's brightness is a reading of the room, not the screen", () => {
  const a = analyze("部屋の明るさどれくらい");
  assert.deepEqual([...a.domains], ["environment"]);
  assert.equal(a.declinesScreen, false);
  assert.equal(analyze("画面の明るさどれくらい").declinesScreen, true);
});

test("analyze > a screen request is declined, as is a follow-up to one", () => {
  for (const [text, declined, previous] of [
    ["画面消して", true, false],
    ["画面消して、5分のタイマーかけて", true, false],
    ["5分のタイマー", false, false],
    ["やっぱりつけて", true, true],
    ["やっぱりつけて", false, false],
    ["5分のタイマー", false, true],
    ["やっぱり音楽止めて", false, true],
  ] as const)
    assert.equal(
      analyze(text, { ...NO_PREVIOUS, declinedScreen: previous })
        .declinesScreen,
      declined,
      text,
    );
});

test("analyze > a clause asking for a device MAJEL lacks is declined aloud only when it is a request", () => {
  for (const [text, declined] of [
    ["音楽止めて、ついでにエアコンもつけといて", true],
    ["ちょっと一時停止しといて、電話かかってきた", false],
    ["10分計って、あと照明も消して", true],
    ["電気消して、あと天気は？", true],
    ["エアコンつけて", false],
  ] as const)
    assert.equal(analyze(text).declinesOtherDevice, declined, text);
});

test("analyze > a task request asks to do something, not to talk, ask or report", () => {
  for (const [text, task] of [
    ["会議の通知を設定して", true],
    ["昔話をして", false],
    ["天気を教えて", false],
    ["今何時？", false],
    ["お母さんが「画面消して」って言ってた", false],
  ] as const)
    assert.equal(analyze(text).taskRequest, task, text);
});

test("analyze > a read is asked unless it is negated, reported, in the past or a how-to question", () => {
  for (const [text, asked] of [
    ["今日の天気は？", ["weather"]],
    ["部屋の中と外の温度を教えて", ["environment", "weather"]],
    ["もし雨なら教えて", ["weather"]],
    ["天気って英語で何", []],
    ["天気は教えなくていい", []],
    ["友達に天気を聞かれた", []],
    ["5分のタイマー", []],
  ] as const)
    assert.deepEqual([...analyze(text).readsAsked], asked, text);
});
