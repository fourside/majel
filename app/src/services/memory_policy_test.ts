/**
 * 永続メモリの P0（majel-pr198-feedback.md §2）: 外部送信の境界、訂正・削除と会話の状態。
 * 記憶にはテスト専用の canary だけを使う（実際の個人情報は使わない）
 */
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore, memoryOptions } from "./memory.ts";
import {
  _conversationHistory,
  chat,
  clearHistory,
  type LlmSession,
  type SessionRequest,
} from "./llm.ts";
import { startGeminiSession } from "./gemini.ts";

const CANARY = "CANARY-7f3a-ゴミの日は火曜日";

const dirs: string[] = [];
function tempDb(): string {
  const d = mkdtempSync(join(tmpdir(), "majel-mem-"));
  dirs.push(d);
  return join(d, "memory.db");
}
afterEach(() => {
  mock.restoreAll();
  clearHistory();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const noTools = async () => JSON.stringify({ result: "ok" });

/** 偽のローカル LLM: 受け取った要求を記録し、決めた文を返す */
function fakeLocal(reply: (req: SessionRequest) => string) {
  const requests: SessionRequest[] = [];
  const start = (req: SessionRequest): LlmSession => {
    requests.push(req);
    return {
      next: async () => ({ text: reply(req), calls: [] }),
      addToolResults: () => {},
    };
  };
  return { start, requests };
}

const textOf = (reqs: SessionRequest[]) => JSON.stringify(reqs);

// ── 外部送信（P0-2） ──

test("memory egress > memory off: nothing is recalled for any provider", () => {
  assert.deepEqual(memoryOptions(null, "local", "http://127.0.0.1:8081"), {});
  assert.deepEqual(memoryOptions(null, "gemini", "http://127.0.0.1:8081"), {});
});

test("memory egress > Gemini and unknown providers get no memory", () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  assert.deepEqual(memoryOptions(store, "gemini", "http://127.0.0.1:8081"), {});
  assert.deepEqual(memoryOptions(store, "openai", "http://127.0.0.1:8081"), {});
  assert.deepEqual(memoryOptions(store, "", "http://127.0.0.1:8081"), {});
});

test("memory egress > the local LLM gets the memory for this turn", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  const { start, requests } = fakeLocal(() => "火曜日です。");
  await chat(
    "ゴミの日はいつ",
    noTools,
    start,
    memoryOptions(store, "local", "http://127.0.0.1:8081"),
  );
  assert.match(textOf(requests), /CANARY-7f3a/);
});

test("memory egress > with Gemini the request carries no memory (spy on fetch)", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  const bodies: string[] = [];
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "はい" }] } }],
    });
  });
  await chat(
    "ゴミの日はいつ",
    noTools,
    startGeminiSession,
    memoryOptions(store, "gemini", "http://127.0.0.1:8081"),
  );
  assert.equal(bodies.length, 1);
  assert.doesNotMatch(bodies.join(""), /CANARY-7f3a/);
});

test("memory egress > even if miswired, the Gemini boundary refuses a memory context", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  const fetchMock = mock.method(globalThis, "fetch", async () =>
    Response.json({}),
  );
  // 設定の誤りを想定: ローカル用の記憶の付け方を Gemini の経路に渡す
  await assert.rejects(
    chat(
      "ゴミの日はいつ",
      noTools,
      startGeminiSession,
      memoryOptions(store, "local", "http://127.0.0.1:8081"),
    ),
    /memory context must not be sent/,
  );
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("memory egress > a local URL that leaves the host gets no memory", () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  assert.deepEqual(
    memoryOptions(store, "local", "https://llm.example.com/v1"),
    {},
  );
  assert.deepEqual(
    memoryOptions(store, "local", "http://192.168.10.5:8081"),
    {},
  );
  assert.deepEqual(memoryOptions(store, "local", "not a url"), {});
  assert.ok(memoryOptions(store, "local", "http://localhost:8081").recall);
});

test("memory egress > after local turns that used a memory, a Gemini turn carries none of it", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "preference", content: `${CANARY} 朝は紅茶` });
  const { start } = fakeLocal(() => "CANARY-7f3a 紅茶ですね。");
  await chat(
    "朝の飲み物なんだっけ",
    noTools,
    start,
    memoryOptions(store, "local", "http://127.0.0.1:8081"),
  );
  const bodies: string[] = [];
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "はい" }] } }],
    });
  });
  // provider が替わる（本番では再起動）: Gemini の経路には記憶の版がない
  await chat(
    "それと天気は",
    noTools,
    startGeminiSession,
    memoryOptions(store, "gemini", "http://127.0.0.1:8081"),
  );
  assert.equal(bodies.length, 1);
  assert.doesNotMatch(bodies[0]!, /CANARY-7f3a|紅茶/);
});

