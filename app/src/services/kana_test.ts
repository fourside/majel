import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type IpadicFeatures } from "@patdx/kuromoji";
import {
  _decompressGzip,
  _replaceKanjiWithReading,
  initTokenizer,
  removeKanji,
} from "./kana.ts";

// ── _decompressGzip ──

test("_decompressGzip > roundtrip compress/decompress", async () => {
  const original = new TextEncoder().encode("hello world");
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  writer.write(original);
  writer.close();
  const chunks: Uint8Array[] = [];
  for await (const chunk of cs.readable) {
    chunks.push(new Uint8Array(chunk));
  }
  const compressed = new Uint8Array(
    chunks.reduce((s, c) => s + c.length, 0),
  );
  let offset = 0;
  for (const chunk of chunks) {
    compressed.set(chunk, offset);
    offset += chunk.length;
  }

  const result = await _decompressGzip(compressed);
  assert.deepStrictEqual(new Uint8Array(result), original);
});

test("_decompressGzip > kuromoji dict file is loadable", async () => {
  const dictPath = new URL(
    "../../node_modules/@patdx/kuromoji/dict/base.dat.gz",
    import.meta.url,
  );
  const compressed = new Uint8Array(await readFile(dictPath));
  const buf = await _decompressGzip(compressed);
  // Uint32Array requires byte length to be a multiple of 4
  assert.deepStrictEqual(buf.byteLength % 4, 0);
});

// ── _replaceKanjiWithReading ──

function token(
  surface_form: string,
  reading?: string,
): IpadicFeatures {
  return { surface_form, reading } as IpadicFeatures;
}

test("_replaceKanjiWithReading > kanji with reading → hiragana", () => {
  const tokens = [token("東京", "トウキョウ")];
  assert.deepStrictEqual(_replaceKanjiWithReading(tokens), "とうきょう");
});

test("_replaceKanjiWithReading > hiragana unchanged", () => {
  const tokens = [token("です")];
  assert.deepStrictEqual(_replaceKanjiWithReading(tokens), "です");
});

test("_replaceKanjiWithReading > katakana unchanged", () => {
  const tokens = [token("カタカナ")];
  assert.deepStrictEqual(_replaceKanjiWithReading(tokens), "カタカナ");
});

test("_replaceKanjiWithReading > mixed sentence", () => {
  const tokens = [
    token("東京", "トウキョウ"),
    token("は"),
    token("晴れ", "ハレ"),
    token("です"),
  ];
  assert.deepStrictEqual(_replaceKanjiWithReading(tokens), "とうきょうははれです");
});

test("_replaceKanjiWithReading > kanji without reading → surface_form", () => {
  const tokens = [token("亜", undefined)];
  assert.deepStrictEqual(_replaceKanjiWithReading(tokens), "亜");
});

test("_replaceKanjiWithReading > ascii unchanged", () => {
  const tokens = [token("hello")];
  assert.deepStrictEqual(_replaceKanjiWithReading(tokens), "hello");
});

test("_replaceKanjiWithReading > empty tokens", () => {
  assert.deepStrictEqual(_replaceKanjiWithReading([]), "");
});

// ── initTokenizer + removeKanji (integration) ──

test("removeKanji > integration with real tokenizer", async () => {
  await initTokenizer();
  const result = removeKanji("東京は晴れです");
  assert.deepStrictEqual(result, "とうきょうははれです");
});
