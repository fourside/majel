import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import fc from "fast-check";
import { serve } from "@hono/node-server";
import { toolDefinitions, toolsFor } from "./tools/definitions.ts";
import { parseConfig } from "./config.ts";
import { createApp } from "./server.ts";
import {
  type LocalSessionRequest,
  providerFor,
  systemPromptFor,
} from "./services/llm.ts";
import { createWeather } from "./services/weather.ts";
import type { ServerMessage } from "./messages.ts";
import { nodePeer } from "./security.ts";
import { warmLocalSession } from "./services/local-llm.ts";

const T0 = new Date(2026, 11, 14, 12, 0).getTime();

function majel(env: Record<string, string> = {}) {
  const config = parseConfig({ GEMINI_API_KEY: "test-key", ...env });
  const writes: number[] = [];
  let backlight: number | null = null;
  let sensorsFile = "";
  let clock = T0;
  let broken = false;
  let peer: string | undefined = "127.0.0.1";
  const warmed: LocalSessionRequest[] = [];
  const built = createApp(config, {
    provider: providerFor(config.llm),
    backlight: {
      write: async (raw) => {
        if (broken) throw new Error("EIO: backlight");
        writes.push(raw);
        backlight = raw;
      },
      read: async () => backlight,
    },
    readSensors: async () => sensorsFile,
    now: () => clock,
    weather: createWeather({
      fetch: () => Promise.reject(new Error("offline")),
    }),
    peerOf: () => peer,
    warmLlm: async (request) => {
      warmed.push(request);
    },
  });
  return {
    ...built,
    warmed,
    from: (address: string | undefined) => {
      peer = address;
    },
    writes,
    writeSensors: (content: object) => {
      sensorsFile = JSON.stringify(content);
    },
    setClock: (ms: number) => {
      clock = ms;
    },
    breakBacklight: (isBroken: boolean) => {
      broken = isBroken;
    },
  };
}

const { app } = majel();

const settled = () => new Promise((r) => setImmediate(r));

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), "condition never held");
}

async function screenOf(built: ReturnType<typeof majel>) {
  const server = serve({ fetch: built.app.fetch, port: 0 });
  built.injectWebSocket(server);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const messages: ServerMessage[] = [];
  ws.onmessage = (e) => messages.push(JSON.parse(String(e.data)));
  await once(ws, "open");
  return {
    messages,
    close: () => {
      ws.close();
      server.close();
    },
  };
}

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

const phasesIn = (messages: ServerMessage[]) =>
  messages.flatMap((m) => (m.type === "status" ? [m.data.phase] : []));

test("voice > a reply leaves the conversation open until voice reports it done", async () => {
  const built = majel();
  const screen = await screenOf(built);
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "晴れ" }] } }],
    }),
  );
  await built.app.request(postVoice({ text: "天気は" }));
  await until(() => phasesIn(screen.messages).length === 2);
  assert.deepStrictEqual(phasesIn(screen.messages), ["thinking", "speaking"]);
  mock.restoreAll();
  screen.close();
});

test("voice > a failed reply closes the conversation", async () => {
  const built = majel();
  const screen = await screenOf(built);
  mock.method(
    globalThis,
    "fetch",
    async () => new Response("bad", { status: 400 }),
  );
  const res = await built.app.request(postVoice({ text: "天気は" }));
  assert.deepStrictEqual(res.status, 502);
  await until(() => phasesIn(screen.messages).at(-1) === "done");
  mock.restoreAll();
  screen.close();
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

test("voice > 「OK」 after MAJEL offers something keeps listening for the follow-up", async () => {
  const { app } = majel();
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ text: "3分のタイマーをセットしましょうか？" }],
          },
        },
      ],
    }),
  );
  await app.request(postVoice({ text: "暇だなあ" }));
  const body = await (await app.request(postVoice({ text: "OK" }))).json();
  assert.equal(body.skipFollowup, false);
  mock.restoreAll();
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
    ["OK", true],
    ["いいえ", true],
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

