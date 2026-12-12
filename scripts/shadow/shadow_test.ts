// Run from app/: node --test ../scripts/shadow/shadow_test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePyRepr, parseHeard, prune, runShadow } from "./shadow.ts";

test("shadow > parses the voice log's heard line, Python repr included", () => {
  assert.deepEqual(parseHeard("[voice] heard (2.3s, stt 0.39s): '音楽止めて'"), {
    audioSec: 2.3,
    sttSec: 0.39,
    text: "音楽止めて",
  });
  assert.equal(parseHeard("[voice] reply (llm 1.2s): 'はい'"), null);
  assert.equal(decodePyRepr(`"it's"`), "it's");
  assert.equal(decodePyRepr("'a\\'b\\nc'"), "a'b\nc");
  assert.equal(decodePyRepr("'\\u3042'"), "あ");
  assert.equal(decodePyRepr("not quoted"), null);
});

test("shadow > keeps the last N days of logs and nothing else is touched", () => {
  const dir = mkdtempSync(join(tmpdir(), "shadow-"));
  for (const f of ["2026-12-01.jsonl", "2026-12-05.jsonl", "2026-12-12.jsonl", "notes.txt"]) {
    writeFileSync(join(dir, f), "");
  }
  assert.deepEqual(prune(dir, 7, new Date("2026-12-12T10:00:00Z")), ["2026-12-01.jsonl"]);
  assert.deepEqual(readdirSync(dir).sort(), ["2026-12-05.jsonl", "2026-12-12.jsonl", "notes.txt"]);
});

test("shadow > a proposed action only changes the fake home; the turn is recorded privately", async () => {
  // a stand-in llama-server: first proposes stop_audio, then answers in words
  let n = 0;
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const message =
        n++ === 0
          ? {
              content: null,
              tool_calls: [
                { id: "c1", type: "function", function: { name: "stop_audio", arguments: "{}" } },
              ],
            }
          : { content: "止めました。" };
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const dir = join(mkdtempSync(join(tmpdir(), "shadow-")), "logs");
  async function* lines() {
    yield "[voice] wake word";
    yield "[voice] heard (1.1s, stt 0.30s): '音楽止めて'";
  }
  const log = console.log;
  console.log = () => {};
  try {
    const recorded = await runShadow(lines(), {
      url: `http://127.0.0.1:${port}`,
      dir,
      keepDays: 7,
      idleMs: 120_000,
      now: () => new Date("2026-12-12T10:00:00Z"),
    });
    assert.equal(recorded, 1);
  } finally {
    console.log = log;
    server.close();
  }
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const file = join(dir, "2026-12-12.jsonl");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const rec = JSON.parse(readFileSync(file, "utf8").trim());
  assert.equal(rec.text, "音楽止めて");
  assert.deepEqual(
    rec.executed_fake.map((e: { name: string }) => e.name),
    ["stop_audio"],
  );
  assert.equal(rec.before.audio, "playing");
  assert.equal(rec.after.audio, "idle");
  assert.equal(rec.reply, "再生を停止しました。");
});

/** every module shadow.ts loads, following relative static and dynamic imports */
function moduleGraph(entry: URL): Set<string> {
  const seen = new Set<string>();
  const visit = (u: URL) => {
    if (seen.has(u.pathname)) return;
    seen.add(u.pathname);
    const src = readFileSync(u, "utf8");
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g))
      visit(new URL(m[1]!, u));
  };
  visit(entry);
  return seen;
}

test("shadow > the runner cannot even load a real executor or a device module", () => {
  const graph = [...moduleGraph(new URL("./shadow.ts", import.meta.url))];
  assert.ok(
    graph.some((f) => f.endsWith("app/src/services/llm.ts")),
    "the walk follows imports",
  );
  for (const forbidden of [
    "tools/executor.ts",
    "services/audio-player.ts",
    "services/timer.ts",
    "services/display.ts",
    "services/sensors.ts",
    "services/weather.ts",
  ]) {
    assert.deepEqual(
      graph.filter((f) => f.endsWith(forbidden)),
      [],
      forbidden,
    );
  }
  // every tool call goes to the fake home's runTool
  const src = readFileSync(new URL("./shadow.ts", import.meta.url), "utf8");
  assert.match(src, /chat\(heard\.text, world\.runTool,/);
});
