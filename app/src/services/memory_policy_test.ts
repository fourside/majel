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
  chat,
  type LlmSession,
  type LocalSessionRequest,
  type Provider,
} from "./llm.ts";
import { NEW_CONVERSATION, record } from "./conversation.ts";
import { startGeminiSession } from "./gemini.ts";
import { capabilities } from "../tools/capabilities.ts";

const CANARY = "CANARY-7f3a-ゴミの日は火曜日";

const dirs: string[] = [];
function tempDb(): string {
  const d = mkdtempSync(join(tmpdir(), "majel-mem-"));
  dirs.push(d);
  return join(d, "memory.db");
}
afterEach(() => {
  mock.restoreAll();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const noTools = capabilities("full", async () => ({
  kind: "done",
  changed: true,
  spoken: "ok",
}));

function fakeLocal(reply: (req: LocalSessionRequest) => string) {
  const requests: LocalSessionRequest[] = [];
  const local: Provider = {
    kind: "local",
    start: (req): LlmSession => {
      requests.push(req);
      return {
        next: async () => ({ text: reply(req), calls: [] }),
        addToolResults: () => {},
      };
    },
  };
  return { local, requests };
}

const gemini: Provider = { kind: "external", start: startGeminiSession };

const textOf = (reqs: LocalSessionRequest[]) => JSON.stringify(reqs);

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
  const { local, requests } = fakeLocal(() => "火曜日です。");
  await chat(
    NEW_CONVERSATION,
    "ゴミの日はいつ",
    noTools,
    local,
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
    NEW_CONVERSATION,
    "ゴミの日はいつ",
    noTools,
    gemini,
    memoryOptions(store, "gemini", "http://127.0.0.1:8081"),
  );
  assert.equal(bodies.length, 1);
  assert.doesNotMatch(bodies.join(""), /CANARY-7f3a/);
});

test("memory egress > even with memory wired in, a Gemini turn carries none of it, and a Gemini session cannot pose as a local one", async () => {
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
    NEW_CONVERSATION,
    "ゴミの日はいつ",
    noTools,
    gemini,
    memoryOptions(store, "local", "http://127.0.0.1:8081"),
  );
  assert.equal(bodies.length, 1);
  assert.doesNotMatch(bodies.join(""), /CANARY-7f3a/);
  // @ts-expect-error a Gemini session cannot take a request with local-only memory
  const miswired: Provider = { kind: "local", start: startGeminiSession };
  assert.equal(miswired.kind, "local");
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
  assert.ok(memoryOptions(store, "local", "http://localhost:8081").memory);
});

test("memory egress > after local turns that used a memory, a Gemini turn (provider switched) carries none of it", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "preference", content: `${CANARY} 朝は紅茶` });
  const { local } = fakeLocal(() => "CANARY-7f3a 紅茶ですね。");
  const { kept } = await chat(
    NEW_CONVERSATION,
    "朝の飲み物なんだっけ",
    noTools,
    local,
    memoryOptions(store, "local", "http://127.0.0.1:8081"),
  );
  const bodies: string[] = [];
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "はい" }] } }],
    });
  });
  await chat(
    record(NEW_CONVERSATION, kept),
    "それと天気は",
    noTools,
    gemini,
    memoryOptions(store, "gemini", "http://127.0.0.1:8081"),
  );
  assert.equal(bodies.length, 1);
  assert.doesNotMatch(bodies[0]!, /CANARY-7f3a|紅茶/);
});

test("memory revision > a correction from another connection (the CLI) drops the conversation built on the old memory", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({ kind: "preference", content: "朝の飲み物は紅茶" });
  const { local, requests } = fakeLocal((req) =>
    JSON.stringify(req.memory).includes("コーヒー")
      ? "コーヒーですね。"
      : "紅茶ですね。",
  );
  const opts = memoryOptions(store, "local", "http://127.0.0.1:8081");
  const first = await chat(
    NEW_CONVERSATION,
    "朝の飲み物なんだっけ",
    noTools,
    local,
    opts,
  );
  assert.ok(
    record(NEW_CONVERSATION, first.kept).exchanges.some(
      (e) => e.reply === "紅茶ですね。",
    ),
  );

  const cli = new MemoryStore(path);
  cli.update(m.id, { kind: "preference", content: "朝の飲み物はコーヒー" });
  cli.close();

  const { reply } = await chat(
    record(NEW_CONVERSATION, first.kept),
    "朝の飲み物なんだっけ",
    noTools,
    local,
    opts,
  );
  assert.equal(reply, "コーヒーですね。");
  assert.doesNotMatch(JSON.stringify(requests[1]!.history), /紅茶/);
});

test("memory revision > a deleted memory is not sent again, and its answer is gone from history", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({
    kind: "preference",
    content: `${CANARY} 朝の飲み物は紅茶`,
  });
  const { local, requests } = fakeLocal(() => "紅茶ですね。");
  const opts = memoryOptions(store, "local", "http://127.0.0.1:8081");
  const { kept } = await chat(
    NEW_CONVERSATION,
    "朝の飲み物なんだっけ",
    noTools,
    local,
    opts,
  );
  const cli = new MemoryStore(path);
  cli.remove(m.id);
  cli.close();
  await chat(
    record(NEW_CONVERSATION, kept),
    "朝の飲み物なんだっけ",
    noTools,
    local,
    opts,
  );
  assert.doesNotMatch(JSON.stringify(requests[1]!), /CANARY-7f3a|紅茶ですね/);
});

test("memory revision > a change during the turn keeps that turn out of history", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({ kind: "note", content: CANARY });
  const local: Provider = {
    kind: "local",
    start: () => ({
      next: async () => {
        store.remove(m.id);
        return { text: "火曜日です。", calls: [] };
      },
      addToolResults: () => {},
    }),
  };
  const { kept } = await chat(
    NEW_CONVERSATION,
    "ゴミの日はいつ",
    noTools,
    local,
    memoryOptions(store, "local", "http://127.0.0.1:8081"),
  );
  assert.deepEqual(record(NEW_CONVERSATION, kept).exchanges, []);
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
  const { local, requests } = fakeLocal(() => "出張ですね。");
  const opts = memoryOptions(store, "local", "http://127.0.0.1:8081");
  const { kept } = await chat(
    NEW_CONVERSATION,
    "来週の予定は",
    noTools,
    local,
    opts,
  );
  now = new Date("2026-12-15T00:00:00Z");
  await chat(
    record(NEW_CONVERSATION, kept),
    "来週の予定は",
    noTools,
    local,
    opts,
  );
  assert.doesNotMatch(JSON.stringify(requests[1]!.history), /出張/);
});

test("memory store > an existing readable file is tightened to 0600", () => {
  const path = tempDb();
  writeFileSync(path, "");
  chmodSync(path, 0o644);
  new MemoryStore(path).close();
  assert.equal(statSync(path).mode & 0o777, 0o600);
});
