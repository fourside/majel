import { config } from "./config.ts";
import { serve } from "@hono/node-server";
import {
  app,
  injectWebSocket,
  SENSOR_POLL_INTERVAL_MS,
  sensors,
} from "./server.ts";
import { startScheduler } from "./services/display.ts";
import { startAutoBrightness } from "./services/auto-brightness.ts";

if (config.llmProvider === "gemini" && !config.geminiApiKey) {
  console.warn("GEMINI_API_KEY is not set: voice requests will return 503");
}
console.log("Sensor service started (polling every 30s)");
void sensors.poll();
setInterval(sensors.poll, SENSOR_POLL_INTERVAL_MS);
startScheduler();
startAutoBrightness(sensors.current);

console.log(`MAJEL server starting on port ${config.port}...`);

const server = serve({ fetch: app.fetch, port: config.port });
injectWebSocket(server);
