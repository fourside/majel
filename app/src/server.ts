import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "@hono/node-server/serve-static";
import { createNodeWebSocket } from "@hono/node-ws";
import { createApiRoutes } from "./routes/api.ts";
import { createHub } from "./routes/ws.ts";
import {
  createSensorFeed,
  freshLux,
  roomAt,
  sensorReport,
} from "./services/sensors.ts";
import { capabilitiesFor } from "./tools/executor.ts";
import {
  type Backlight,
  createDisplay,
  followSchedule,
} from "./services/display.ts";
import {
  chatOptionsFor,
  type LocalSessionRequest,
  type Provider,
  warmRequest,
} from "./services/llm.ts";
import { alarmTimer } from "./services/timer.ts";
import type { Config } from "./config.ts";
import type { Weather } from "./services/weather.ts";
import {
  hostOriginGuard,
  type PeerOf,
  podOnly,
  requireJsonBody,
} from "./security.ts";

export interface AppDeps {
  provider: Provider;
  backlight: Backlight;
  readSensors: () => Promise<string>;
  now: () => number;
  weather: Weather;
  peerOf: PeerOf;
  warmLlm: (request: LocalSessionRequest) => Promise<void>;
}

const SCHEDULE_INTERVAL_MS = 60_000;
const LUX_INTERVAL_MS = 30_000;
const REVALIDATE = /(\/|\.html|\.js|\.css)$/;

export function createApp(config: Config, deps: AppDeps) {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  const hub = createHub();
  const sensors = createSensorFeed({
    readText: deps.readSensors,
    pollIntervalMs: config.sensorPollIntervalMs,
    onReport: (data) => hub.broadcast({ type: "sensors", data }),
  });
  const display = createDisplay(deps.backlight);
  const timer = alarmTimer((data) => hub.broadcast({ type: "timer", data }));
  const capabilities = capabilitiesFor(config.assistantMode, {
    room: () => roomAt(sensors.current(), deps.now()),
    timer,
    weather: deps.weather,
  });

  app.use("*", logger());
  app.use("*", hostOriginGuard(config.allowedHosts));
  app.use("/api/*", requireJsonBody);
  app.use("/api/voice/*", podOnly(deps.peerOf));

  app.route(
    "/api",
    createApiRoutes({
      provider: deps.provider,
      chatOptions: chatOptionsFor(config),
      broadcast: hub.broadcast,
      capabilities,
      sensors: sensors.current,
      display,
      now: deps.now,
      spritesDir: config.spritesDir,
      weather: deps.weather,
    }),
  );

  app.get(
    "/ws",
    upgradeWebSocket(() =>
      hub.events(() => {
        const report = sensorReport(sensors.current());
        return [
          ...(report ? [{ type: "sensors", data: report } as const] : []),
          { type: "timer", data: timer.status() },
        ];
      }),
    ),
  );

  app.use("*", async (c, next) => {
    await next();
    if (["GET", "HEAD"].includes(c.req.method) && REVALIDATE.test(c.req.path)) {
      c.res.headers.set("Cache-Control", "no-cache");
    }
  });

  app.use(
    "/dist/*",
    serveStatic({
      root: "./dist",
      rewriteRequestPath: (p) => p.replace(/^\/dist/, ""),
    }),
  );
  app.use(
    "/sprites/*",
    serveStatic({
      root: config.spritesDir,
      rewriteRequestPath: (p) => p.replace(/^\/sprites/, ""),
    }),
  );
  app.use("/*", serveStatic({ root: "./static" }));

  const followNight = followSchedule(display, config.displaySchedule);
  const followLight = () => {
    const now = deps.now();
    const lux = freshLux(sensors.current(), now);
    return lux === null
      ? Promise.resolve()
      : display.dispatch({ kind: "lux", lux, at: now });
  };

  const inBackground = (label: string, work: () => Promise<void>) => () => {
    work().catch((e) => console.error(`[${label}] failed:`, e));
  };
  const pollSensors = inBackground("sensors", () => sensors.poll());
  const nightTick = inBackground("display", () =>
    followNight(new Date(deps.now())),
  );
  const lightTick = inBackground("auto-brightness", followLight);

  const start = (): (() => void) => {
    console.log(
      `Sensor service started (polling every ${config.sensorPollIntervalMs / 1000}s)`,
    );
    pollSensors();
    console.log("[display] Scheduler started");
    nightTick();
    console.log("[auto-brightness] Started");
    inBackground("llm warm-up", () =>
      deps.warmLlm(warmRequest(capabilities)),
    )();
    const timers = [
      setInterval(pollSensors, config.sensorPollIntervalMs),
      setInterval(nightTick, SCHEDULE_INTERVAL_MS),
      setInterval(lightTick, LUX_INTERVAL_MS),
    ];
    return () => timers.forEach(clearInterval);
  };

  return { app, injectWebSocket, start };
}
