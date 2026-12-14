import { readFile } from "node:fs/promises";
import { serve } from "@hono/node-server";
import { parseConfig } from "./config.ts";
import { createApp } from "./server.ts";
import { providerFor } from "./services/llm.ts";
import { sysfsBacklight } from "./services/display.ts";
import { createWeather } from "./services/weather.ts";
import { nodePeer } from "./security.ts";
import { warmLocalSession } from "./services/local-llm.ts";
import type { LocalSessionRequest } from "./services/llm.ts";

const warmFor = (url: string) => (request: LocalSessionRequest) =>
  warmLocalSession(request, url);

const config = parseConfig(process.env);
const { app, injectWebSocket, start } = createApp(config, {
  provider: providerFor(config.llm),
  backlight: sysfsBacklight(),
  readSensors: () => readFile(config.sensorsFile, "utf8"),
  now: Date.now,
  weather: createWeather(),
  peerOf: nodePeer,
  warmLlm:
    config.llm.provider === "local"
      ? warmFor(config.llm.url)
      : () => Promise.resolve(),
});
start();

console.log(`MAJEL server starting on port ${config.port}...`);

const server = serve({ fetch: app.fetch, port: config.port });
injectWebSocket(server);
