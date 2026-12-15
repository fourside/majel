import { test } from "node:test";
import { readFileSync } from "node:fs";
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

const k8s = (file: string) =>
  readFileSync(new URL(`../../k8s/base/${file}`, import.meta.url), "utf8");

const unquoted = (value: string) => value.trim().replace(/^"(.*)"$/, "$1");

function blockAfter(lines: string[], start: number): string[] {
  const indent = lines[start]!.search(/\S/);
  const end = lines.findIndex(
    (l, i) => i > start && l.trim() !== "" && l.search(/\S/) <= indent,
  );
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

function configMapData(yaml: string): Map<string, Record<string, string>> {
  const lines = yaml.split("\n");
  const name = unquoted(
    blockAfter(lines, lines.indexOf("metadata:"))
      .find((l) => l.trim().startsWith("name:"))!
      .split(":")[1]!,
  );
  const data = Object.fromEntries(
    blockAfter(lines, lines.indexOf("data:"))
      .filter((l) => l.trim() !== "")
      .map((l) => {
        const [key, ...value] = l.trim().split(":");
        return [key!, unquoted(value.join(":"))];
      }),
  );
  return new Map([[name, data]]);
}

function containerEnv(
  yaml: string,
  container: string,
  configMaps: Map<string, Record<string, string>>,
): Record<string, string> {
  const lines = yaml.split("\n");
  const own = blockAfter(
    lines,
    lines.findIndex((l) => l.trim() === `- name: ${container}`),
  );
  const env: Record<string, string> = {};
  const envAt = own.findIndex((l) => l.trim() === "env:");
  let current: string | null = null;
  for (const line of blockAfter(own, envAt)) {
    const t = line.trim();
    if (t.startsWith("- name:")) current = unquoted(t.slice(7));
    else if (current && t.startsWith("value:"))
      env[current] = unquoted(t.slice(6));
    else if (current && t === "valueFrom:") env[current] = "secret-from-k8s";
  }
  const fromAt = own.findIndex((l) => l.trim() === "envFrom:");
  for (const line of blockAfter(own, fromAt)) {
    const t = line.trim();
    if (!t.startsWith("name:")) continue;
    const data = configMaps.get(unquoted(t.slice(5)));
    assert.ok(data, `config map ${t}`);
    Object.assign(env, data);
  }
  return env;
}

test("config > the production manifests parse to what the app runs with: the kiosk's loopback hosts only, no LAN names", () => {
  const env = containerEnv(
    k8s("app-deployment.yaml"),
    "app",
    configMapData(k8s("configmap.yaml")),
  );
  assert.deepEqual(Object.keys(env).sort(), [
    "FASTPATH_CMD",
    "GEMINI_API_KEY",
    "LLM_GATE",
    "LLM_PROVIDER",
    "LLM_ROUTER",
    "LOCAL_LLM_URL",
    "MEMORY_DB",
    "PORT",
    "TZ",
  ]);
  const config = parseConfig(env);
  assert.deepEqual(config, {
    port: 3000,
    llm: {
      provider: "local",
      url: "http://127.0.0.1:8081",
      memoryDb: "/data/memory/memory.db",
    },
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
  assert.deepEqual([...config.allowedHosts].sort(), [
    "127.0.0.1",
    "[::1]",
    "localhost",
  ]);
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
