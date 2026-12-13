import { test } from "node:test";
import assert from "node:assert/strict";
import { runMemoryCli } from "./memory-cli.ts";
import { MemoryStore } from "./services/memory.ts";

function run(store: MemoryStore, ...args: string[]) {
  const lines: string[] = [];
  const code = runMemoryCli(args, store, (l) => lines.push(l));
  return { code, lines };
}

test("memory cli > add, list, update and remove", () => {
  const store = new MemoryStore(":memory:");
  const added = run(store, "add", "note", "ゴミの日は火曜日");
  assert.equal(added.code, 0);
  const id = JSON.parse(added.lines[0]!).id;
  assert.equal(
    run(store, "update", String(id), "note", "ゴミの日は木曜日").code,
    0,
  );
  assert.deepEqual(
    run(store, "list").lines.map((l) => JSON.parse(l).content),
    ["ゴミの日は木曜日"],
  );
  assert.equal(run(store, "remove", String(id)).code, 0);
  assert.deepEqual(run(store, "list").lines, []);
});

test("memory cli > every write bumps the revision", () => {
  const store = new MemoryStore(":memory:");
  const r0 = store.revision();
  const id = JSON.parse(run(store, "add", "note", "メモ").lines[0]!).id;
  run(store, "update", String(id), "note", "メモ2");
  run(store, "remove", String(id));
  assert.equal(store.revision(), r0 + 3);
});

test("memory cli > rejects bad input without writing", () => {
  const store = new MemoryStore(":memory:");
  const r0 = store.revision();
  assert.equal(run(store, "add", "secret", "x").code, 2);
  assert.equal(run(store, "add", "note", "").code, 2);
  assert.equal(run(store, "add", "note", "x", "--expires", "someday").code, 2);
  assert.equal(run(store, "update", "abc", "note", "x").code, 2);
  assert.equal(run(store, "remove", "99").code, 2);
  assert.equal(run(store, "drop-all").code, 2);
  assert.equal(store.revision(), r0);
});

test("memory cli > an expiry is stored", () => {
  const store = new MemoryStore(":memory:");
  const { lines } = run(
    store,
    "add",
    "note",
    "来週は出張",
    "--expires",
    "2026-12-20T00:00:00+09:00",
  );
  assert.equal(JSON.parse(lines[0]!).expiresAt, "2026-12-19T15:00:00.000Z");
});
