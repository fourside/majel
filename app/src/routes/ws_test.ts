import { test } from "node:test";
import assert from "node:assert/strict";
import type { WSContext } from "hono/ws";
import type { ServerMessage } from "../messages.ts";
import { createHub } from "./ws.ts";

function fakeSocket() {
  const sent: ServerMessage[] = [];
  const ws = {
    readyState: 1,
    send: (text: string) => sent.push(JSON.parse(text)),
  } as unknown as WSContext;
  return { ws, sent };
}

const sensors: ServerMessage = {
  type: "sensors",
  data: {
    temperature: 20.1,
    humidity: 40,
    pressure: 1010,
    light: 100,
    lightHistory: [],
  },
};

test("ws > a new client gets the current snapshot right away, and nothing else", () => {
  const { ws, sent } = fakeSocket();
  const hub = createHub();
  const events = hub.events(() => [sensors]);
  events.onOpen?.(new Event("open"), ws);
  assert.deepStrictEqual(sent, [sensors]);
  events.onClose?.(new CloseEvent("close"), ws);
});

test("ws > the snapshot goes only to the new client; broadcasts reach everyone", () => {
  const a = fakeSocket();
  const b = fakeSocket();
  const hub = createHub();
  const events = hub.events(() => [sensors]);
  events.onOpen?.(new Event("open"), a.ws);
  events.onOpen?.(new Event("open"), b.ws);
  const timer: ServerMessage = { type: "timer", data: { kind: "idle" } };
  hub.broadcast(timer);
  assert.deepStrictEqual(a.sent, [sensors, timer]);
  assert.deepStrictEqual(b.sent, [sensors, timer]);
  events.onClose?.(new CloseEvent("close"), a.ws);
  events.onClose?.(new CloseEvent("close"), b.ws);
});

test("ws > each app has its own clients: a broadcast in one never reaches a screen of another", () => {
  const mine = createHub();
  const other = createHub();
  const { ws, sent } = fakeSocket();
  mine.events().onOpen?.(new Event("open"), ws);
  other.broadcast({ type: "timer", data: { kind: "idle" } });
  assert.deepStrictEqual(sent, []);
});
