import { after, mock, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import type { WSContext } from "hono/ws";
import fc from "fast-check";
import { toolDefinitions } from "./tools/definitions.ts";

// /api/voice はキーがないと 503 を返すので、import 前にダミーを設定する（外部 API は mock）
process.env.GEMINI_API_KEY ??= "test-key";
// 永続メモリを有効にして起動する（provider は既定の gemini）: /api/voice が記憶を外に出さないことを確かめる
const memoryDir = mkdtempSync(join(tmpdir(), "majel-server-mem-"));
process.env.MEMORY_DB = join(memoryDir, "memory.db");
after(() => rmSync(memoryDir, { recursive: true, force: true }));
const { app, display } = await import("./server.ts");
const { wsEvents } = await import("./routes/ws.ts");

function req(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("Host")) headers.set("Host", "localhost:30000");
  return new Request(`http://localhost:30000${path}`, { ...init, headers });
}

test("server > health is reachable from localhost", async () => {
  const res = await app.request(req("/api/health"));
  assert.deepStrictEqual(res.status, 200);
});

test("server > rejects unknown Host", async () => {
  const res = await app.request(
    req("/api/health", { headers: { Host: "evil.example" } }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("server > rejects cross-site POST to voice API before handler", async () => {
  const res = await app.request(
    req("/api/voice", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ wav_path: "/etc/passwd" }),
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("server > rejects text/plain POST to voice API", async () => {
  const res = await app.request(
    req("/api/voice", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ wav_path: "/etc/passwd" }),
    }),
  );
  assert.deepStrictEqual(res.status, 415);
});

test("server > rejects cross-site display power change", async () => {
  const res = await app.request(
    req("/api/display/power", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("server > rejects cross-site WebSocket", async () => {
  const res = await app.request(
    req("/ws", {
      headers: { Upgrade: "websocket", Origin: "https://evil.example" },
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

for (const [label, query] of [
  ["lat out of range", "lat=91&lon=139"],
  ["lon out of range", "lat=35&lon=-181"],
  ["lat not a number", "lat=abc&lon=139"],
  ["lat Infinity", "lat=Infinity&lon=139"],
  ["name too long", `name=${"a".repeat(51)}`],
]) {
  test(`server > weather rejects ${label}`, async () => {
    const res = await app.request(req(`/api/weather?${query}`));
    assert.deepStrictEqual(res.status, 400);
  });
}

function postVoice(body: unknown): Request {
  return req("/api/voice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("voice > rejects a request without text (old wav_path form)", async () => {
  const res = await app.request(postVoice({ wav_path: "/etc/passwd" }));
  assert.deepStrictEqual(res.status, 400);
});

test("voice > rejects empty and overlong text", async () => {
  for (const text of ["  ", "あ".repeat(501)]) {
    const res = await app.request(postVoice({ text }));
    assert.deepStrictEqual(res.status, 400);
  }
});

function watchPhases(): string[] {
  const phases: string[] = [];
  const ws = {
    readyState: 1,
    send(text: string) {
      const m = JSON.parse(text);
      if (m.type === "status") phases.push(m.data.phase);
    },
  };
  const events = wsEvents();
  events.onOpen!(new Event("open"), ws as unknown as WSContext);
  // the client leaves when the test ends, so clients do not pile up across tests
  test.after?.(() =>
    events.onClose!(new CloseEvent("close"), ws as unknown as WSContext),
  );
  return phases;
}

test("voice > a reply leaves the conversation open until voice reports it done", async () => {
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "晴れ" }] } }],
    }),
  );
  const phases = watchPhases();
  await app.request(postVoice({ text: "天気は" }));
  assert.deepStrictEqual(phases, ["thinking", "speaking"]);
  mock.restoreAll();
});

test("voice > a failed reply closes the conversation", async () => {
  mock.method(
    globalThis,
    "fetch",
    async () => new Response("bad", { status: 400 }),
  );
  const phases = watchPhases();
  const res = await app.request(postVoice({ text: "天気は" }));
  assert.deepStrictEqual(res.status, 502);
  assert.deepStrictEqual(phases.at(-1), "done");
  mock.restoreAll();
});

test("voice > returns the LLM reply for the transcript", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [
        { content: { role: "model", parts: [{ text: "はれです" }] } },
      ],
    }),
  );
  const res = await app.request(postVoice({ text: "きょうのてんきは" }));
  const body = await res.json();
  assert.deepStrictEqual(res.status, 200);
  assert.deepStrictEqual(body.transcription, "きょうのてんきは");
  assert.deepStrictEqual(body.response, "はれです");
  assert.deepStrictEqual(fetchMock.mock.callCount(), 1);
  mock.restoreAll();
});

