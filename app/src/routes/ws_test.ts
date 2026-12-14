import { test } from "node:test";
import assert from "node:assert/strict";
import type { WSContext } from "hono/ws";
import type { ServerMessage } from "../messages.ts";
import { broadcast, wsEvents } from "./ws.ts";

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
  const events = wsEvents(() => [sensors]);
  events.onOpen?.(new Event("open"), ws);
  assert.deepStrictEqual(sent, [sensors]);
  events.onClose?.(new CloseEvent("close"), ws);
});

test("ws > the snapshot goes only to the new client; broadcasts reach everyone", () => {
  const a = fakeSocket();
  const b = fakeSocket();
  const events = wsEvents(() => [sensors]);
  events.onOpen?.(new Event("open"), a.ws);
  events.onOpen?.(new Event("open"), b.ws);
  const timer: ServerMessage = { type: "timer", data: { kind: "idle" } };
  broadcast(timer);
  assert.deepStrictEqual(a.sent, [sensors, timer]);
  assert.deepStrictEqual(b.sent, [sensors, timer]);
  events.onClose?.(new CloseEvent("close"), a.ws);
  events.onClose?.(new CloseEvent("close"), b.ws);
});
