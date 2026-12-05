import { assertEquals } from "@std/assert";
import { Hono } from "@hono/hono";
import {
  hostnameOf,
  hostOriginGuard,
  isAllowedOrigin,
  parseAllowedHosts,
  requireJsonBody,
} from "./security.ts";

const ALLOWED = parseAllowedHosts("192.168.10.131, Majel ,");

function buildApp(): Hono {
  const app = new Hono();
  app.use("*", hostOriginGuard(ALLOWED));
  app.use("/api/*", requireJsonBody);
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

Deno.test("parseAllowedHosts > includes defaults and trimmed lowercase extras", () => {
  assertEquals(
    [...ALLOWED].sort(),
    ["127.0.0.1", "192.168.10.131", "[::1]", "localhost", "majel"].sort(),
  );
});

Deno.test("hostnameOf > strips port and handles IPv6", () => {
  assertEquals(hostnameOf("localhost:30000"), "localhost");
  assertEquals(hostnameOf("[::1]:3000"), "[::1]");
  assertEquals(hostnameOf("MAJEL"), "majel");
  assertEquals(hostnameOf("bad host/"), null);
});

Deno.test("isAllowedOrigin > accepts allowed http origins only", () => {
  assertEquals(isAllowedOrigin("http://localhost:30000", ALLOWED), true);
  assertEquals(isAllowedOrigin("http://192.168.10.131:30000", ALLOWED), true);
  assertEquals(isAllowedOrigin("https://evil.example", ALLOWED), false);
  assertEquals(isAllowedOrigin("null", ALLOWED), false);
  assertEquals(isAllowedOrigin("file://localhost", ALLOWED), false);
});

// ── hostOriginGuard ──

Deno.test("hostOriginGuard > allows same-origin GET and POST", async () => {
  const app = buildApp();
  assertEquals((await app.request(req("/api/read"))).status, 200);
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: {
      Origin: "http://localhost:30000",
      "Content-Type": "application/json",
    },
    body: "{}",
  }));
  assertEquals(res.status, 200);
});

Deno.test("hostOriginGuard > allows LAN host from config", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/read", {
    headers: { Host: "192.168.10.131:30000" },
  }));
  assertEquals(res.status, 200);
});

Deno.test("hostOriginGuard > rejects unknown Host (DNS rebinding)", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/read", {
    headers: { Host: "rebind.evil.example:30000" },
  }));
  assertEquals(res.status, 403);
});

Deno.test("hostOriginGuard > rejects cross-site POST", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: {
      Origin: "https://evil.example",
      "Content-Type": "application/json",
    },
    body: "{}",
  }));
  assertEquals(res.status, 403);
});

Deno.test("hostOriginGuard > rejects cross-site POST without body", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: { Origin: "https://evil.example" },
  }));
  assertEquals(res.status, 403);
});

Deno.test("hostOriginGuard > rejects 'null' origin POST", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: { Origin: "null" },
  }));
  assertEquals(res.status, 403);
});

Deno.test("hostOriginGuard > rejects cross-site WebSocket upgrade", async () => {
  const app = buildApp();
  const res = await app.request(req("/ws", {
    headers: { Upgrade: "websocket", Origin: "https://evil.example" },
  }));
  assertEquals(res.status, 403);
});

Deno.test("hostOriginGuard > allows same-origin WebSocket upgrade", async () => {
  const app = buildApp();
  const res = await app.request(req("/ws", {
    headers: { Upgrade: "websocket", Origin: "http://localhost:30000" },
  }));
  assertEquals(res.status, 200);
});

Deno.test("hostOriginGuard > allows cross-site GET (response unreadable by SOP)", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/read", {
    headers: { Origin: "https://evil.example" },
  }));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), null);
});

Deno.test("hostOriginGuard > allows non-browser POST without Origin", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }));
  assertEquals(res.status, 200);
});

// ── requireJsonBody ──

Deno.test("requireJsonBody > rejects text/plain body (simple-request CSRF)", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: '{"value":0}',
  }));
  assertEquals(res.status, 415);
});

Deno.test("requireJsonBody > rejects form body", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "value=0",
  }));
  assertEquals(res.status, 415);
});

Deno.test("requireJsonBody > accepts json with charset", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: "{}",
  }));
  assertEquals(res.status, 200);
});

Deno.test("requireJsonBody > allows POST without body", async () => {
  const app = buildApp();
  const res = await app.request(req("/api/write", { method: "POST" }));
  assertEquals(res.status, 200);
});
