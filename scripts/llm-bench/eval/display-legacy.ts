// Display helpers of the phase 3/4 tool sets (v2/v3), kept only so the fake home can replay those
// variants. The assistant has no display capability since phase 5 (docs/local-llm/capability-policy.md).

/** 「明るくして」「暗くして」1 回分の変化量と、相対操作で行き着く範囲（%） */
export const BRIGHTNESS_STEP = 20;
export const BRIGHTNESS_MIN = 10;
export const BRIGHTNESS_MAX = 100;

/**
 * 相対的な明るさの変更先。逆向きには動かさない（down は current 以下、up は current 以上）。
 * 絶対値の指定では 10% 未満にもできるので、そこから「暗くして」なら今のまま（呼び出し側で何もしなかったと伝える）
 */
export function steppedBrightness(
  current: number,
  change: "up" | "down",
): number {
  if (change === "down") {
    return current <= BRIGHTNESS_MIN
      ? current
      : Math.max(BRIGHTNESS_MIN, current - BRIGHTNESS_STEP);
  }
  return current >= BRIGHTNESS_MAX
    ? current
    : Math.min(BRIGHTNESS_MAX, current + BRIGHTNESS_STEP);
}

/** 画面が消えているときに明るさだけを変えようとしたときの結果文（明るさを書くと画面がついてしまう） */
export const DISPLAY_OFF_MESSAGE =
  "画面が消えているので、明るさは変えていません。";

/**
 * 明るさの変更先。絶対値と相対の両方が来たら（「明るくして」に 100 と up など）、
 * 絶対値がその方向に動くときだけ絶対値を使い、そうでなければ 1 段だけ動かす
 */
export function targetBrightness(
  current: number,
  absolute: number | undefined,
  change: "up" | "down" | undefined,
): number | undefined {
  if (!change) return absolute;
  const agrees =
    absolute !== undefined &&
    (change === "up" ? absolute > current : absolute < current);
  return agrees ? absolute : steppedBrightness(current, change);
}

/** 範囲の端で変えられなかったときの結果文 */
export function brightnessLimitMessage(change: "up" | "down"): string {
  return change === "up"
    ? "明るさはすでに最大です。"
    : "明るさはすでに一番暗くしています。";
}

/** set_display の結果文 */
export function displayMessage(power?: boolean, brightness?: number): string {
  if (power === false) return "画面を消しました。";
  const level = brightness === undefined ? "" : `明るさを${brightness}%に`;
  if (power === true)
    return level ? `画面をつけて、${level}しました。` : "画面をつけました。";
  return `${level}しました。`;
}

