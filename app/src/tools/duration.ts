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
  〇: 0,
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

/** 「二十五」「百二十」程度の漢数字 → 数値 */
function kanjiToNumber(s: string): number {
  let total = 0;
  let digit = 0;
  for (const ch of s) {
    if (ch === "十" || ch === "百") {
      total += (digit || 1) * (ch === "十" ? 10 : 100);
      digit = 0;
    } else {
      digit = KANJI_DIGIT[ch]!;
    }
  }
  return total + digit;
}

const UNITS = Object.keys(UNIT_SEC)
  .sort((a, b) => b.length - a.length)
  .join("|");
// sticky + global: 先頭から隙間なく続く「数 単位 (半)」だけを拾う
const PART = new RegExp(
  `([0-9]+(?:\\.[0-9]+)?|[〇一二三四五六七八九十百]+)(${UNITS})(半)?`,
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
    const n = /^[0-9.]+$/.test(num!) ? Number(num) : kanjiToNumber(num!);
    const unitSec = UNIT_SEC[unit!]!;
    total += n * unitSec + (half ? unitSec / 2 : 0);
    end = m.index + m[0].length;
  }
  // 解釈できない文字が残っていたら全体を無効にする（聞き返させる）
  if (end !== s.length || total <= 0) return null;
  return Math.round(total);
}
