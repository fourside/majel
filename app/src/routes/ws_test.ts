import { test } from "node:test";
import assert from "node:assert/strict";
import type { WSContext } from "hono/ws";
import { broadcast, wsEvents } from "./ws.ts";

function fakeSocket() {
  const sent: { type: string; data: unknown }[] = [];
  const ws = {
    readyState: 1,
    send: (text: string) => sent.push(JSON.parse(text)),
  } as unknown as WSContext;
  return { ws, sent };
}

test("ws > a new client gets the current snapshot right away", () => {
  const { ws, sent } = fakeSocket();
  const events = wsEvents(() => [["sensors", { temperature: 20.1 }]]);
  events.onOpen?.(new Event("open"), ws);
  const sensors = sent.find((m) => m.type === "sensors");
  assert.deepStrictEqual(sensors?.data, { temperature: 20.1 });
  events.onClose?.(new CloseEvent("close"), ws);
});

test("ws > the snapshot goes only to the new client; broadcasts reach everyone", () => {
  const a = fakeSocket();
  const b = fakeSocket();
  const events = wsEvents(() => [["sensors", { temperature: 20.1 }]]);
  events.onOpen?.(new Event("open"), a.ws);
  const beforeB = a.sent.filter((m) => m.type === "sensors").length;
  events.onOpen?.(new Event("open"), b.ws);
  assert.equal(a.sent.filter((m) => m.type === "sensors").length, beforeB);
  broadcast("timer", { active: false });
  assert.ok(a.sent.some((m) => m.type === "timer"));
  assert.ok(b.sent.some((m) => m.type === "timer"));
  events.onClose?.(new CloseEvent("close"), a.ws);
  events.onClose?.(new CloseEvent("close"), b.ws);
});
