import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "@hono/node-server/serve-static";
import { createNodeWebSocket } from "@hono/node-ws";
import { apiRoutes } from "./routes/api.ts";
import { wsEvents } from "./routes/ws.ts";
import { config } from "./config.ts";
import { SPRITES_DIR } from "./services/sprites.ts";
import {
  hostOriginGuard,
  parseAllowedHosts,
  requirePreflightedBody,
} from "./security.ts";
export const app = new Hono();

/** main.ts で serve() 後に呼び、HTTP サーバーへ WebSocket を接続する */
export const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({
  app,
});

// ミドルウェア
app.use("*", logger());
app.use("*", hostOriginGuard(parseAllowedHosts(config.allowedHosts)));
app.use("/api/*", requirePreflightedBody);

// API ルート
app.route("/api", apiRoutes);

// WebSocket
app.get(
  "/ws",
  upgradeWebSocket(() => wsEvents()),
);

// 静的ファイル配信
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
