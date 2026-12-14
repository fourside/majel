import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "@hono/node-server/serve-static";
import { createNodeWebSocket } from "@hono/node-ws";
import { createApiRoutes } from "./routes/api.ts";
import { wsEvents } from "./routes/ws.ts";
import { getSensorData } from "./services/sensors.ts";
import { getTimerStatus } from "./services/timer.ts";
import { config } from "./config.ts";
import { SPRITES_DIR } from "./services/sprites.ts";
import {
  hostOriginGuard,
  parseAllowedHosts,
  requireJsonBody,
} from "./security.ts";
export const app = new Hono();

export const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({
  app,
});

app.use("*", logger());
app.use("*", hostOriginGuard(parseAllowedHosts(config.allowedHosts)));
app.use("/api/*", requireJsonBody);

app.route("/api", createApiRoutes());

app.get(
  "/ws",
  upgradeWebSocket(() =>
    wsEvents(() => {
      const sensors = getSensorData();
      return [
        ...(sensors.timestamp
          ? ([["sensors", sensors]] as [string, unknown][])
          : []),
        ["timer", getTimerStatus()],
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
