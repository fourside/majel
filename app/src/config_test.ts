import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProvider } from "./config.ts";

test("parseProvider > defaults to gemini", () => {
  assert.equal(parseProvider(undefined), "gemini");
  assert.equal(parseProvider(""), "gemini");
});

test("parseProvider > accepts local", () => {
  assert.equal(parseProvider("local"), "local");
});

test("parseProvider > refuses unknown values instead of falling back to the cloud", () => {
  assert.throws(() => parseProvider("locl"), /LLM_PROVIDER/);
});

test("parseAssistantMode > full by default, read-only on request, anything else refuses to start", async () => {
  const { parseAssistantMode } = await import("./config.ts");
  assert.equal(parseAssistantMode(undefined), "full");
  assert.equal(parseAssistantMode(""), "full");
  assert.equal(parseAssistantMode("read-only"), "read-only");
  assert.throws(() => parseAssistantMode("readonly"));
});
