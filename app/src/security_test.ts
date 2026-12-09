import { test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import {
  hostnameOf,
  hostOriginGuard,
  isAllowedOrigin,
  parseAllowedHosts,
  requirePreflightedBody,
} from "./security.ts";

const ALLOWED = parseAllowedHosts("192.168.10.131, Majel ,");

function buildApp(): Hono {
  const app = new Hono();
  app.use("*", hostOriginGuard(ALLOWED));
  app.use("/api/*", requirePreflightedBody);
  app.get("/api/read", (c) => c.json({ ok: true }));
  app.post("/api/write", (c) => c.json({ ok: true }));
  app.get("/ws", (c) => c.text("upgrade"));
  return app;
}

function req(
  path: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
): Request {
  return new Request(`http://localhost:30000${path}`, {
    ...init,
    headers: { Host: "localhost:30000", ...init.headers },
  });
}

// ── parseAllowedHosts / hostnameOf / isAllowedOrigin ──

test("parseAllowedHosts > includes defaults and trimmed lowercase extras", () => {
  assert.deepStrictEqual(
    [...ALLOWED].sort(),
    ["127.0.0.1", "192.168.10.131", "[::1]", "localhost", "majel"].sort(),
  );
});

test("hostnameOf > strips port and handles IPv6", () => {
  assert.deepStrictEqual(hostnameOf("localhost:30000"), "localhost");
  assert.deepStrictEqual(hostnameOf("[::1]:3000"), "[::1]");
  assert.deepStrictEqual(hostnameOf("MAJEL"), "majel");
  assert.deepStrictEqual(hostnameOf("bad host/"), null);
});

test("isAllowedOrigin > accepts allowed http origins only", () => {
  assert.deepStrictEqual(
    isAllowedOrigin("http://localhost:30000", ALLOWED),
    true,
  );
  assert.deepStrictEqual(
    isAllowedOrigin("http://192.168.10.131:30000", ALLOWED),
    true,
  );
  assert.deepStrictEqual(
    isAllowedOrigin("https://evil.example", ALLOWED),
    false,
  );
  assert.deepStrictEqual(isAllowedOrigin("null", ALLOWED), false);
  assert.deepStrictEqual(isAllowedOrigin("file://localhost", ALLOWED), false);
});

// ── hostOriginGuard ──

test("hostOriginGuard > allows same-origin GET and POST", async () => {
  const app = buildApp();
  assert.deepStrictEqual((await app.request(req("/api/read"))).status, 200);
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: {
        Origin: "http://localhost:30000",
        "Content-Type": "application/json",
      },
      body: "{}",
    }),
  );
  assert.deepStrictEqual(res.status, 200);
});

test("hostOriginGuard > allows LAN host from config", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/read", {
      headers: { Host: "192.168.10.131:30000" },
    }),
  );
  assert.deepStrictEqual(res.status, 200);
});

test("hostOriginGuard > rejects unknown Host (DNS rebinding)", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/read", {
      headers: { Host: "rebind.evil.example:30000" },
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("hostOriginGuard > rejects cross-site POST", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: "{}",
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("hostOriginGuard > rejects cross-site POST without body", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("hostOriginGuard > rejects 'null' origin POST", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { Origin: "null" },
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("hostOriginGuard > rejects cross-site WebSocket upgrade", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/ws", {
      headers: { Upgrade: "websocket", Origin: "https://evil.example" },
    }),
  );
  assert.deepStrictEqual(res.status, 403);
});

test("hostOriginGuard > allows same-origin WebSocket upgrade", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/ws", {
      headers: { Upgrade: "websocket", Origin: "http://localhost:30000" },
    }),
  );
  assert.deepStrictEqual(res.status, 200);
});

test("hostOriginGuard > allows cross-site GET (response unreadable by SOP)", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/read", {
      headers: { Origin: "https://evil.example" },
    }),
  );
  assert.deepStrictEqual(res.status, 200);
  assert.deepStrictEqual(res.headers.get("Access-Control-Allow-Origin"), null);
});

test("hostOriginGuard > allows non-browser POST without Origin", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }),
  );
  assert.deepStrictEqual(res.status, 200);
});

// ── requirePreflightedBody ──

test("requirePreflightedBody > rejects text/plain body (simple-request CSRF)", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: '{"value":0}',
    }),
  );
  assert.deepStrictEqual(res.status, 415);
});

test("requirePreflightedBody > rejects form body", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "value=0",
    }),
  );
  assert.deepStrictEqual(res.status, 415);
});

test("requirePreflightedBody > rejects multipart body (simple-request CSRF)", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { "Content-Type": "multipart/form-data; boundary=x" },
      body: "--x--",
    }),
  );
  assert.deepStrictEqual(res.status, 415);
});

test("requirePreflightedBody > accepts audio/wav (wakeword listener)", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: new Uint8Array(44),
    }),
  );
  assert.deepStrictEqual(res.status, 200);
});

test("requirePreflightedBody > accepts json with charset", async () => {
  const app = buildApp();
  const res = await app.request(
    req("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: "{}",
    }),
  );
  assert.deepStrictEqual(res.status, 200);
});

test("requirePreflightedBody > allows POST without body", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", { method: "POST" }));
  assert.deepStrictEqual(res.status, 200);
});
