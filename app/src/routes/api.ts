import { Hono } from "hono";
import { endsConversation } from "../services/social.ts";
import { getWeather } from "../services/weather.ts";
import { getSensorData } from "../services/sensors.ts";
import { chat, configuredChatOptions } from "../services/llm.ts";
import { NEW_CONVERSATION, record } from "../services/conversation.ts";
import { capabilitiesFor } from "../tools/executor.ts";
import { MemoryStore, memoryOptions } from "../services/memory.ts";
import * as audioPlayer from "../services/audio-player.ts";
import {
  getBrightness,
  isDisplayOn,
  setBrightness,
  setPower,
} from "../services/display.ts";
import { suppressAutoBrightness } from "../services/auto-brightness.ts";
import { listSprites } from "../services/sprites.ts";
import { config } from "../config.ts";
import { broadcast } from "./ws.ts";

export const apiRoutes = new Hono();

apiRoutes.get("/health", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

const MAX_LOCATION_NAME = 50;

function parseCoordinate(
  value: string | undefined,
  limit: number,
): number | undefined | null {
  if (value === undefined || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < -limit || n > limit) return null;
  return n;
}

apiRoutes.get("/weather", async (c) => {
  const lat = parseCoordinate(c.req.query("lat"), 90);
  const lon = parseCoordinate(c.req.query("lon"), 180);
  const name = c.req.query("name");
  if (lat === null || lon === null) {
    return c.json({ error: "lat must be -90..90 and lon -180..180" }, 400);
  }
  if (name !== undefined && name.length > MAX_LOCATION_NAME) {
    return c.json({ error: "name is too long" }, 400);
  }

  const weather = await getWeather({
    name: name ?? config.weatherLocationName,
    latitude: lat ?? config.weatherLat,
    longitude: lon ?? config.weatherLon,
  });
  return c.json(weather);
});

const memoryStore = config.memoryDb ? new MemoryStore(config.memoryDb) : null;
let conversation = NEW_CONVERSATION;

apiRoutes.get("/sprites", async (c) => {
  return c.json({ sprites: await listSprites() });
});

apiRoutes.get("/sensors", (c) => {
  return c.json(getSensorData());
});

apiRoutes.post("/voice/phase", async (c) => {
  const body = await c.req.json().catch(() => null);
  const phase: unknown = body?.phase;
  if (phase !== "listening" && phase !== "followup" && phase !== "done") {
    return c.json({ error: "phase must be listening, followup or done" }, 400);
  }
  broadcast("status", { phase });
  return c.json({ displayOn: isDisplayOn() });
});

const MAX_VOICE_TEXT = 500;

apiRoutes.post("/voice", async (c) => {
  if (config.llmProvider === "gemini" && !config.geminiApiKey) {
    return c.json({ error: "GEMINI_API_KEY is not set" }, 503);
  }
  const body = await c.req.json().catch(() => null);
  const text: unknown = body?.text;
  if (
    typeof text !== "string" ||
    !text.trim() ||
    text.length > MAX_VOICE_TEXT
  ) {
    return c.json({ error: `text must be 1-${MAX_VOICE_TEXT} chars` }, 400);
  }

  const abandoned = c.req.raw.signal;
  try {
    broadcast("status", { phase: "thinking", transcription: text });
    const t0 = performance.now();
    const opts = {
      ...configuredChatOptions(),
      ...memoryOptions(memoryStore, config.llmProvider, config.localLlmUrl),
      abandoned,
    };
    const turn = await chat(
      conversation,
      text,
      capabilitiesFor(config.assistantMode),
      undefined,
      opts,
    );
    console.log(`[voice] chat: ${Math.round(performance.now() - t0)}ms`);
    if (abandoned.aborted) return c.body(null, 204);
    conversation = record(conversation, turn.kept);
    const response = turn.reply;
    broadcast("status", { phase: "speaking", response });
    const skipFollowup =
      audioPlayer.getPlaybackState() === "playing" || endsConversation(text);
    return c.json({ transcription: text, response, skipFollowup });
  } catch (e) {
    console.error("voice error:", e);
    if (abandoned.aborted) return c.body(null, 204);
    broadcast("status", { phase: "done" });
    return c.json({ error: "LLM request failed" }, 502);
  }
  // 成功時の会話終了（done）は voice が読み上げと聞き返しを終えてから /voice/phase で送る。
  // ここで送ると、読み上げの途中で画面の返事が閉じる
});

apiRoutes.post("/display/brightness", async (c) => {
  const body = await c.req.json();
  const value = body.value;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 100
  ) {
    return c.json({ error: "value must be a number between 0-100" }, 400);
  }
  suppressAutoBrightness();
  await setBrightness(value);
  return c.json({ ok: true, brightness: value });
});

apiRoutes.post("/display/power", async (c) => {
  const body = await c.req.json();
  const on = body.on as boolean;
  if (typeof on !== "boolean") {
    return c.json({ error: "on must be a boolean" }, 400);
  }
  await setPower(on);
  return c.json({ ok: true, power: on });
});

apiRoutes.get("/display/status", async (c) => {
  const brightness = await getBrightness();
  return c.json({ brightness });
});

apiRoutes.post("/audio/stop", async (c) => {
  await audioPlayer.stop();
  return c.json({ ok: true });
});

apiRoutes.get("/audio/status", (c) => {
  return c.json({
    state: audioPlayer.getPlaybackState(),
    label: audioPlayer.getPlaybackLabel(),
  });
});

apiRoutes.post("/audio/duck", async (c) => {
  await audioPlayer.duck();
  return c.json({ ok: true });
});

apiRoutes.post("/audio/unduck", async (c) => {
  await audioPlayer.unduck();
  return c.json({ ok: true });
});

apiRoutes.post("/clear", (c) => {
  conversation = NEW_CONVERSATION;
  return c.json({ status: "cleared" });
});
