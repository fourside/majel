import { readdir } from "node:fs/promises";

/** スプライト画像（ドット絵 GIF）のディレクトリ。リポジトリには含めず、ホストからマウントする */
export const SPRITES_DIR = process.env.SPRITES_DIR ?? "/data/sprites";

const SPRITE_NAME_RE = /^[\w.-]+\.gif$/i;

/** ファイル名がスプライトとして配信してよい形式か */
export function isSpriteName(name: string): boolean {
  return SPRITE_NAME_RE.test(name) && !name.startsWith(".");
}

/** スプライト一覧（ファイル名のみ）。ディレクトリがなければ空配列 */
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
