import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "@hono/node-server/serve-static";
import { createNodeWebSocket } from "@hono/node-ws";
import { createApiRoutes, defaultProvider } from "./routes/api.ts";
import { readFile } from "node:fs/promises";
import { broadcast, wsEvents } from "./routes/ws.ts";
import { createSensorFeed, sensorReport } from "./services/sensors.ts";
import { capabilitiesFor } from "./tools/executor.ts";
import { createDisplay, sysfsBacklight } from "./services/display.ts";
import { configuredChatOptions } from "./services/llm.ts";
import { getTimerStatus } from "./services/timer.ts";
import { config } from "./config.ts";
import { SPRITES_DIR } from "./services/sprites.ts";
import {
  hostOriginGuard,
  parseAllowedHosts,
  requireJsonBody,
} from "./security.ts";
export const SENSOR_POLL_INTERVAL_MS = Number(
  process.env.SENSOR_POLL_INTERVAL ?? 30_000,
);
const SENSORS_FILE =
  process.env.SENSORS_FILE ?? "/tmp/majel/majel_sensors.json";

export const sensors = createSensorFeed({
  readText: () => readFile(SENSORS_FILE, "utf8"),
  pollIntervalMs: SENSOR_POLL_INTERVAL_MS,
  onReport: (data) => broadcast({ type: "sensors", data }),
});

export const display = createDisplay(sysfsBacklight());

export const app = new Hono();

export const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({
  app,
});

app.use("*", logger());
app.use("*", hostOriginGuard(parseAllowedHosts(config.allowedHosts)));
app.use("/api/*", requireJsonBody);

app.route(
  "/api",
  createApiRoutes({
    provider: defaultProvider(),
    chatOptions: configuredChatOptions,
    broadcast,
    capabilities: capabilitiesFor(config.assistantMode, {
      sensors: sensors.current,
    }),
    sensors: sensors.current,
    display,
    now: Date.now,
  }),
);

app.get(
  "/ws",
  upgradeWebSocket(() =>
    wsEvents(() => {
      const report = sensorReport(sensors.current());
      return [
        ...(report ? [{ type: "sensors", data: report } as const] : []),
        { type: "timer", data: getTimerStatus() },
      ];
    }),
  ),
);

const REVALIDATE = /(\/|\.html|\.js|\.css)$/;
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
    root: SPRITES_DIR,
    rewriteRequestPath: (p) => p.replace(/^\/sprites/, ""),
  }),
);
app.use("/*", serveStatic({ root: "./static" }));
