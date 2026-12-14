import { readdir } from "node:fs/promises";

const SPRITE_NAME_RE = /^[\w.-]+\.gif$/i;

export function isSpriteName(name: string): boolean {
  return SPRITE_NAME_RE.test(name) && !name.startsWith(".");
}

export async function listSprites(dir: string): Promise<string[]> {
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
