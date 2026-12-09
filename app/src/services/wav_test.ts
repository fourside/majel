import { test } from "node:test";
import assert from "node:assert/strict";
import { isWav } from "./wav.ts";

function header(riff: string, wave: string, length = 44): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(new TextEncoder().encode(riff), 0);
  bytes.set(new TextEncoder().encode(wave), 8);
  return bytes;
}

test("isWav > accepts a RIFF/WAVE header", () => {
  assert.equal(isWav(header("RIFF", "WAVE")), true);
});

test("isWav > rejects other containers and truncated input", () => {
  assert.equal(isWav(header("RIFF", "AVI ")), false);
  assert.equal(isWav(header("OggS", "WAVE")), false);
  assert.equal(isWav(header("RIFF", "WAVE", 20)), false);
  assert.equal(isWav(new Uint8Array()), false);
});
