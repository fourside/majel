import { test } from "node:test";
import assert from "node:assert/strict";

// 一部サービスがモジュール読み込み時に OpenAI クライアントを生成するため、
// import 前にダミーのキーを設定する（外部 API は呼ばない）
process.env.OPENAI_API_KEY ??= "test-key";
const { app } = await import("./server.ts");

function req(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("Host")) headers.set("Host", "localhost:30000");
  return new Request(`http://localhost:30000${path}`, { ...init, headers });
}

// ── 実アプリへのミドルウェア適用 ──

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

// ── /api/weather の入力検証（外部 API 呼び出し前に弾く） ──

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
