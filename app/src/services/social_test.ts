import { test } from "node:test";
import assert from "node:assert/strict";
import { CLARIFY_REPLY, TIMER_ASK } from "./plan.ts";
import { EMPTY_REPLY, REST_REPLY } from "./turn-result.ts";
import {
  asksCapabilities,
  capabilityReply,
  CLOSING,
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
  const anythingElse =
    "すみません、その操作はできません。ほかに何かできることはありますか？";
  for (const text of [
    "大丈夫です",
    "いえ、大丈夫です",
    "今は大丈夫",
    "特にないです",
    "特にありません",
    "ううん、大丈夫",
    "ないよ",
    "いいえ",
    "結構です",
    "OK",
    "了解",
  ]) {
    assert.equal(socialReply(text, anythingElse), CLOSING, text);
    assert.equal(endsConversation(text, anythingElse), true, text);
  }
});

test("social > after a report or nothing at all, an acknowledgement closes", () => {
  for (const previous of ["タイマーを3分にセットしました。", ""])
    for (const text of [
      "OK",
      "オッケー",
      "オッケーです",
      "了解",
      "わかった",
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

test("social > 「OK」 accepts an offer and goes on; 「大丈夫です」 and 「いいえ」 decline it", () => {
  const offer = "3分のタイマーをセットしましょうか？";
  for (const text of ["OK", "オッケー", "了解", "わかった"]) {
    assert.equal(socialReply(text, offer), null, text);
    assert.equal(endsConversation(text, offer), false, text);
  }
  for (const text of ["大丈夫です", "いいえ", "結構です"]) {
    assert.equal(socialReply(text, offer), CLOSING, text);
    assert.equal(endsConversation(text, offer), true, text);
  }
});

test("social > 「大丈夫です」 to 「…でいいですか？」 means yes and goes on; 「いいえ」 still declines", () => {
  for (const confirm of [
    "3分でいいですか？",
    "明日の朝7時でよろしいですか？",
  ]) {
    for (const text of ["大丈夫です", "はい、大丈夫です", "OK"]) {
      assert.equal(socialReply(text, confirm), null, `${confirm} / ${text}`);
      assert.equal(
        endsConversation(text, confirm),
        false,
        `${confirm} / ${text}`,
      );
    }
    assert.equal(socialReply("いいえ", confirm), CLOSING);
  }
});

test("social > after MAJEL asks for something (how long, say it again, which one), 「OK」 goes on and a decline closes", () => {
  for (const ask of [TIMER_ASK, CLARIFY_REPLY, REST_REPLY, EMPTY_REPLY]) {
    assert.equal(socialReply("OK", ask), null, ask);
    assert.equal(socialReply("大丈夫です", ask), CLOSING, ask);
    assert.equal(socialReply("いいえ", ask), CLOSING, ask);
  }
});

test("social > thanks with a decline closes once, thanks first", () => {
  const anythingElse = "ほかに何かありますか？";
  for (const text of [
    "大丈夫です、ありがとう",
    "OK、ありがとう",
    "ありがとう、大丈夫",
  ])
    assert.equal(
      socialReply(text, anythingElse),
      "どういたしまして。また何かあれば呼んでくださいね。",
      text,
    );
  assert.equal(
    socialReply("大丈夫、おやすみ", anythingElse),
    "おやすみなさい。",
  );
});

test("social > a sign-off or an instruction from MAJEL is not something to answer: 「OK」 closes after it", () => {
  for (const previous of [
    "何かあれば教えてください。",
    "傘を持っていってください。",
  ])
    assert.equal(socialReply("OK", previous), CLOSING, previous);
});

test("social > good night and goodbye end the conversation whatever MAJEL asked last", () => {
  assert.equal(socialReply("OK、おやすみ", TIMER_ASK), "おやすみなさい。");
  assert.equal(endsConversation("OK、おやすみ", TIMER_ASK), true);
  assert.equal(
    endsConversation("了解、またね", "3分のタイマーをセットしましょうか？"),
    true,
  );
});
