import { test } from "node:test";
import assert from "node:assert/strict";

const CLOSING = "わかりました。また何かあれば呼んでくださいね。";
import {
  asksCapabilities,
  capabilityReply,
  endsConversation,
  offersSomething,
  socialReply,
} from "./social.ts";

test("social > a greeting, thanks or goodbye on its own gets a fixed reply, even when the transcript drops the 「、」 after a filler or the name", () => {
  for (const [text, reply] of [
    ["こんにちは", "こんにちは！"],
    ["おはよう", "おはようございます！"],
    ["こんばんは。", "こんばんは！"],
    ["ありがとう", "どういたしまして。"],
    ["ありがとうございました！", "どういたしまして。"],
    ["あ、ありがとう", "どういたしまして。"],
    ["ありがとー", "どういたしまして。"],
    ["サンキュー", "どういたしまして。"],
    ["おやすみなさい", "おやすみなさい。"],
    ["バイバイ", "またね。"],
    ["うん、大丈夫", CLOSING],
    ["うんありがとう", "どういたしまして。"],
    ["じゃあおやすみ", "おやすみなさい。"],
    ["あありがとう", "どういたしまして。"],
    ["じゃあね", "またね。"],
    ["ありがとうー", "どういたしまして。"],
    ["おやすみー", "おやすみなさい。"],
    ["こんばんわ", "こんばんは！"],
    ["お休みなさい", "おやすみなさい。"],
    ["ありがとね", "どういたしまして。"],
    ["メイジェル、ありがとう", "どういたしまして。"],
    ["メージェルありがとう", "どういたしまして。"],
    ["いえ、大丈夫です", CLOSING],
    ["えっと、もういいや", CLOSING],
    ["ありがとう、おやすみ", "どういたしまして。おやすみなさい。"],
    ["ありがとう、ありがとう", "どういたしまして。"],
  ] as const) {
    assert.equal(socialReply(text), reply, text);
  }
});

test("social > a request, a question or a stop is not small talk", () => {
  for (const text of [
    "ありがとう、明日の天気は？",
    "こんにちは、今何時？",
    "大丈夫？",
    "大丈夫かな、雨降る？",
    "ストップ",
    "おはようのアラームをセットして",
    "あ",
    "どうも",
    "",
  ]) {
    assert.equal(socialReply(text), null, text);
  }
});

test("social > thanks, goodbyes and stops end the conversation; greetings do not", () => {
  for (const [text, ends] of [
    ["ありがとう", true],
    ["もういいよ。", true],
    ["ストップ", true],
    ["バイバイ", true],
    ["こんにちは", false],
    ["じゃあおやすみ", true],
    ["はいありがとう", true],
    ["おはよう", false],
    ["ありがとう、明日の天気は？", false],
    ["大丈夫？", false],
  ] as const) {
    assert.equal(endsConversation(text), ends, text);
  }
});

test("social > asking what MAJEL can do is recognised however it is phrased", () => {
  for (const text of [
    "なにができる？",
    "何ができますか",
    "あなたの今できることって何ですか？",
    "できることを教えて",
    "どんなことができるの",
    "メイジェル、何が出来る？",
  ])
    assert.equal(asksCapabilities(text), true, text);
  for (const text of ["何時？", "ありがとう", "できたよ"])
    assert.equal(asksCapabilities(text), false, text);
});

test("social > the capability reply names every tool domain the mode allows and nothing else", () => {
  assert.equal(
    capabilityReply("full"),
    "天気、時刻、部屋の温度や湿度をお答えできます。音の停止や再開、タイマーのセットや取り消しもできます。",
  );
  assert.equal(
    capabilityReply("read-only"),
    "天気、時刻、部屋の温度や湿度をお答えできます。",
  );
});

test("social > declining after 「ほかに何かできることはありますか？」 ends with a closing, not a bare 「はい。」", () => {
  const offer =
    "すみません、その操作はできません。ほかに何かできることはありますか？";
  for (const text of [
    "大丈夫です",
    "いえ、大丈夫です",
    "今は大丈夫",
    "特にないです",
    "ないよ",
    "いいえ",
    "結構です",
    "大丈夫だよ",
  ]) {
    assert.equal(socialReply(text, offer), CLOSING, text);
    assert.equal(endsConversation(text, offer), true, text);
  }
});

test("social > an acknowledgement ends the conversation after a report or an anything-else question", () => {
  for (const previous of [
    "タイマーを3分にセットしました。",
    "ほかに何かありますか？",
    "",
  ])
    for (const text of [
      "OK",
      "オッケー",
      "了解",
      "わかった",
      "わかりました",
      "ＯＫ",
    ]) {
      assert.equal(
        socialReply(text, previous),
        CLOSING,
        `${previous} / ${text}`,
      );
      assert.equal(
        endsConversation(text, previous),
        true,
        `${previous} / ${text}`,
      );
    }
});

test("social > after MAJEL offers to do something, 「OK」 accepts it and goes on; 「大丈夫です」 still declines", () => {
  const offer = "3分のタイマーをセットしましょうか？";
  for (const text of ["OK", "オッケー", "了解", "わかった"]) {
    assert.equal(socialReply(text, offer), null, text);
    assert.equal(endsConversation(text, offer), false, text);
  }
  assert.equal(socialReply("大丈夫です", offer), CLOSING);
  assert.equal(endsConversation("大丈夫です", offer), true);
});

test("offersSomething > a closing question about anything else is not an offer to act", () => {
  assert.equal(offersSomething("タイマーをセットしましょうか？"), true);
  assert.equal(offersSomething("何分のタイマーにしますか？"), true);
  assert.equal(offersSomething("ほかに何かありますか？"), false);
  assert.equal(offersSomething("他にできることはありますか？"), false);
  assert.equal(offersSomething("何かお手伝いできることはありますか？"), false);
  assert.equal(offersSomething("タイマーを3分にセットしました。"), false);
  assert.equal(offersSomething(""), false);
});
