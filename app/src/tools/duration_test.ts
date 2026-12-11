import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "./duration.ts";

const cases: [string, number | null][] = [
  ["3分", 180],
  ["90秒", 90],
  ["1時間", 3600],
  ["1時間半", 5400],
  ["1時間30分", 5400],
  ["2分30秒", 150],
  ["1分半", 90],
  ["1.5時間", 5400],
  ["３分", 180], // 全角数字
  ["三分", 180], // 漢数字
  ["十五分", 900],
  ["二十五秒", 25],
  ["5ふん", 300], // 音声認識のひらがな
  ["10ぷん", 600],
  ["30びょう", 30],
  ["いちじかん", null], // ひらがなの数字は扱わない（聞き返させる）
  ["3 分", 180],
  ["1時間 30分", 5400],
  ["3分間", 180],
  ["半時間", null],
  ["3", null], // 単位がない
  ["", null],
  ["パスタ", null],
  ["0分", null], // 0 秒のタイマーは無効
];

for (const [input, want] of cases) {
  test(`parseDuration > ${JSON.stringify(input)} -> ${want}`, () => {
    assert.deepStrictEqual(parseDuration(input), want);
  });
}
