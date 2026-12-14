import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type MemoryAccess, MemoryStore, memoryAccess } from "./memory.ts";
import {
  chat,
  type Provider,
  providerFor,
  type StartLocalSession,
} from "./llm.ts";
import { type Llm, parseConfig } from "../config.ts";
import { type Conversation, NEW_CONVERSATION, record } from "./conversation.ts";
import { startLocalSession } from "./local-llm.ts";
import { geminiSessions } from "./gemini.ts";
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

function parseLoopbackLlm(url: string) {
  const llm = parseConfig({ LLM_PROVIDER: "local", LOCAL_LLM_URL: url }).llm;
  assert.ok(llm.provider === "local");
  return llm.url;
}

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

const gemini: Provider = { kind: "external", start: geminiSessions("k") };

const access = (store: MemoryStore) => memoryAccess(store);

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

test("memory egress > memory off: no provider holds memory", () => {
  const providers = [
    providerFor({ provider: "gemini", apiKey: "k" }),
    providerFor({
      provider: "local",
      url: parseLoopbackLlm("http://127.0.0.1:8081"),
      memoryDb: null,
    }),
  ];
  for (const p of providers)
    assert.equal(p.kind === "local" ? p.memory : undefined, undefined);
});

test("memory egress > the app refuses to start with memory for Gemini or an unknown provider", () => {
  for (const LLM_PROVIDER of ["gemini", "", "openai"])
    assert.throws(
      () =>
        parseConfig({ LLM_PROVIDER, GEMINI_API_KEY: "k", MEMORY_DB: tempDb() }),
      /MEMORY_DB|LLM_PROVIDER/,
      LLM_PROVIDER,
    );
});

test("memory egress > a local provider with memory recalls from that store", () => {
  const db = tempDb();
  const store = new MemoryStore(db);
  store.add({ kind: "note", content: CANARY });
  store.close();
  const p = providerFor({
    provider: "local",
    url: parseLoopbackLlm("http://localhost:8081"),
    memoryDb: db,
  });
  assert.ok(p.kind === "local" && p.memory);
  assert.equal(p.memory.recall("ゴミの日はいつ")?.lines, 1);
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
  const geminiTakesLocalRequests: ReturnType<
    typeof geminiSessions
  > extends StartLocalSession
    ? "leaks"
    : "sealed" = "sealed";
  const geminiConfigHoldsMemory: "memoryDb" extends keyof Extract<
    Llm,
    { provider: "gemini" }
  >
    ? "leaks"
    : "sealed" = "sealed";
  assert.deepEqual(
    [externalHoldsMemory, geminiTakesLocalRequests, geminiConfigHoldsMemory],
    ["sealed", "sealed", "sealed"],
  );
});

test("memory egress > the app refuses to start with a local LLM URL that leaves the host", () => {
  for (const url of [
    "https://llm.example.com/v1",
    "http://192.168.10.5:8081",
    "not a url",
  ])
    assert.throws(
      () =>
        parseConfig({
          LLM_PROVIDER: "local",
          LOCAL_LLM_URL: url,
          MEMORY_DB: tempDb(),
        }),
      /LOCAL_LLM_URL/,
      url,
    );
  const llm = parseConfig({
    LLM_PROVIDER: "local",
    LOCAL_LLM_URL: "http://localhost:8081",
    MEMORY_DB: "/data/memory.db",
  }).llm;
  assert.ok(llm.provider === "local" && llm.memoryDb === "/data/memory.db");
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

test("memory store > the database file and a directory it creates are the app user's only; a directory open to others is refused, not changed", () => {
  const path = tempDb();
  new MemoryStore(path).close();
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);

  const fresh = join(dirname(path), "new", "memory.db");
  new MemoryStore(fresh).close();
  assert.equal(statSync(dirname(fresh)).mode & 0o777, 0o700);

  const opened = join(dirname(path), "opened");
  mkdirSync(opened, { mode: 0o755 });
  chmodSync(opened, 0o755);
  assert.throws(
    () => new MemoryStore(join(opened, "memory.db")),
    /must belong to uid \d+ with mode 700 \(now uid \d+, mode 755\)/,
  );
  assert.equal(statSync(opened).mode & 0o777, 0o755);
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

test("memory grounding > a weekday or number from a memory recalled this turn is spoken; the same answer without that memory is still stopped", async () => {
  const store = new MemoryStore(":memory:");
  store.add({
    kind: "note",
    content: "燃えるゴミの日は火曜日、資源ゴミは第2水曜",
  });
  fakeModels(() => "火曜日です。資源ゴミは第2水曜です。");
  const withMemory = await chat(
    NEW_CONVERSATION,
    "燃えるゴミの日はいつ",
    noTools,
    localWith(access(store)),
    {},
  );
  assert.equal(withMemory.reply, "火曜日です。資源ゴミは第2水曜です。");

  const unrelated = new MemoryStore(":memory:");
  unrelated.add({ kind: "note", content: "燃えるゴミは袋を二重にする" });
  for (const provider of [localWith(access(unrelated)), localWith()]) {
    const without = await chat(
      NEW_CONVERSATION,
      "燃えるゴミの日はいつ",
      noTools,
      provider,
      {},
    );
    assert.notEqual(without.reply, "火曜日です。資源ゴミは第2水曜です。");
  }
});

test("memory grounding > a number in a memory grounds only the same value with the same unit, never a reading or a time", async () => {
  const store = new MemoryStore(":memory:");
  store.add({
    kind: "note",
    content: "資源ゴミは第2水曜、毎月15日に薬、エアコンは26度に設定",
  });
  for (const [reply, spoken] of [
    ["エアコンは26度です。", true],
    ["室温は2度です。", false],
    ["湿度は15%です。", false],
    ["今は15時2分です。", false],
    ["今は3時15分です。", false],
  ] as const) {
    fakeModels(() => reply);
    const r = await chat(
      NEW_CONVERSATION,
      "資源ゴミとエアコンと薬",
      noTools,
      localWith(access(store)),
      {},
    );
    assert.equal(r.reply === reply, spoken, reply);
  }
});
