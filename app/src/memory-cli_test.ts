import { test } from "node:test";
import assert from "node:assert/strict";
import { runMemoryCli } from "./memory-cli.ts";
import { MemoryStore } from "./services/memory.ts";

const NOW = () => new Date("2026-12-13T00:00:00Z");

function run(store: MemoryStore, ...args: string[]) {
  const lines: string[] = [];
  const code = runMemoryCli(args, store, (l) => lines.push(l), NOW);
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

test("memory cli > never stores something other than what was typed", () => {
  const store = new MemoryStore(":memory:");
  for (const args of [
    ["add", "note", "ゴミの日は", "火曜日"],
    ["add", "note", "x", "--expires"],
    ["add", "note", "x", "--expire", "2026-12-20"],
    ["add", "note", "x", "--expires", "2026-12-01"],
    ["remove", "0x1"],
    ["remove", "1", "2"],
  ]) {
    assert.equal(run(store, ...args).code, 2, args.join(" "));
  }
  assert.deepEqual(store.list(), []);
});

test("memory cli > update keeps the expiry unless told otherwise", () => {
  const store = new MemoryStore(":memory:");
  const id = String(
    JSON.parse(
      run(store, "add", "note", "出張", "--expires", "2026-12-20T00:00:00Z")
        .lines[0]!,
    ).id,
  );
  run(store, "update", id, "note", "出張（大阪）");
  assert.equal(store.list()[0]!.expiresAt, "2026-12-20T00:00:00.000Z");
  run(store, "update", id, "note", "出張（大阪）", "--no-expires");
  assert.equal(store.list()[0]!.expiresAt, undefined);
});

test("memory cli > a memory whose expiry has passed can still be corrected, keeping that expiry", () => {
  const store = new MemoryStore(":memory:");
  const id = String(
    JSON.parse(
      run(store, "add", "note", "出張", "--expires", "2026-12-20T00:00:00Z")
        .lines[0]!,
    ).id,
  );
  const later = () => new Date("2026-12-25T00:00:00Z");
  const lines: string[] = [];
  const code = runMemoryCli(
    ["update", id, "note", "出張（大阪）"],
    store,
    (l) => lines.push(l),
    later,
  );
  assert.equal(code, 0, lines.join("\n"));
  assert.equal(store.list()[0]!.content, "出張（大阪）");
  assert.equal(store.list()[0]!.expiresAt, "2026-12-20T00:00:00.000Z");
  assert.equal(
    runMemoryCli(
      ["update", id, "note", "出張", "--expires", "2026-12-21T00:00:00Z"],
      store,
      () => {},
      later,
    ),
    2,
  );
});
