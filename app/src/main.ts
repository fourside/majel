import { config } from "./config.ts";
import { serve } from "@hono/node-server";
import {
  app,
  display,
  injectWebSocket,
  SENSOR_POLL_INTERVAL_MS,
  sensors,
} from "./server.ts";
import { followSchedule } from "./services/display.ts";
import { freshLux } from "./services/sensors.ts";

if (config.llmProvider === "gemini" && !config.geminiApiKey) {
  console.warn("GEMINI_API_KEY is not set: voice requests will return 503");
}
console.log("Sensor service started (polling every 30s)");
void sensors.poll();
setInterval(sensors.poll, SENSOR_POLL_INTERVAL_MS);
console.log("[display] Scheduler started");
const scheduleTick = followSchedule(display, config.displaySchedule);
void scheduleTick(new Date());
setInterval(() => void scheduleTick(new Date()), 60_000);
console.log("[auto-brightness] Started");
setInterval(() => {
  const now = Date.now();
  const lux = freshLux(sensors.current(), now);
  if (lux !== null) void display.dispatch({ kind: "lux", lux, at: now });
}, 30_000);

console.log(`MAJEL server starting on port ${config.port}...`);

const server = serve({ fetch: app.fetch, port: config.port });
injectWebSocket(server);