test("display > no proposal of any name or arguments the local model makes over /api/voice writes to the backlight", async () => {
  const built = majel({ LLM_PROVIDER: "local" });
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
  let modelCalls = 0;
  let toolRounds = 0;
  mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (new URL(url).origin !== "http://127.0.0.1:8081")
      return new Response("offline", { status: 503 });
    modelCalls++;
    const answered = String(init?.body).includes('"role":"tool"');
    if (answered) toolRounds++;
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: answered
            ? { content: "はい" }
            : {
                content: null,
                tool_calls: [
                  {
                    id: "c1",
                    type: "function",
                    function: {
                      name: proposal.name,
                      arguments: JSON.stringify(proposal.args),
                    },
                  },
                ],
              },
        },
      ],
    });
  });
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
        await built.app.request(postVoice({ text: "画面を消して" }));
        return built.writes.length === 0;
      },
    ),
    { numRuns: 100 },
  );
  proposal = { name: "cancel_timer", args: {} };
  await built.app.request(postVoice({ text: "タイマーを止めて" }));
  mock.restoreAll();
  assert.ok(modelCalls >= 100, `the model was asked ${modelCalls} times`);
  assert.ok(toolRounds > 0, "some proposals ran and came back to the model");
  assert.deepStrictEqual(built.writes, []);
});

const post = (built: ReturnType<typeof majel>, path: string, body: unknown) =>
  built.app.request(
    req(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

test("display > a brightness request while the screen is off lights it, and the voice listener is told the screen is on", async () => {
  const built = majel();
  await post(built, "/api/display/power", { on: false });
  await post(built, "/api/display/brightness", { value: 50 });
  const res = await post(built, "/api/voice/phase", { phase: "done" });
  assert.deepStrictEqual(await res.json(), { displayOn: true });
  assert.deepStrictEqual(built.writes, [0, 128]);
});

test("display > power on keeps a brightness set by hand within its override", async () => {
  const built = majel();
  await post(built, "/api/display/brightness", { value: 40 });
  await post(built, "/api/display/power", { on: true });
  const res = await built.app.request(req("/api/display/status"));
  assert.deepStrictEqual(await res.json(), { brightness: 40 });
});

test("display > the admin API answers as before", async () => {
  const built = majel();
  for (const [path, body, status, answer] of [
    [
      "/api/display/brightness",
      { value: 70 },
      200,
      { ok: true, brightness: 70 },
    ],
    [
      "/api/display/brightness",
      { value: 101 },
      400,
      { error: "value must be a number between 0-100" },
    ],
    ["/api/display/power", { on: false }, 200, { ok: true, power: false }],
    [
      "/api/display/power",
      { on: "no" },
      400,
      { error: "on must be a boolean" },
    ],
  ] as const) {
    const res = await post(built, path, body);
    assert.equal(res.status, status, path);
    assert.deepStrictEqual(await res.json(), answer);
  }
  assert.deepStrictEqual(built.writes, [179, 0]);
});

const reading = {
  temperature: 22.5,
  humidity: 48.1,
  pressure: 1013.25,
  light: 320.4,
  timestamp: new Date(T0).toISOString(),
};

test("sensors > a reading with one failed sensor reaches /api/sensors and the screen with the others current", async () => {
  const built = majel();
  const screen = await screenOf(built);
  built.writeSensors({ ...reading, light: null });
  const stop = built.start();
  await until(() => screen.messages.some((m) => m.type === "sensors"));
  stop();
  assert.deepStrictEqual(
    screen.messages.find((m) => m.type === "sensors"),
    {
      type: "sensors",
      data: {
        temperature: 22.5,
        humidity: 48.1,
        pressure: 1013.25,
        light: null,
        lightHistory: [],
      },
    },
  );
  const res = await built.app.request(req("/api/sensors"));
  assert.deepStrictEqual(await res.json(), {
    temperature: 22.5,
    humidity: 48.1,
    pressure: 1013.25,
    light: null,
    timestamp: new Date(T0).toISOString(),
    lightHistory: [],
  });
  screen.close();
});

test("sensors > before any reading, /api/sensors answers all null as before", async () => {
  const res = await app.request(req("/api/sensors"));
  assert.deepStrictEqual(await res.json(), {
    temperature: null,
    humidity: null,
    pressure: null,
    light: null,
    timestamp: null,
    lightHistory: [],
  });
});

test("display > the backlight follows a fresh light reading, and holds when the reading goes stale", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const built = majel();
    built.writeSensors({ ...reading, light: 5 });
    const stop = built.start();
    await settled();
    mock.timers.tick(30_000);
    await settled();
    assert.deepStrictEqual(built.writes, [255, 64]);
    built.writeSensors({ ...reading, light: 1000 });
    built.setClock(T0 + 3 * 60_000);
    mock.timers.tick(30_000);
    await settled();
    assert.deepStrictEqual(built.writes, [255, 64]);
    stop();
  } finally {
    mock.timers.reset();
  }
});

