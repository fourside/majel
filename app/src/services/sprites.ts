import { readdir } from "node:fs/promises";

export const SPRITES_DIR = process.env.SPRITES_DIR ?? "/data/sprites";

const SPRITE_NAME_RE = /^[\w.-]+\.gif$/i;

export function isSpriteName(name: string): boolean {
  return SPRITE_NAME_RE.test(name) && !name.startsWith(".");
}

export async function listSprites(
  dir: string = SPRITES_DIR,
): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && isSpriteName(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}
