import { Hono } from "hono";
import { logger } from "hono/logger";
import { serveStatic } from "@hono/node-server/serve-static";
import { createNodeWebSocket } from "@hono/node-ws";
import { apiRoutes } from "./routes/api.ts";
import { wsEvents } from "./routes/ws.ts";
import { getSensorData } from "./services/sensors.ts";
import { config } from "./config.ts";
import { SPRITES_DIR } from "./services/sprites.ts";
import {
  hostOriginGuard,
  parseAllowedHosts,
  requireJsonBody,
} from "./security.ts";
export const app = new Hono();

/** main.ts で serve() 後に呼び、HTTP サーバーへ WebSocket を接続する */
export const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({
  app,
});

// ミドルウェア
app.use("*", logger());
app.use("*", hostOriginGuard(parseAllowedHosts(config.allowedHosts)));
app.use("/api/*", requireJsonBody);

// API ルート
app.route("/api", apiRoutes);

// WebSocket
app.get(
  "/ws",
  upgradeWebSocket(() =>
    wsEvents(() => {
      const sensors = getSensorData();
      return sensors.timestamp ? [["sensors", sensors]] : [];
    }),
  ),
);

// HTML / JS / CSS は毎回再検証させる（変更がなければ 304）。
// キャッシュの寿命をブラウザ任せにすると、デプロイ後のリロードで新しい index.html と
// 古い main.js が組み合わさり、キオスクが真っ白になった（root 要素の変更時など）。
const REVALIDATE = /(\/|\.html|\.js|\.css)$/;
app.use("*", async (c, next) => {
  await next();
  if (["GET", "HEAD"].includes(c.req.method) && REVALIDATE.test(c.req.path)) {
    c.res.headers.set("Cache-Control", "no-cache");
  }
});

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
