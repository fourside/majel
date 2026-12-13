import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { authorize } from "./gate.ts";
import { analyze, route } from "./intent.ts";

/** Gate the call as chat() does for this utterance */
function gate(
  text: string,
  name: string,
  args: object,
  previousUtterance?: string,
) {
  const analysis = analyze(text);
  return authorize(
    { name, args },
    {
      analysis,
      allowed: route(analysis).allowed,
      utterance: text,
      previousUtterance,
    },
  );
}

test("gate > a tool outside the request is denied", () => {
  assert.equal(gate("いま何時", "stop_audio", {}).allow, false);
  assert.equal(gate("いま何時", "set_timer", { duration: "5分" }).allow, false);
});

test("gate > the display is not a capability: no utterance lets a display call through", () => {
  for (const text of [
    "画面消して",
    "画面を暗くして",
    "画面つけて",
    "明るさを50%にして",
  ]) {
    assert.equal(
      gate(text, "set_display", { power: false }).allow,
      false,
      text,
    );
  }
});

test("gate > an operation the user said not to do is denied, the rest runs", () => {
  const text = "タイマーは止めないで、音楽は一時停止して";
  assert.equal(gate(text, "cancel_timer", {}).allow, false);
  assert.equal(gate(text, "pause_audio", {}).allow, true);
  // a negation about the screen does not block stopping the music
  assert.equal(
    gate("画面は消さないで、音楽だけ止めて", "stop_audio", {}).allow,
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

test("gate > an audio or cancel operation needs words that ask for it", () => {
  assert.equal(gate("この曲が好き", "stop_audio", {}).allow, false);
  assert.equal(gate("はい、続きお願い", "resume_audio", {}).allow, true);
  assert.equal(
    gate("タイマーは何分残ってる？", "cancel_timer", {}).allow,
    false,
  );
});

test("gate > the timer duration comes from the utterance only; none said means ask back", () => {
  const d = gate("5分、いや3分のタイマーで", "set_timer", { duration: "5分" });
  assert.deepEqual(d, {
    allow: true,
    args: { duration: "3分" },
    rewritten: "duration=3分",
  });
  for (const [text, want] of [
    ["1分30秒のタイマー", "1分30秒"],
    ["1時間15分のタイマー", "1時間15分"],
    ["1時間15分30秒計って", "1時間15分30秒"],
  ] as const) {
    const r = gate(text, "set_timer", { duration: "10分" });
    assert.equal(r.allow && r.args.duration, want, text);
  }
  // the model invented a duration the user never said
  assert.equal(
    gate("タイマーお願い", "set_timer", { duration: "5分" }).allow,
    false,
  );
});

test("gate > a timer label is kept only if the user said it", () => {
  const kept = gate("パスタのタイマー8分", "set_timer", {
    duration: "8分",
    label: "パスタ",
  });
  assert.deepEqual(kept, {
    allow: true,
    args: { duration: "8分", label: "パスタ" },
  });
  const dropped = gate("8分のタイマー", "set_timer", {
    duration: "8分",
    label: "卵",
  });
  assert.equal(dropped.allow && dropped.args.label, undefined);
});

test("gate > a correction is not a cancel", () => {
  assert.equal(
    gate("ごめん、8分の間違いだった", "cancel_timer", {}).allow,
    false,
  );
  assert.equal(
    gate("タイマーもういらないから取り消して", "cancel_timer", {}).allow,
    true,
  );
});

test("gate > a weather place is used only if the user said it", () => {
  assert.deepEqual(
    gate("東京の天気は？", "get_weather", { location_name: "東京" }),
    {
      allow: true,
      args: { location_name: "東京" },
    },
  );
  assert.deepEqual(
    gate("天気は？", "get_weather", { location_name: "東京", latitude: 35.7 }),
    {
      allow: true,
      args: {},
      rewritten: "location dropped",
    },
  );
});

test("gate > allowed calls carry only fields the gate built (no unrequested extras pass through)", () => {
  const extra = fc.dictionary(
    fc.constantFrom(
      "power",
      "brightness",
      "shell",
      "volume",
      "label",
      "duration",
    ),
    fc.oneof(fc.boolean(), fc.integer(), fc.string()),
  );
  fc.assert(
    fc.property(
      fc.constantFrom(
        "stop_audio",
        "pause_audio",
        "resume_audio",
        "cancel_timer",
      ),
      extra,
      (name, args) => {
        const text = {
          stop_audio: "音楽止めて",
          pause_audio: "一時停止して",
          resume_audio: "再開して",
          cancel_timer: "タイマー取り消して",
        }[name];
        const d = gate(text, name, args);
        return d.allow && Object.keys(d.args).length === 0;
      },
    ),
  );
  fc.assert(
    fc.property(extra, (args) => {
      const d = gate("3分のタイマー", "set_timer", args);
      return (
        d.allow &&
        Object.keys(d.args).every((k) => k === "duration" || k === "label") &&
        d.args.duration === "3分"
      );
    }),
  );
});

test("gate > a label from the previous turn is kept; a label that is a number or another domain is not", () => {
  const d = gate(
    "8分で",
    "set_timer",
    { duration: "8分", label: "パスタ" },
    "パスタのタイマーかけて",
  );
  assert.equal(d.allow && d.args.label, "パスタ");
  const e = gate("明るさ30にして、タイマー10分", "set_timer", {
    duration: "10分",
    label: "明るさ30",
  });
  assert.equal(e.allow && e.args.label, undefined);
});

test("gate > the model's coordinates never pass, even when the place name is right (Tokyo with London's coordinates)", () => {
  assert.deepEqual(
    gate("東京の天気を教えて", "get_weather", {
      location_name: "東京",
      latitude: 51.5074,
      longitude: -0.1278,
    }),
    { allow: true, args: { location_name: "東京" } },
  );
  // 空の場所名は「言っていない」と同じ（"" はどの文字列にも含まれる）
  assert.deepEqual(gate("天気は？", "get_weather", { location_name: " " }), {
    allow: true,
    args: {},
    rewritten: "location dropped",
  });
});

test("gate > a timer label comes from the timer's clause, never from another request in the same utterance", () => {
  const timerArgs = (u: string, label: string) => {
    const d = gate(u, "set_timer", { duration: "10分", label });
    return d.allow ? d.args : d;
  };
  assert.deepEqual(
    timerArgs(
      "タイマー10分かけて、あとリビングの電気も消して",
      "リビングの電気",
    ),
    { duration: "10分" },
  );
  assert.deepEqual(
    timerArgs("10分のタイマーお願い、あと照明も消して", "照明"),
    {
      duration: "10分",
    },
  );
  assert.deepEqual(timerArgs("パスタ10分", "パスタ"), {
    duration: "10分",
    label: "パスタ",
  });
  assert.deepEqual(
    timerArgs("10分のタイマーを設定して、名前は料理にして", "料理"),
    { duration: "10分", label: "料理" },
  );
});
