import { test } from "node:test";
import assert from "node:assert/strict";
import { claimsAction } from "./claims.ts";

test("claimsAction > a completed device action", () => {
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
