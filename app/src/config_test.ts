import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "./config.ts";

const GEMINI = { GEMINI_API_KEY: "k" };

test("config > Gemini by default, with its key", () => {
  assert.deepEqual(parseConfig(GEMINI).llm, {
    provider: "gemini",
    apiKey: "k",
  });
  assert.deepEqual(parseConfig({ ...GEMINI, LLM_PROVIDER: "" }).llm, {
    provider: "gemini",
    apiKey: "k",
  });
});

test("config > Gemini without a key refuses to start", () => {
  for (const env of [{}, { GEMINI_API_KEY: "" }, { LLM_PROVIDER: "gemini" }])
    assert.throws(() => parseConfig(env), /GEMINI_API_KEY/);
});

test("config > the local LLM defaults to this host and needs no Gemini key; a key that is set anyway is ignored", () => {
  for (const env of [
    { LLM_PROVIDER: "local" },
    { LLM_PROVIDER: "local", GEMINI_API_KEY: "k" },
  ])
    assert.deepEqual(parseConfig(env).llm, {
      provider: "local",
      url: "http://127.0.0.1:8081",
      memoryDb: null,
    });
});

test("config > an unknown provider refuses to start instead of falling back to the cloud", () => {
  assert.throws(
    () => parseConfig({ ...GEMINI, LLM_PROVIDER: "locl" }),
    /LLM_PROVIDER/,
  );
});

test("config > the assistant is full by default, read-only on request, and anything else refuses to start", () => {
  assert.equal(parseConfig(GEMINI).assistantMode, "full");
  assert.equal(
    parseConfig({ ...GEMINI, ASSISTANT_MODE: "read-only" }).assistantMode,
    "read-only",
  );
  assert.throws(
    () => parseConfig({ ...GEMINI, ASSISTANT_MODE: "readonly" }),
    /ASSISTANT_MODE/,
  );
});

test("config > the production environment parses to what the app ran with before", () => {
  const config = parseConfig({
    PORT: "3000",
    TZ: "Asia/Tokyo",
    ALLOWED_HOSTS: "192.168.10.131,majel,majel.local",
    GEMINI_API_KEY: "k",
    LLM_PROVIDER: "local",
    LOCAL_LLM_URL: "http://127.0.0.1:8081",
    LLM_ROUTER: "on",
    LLM_GATE: "on",
    FASTPATH_CMD:
      "/opt/fastpath/venv/bin/python -I /opt/fastpath/parse.py --serve",
  });
  assert.deepEqual(config, {
    port: 3000,
    llm: { provider: "local", url: "http://127.0.0.1:8081", memoryDb: null },
    assistantMode: "full",
    router: true,
    gate: true,
    fastPathCommand: [
      "/opt/fastpath/venv/bin/python",
      "-I",
      "/opt/fastpath/parse.py",
      "--serve",
    ],
    allowedHosts: config.allowedHosts,
    sensorsFile: "/tmp/majel/majel_sensors.json",
    sensorPollIntervalMs: 30_000,
    spritesDir: "/data/sprites",
    displaySchedule: { offTime: "01:00", onTime: "06:00" },
  });
  for (const host of ["192.168.10.131", "majel", "majel.local", "localhost"])
    assert.ok(config.allowedHosts.has(host), host);
});

test("config > the router, the gate and the fast path are off unless asked for", () => {
  const config = parseConfig({
    ...GEMINI,
    LLM_ROUTER: "yes",
    FASTPATH_CMD: " ",
  });
  assert.deepEqual(
    [config.router, config.gate, config.fastPathCommand],
    [false, false, null],
  );
});

test("config > a port or poll interval that is not a positive integer refuses to start", () => {
  for (const env of [
    { PORT: "abc" },
    { PORT: "0" },
    { SENSOR_POLL_INTERVAL: "-5" },
    { SENSOR_POLL_INTERVAL: "fast" },
  ])
    assert.throws(() => parseConfig({ ...GEMINI, ...env }), /PORT|SENSOR_POLL/);
});
