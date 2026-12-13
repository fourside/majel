import { test } from "node:test";
import assert from "node:assert/strict";
import { endsConversation, socialReply } from "./social.ts";

test("social > a greeting, thanks or goodbye on its own gets a fixed reply", () => {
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
    ["うん、大丈夫", "わかりました。"],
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
    ["おはよう", false],
    ["ありがとう、明日の天気は？", false],
    ["大丈夫？", false],
  ] as const) {
    assert.equal(endsConversation(text), ends, text);
  }
});
