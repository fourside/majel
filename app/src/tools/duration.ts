/**
 * 「3分」「1時間半」「5ふん」などの日本語の時間表現 → 秒。解釈できなければ null。
 * 時間の換算は LLM に任せず、ここで決定的に行う（小さいモデルは「1時間半」を 450 秒などにする）
 */

const UNIT_SEC: Record<string, number> = {
  時間: 3600,
  じかん: 3600,
  分間: 60,
  分: 60,
  ふん: 60,
  ぷん: 60,
  秒間: 1,
  秒: 1,
  びょう: 1,
  // 小さいモデルは英語で書くことがある（"1 hour and 30 minutes"）
  hours: 3600,
  hour: 3600,
  hrs: 3600,
  hr: 3600,
  h: 3600,
  minutes: 60,
  minute: 60,
  mins: 60,
  min: 60,
  m: 60,
  seconds: 1,
  second: 1,
  secs: 1,
  sec: 1,
  s: 1,
};

const KANJI_DIGIT: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const D = "[一二三四五六七八九]";
/**
 * 位取りの漢数字だけ（「二十五」「百二十」「千二百」）。「一十」「一百」は書かないので受け付けない。
 * 数字を並べた書き方（「二〇」「一二」）は、12 なのか 1 と 2 なのか分からないので受け付けない
 */
const KANJI_POSITIONAL = new RegExp(
  `^(?:(${D})?(千))?(?:(${D})?(百))?(?:(${D})?(十))?(${D})?$`,
);
const ARABIC = /^[0-9]+(?:\.[0-9]+)?$/;

/**
 * 日本語の数の表記 → 数値。解釈できなければ null（黙って別の値にしない）。
 * 仕様は fastpath/numerals_fixture.json（Python の高速パスと共通）
 */
export function parseJapaneseNumber(input: string): number | null {
  const s = input.normalize("NFKC");
  if (ARABIC.test(s)) return Number(s);
  if (s === "〇" || s === "零") return 0;
  const m = KANJI_POSITIONAL.exec(s);
  if (!m || s === "") return null;
  const [, d1000, k1000, d100, k100, d10, k10, d1] = m;
  // 「一千」は言うが、「一百」「一十」は言わない
  if (d100 === "一" || d10 === "一") return null;
  const place = (d: string | undefined, k: string | undefined) =>
    k ? (d ? KANJI_DIGIT[d]! : 1) : 0;
  return (
    place(d1000, k1000) * 1000 +
    place(d100, k100) * 100 +
    place(d10, k10) * 10 +
    (d1 ? KANJI_DIGIT[d1]! : 0)
  );
}

/** タイマーにできる長さ（秒）。0 秒や 1 日以上は聞き返させる */
export const TIMER_MIN_SEC = 1;
export const TIMER_MAX_SEC = 24 * 3600 - 1;

const UNITS = Object.keys(UNIT_SEC)
  .sort((a, b) => b.length - a.length)
  .join("|");
// sticky + global: 先頭から隙間なく続く「数 単位 (半)」だけを拾う
const PART = new RegExp(
  `([0-9]+(?:\\.[0-9]+)?|[〇零一二三四五六七八九十百千]+)(${UNITS})(半)?`,
  "gy",
);

export function parseDuration(input: string): number | null {
  const s = input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\band\b|,/g, "")
    .replace(/\s+/g, "");
  let total = 0;
  let end = 0;
  for (const m of s.matchAll(PART)) {
    const [, num, unit, half] = m;
    const n = parseJapaneseNumber(num!);
    if (n === null) return null;
    const unitSec = UNIT_SEC[unit!]!;
    total += n * unitSec + (half ? unitSec / 2 : 0);
    end = m.index + m[0].length;
  }
  // 解釈できない文字が残っていたら全体を無効にする（聞き返させる）
  if (end !== s.length) return null;
  const sec = Math.round(total);
  return sec >= TIMER_MIN_SEC && sec <= TIMER_MAX_SEC ? sec : null;
}
