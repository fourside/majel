import { test } from "node:test";
import assert from "node:assert/strict";
import { createApiRoutes } from "./api.ts";
import { capabilitiesFor } from "../tools/executor.ts";
import { createDisplay } from "../services/display.ts";
import { alarmTimer } from "../services/timer.ts";
import { createWeather } from "../services/weather.ts";
import {
  type LlmSession,
  type LocalSessionRequest,
  type ModelReply,
  SILENT_LOG,
} from "../services/llm.ts";

function voiceRoutes(answer: (req: LocalSessionRequest) => Promise<string>) {
  const requests: LocalSessionRequest[] = [];
  const phases: string[] = [];
  const room = () => ({ reading: null, lightHistory: [] });
  const weather = createWeather({
    fetch: () => Promise.reject(new Error("offline")),
  });
  const routes = createApiRoutes({
    capabilities: capabilitiesFor("full", {
      room: () => ({ kind: "unread" }) as const,
      timer: alarmTimer(() => {}),
      weather,
    }),
    sensors: room,
    display: createDisplay({ write: async () => {}, read: async () => null }),
    now: Date.now,
    spritesDir: "/nonexistent",
    weather,
    provider: {
      kind: "local",
      start: (req): LlmSession => {
        requests.push(req);
        return {
          next: async (): Promise<ModelReply> => ({
            text: await answer(req),
            calls: [],
          }),
          addToolResults: () => {},
        };
      },
    },
    chatOptions: () => ({ log: SILENT_LOG }),
    broadcast: (message) =>
      void (message.type === "status" && phases.push(message.data.phase)),
  });
  const say = (text: string, signal?: AbortSignal) =>
    routes.request("/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      ...(signal && { signal }),
    });
  return { say, requests, phases };
}

const historyOf = (req: LocalSessionRequest) =>
  req.history.map((e) => [e.utterance, e.reply]);

test("api > a voice request the asker stopped waiting for is not remembered and broadcasts neither speaking nor done", async () => {
  const asker = new AbortController();
  const { say, requests, phases } = voiceRoutes(async (req) => {
    if (req.utterance === "やめた質問です") asker.abort();
    return `${req.utterance}への返事です。`;
  });

  const abandoned = await say("やめた質問です", asker.signal);
  await say("次の質問です");

  assert.equal(abandoned.status, 204);
  assert.deepEqual(phases, ["thinking", "thinking", "speaking"]);
  assert.deepEqual(historyOf(requests.at(-1)!), []);
});

test("api > a voice request whose model call fails after the asker stopped waiting broadcasts no done and is not remembered", async () => {
  const asker = new AbortController();
  const { say, requests, phases } = voiceRoutes(async (req) => {
    if (req.utterance === "やめた質問です") {
      asker.abort();
      throw new Error("model went away");
    }
    return `${req.utterance}への返事です。`;
  });

  const abandoned = await say("やめた質問です", asker.signal);
  await say("次の質問です");

  assert.equal(abandoned.status, 204);
  assert.deepEqual(phases, ["thinking", "thinking", "speaking"]);
  assert.deepEqual(historyOf(requests.at(-1)!), []);
});

test("api > overlapping voice requests both end up in the conversation, each reply next to its own request", async () => {
  let releaseSlow = () => {};
  const slowAnswer = new Promise<void>((r) => (releaseSlow = r));
  const { say, requests } = voiceRoutes(async (req) => {
    if (req.utterance === "ゆっくりの質問です") await slowAnswer;
    return `${req.utterance}への返事です。`;
  });

  const slow = say("ゆっくりの質問です");
  await say("すぐの質問です");
  releaseSlow();
  await slow;
  await say("最後の質問です");

  assert.deepEqual(historyOf(requests.at(-1)!), [
    ["すぐの質問です", "すぐの質問ですへの返事です。"],
    ["ゆっくりの質問です", "ゆっくりの質問ですへの返事です。"],
  ]);
});
