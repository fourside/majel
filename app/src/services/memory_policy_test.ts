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
import { type MemoryAccess, MemoryStore, memoryAccess } from "./memory.ts";
import { chat, type Provider, type StartLocalSession } from "./llm.ts";
import { type Conversation, NEW_CONVERSATION, record } from "./conversation.ts";
import { startLocalSession } from "./local-llm.ts";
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

const LOCAL_URL = "http://llm.test";

function fakeModels(localReply: (body: string) => string = () => "はい。") {
  const local: string[] = [];
  const external: string[] = [];
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const body = String(init.body);
    if (new URL(url).origin === LOCAL_URL) {
      local.push(body);
      return Response.json({
        choices: [{ message: { content: localReply(body) } }],
      });
    }
    external.push(body);
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "はい" }] } }],
    });
  });
  return { local, external };
}

const localWith = (memory?: MemoryAccess): Provider => ({
  kind: "local",
  start: (req) => startLocalSession(req, LOCAL_URL),
  ...(memory && { memory }),
});

const gemini: Provider = { kind: "external", start: startGeminiSession };

const access = (store: MemoryStore) =>
  memoryAccess(store, "local", "http://127.0.0.1:8081");

async function turns(
  ...steps: [utterance: string, provider: Provider][]
): Promise<Conversation> {
  let conversation = NEW_CONVERSATION;
  for (const [utterance, provider] of steps)
    conversation = record(
      conversation,
      (await chat(conversation, utterance, noTools, provider, {})).kept,
    );
  return conversation;
}

test("memory egress > memory off: nothing is recalled for any provider", () => {
  assert.equal(memoryAccess(null, "local", "http://127.0.0.1:8081"), undefined);
  assert.equal(
    memoryAccess(null, "gemini", "http://127.0.0.1:8081"),
    undefined,
  );
});

test("memory egress > Gemini and unknown providers get no memory", () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  for (const provider of ["gemini", "openai", ""])
    assert.equal(
      memoryAccess(store, provider, "http://127.0.0.1:8081"),
      undefined,
      provider,
    );
});

test("memory egress > the local LLM gets the memory for this turn", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  const sent = fakeModels(() => "火曜日です。");
  await turns(["ゴミの日はいつ", localWith(access(store))]);
  assert.match(sent.local.join(""), /CANARY-7f3a/);
});

test("memory egress > with Gemini the request carries no memory (spy on fetch)", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  const sent = fakeModels();
  await turns(["ゴミの日はいつ", gemini]);
  assert.equal(sent.external.length, 1);
  assert.doesNotMatch(sent.external.join(""), /CANARY-7f3a/);
});

test("memory egress > only a local provider can hold memory, and a Gemini session cannot pose as a local one", () => {
  const externalHoldsMemory: "memory" extends keyof Extract<
    Provider,
    { kind: "external" }
  >
    ? "leaks"
    : "sealed" = "sealed";
  const geminiTakesLocalRequests: typeof startGeminiSession extends StartLocalSession
    ? "leaks"
    : "sealed" = "sealed";
  assert.deepEqual(
    [externalHoldsMemory, geminiTakesLocalRequests],
    ["sealed", "sealed"],
  );
});

test("memory egress > a local URL that leaves the host gets no memory", () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "note", content: CANARY });
  for (const url of [
    "https://llm.example.com/v1",
    "http://192.168.10.5:8081",
    "not a url",
  ])
    assert.equal(memoryAccess(store, "local", url), undefined, url);
  assert.ok(memoryAccess(store, "local", "http://localhost:8081"));
});

test("memory egress > a conversation whose replies came from memory is not continued by Gemini, even when the reply repeats the memory", async () => {
  const store = new MemoryStore(":memory:");
  store.add({ kind: "preference", content: `${CANARY} 朝は紅茶` });
  const sent = fakeModels(() => "CANARY-7f3a 紅茶ですね。");
  await turns(
    ["朝の飲み物なんだっけ", localWith(access(store))],
    ["それと天気は", gemini],
  );
  assert.equal(sent.external.length, 1);
  assert.doesNotMatch(sent.external[0]!, /CANARY-7f3a|紅茶/);
});

test("memory revision > a correction from another connection (the CLI) drops the conversation built on the old memory", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({ kind: "preference", content: "朝の飲み物は紅茶" });
  const sent = fakeModels((body) =>
    body.includes("コーヒー") ? "コーヒーですね。" : "紅茶ですね。",
  );
  const local = localWith(access(store));
  const first = await turns(["朝の飲み物なんだっけ", local]);
  assert.deepEqual(
    first.exchanges.map((e) => e.reply),
    ["紅茶ですね。"],
  );
  const cli = new MemoryStore(path);
  cli.update(m.id, { kind: "preference", content: "朝の飲み物はコーヒー" });
  cli.close();
  const { reply } = await chat(
    first,
    "朝の飲み物なんだっけ",
    noTools,
    local,
    {},
  );
  assert.equal(reply, "コーヒーですね。");
  assert.doesNotMatch(sent.local[1]!, /紅茶/);
});

test("memory revision > a deleted memory is not sent again, and its answer is gone from history", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({
    kind: "preference",
    content: `${CANARY} 朝の飲み物は紅茶`,
  });
  const sent = fakeModels(() => "紅茶ですね。");
  const local = localWith(access(store));
  const first = await turns(["朝の飲み物なんだっけ", local]);
  const cli = new MemoryStore(path);
  cli.remove(m.id);
  cli.close();
  await chat(first, "朝の飲み物なんだっけ", noTools, local, {});
  assert.doesNotMatch(sent.local[1]!, /CANARY-7f3a|紅茶ですね/);
});

test("memory revision > a change during the turn keeps that turn out of history", async () => {
  const path = tempDb();
  const store = new MemoryStore(path);
  const m = store.add({ kind: "note", content: CANARY });
  fakeModels(() => {
    store.remove(m.id);
    return "火曜日です。";
  });
  const conversation = await turns([
    "ゴミの日はいつ",
    localWith(access(store)),
  ]);
  assert.deepEqual(conversation.exchanges, []);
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
  const sent = fakeModels(() => "出張ですね。");
  const local = localWith(access(store));
  const first = await turns(["来週の予定は", local]);
  now = new Date("2026-12-15T00:00:00Z");
  await chat(first, "来週の予定は", noTools, local, {});
  assert.doesNotMatch(sent.local[1]!, /出張/);
});

test("memory store > an existing readable file is tightened to 0600", () => {
  const path = tempDb();
  writeFileSync(path, "");
  chmodSync(path, 0o644);
  new MemoryStore(path).close();
  assert.equal(statSync(path).mode & 0o777, 0o600);
});
