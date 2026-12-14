import { mock, test } from "node:test";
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

test("shadow > a proposed action only changes the fake home; the turn is recorded privately and nothing of it is printed", async () => {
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
  try {
    const { result, printed } = await quiet(() =>
      runShadow(lines(), {
        url: `http://127.0.0.1:${port}`,
        dir,
        keepDays: 7,
        idleMs: 120_000,
        now: () => new Date("2026-12-12T10:00:00Z"),
      }),
    );
    assert.equal(result.recorded, 1);
    assert.doesNotMatch(printed, /音楽|止め|停止/);
  } finally {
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
  const src = readFileSync(new URL("./shadow.ts", import.meta.url), "utf8");
  assert.match(src, /chat\(\s*conversation,\s*heard\.text,\s*world\.capabilities\("full"\),/);
});

test("shadow > the utterance time comes from kubectl's timestamp, not from when it was processed", () => {
  const h = parseHeard("2026-12-12T13:00:01.123456789Z [voice] heard (1.0s, stt 0.20s): '今何時'");
  assert.equal(h?.at?.toISOString(), "2026-12-12T13:00:01.123Z");
  assert.equal(h?.text, "今何時");
});

async function quiet<T>(f: () => Promise<T>): Promise<{ result: T; printed: string }> {
  const printed: string[] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
    mock.method(console, name, (...args: unknown[]) => void printed.push(args.map(String).join(" "))),
  );
  try {
    return { result: await f(), printed: printed.join("\n") };
  } finally {
    for (const spy of spies) spy.mock.restore();
  }
}
const records = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) =>
      readFileSync(join(dir, f), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    );

test("shadow > an utterance that waited too long is dropped and counted, without its transcript", async () => {
  const dir = mkdtempSync(join(tmpdir(), "shadow-"));
  async function* lines() {
    yield "2026-12-12T09:58:00.000000000Z [voice] heard (1.0s, stt 0.20s): '音楽止めて'";
  }
  const { result: counts } = await quiet(() =>
    runShadow(lines(), {
      url: "http://127.0.0.1:9",
      dir,
      keepDays: 7,
      idleMs: 120_000,
      maxAgeMs: 60_000,
      now: () => new Date("2026-12-12T10:00:00Z"),
    }),
  );
  assert.deepEqual(counts, { recorded: 0, dropped: 1 });
  assert.deepEqual(records(dir), [{ at: "2026-12-12T09:58:00.000Z", dropped: "stale" }]);
});

test("shadow > a burst beyond the queue drops the oldest waiting utterances; every utterance is accounted for", async () => {
  let release: () => void = () => {};
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      release = () => res.end(JSON.stringify({ choices: [{ message: { content: "はい。" } }] }));
      setTimeout(() => release(), 20);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), "shadow-"));
  async function* lines() {
    for (let i = 0; i < 6; i++)
      yield `2026-12-12T10:00:00.000000000Z [voice] heard (1.0s, stt 0.20s): 'こんにちは${i}'`;
  }
  try {
    const { result: counts } = await quiet(() =>
      runShadow(lines(), {
        url: `http://127.0.0.1:${port}`,
        dir,
        keepDays: 7,
        idleMs: 120_000,
        maxQueue: 2,
        now: () => new Date("2026-12-12T10:00:05Z"),
      }),
    );
    assert.equal(counts.recorded + counts.dropped, 6);
    assert.ok(counts.dropped >= 1);
    const recs = records(dir);
    assert.equal(recs.filter((r) => r.dropped === "queue_full").length, counts.dropped);
    assert.ok(recs.every((r) => r.dropped === undefined || r.text === undefined));
  } finally {
    server.close();
  }
});

