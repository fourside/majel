import { test } from "node:test";
import assert from "node:assert/strict";
import {
  asksCapabilities,
  capabilityReply,
  endsConversation,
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
    ["うん、大丈夫", "はい。"],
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
    ["いえ、大丈夫です", "はい。"],
    ["えっと、もういいや", "はい。"],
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
