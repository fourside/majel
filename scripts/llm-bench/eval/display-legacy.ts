export const BRIGHTNESS_STEP = 20;
export const BRIGHTNESS_MIN = 10;
export const BRIGHTNESS_MAX = 100;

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

export const DISPLAY_OFF_MESSAGE =
  "画面が消えているので、明るさは変えていません。";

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

export function brightnessLimitMessage(change: "up" | "down"): string {
  return change === "up"
    ? "明るさはすでに最大です。"
    : "明るさはすでに一番暗くしています。";
}

export function displayMessage(power?: boolean, brightness?: number): string {
  if (power === false) return "画面を消しました。";
  const level = brightness === undefined ? "" : `明るさを${brightness}%に`;
  if (power === true)
    return level ? `画面をつけて、${level}しました。` : "画面をつけました。";
  return `${level}しました。`;
}