test("server > a failing backlight write in the background loops is logged, never an unhandled rejection, and the next rounds (schedule and light) write again", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => void unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  const logged = mock.method(console, "error", () => {});
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const built = majel();
    built.writeSensors({ ...reading, light: 5 });
    built.breakBacklight(true);
    const stop = built.start();
    await settled();
    mock.timers.tick(30_000);
    await settled();
    await settled();
    assert.deepStrictEqual(unhandled, []);
    assert.ok(logged.mock.callCount() >= 2);
    assert.deepStrictEqual(built.writes, []);
    built.breakBacklight(false);
    mock.timers.tick(30_000);
    await settled();
    assert.deepStrictEqual(built.writes, [255, 64]);
    stop();
  } finally {
    mock.timers.reset();
    logged.mock.restore();
    process.off("unhandledRejection", onUnhandled);
  }
});

test("server > voice requests come only from inside the Pod; the dashboard API stays open to the LAN", async () => {
  const built = majel();
  for (const peer of ["10.42.0.1", "192.168.1.20", undefined]) {
    built.from(peer);
    for (const path of ["/api/voice", "/api/voice/phase"]) {
      const res = await built.app.request(
        req(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "ゴミの日は？", phase: "done" }),
        }),
      );
      assert.equal(res.status, 403, `${path} from ${peer}`);
    }
    assert.equal((await built.app.request(req("/api/sensors"))).status, 200);
  }
  for (const peer of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    built.from(peer);
    const res = await built.app.request(
      req("/api/voice/phase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phase: "done" }),
      }),
    );
    assert.equal(res.status, 200, String(peer));
  }
});

const lanAddress = Object.values(networkInterfaces())
  .flat()
  .find((i) => i && i.family === "IPv4" && !i.internal)?.address;

test("server > on a real socket the peer is the connecting address: loopback is let through, a LAN address is not", async () => {
  const config = parseConfig({
    GEMINI_API_KEY: "test-key",
    ALLOWED_HOSTS: lanAddress ?? "",
  });
  const { app } = createApp(config, {
    provider: providerFor(config.llm),
    backlight: { write: async () => {}, read: async () => null },
    readSensors: async () => "",
    now: () => T0,
    weather: createWeather({
      fetch: () => Promise.reject(new Error("offline")),
    }),
    peerOf: nodePeer,
    warmLlm: () => Promise.resolve(),
  });
  const server = serve({ fetch: app.fetch, port: 0, hostname: "0.0.0.0" });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const phase = (host: string) =>
    fetch(`http://${host}:${port}/api/voice/phase`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phase: "done" }),
    });
  try {
    assert.equal((await phase("127.0.0.1")).status, 200);
    if (lanAddress) assert.equal((await phase(lanAddress)).status, 403);
  } finally {
    server.close();
  }
});

test("server > on start the local model is warmed with the same system prompt and tools a real turn sends, and no history", () => {
  for (const mode of ["full", "read-only"] as const) {
    const built = majel({ ASSISTANT_MODE: mode });
    const stop = built.start();
    stop();
    assert.equal(built.warmed.length, 1);
    const [request] = built.warmed;
    assert.equal(request!.system, systemPromptFor(mode));
    assert.deepEqual(
      request!.tools.map((t) => t.name),
      toolsFor(mode).map((t) => t.name),
    );
    assert.deepEqual(request!.history, []);
  }
});

test("server > the warm-up sends the same system prompt and tools as the first round of a real voice turn", async () => {
  const built = majel({ LLM_PROVIDER: "local" });
  built.start()();
  const bodies: Record<string, unknown>[] = [];
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "はい。" } }] }),
    );
  });
  try {
    const res = await built.app.request(
      req("/api/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "ちょっと聞いてもいい" }),
      }),
    );
    assert.equal(res.status, 200);
    await warmLocalSession(built.warmed[0]!, "http://127.0.0.1:8081");
  } finally {
    mock.restoreAll();
  }
  const real = bodies[0] as { messages: unknown[]; tools: unknown };
  const warm = bodies.at(-1) as { messages: unknown[]; tools: unknown };
  assert.notEqual(real, warm);
  assert.deepEqual(warm.messages[0], real.messages[0]);
  assert.deepEqual(warm.tools, real.tools);
});
