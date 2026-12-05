/** 現在と違うものをランダムに選ぶ（候補が1つならそれ、0なら null） */
export function pickRandom(
  items: string[],
  current: string | null,
  random: () => number = Math.random,
): string | null {
  if (items.length === 0) return null;
  const candidates =
    items.length > 1 ? items.filter((i) => i !== current) : items;
  return candidates[Math.floor(random() * candidates.length)];
}
