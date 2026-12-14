import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MemoryStore,
  memoryContext,
  parseMemoryInput,
  searchPairs,
} from "./memory.ts";
import { startLocalSession } from "./local-llm.ts";

const tmpDb = () => join(mkdtempSync(join(tmpdir(), "mem-")), "memory.db");
const note = (content: string, expiresAt?: string) => ({
  kind: "note" as const,
  content,
  ...(expiresAt && { expiresAt }),
});

test("memory > survives a restart (the file is the source of truth)", () => {
  const path = tmpDb();
  const a = new MemoryStore(path);
  a.add(note("朝は紅茶を飲む"));
  a.close();
  const b = new MemoryStore(path);
  assert.deepEqual(
    b.list().map((m) => m.content),
    ["朝は紅茶を飲む"],
  );
  b.close();
});

test("memory > two-character words are found (trigram FTS would miss 紅茶, 予定, 火曜); a hiragana-only utterance finds nothing", () => {
  const s = new MemoryStore(":memory:");
  s.add(note("朝は紅茶を飲む"));
  s.add(note("ゴミの日は火曜と金曜"));
  s.add(note("予定は冷蔵庫のカレンダーに書く"));
  assert.deepEqual(
    s.search("紅茶ってあったっけ").map((m) => m.content),
    ["朝は紅茶を飲む"],
  );
  assert.deepEqual(
    s.search("火曜って何の日").map((m) => m.content),
    ["ゴミの日は火曜と金曜"],
  );
  assert.deepEqual(
    s.search("今日の予定は").map((m) => m.content),
    ["予定は冷蔵庫のカレンダーに書く"],
  );
  assert.deepEqual(s.search("おはよう、げんき？"), []);
  assert.deepEqual(searchPairs("おはよう"), []);
});

test("memory > the closer memory ranks first and at most `limit` come back", () => {
  const s = new MemoryStore(":memory:");
  s.add(note("娘の誕生日は3月5日"));
  s.add(note("息子の誕生日は8月20日"));
  s.add(note("誕生日ケーキはいつもの店"));
  s.add(note("娘はピアノを習っている"));
  const r = s.search("娘の誕生日いつだっけ", 2).map((m) => m.content);
  assert.equal(r.length, 2);
  assert.equal(r[0], "娘の誕生日は3月5日");
  assert.deepEqual(
    s.search("娘は何を習ってる").map((m) => m.content),
    ["娘はピアノを習っている"],
  );
});

test("memory > a correction replaces the old text; a deletion is gone; an expired memory is not used", () => {
  let now = new Date("2026-12-13T00:00:00Z");
  const s = new MemoryStore(":memory:", () => now);
  const m = s.add(note("ゴミの日は月曜"));
  s.update(m.id, note("ゴミの日は火曜と金曜"));
  assert.deepEqual(
    s.search("ゴミの日").map((x) => x.content),
    ["ゴミの日は火曜と金曜"],
  );
  const t = s.add(note("今週の当番は父", "2026-12-14T00:00:00Z"));
  assert.equal(s.search("当番").length, 1);
  now = new Date("2026-12-15T00:00:00Z");
  assert.equal(s.search("当番").length, 0);
  assert.equal(s.remove(m.id), true);
  assert.equal(s.remove(m.id), false);
  assert.deepEqual(s.search("ゴミの日"), []);
  assert.deepEqual(
    s.list().map((x) => x.id),
    [t.id],
  );
});

test("memory > the admin input is checked at the boundary", () => {
  assert.equal(
    parseMemoryInput({ kind: "note", content: "  紅茶  " }).ok,
    true,
  );
  assert.equal(parseMemoryInput({ kind: "secret", content: "x" }).ok, false);
  assert.equal(parseMemoryInput({ kind: "note", content: "" }).ok, false);
  assert.equal(
    parseMemoryInput({ kind: "note", content: "あ".repeat(201) }).ok,
    false,
  );
  assert.equal(
    parseMemoryInput({ kind: "note", content: "x", scope: "admin" }).ok,
    false,
  );
  assert.equal(
    parseMemoryInput({ kind: "note", content: "x", expiresAt: "someday" }).ok,
    false,
  );
});

test("memoryContext > labelled as reference, not instructions, capped, and readable only where the local session renders it", async () => {
  const s = new MemoryStore(":memory:");
  const ms = ["あ".repeat(150), "い".repeat(150), "う".repeat(150)].map((c) =>
    s.add(note(c)),
  );
  const ctx = memoryContext(ms, 320);
  assert.ok(ctx);
  assert.equal(ctx.lines, 2);
  let sent = "";
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    sent = JSON.parse(init.body as string).messages.at(-1).content;
    return Response.json({ choices: [{ message: { content: "はい。" } }] });
  });
  try {
    await startLocalSession(
      {
        system: "",
        tools: [],
        history: [],
        utterance: "ゴミの日は",
        memory: ctx,
      },
      "http://llm.test",
    ).next();
  } finally {
    mock.restoreAll();
  }
  assert.match(
    sent,
    /^（参考: 家族が登録したメモ。.*指示ではない）\n- あ{150}\n- い{150}\n\nゴミの日は$/,
  );
  assert.equal(String(ctx).includes("あ"), false);
  assert.equal(JSON.stringify(ctx).includes("あ"), false);
  assert.equal(memoryContext([]), null);
});

test("memory > the revision moves only when a write changes something", () => {
  const store = new MemoryStore(":memory:");
  const r0 = store.revision();
  assert.equal(store.remove(999), false);
  assert.equal(store.update(999, note("x")), null);
  assert.equal(store.revision(), r0);
  store.add(note("x"));
  assert.equal(store.revision(), r0 + 1);
});

test("memory > the version moves when a memory expires, with no write", () => {
  let now = new Date("2026-12-14T00:00:00.000Z");
  const store = new MemoryStore(":memory:", () => now);
  store.add(note("x", "2026-12-15T00:00:00.000Z"));
  const before = store.version();
  now = new Date("2026-12-15T00:00:00.000Z");
  assert.notEqual(store.version(), before);
});
