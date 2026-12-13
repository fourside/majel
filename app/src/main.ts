import { config } from "./config.ts";
import { serve } from "@hono/node-server";
import { app, injectWebSocket } from "./server.ts";
import { startSensorService } from "./services/sensors.ts";
import { startScheduler } from "./services/display.ts";
import { startAutoBrightness } from "./services/auto-brightness.ts";

if (config.llmProvider === "gemini" && !config.geminiApiKey) {
  console.warn("GEMINI_API_KEY is not set: voice requests will return 503");
}
startSensorService();
startScheduler();
startAutoBrightness();

console.log(`MAJEL server starting on port ${config.port}...`);

const server = serve({ fetch: app.fetch, port: config.port });
injectWebSocket(server);
