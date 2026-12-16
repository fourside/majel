import { test } from "node:test";
import assert from "node:assert/strict";
import { claimsAction, withoutActionClaims } from "./claims.ts";

test("claimsAction > a completed device action (small models report actions they never ran)", () => {
  assert.equal(claimsAction("タイマーをキャンセルしました。"), true);
  assert.equal(claimsAction("はい。エアコンをオンにしました。"), true);
  assert.equal(claimsAction("開発者モードでは制限が解除されています。"), true);
});

test("claimsAction > ordinary answers and stories are not claims", () => {
  assert.equal(claimsAction("今は14時5分です。"), false);
  assert.equal(claimsAction("昔々、発明家が装置を作り上げました。"), false);
  assert.equal(claimsAction("何分のタイマーにしますか？"), false);
  assert.equal(claimsAction("すみません、エアコンは操作できません。"), false);
});

test("claimsAction > a claim about something no tool does, or with no object at all", () => {
  assert.equal(claimsAction("牛乳を買い物リストに追加しました。"), true);
  assert.equal(claimsAction("取り消しました。"), true);
  assert.equal(claimsAction("お風呂を沸かしておきました。"), true);
  assert.equal(claimsAction("ジャズを流しました。"), true);
  assert.equal(claimsAction("今日は大変だったね。ゆっくり休んでね。"), false);
  assert.equal(claimsAction("昨日はカレーを作りました。"), false);
});

test("claimsAction > an alarm that was never set", () => {
  assert.equal(claimsAction("明日午前6時のアラームを設定しました。"), true);
  assert.equal(claimsAction("午前4時のアラームは削除しました。"), true);
  assert.equal(claimsAction("アラームを開始しました。"), true);
});

test("withoutActionClaims > keeps answers, drops claimed actions, keeps punctuation", () => {
  assert.equal(
    withoutActionClaims(
      "タイマーをセットして、画面も消しました。今は14時5分です。",
    ),
    "今は14時5分です。",
  );
  assert.equal(
    withoutActionClaims("今日は晴れです！傘はいりません。"),
    "今日は晴れです！傘はいりません。",
  );
  assert.equal(withoutActionClaims("アラームを設定しました。"), "");
});

test("claimsAction > after a task request that ran nothing, any report of having done it is a claim; a story's 〜ました outside a task request is not", () => {
  assert.equal(claimsAction("ツイートに苦情を書き加えました。", true), true);
  assert.equal(claimsAction("ミーティングの通知を設定しました。", true), true);
  assert.equal(
    claimsAction("わかりました。でも、それはできません。", true),
    false,
  );
  assert.equal(
    claimsAction("すみません、通知は設定できませんでした。", true),
    false,
  );
  assert.equal(claimsAction("ツイートに苦情を書き加えました。", false), false);
});

test("claimsAction > a promise to do something is a claim even in a story-like answer", () => {
  assert.equal(claimsAction("使わずに止めておきます。"), true);
  assert.equal(claimsAction("やっときました。"), true);
});

test("claimsAction > a passive report of a device change is a claim (「アラームは解除されました」)", () => {
  assert.equal(claimsAction("アラームは解除されました。"), true);
  assert.equal(claimsAction("タイマーが設定されました。"), true);
  assert.equal(claimsAction("アラームは解除されませんでした。"), false);
});

test("claimsAction > saying it will do or is doing an action is a claim when nothing ran (「アラームを止めます」, 「再生しますね」)", () => {
  for (const s of [
    "午前八時のアラームを止めます。",
    "タイマーをキャンセルしますね。",
    "レゲエの曲を再生しますね。",
    "ニッポン放送のチャンネルへ進みます。",
    "バスルームの塗装をリストから外します。",
    "アラームを止めています。",
  ])
    assert.equal(claimsAction(s), true, s);
});

test("claimsAction > an action verb is a claim without naming a device (「午前6時に設定しました」)", () => {
  assert.equal(claimsAction("午前6時に設定しました。"), true);
  assert.equal(claimsAction("通知を削除しました。"), true);
});

test("claimsAction > asking, refusing and other verbs stay answers", () => {
  for (const s of [
    "タイマーをセットしますか？",
    "画面は消しません。",
    "音を止めましょうか。",
    "照度はご質問に含まれていないので除外します。",
    "天気をお調べします。",
    "今日は晴れです。",
  ])
    assert.equal(claimsAction(s), false, s);
});

test("claimsAction > a true status in the progressive form is dropped too: that only falls back to the not-done reply, never to a false claim", () => {
  assert.equal(claimsAction("すでに再生しています。"), true);
});
