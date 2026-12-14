import { Hono } from "hono";
import { endsConversation } from "../services/social.ts";
import { getWeather } from "../services/weather.ts";
import type { Sensors } from "../services/sensors.ts";
import {
  chat,
  type ChatOptions,
  configuredProvider,
  type Provider,
} from "../services/llm.ts";
import { NEW_CONVERSATION, record } from "../services/conversation.ts";
import type { Capabilities } from "../tools/capabilities.ts";
import { MemoryStore, memoryAccess } from "../services/memory.ts";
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
import type { ServerMessage } from "../messages.ts";

const apiRoutes = new Hono();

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

apiRoutes.get("/sprites", async (c) => {
  return c.json({ sprites: await listSprites() });
});

apiRoutes.post("/voice/phase", async (c) => {
  const body = await c.req.json().catch(() => null);
  const phase: unknown = body?.phase;
  if (phase !== "listening" && phase !== "followup" && phase !== "done") {
    return c.json({ error: "phase must be listening, followup or done" }, 400);
  }
  broadcast({ type: "status", data: { phase } });
  return c.json({ displayOn: isDisplayOn() });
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

const MAX_VOICE_TEXT = 500;

export interface ApiDeps {
  provider: Provider;
  chatOptions: () => ChatOptions;
  broadcast: (message: ServerMessage) => void;
  capabilities: Capabilities;
  sensors: () => Sensors;
}

export function defaultProvider(): Provider {
  const store = config.memoryDb ? new MemoryStore(config.memoryDb) : null;
  return configuredProvider(
    memoryAccess(store, config.llmProvider, config.localLlmUrl),
  );
}

function sensorsJson({ reading, lightHistory }: Sensors) {
  return {
    temperature: reading?.temperature ?? null,
    humidity: reading?.humidity ?? null,
    pressure: reading?.pressure ?? null,
    light: reading?.light ?? null,
    timestamp: reading?.at ?? null,
    lightHistory: [...lightHistory],
  };
}

export function createApiRoutes(deps: ApiDeps): Hono {
  const routes = new Hono();
  let conversation = NEW_CONVERSATION;

  routes.get("/sensors", (c) => c.json(sensorsJson(deps.sensors())));

  routes.post("/voice", async (c) => {
    if (deps.provider.kind === "external" && !config.geminiApiKey) {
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
      deps.broadcast({
        type: "status",
        data: { phase: "thinking", transcription: text },
      });
      const t0 = performance.now();
      const turn = await chat(
        conversation,
        text,
        deps.capabilities,
        deps.provider,
        { ...deps.chatOptions(), abandoned },
      );
      console.log(`[voice] chat: ${Math.round(performance.now() - t0)}ms`);
      if (abandoned.aborted) return c.body(null, 204);
      conversation = record(conversation, turn.kept);
      const response = turn.reply;
      deps.broadcast({ type: "status", data: { phase: "speaking", response } });
      const skipFollowup =
        audioPlayer.getPlaybackState() === "playing" || endsConversation(text);
      return c.json({ transcription: text, response, skipFollowup });
    } catch (e) {
      console.error("voice error:", e);
      if (abandoned.aborted) return c.body(null, 204);
      deps.broadcast({ type: "status", data: { phase: "done" } });
      return c.json({ error: "LLM request failed" }, 502);
    }
  });

  routes.post("/clear", (c) => {
    conversation = NEW_CONVERSATION;
    return c.json({ status: "cleared" });
  });

  return routes.route("/", apiRoutes);
}