test("voice phase > accepts listening, followup and done, reports the display state", async () => {
  for (const phase of ["listening", "followup", "done"]) {
    const res = await app.request(
      req("/api/voice/phase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phase }),
      }),
    );
    assert.deepStrictEqual(res.status, 200);
    assert.deepStrictEqual(typeof (await res.json()).displayOn, "boolean");
  }
});

test("voice phase > rejects other phases", async () => {
  const res = await app.request(
    req("/api/voice/phase", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phase: "speaking" }),
    }),
  );
  assert.deepStrictEqual(res.status, 400);
});

test("server > HTML and CSS are always revalidated (no stale bundle after deploy)", async () => {
  for (const path of ["/", "/global.css"]) {
    const res = await app.request(req(path));
    assert.deepStrictEqual(res.status, 200, path);
    assert.deepStrictEqual(res.headers.get("Cache-Control"), "no-cache", path);
  }
});

test("server > images keep default caching", async () => {
  const res = await app.request(req("/images/ananuke.gif"));
  assert.deepStrictEqual(res.status, 200);
  assert.deepStrictEqual(res.headers.get("Cache-Control"), null);
});

test("voice > a closing word gets its reply but no follow-up", async () => {
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [
        { content: { role: "model", parts: [{ text: "どういたしまして" }] } },
      ],
    }),
  );
  for (const [text, skip] of [
    ["ありがとう", true],
    ["もういいよ。", true],
    ["ありがとうございました", true],
    ["あ、ありがとう", true],
    ["うん、大丈夫", true],
    ["バイバイ", true],
    ["大丈夫？", false],
    ["ありがとう、タイマーも止めて", false],
    ["ありがとう、明日の天気は？", false],
    ["大丈夫かな、雨降る？", false],
  ] as const) {
    const body = await (await app.request(postVoice({ text }))).json();
    assert.deepStrictEqual(body.skipFollowup, skip, text);
  }
  mock.restoreAll();
});

test("memory > no HTTP route can list, add, change or delete memories", async () => {
  for (const [method, path] of [
    ["GET", "/api/memory"],
    ["POST", "/api/memory"],
    ["PUT", "/api/memory/1"],
    ["DELETE", "/api/memory/1"],
  ] as const) {
    const res = await app.request(
      req(path, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(method === "POST" || method === "PUT"
          ? { body: JSON.stringify({ kind: "note", content: "x" }) }
          : {}),
      }),
    );
    assert.deepStrictEqual(res.status, 404, `${method} ${path}`);
  }
});

test("memory > with Gemini, /api/voice sends no memory even when memory is on", async () => {
  const { MemoryStore } = await import("./services/memory.ts");
  const cli = new MemoryStore(process.env.MEMORY_DB!);
  cli.add({ kind: "preference", content: "CANARY-91c2 朝の飲み物は紅茶" });
  cli.close();
  const bodies: string[] = [];
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "はい" }] } }],
    });
  });
  const res = await app.request(postVoice({ text: "朝の飲み物は紅茶だっけ" }));
  assert.deepStrictEqual(res.status, 200);
  assert.equal(bodies.length, 1);
  assert.doesNotMatch(bodies[0]!, /CANARY-91c2/);
  mock.restoreAll();
});

test("display > no proposal of any name or arguments the model makes over /api/voice turns the screen off", async () => {
  const names = [
    ...toolDefinitions.map((t) => t.name),
    "set_display",
    "set_display_power",
    "set_display_brightness",
    "display_off",
  ];
  let proposal: { name: string; args: Record<string, unknown> } = {
    name: "cancel_timer",
    args: {},
  };
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) =>
    Response.json({
      candidates: [
        {
          content: {
            role: "model",
            parts: String(init.body).includes("functionResponse")
              ? [{ text: "はい" }]
              : [{ functionCall: proposal }],
          },
        },
      ],
    }),
  );
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(fc.constantFrom(...names), fc.string()),
      fc.dictionary(
        fc.constantFrom(
          "power",
          "on",
          "brightness",
          "value",
          "duration",
          "label",
          "shell",
        ),
        fc.oneof(
          fc.boolean(),
          fc.integer(),
          fc.constant("0"),
          fc.constant(false),
        ),
      ),
      async (name, args) => {
        proposal = { name, args };
        await app.request(postVoice({ text: "画面を消して" }));
        return display.current().power === "on";
      },
    ),
    { numRuns: 100 },
  );
  proposal = { name: "cancel_timer", args: {} };
  await app.request(postVoice({ text: "タイマーを止めて" }));
  mock.restoreAll();
});
