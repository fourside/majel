import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import type { WSContext } from "hono/ws";
import { parseServerMessage, type ServerMessage } from "./messages.ts";
import { broadcast, wsEvents } from "./routes/ws.ts";

const reading = fc.double({ noNaN: true, noDefaultInfinity: true });
const measurement = fc.option(reading, { nil: null });

const serverMessage: fc.Arbitrary<ServerMessage> = fc.oneof(
  fc.record({
    type: fc.constant("sensors" as const),
    data: fc.record({
      temperature: measurement,
      humidity: measurement,
      pressure: measurement,
      light: measurement,
      lightHistory: fc.array(reading),
    }),
  }),
  fc.record({
    type: fc.constant("status" as const),
    data: fc.oneof(
      fc.constantFrom(
        { phase: "listening" as const },
        { phase: "followup" as const },
        { phase: "done" as const },
      ),
      fc.record({
        phase: fc.constant("thinking" as const),
        transcription: fc.string(),
      }),
      fc.record({
        phase: fc.constant("speaking" as const),
        response: fc.string(),
      }),
    ),
  }),
  fc.record({
    type: fc.constant("timer" as const),
    data: fc.oneof(
      fc.constantFrom({ kind: "idle" as const }, { kind: "ringing" as const }),
      fc.record({
        kind: fc.constant("running" as const),
        remainingMs: fc.nat(),
      }),
    ),
  }),
);

function screen() {
  const received: string[] = [];
  const ws = {
    readyState: 1,
    send: (text: string) => received.push(text),
  } as unknown as WSContext;
  const events = wsEvents();
  events.onOpen?.(new Event("open"), ws);
  const leave = () => events.onClose?.(new CloseEvent("close"), ws);
  return { received, leave };
}

test("server messages > every message the server broadcasts reaches the screen as the same message", () => {
  const { received, leave } = screen();
  fc.assert(
    fc.property(serverMessage, (message) => {
      broadcast(message);
      assert.deepStrictEqual(
        parseServerMessage(received.at(-1)!),
        JSON.parse(JSON.stringify(message)),
      );
    }),
  );
  leave();
});

test("server messages > a malformed message is rejected whole", () => {
  for (const text of [
    "not json",
    "null",
    "[]",
    JSON.stringify({ type: "connected", data: { message: "hi" } }),
    JSON.stringify({ type: "status" }),
    JSON.stringify({ type: "status", data: { phase: "transcribing" } }),
    JSON.stringify({ type: "status", data: { phase: "thinking" } }),
    JSON.stringify({
      type: "status",
      data: { phase: "speaking", transcription: "てんきは" },
    }),
    JSON.stringify({ type: "sensors", data: { temperature: 22.5 } }),
    JSON.stringify({
      type: "sensors",
      data: {
        temperature: 22.5,
        humidity: 48,
        pressure: 1013,
        light: "dark",
        lightHistory: [],
      },
    }),
    JSON.stringify({ type: "timer", data: { kind: "running" } }),
    JSON.stringify({
      type: "timer",
      data: { kind: "running", remainingMs: -1 },
    }),
    JSON.stringify({
      type: "timer",
      data: { kind: "running", remainingMs: "180000" },
    }),
  ]) {
    assert.equal(parseServerMessage(text), null, text);
  }
});
