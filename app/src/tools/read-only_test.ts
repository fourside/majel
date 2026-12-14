import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isActionName,
  TOOL,
  type ToolDefinition,
  toolDefinitions,
  toolsFor,
} from "./definitions.ts";
import type { Capabilities } from "./capabilities.ts";
import { capabilitiesFor } from "./executor.ts";
import { type Command, parseCall } from "../services/command.ts";
import { admitWithoutGate, type Authorized } from "../services/gate.ts";
import { alarmTimer } from "../services/timer.ts";
import { createWeather } from "../services/weather.ts";
import {
  getPlaybackState,
  pause,
  play,
  stop,
} from "../services/audio-player.ts";

const timer = alarmTimer(() => {});
const NO_ROOM = {
  sensors: () => ({ reading: null, lightHistory: [] }),
  timer,
  weather: createWeather({ fetch: () => Promise.reject(new Error("offline")) }),
};

const readOnly = capabilitiesFor("read-only", NO_ROOM);

test("read-only > only time, room environment and weather", () => {
  assert.deepEqual(
    toolsFor("read-only")
      .map((t) => t.name)
      .sort(),
    ["get_current_time", "get_environment", "get_weather"],
  );
  assert.equal(toolsFor("full"), toolDefinitions);
  assert.equal(readOnly.mode, "read-only");
});

test("read-only > no proposal of any name or arguments parses into an action", () => {
  const actions = toolDefinitions
    .filter((t) => t.kind === "action")
    .map((t) => t.name);
  fc.assert(
    fc.property(
      fc.oneof(
        fc.constantFrom(...actions, "set_display", "SET_TIMER", "set_timer "),
        fc.string(),
      ),
      fc.oneof(
        fc.constant({ duration: "5分" }),
        fc.constant({ duration: "1分", label: "x" }),
        fc.dictionary(fc.string(), fc.jsonValue()),
      ),
      (name, args) => {
        const parsed = parseCall({ name, args }, readOnly.tools);
        return (
          parsed.kind !== "proposal" || !isActionName(parsed.proposal.kind)
        );
      },
    ),
    { numRuns: 300 },
  );
});

test("read-only > the authorizer without the gate admits the reads and refuses every action", () => {
  const actions: Command[] = [
    { kind: "set_timer", seconds: 60, label: null },
    { kind: "cancel_timer" },
    { kind: "stop_audio" },
    { kind: "pause_audio" },
    { kind: "resume_audio" },
  ];
  for (const c of actions) assert.equal(admitWithoutGate(c, readOnly), null);
  const reads: Command[] = [
    { kind: "get_current_time" },
    { kind: "get_environment", fields: "default" },
    { kind: "get_weather", place: null },
  ];
  for (const c of reads) assert.ok(admitWithoutGate(c, readOnly));
});

test("read-only > the reads still run through the same executor", async () => {
  const authorized = admitWithoutGate({ kind: "get_current_time" }, readOnly);
  assert.ok(authorized);
  const r = await readOnly.run(authorized);
  assert.ok(r.kind === "read" && r.of === "time");
  assert.equal(typeof r.data.datetime, "string");
});

const ACTION = fc.oneof(
  fc.record({
    kind: fc.constant("set_timer" as const),
    seconds: fc.integer({ min: 1, max: 24 * 3600 - 1 }),
    label: fc.option(fc.string()),
  }),
  fc.constantFrom<Command>(
    { kind: "cancel_timer" },
    { kind: "stop_audio" },
    { kind: "pause_audio" },
    { kind: "resume_audio" },
  ),
);

function snapshot() {
  const t = timer.status();
  return {
    timer: t.kind,
    remainingMs: t.kind === "running" ? t.remainingMs : 0,
    audio: getPlaybackState(),
  };
}

function unchangedSince(before: ReturnType<typeof snapshot>) {
  const after = snapshot();
  assert.equal(after.timer, before.timer);
  assert.equal(after.audio, before.audio);
  assert.ok(after.remainingMs <= before.remainingMs);
}

const FAKE_MPV = `#!/usr/bin/env node
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const ipc = process.argv.find((a) => a.startsWith("--input-ipc-server=")).slice(19);
const ready = path.join(__dirname, "ready");
fs.mkdirSync(path.dirname(ipc), { recursive: true });
fs.rmSync(ipc, { force: true });
process.on("exit", () => {
  fs.rmSync(ipc, { force: true });
  fs.rmSync(ready, { force: true });
});
process.on("SIGTERM", () => process.exit(0));
net
  .createServer((c) =>
    c.on("data", (d) => {
      c.write('{"error":"success"}\\n');
      if (String(d).includes('"quit"')) process.exit(0);
    }),
  )
  .listen(ipc, () => fs.writeFileSync(ready, ""));
setTimeout(() => process.exit(0), 60_000);
`;

async function withFakeMpv<T>(
  body: (listening: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "mpv-"));
  writeFileSync(join(dir, "mpv"), FAKE_MPV, { mode: 0o755 });
  const listening = async () => {
    while (!existsSync(join(dir, "ready"))) {
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try {
    return await body(listening);
  } finally {
    process.env.PATH = path;
  }
}

test("read-only > its executor changes neither the timer nor the audio, from any state, even for an action authorized in full mode", async () => {
  const full = capabilitiesFor("full", NO_ROOM);
  await withFakeMpv(async (listening) => {
    for (const [running, audio] of [
      [false, "idle"],
      [true, "idle"],
      [true, "playing"],
      [false, "paused"],
    ] as const) {
      timer.cancel();
      await stop();
      if (running) timer.set(600, "x");
      if (audio !== "idle") {
        await play("/dev/null", "test");
        await listening();
      }
      if (audio === "paused") await pause();
      assert.equal(getPlaybackState(), audio);
      await fc.assert(
        fc.asyncProperty(ACTION, async (command) => {
          const authorized = admitWithoutGate(command, full);
          assert.ok(authorized);
          const before = snapshot();
          const receipt = await readOnly.run(authorized);
          assert.equal(receipt.kind, "failed");
          unchangedSince(before);
        }),
        { numRuns: 100 },
      );
    }
    timer.cancel();
    await stop();
  });
});

test("read-only > mutating the exposed tool list cannot make its executor run an action", async () => {
  timer.cancel();
  const exposed = readOnly.tools as ToolDefinition[];
  exposed.push(TOOL.set_timer);
  const authorized = admitWithoutGate(
    { kind: "set_timer", seconds: 60, label: null },
    capabilitiesFor("full", NO_ROOM),
  );
  assert.ok(authorized);
  const receipt = await readOnly.run(authorized);
  assert.equal(receipt.kind, "failed");
  assert.equal(timer.status().kind, "idle");
  assert.equal(readOnly.tools.length, 3);
});

test("executor > a plain object shaped like an authorized command is refused, and so is a fake capability set", async () => {
  timer.cancel();
  const full = capabilitiesFor("full", NO_ROOM);
  const forged = {
    command: { kind: "set_timer", seconds: 60, label: null },
  } as unknown as Authorized;
  assert.equal((await full.run(forged)).kind, "failed");
  assert.equal(timer.status().kind, "idle");
  const fake = {
    mode: "full",
    tools: toolDefinitions,
  } as unknown as Capabilities;
  assert.equal(admitWithoutGate({ kind: "stop_audio" }, fake), null);
});