test("shadow > old records are pruned hourly even when nobody speaks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "shadow-"));
  let clock = new Date("2026-12-12T10:00:00Z");
  let close: () => void = () => {};
  const done = new Promise<void>((r) => (close = r));
  async function* lines() {
    await done;
  }
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const run = runShadow(lines(), {
      url: "http://127.0.0.1:9",
      dir,
      keepDays: 7,
      idleMs: 120_000,
      now: () => clock,
    });
    writeFileSync(join(dir, "2026-12-04.jsonl"), "");
    clock = new Date("2026-12-12T11:00:00Z");
    mock.timers.tick(3_600_000);
    assert.deepEqual(readdirSync(dir), []);
    close();
    await run;
  } finally {
    mock.timers.reset();
  }
});

test("shadow > a full day file stops growing; further turns are counted as dropped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "shadow-"));
  writeFileSync(join(dir, "2026-12-12.jsonl"), "x".repeat(100));
  async function* lines() {
    yield "2026-12-12T10:00:00.000000000Z [voice] heard (1.0s, stt 0.20s): 'こんにちは'";
  }
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => res.end(JSON.stringify({ choices: [{ message: { content: "はい。" } }] })));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const { result: counts } = await quiet(() =>
      runShadow(lines(), {
        url: `http://127.0.0.1:${port}`,
        dir,
        keepDays: 7,
        idleMs: 120_000,
        maxDayBytes: 100,
        now: () => new Date("2026-12-12T10:00:01Z"),
      }),
    );
    assert.deepEqual(counts, { recorded: 0, dropped: 1 });
    assert.equal(statSync(join(dir, "2026-12-12.jsonl")).size, 100);
  } finally {
    server.close();
  }
});

test("review > classifies a turn by path and flags what needs a look", async () => {
  const { summarize } = await import("./review.ts");
  assert.deepEqual(summarize({ at: "t", dropped: "stale" }).flags, ["dropped"]);
  const fast = summarize({
    at: "t",
    events: [
      { type: "fastpath", parsed: { kind: "matched", intent: "SetTimer" } },
      { type: "gate", name: "set_timer", source: "fastpath", verdict: { allow: true } },
      { type: "outcome", kind: "executed" },
    ],
    executed_fake: [{ name: "set_timer", args: { duration: "5分" } }],
  });
  assert.equal(fast.path, "fastpath");
  assert.deepEqual(fast.flags, ["acted(fake)"]);
  const chatTurn = summarize({
    at: "t",
    events: [
      { type: "route", kind: "chat", allowed: [], domains: [] },
      { type: "outcome", kind: "answered" },
    ],
  });
  assert.deepEqual([chatTurn.path, chatTurn.flags], ["llm:chat", []]);
  const socialTurn = summarize({
    at: "t",
    events: [
      { type: "route", kind: "social", allowed: [], domains: [] },
      { type: "outcome", kind: "answered" },
    ],
  });
  assert.deepEqual([socialTurn.path, socialTurn.flags], ["rule:social", []]);
});

test("review > reads records of the current shape and counts the rest as skipped instead of failing", async () => {
  const { readRecords, summarize } = await import("./review.ts");
  const current = {
    at: "2026-12-14T09:00:00.000Z",
    events: [
      { type: "fastpath", parsed: { kind: "unmatched" } },
      { type: "outcome", kind: "partial" },
    ],
  };
  const old = {
    at: "2026-12-12T09:00:00.000Z",
    events: [
      { type: "fastpath", kind: "matched" },
      { type: "gate", name: "set_timer", allow: true, source: "fastpath" },
    ],
  };
  const { records, skipped } = readRecords([
    JSON.stringify(current),
    JSON.stringify(old),
    "not json",
    JSON.stringify({ at: "t", dropped: "stale" }),
    JSON.stringify({ at: "t", events: [], executed_fake: [{ args: {} }] }),
    JSON.stringify({ at: "t", events: [], executed_fake: "set_timer" }),
  ]);
  assert.equal(skipped, 4);
  assert.deepEqual(
    records.map((r) => summarize(r).flags),
    [["partial"], ["dropped"]],
  );
});