// ── 訂正・削除と会話の状態（P0-3） ──

test("memory revision > a correction drops the conversation built on the old memory", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({ kind: "preference", content: "朝の飲み物は紅茶" });
  const { start, requests } = fakeLocal((req) =>
    JSON.stringify(req.history).includes("コーヒー")
      ? "コーヒーですね。"
      : "紅茶ですね。",
  );
  const opts = memoryOptions(store, "local", "http://127.0.0.1:8081");
  await chat("朝の飲み物なんだっけ", noTools, start, opts);
  assert.ok(_conversationHistory.some((t) => t.text === "紅茶ですね。"));

  // 別のプロセス（CLI）からの訂正: 別の接続で書く
  const cli = new MemoryStore(path);
  cli.update(m.id, { kind: "preference", content: "朝の飲み物はコーヒー" });
  cli.close();

  const reply = await chat("朝の飲み物なんだっけ", noTools, start, opts);
  assert.equal(reply, "コーヒーですね。");
  // 2 回目の要求に、古い記憶も古い返事（紅茶ですね。）も入っていない
  assert.doesNotMatch(JSON.stringify(requests[1]!.history), /紅茶/);
});

test("memory revision > a deleted memory is not sent again, and its answer is gone from history", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({
    kind: "preference",
    content: `${CANARY} 朝の飲み物は紅茶`,
  });
  const { start, requests } = fakeLocal(() => "紅茶ですね。");
  const opts = memoryOptions(store, "local", "http://127.0.0.1:8081");
  await chat("朝の飲み物なんだっけ", noTools, start, opts);
  const cli = new MemoryStore(path);
  cli.remove(m.id);
  cli.close();
  await chat("朝の飲み物なんだっけ", noTools, start, opts);
  assert.doesNotMatch(JSON.stringify(requests[1]!), /CANARY-7f3a|紅茶ですね/);
});

test("memory revision > a change during the turn keeps that turn out of history", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({ kind: "note", content: CANARY });
  const start = (_req: SessionRequest): LlmSession => ({
    next: async () => {
      // 推論の途中で削除される
      store.remove(m.id);
      return { text: "火曜日です。", calls: [] };
    },
    addToolResults: () => {},
  });
  await chat(
    "ゴミの日はいつ",
    noTools,
    start,
    memoryOptions(store, "local", "http://127.0.0.1:8081"),
  );
  assert.equal(_conversationHistory.length, 0);
});

test("memory revision > corrections and deletions survive a restart", () => {
  const path = tempDb();
  const a = new MemoryStore(path);
  const m = a.add({ kind: "note", content: "ゴミの日は火曜日" });
  const gone = a.add({ kind: "note", content: CANARY });
  a.update(m.id, { kind: "note", content: "ゴミの日は木曜日" });
  a.remove(gone.id);
  const rev = a.revision();
  a.close();
  const b = new MemoryStore(path);
  assert.deepEqual(
    b.list().map((x) => x.content),
    ["ゴミの日は木曜日"],
  );
  assert.equal(b.revision(), rev);
  b.close();
});

test("memory store > the database file is readable by the app user only", () => {
  const path = tempDb();
  new MemoryStore(path).close();
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("memory revision > an expired memory's answer is dropped from history too", async () => {
  let now = new Date("2026-12-13T00:00:00Z");
  const store = new MemoryStore(":memory:", () => now);
  store.add({
    kind: "note",
    content: "来週は出張",
    expiresAt: "2026-12-14T00:00:00.000Z",
  });
  const { start, requests } = fakeLocal(() => "出張ですね。");
  const opts = memoryOptions(store, "local", "http://127.0.0.1:8081");
  await chat("来週の予定は", noTools, start, opts);
  now = new Date("2026-12-15T00:00:00Z");
  await chat("来週の予定は", noTools, start, opts);
  assert.doesNotMatch(JSON.stringify(requests[1]!.history), /出張/);
});

test("memory store > an existing readable file is tightened to 0600", () => {
  const path = tempDb();
  writeFileSync(path, "");
  chmodSync(path, 0o644);
  new MemoryStore(path).close();
  assert.equal(statSync(path).mode & 0o777, 0o600);
});
