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
  ["３分", 180],
  ["三分", 180],
  ["十五分", 900],
  ["二十五秒", 25],
  ["5ふん", 300],
  ["10ぷん", 600],
  ["30びょう", 30],
  ["いちじかん", null],
  ["3 分", 180],
  ["1時間 30分", 5400],
  ["3分間", 180],
  ["半時間", null],
  ["3", null],
  ["", null],
  ["パスタ", null],
  ["0分", null],
];

const englishFromSmallModels: [string, number | null][] = [
  ["3 minutes", 180],
  ["1 hour and 30 minutes", 5400],
  ["1.5 hours", 5400],
  ["90 seconds", 90],
  ["5 min", 300],
  ["2h 30m", 9000],
  ["3 apples", null],
];

for (const [input, want] of [...cases, ...englishFromSmallModels]) {
  test(`parseDuration > ${JSON.stringify(input)} -> ${want}`, () => {
    assert.deepStrictEqual(parseDuration(input), want);
  });
}

import { readFileSync } from "node:fs";
import fc from "fast-check";
import {
  parseJapaneseNumber,
  TIMER_MAX_SEC,
  TIMER_MIN_SEC,
} from "./duration.ts";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../../fastpath/numerals_fixture.json", import.meta.url),
    "utf8",
  ),
) as { cases: [string, number | null][] };

for (const [input, want] of fixture.cases) {
  test(`parseJapaneseNumber > ${JSON.stringify(input)} -> ${want}`, () => {
    assert.strictEqual(parseJapaneseNumber(input), want);
  });
}

const DIGITS = ["", "", "二", "三", "四", "五", "六", "七", "八", "九"];
function toKanji(n: number): string {
  const [th, h, t, o] = [
    Math.floor(n / 1000),
    Math.floor(n / 100) % 10,
    Math.floor(n / 10) % 10,
    n % 10,
  ];
  const one = ["", "一", ...DIGITS.slice(2)];
  return (
    (th ? `${th === 1 ? "" : DIGITS[th]}千` : "") +
      (h ? `${DIGITS[h]}百` : "") +
      (t ? `${DIGITS[t]}十` : "") +
      (o ? one[o] : "") || "〇"
  );
}

test("parseJapaneseNumber > round-trips positional kanji 0..9999", () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 9999 }), (n) => {
      return parseJapaneseNumber(toKanji(n)) === n;
    }),
  );
});

test("parseJapaneseNumber > a run of two or more bare digits is never read", () => {
  const digit = fc.constantFrom(..."〇一二三四五六七八九");
  fc.assert(
    fc.property(fc.array(digit, { minLength: 2, maxLength: 4 }), (ds) => {
      return parseJapaneseNumber(ds.join("")) === null;
    }),
  );
});

test("parseDuration > stays inside the timer range or refuses", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 30 }),
      fc.integer({ min: 0, max: 99 }),
      fc.integer({ min: 0, max: 99 }),
      (h, m, s) => {
        const text = `${h}時間${m}分${s}秒`;
        const sec = h * 3600 + m * 60 + s;
        const got = parseDuration(text);
        return sec >= TIMER_MIN_SEC && sec <= TIMER_MAX_SEC
          ? got === sec
          : got === null;
      },
    ),
  );
});

for (const [input, want] of [
  ["一二分", null],
  ["二〇分", null],
  ["五〇秒", null],
  ["二十五分", 1500],
  ["百二十秒", 120],
  ["０５分", 300],
  ["一時間半", 5400],
  ["180秒", 180],
  ["5分じゃなくて10分", null],
  ["24時間", null],
  ["二百時間", null],
] as const) {
  test(`parseDuration > review case ${input} -> ${want}`, () => {
    assert.strictEqual(parseDuration(input), want);
  });
}

test("parseDuration > parts joined by と are one duration", () => {
  assert.equal(parseDuration("1時間と30分"), 5400);
  assert.equal(parseDuration("5分と10秒"), 310);
  assert.equal(parseDuration("0.5時間"), 1800);
  assert.equal(parseDuration("1時間 と 30分"), 5400);
  assert.equal(parseDuration("2時間半と10分"), 9600);
  assert.equal(parseDuration("3分半と10秒"), 220);
});
