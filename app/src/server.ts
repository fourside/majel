import { Hono } from "@hono/hono";
import { logger } from "@hono/hono/logger";
import { serveStatic } from "@hono/hono/deno";
import { apiRoutes } from "./routes/api.ts";
import { wsRoute } from "./routes/ws.ts";
import { config } from "./config.ts";
import {
  hostOriginGuard,
  parseAllowedHosts,
  requireJsonBody,
} from "./security.ts";
export const app = new Hono();

// ミドルウェア
app.use("*", logger());
app.use("*", hostOriginGuard(parseAllowedHosts(config.allowedHosts)));
app.use("/api/*", requireJsonBody);

// API ルート
app.route("/api", apiRoutes);

// WebSocket
app.route("/ws", wsRoute);

// 静的ファイル配信
app.use(
  "/dist/*",
  serveStatic({
    root: "./dist",
    rewriteRequestPath: (p) => p.replace(/^\/dist/, ""),
  }),
);
app.use("/*", serveStatic({ root: "./static" }));
