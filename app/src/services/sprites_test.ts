import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSpriteName, listSprites } from "./sprites.ts";

test("isSpriteName > accepts plain gif names only", () => {
  assert.equal(isSpriteName("b002.gif"), true);
  assert.equal(isSpriteName("starman0.GIF"), true);
  assert.equal(isSpriteName("a.png"), false);
  assert.equal(isSpriteName("../x.gif"), false);
  assert.equal(isSpriteName(".hidden.gif"), false);
  assert.equal(isSpriteName("a b.gif"), false);
});

test("listSprites > lists gif files sorted, ignoring others", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sprites-"));
  try {
    await writeFile(join(dir, "b.gif"), "");
    await writeFile(join(dir, "a.gif"), "");
    await writeFile(join(dir, "note.txt"), "");
    await mkdir(join(dir, "sub.gif"));
    assert.deepStrictEqual(await listSprites(dir), ["a.gif", "b.gif"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("listSprites > missing directory returns empty list", async () => {
  assert.deepStrictEqual(await listSprites("/nonexistent/sprites"), []);
});
