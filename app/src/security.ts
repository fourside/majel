import type { MiddlewareHandler } from "hono";

/** 常に許可するホスト名（Pi 上のキオスクと Pod 内通信） */
const DEFAULT_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** "a,b , c" 形式の環境変数を、デフォルトと合わせたホスト名の集合にする */
export function parseAllowedHosts(value: string | undefined): Set<string> {
  const extra = (value ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
  return new Set([...DEFAULT_HOSTS, ...extra]);
}

/** Host ヘッダー ("host:port", "[::1]:3000") からホスト名を取り出す。不正なら null */
export function hostnameOf(hostHeader: string): string | null {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Origin ヘッダーが http(s) で、許可されたホスト名を指しているか */
export function isAllowedOrigin(origin: string, allowed: Set<string>): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return allowed.has(url.hostname.toLowerCase());
  } catch {
    // "null" などパースできない Origin は拒否
    return false;
  }
}

/**
 * Host / Origin 検証ミドルウェア。
 * - Host が許可リストにない → 403（DNS rebinding 対策）
 * - 状態を変えるリクエスト・WebSocket で、Origin が付いていて許可外 → 403
 *   （CSRF / Cross-Site WebSocket Hijacking 対策）
 *
 * Origin なしのリクエスト（curl, sensors コンテナの httpx 等）は通す。
 * これは認証の代替ではない。
 */
export function hostOriginGuard(allowed: Set<string>): MiddlewareHandler {
  return async (c, next) => {
    const host = c.req.header("Host");
    const hostname = host ? hostnameOf(host) : null;
    if (!hostname || !allowed.has(hostname)) {
      return c.text("Forbidden: host not allowed", 403);
    }

    const origin = c.req.header("Origin");
    const isWebSocket = c.req.header("Upgrade")?.toLowerCase() === "websocket";
    const isUnsafe = !SAFE_METHODS.has(c.req.method);
    if (
      origin !== undefined &&
      (isUnsafe || isWebSocket) &&
      !isAllowedOrigin(origin, allowed)
    ) {
      return c.text("Forbidden: origin not allowed", 403);
    }

    await next();
  };
}

/** ボディとして受け付ける Content-Type。どれもブラウザがプリフライトなしでは送れない形式 */
const BODY_TYPES = new Set(["application/json", "audio/wav"]);

/**
 * ボディ付きの状態変更リクエストに BODY_TYPES の Content-Type を要求する。
 * フォームや text/plain による CSRF（プリフライトなしで送れる形式）を防ぐ。
 * audio/wav は wakeword listener が /api/voice に録音を送るため。
 */
export const requirePreflightedBody: MiddlewareHandler = async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const hasBody =
      c.req.raw.body !== null && c.req.header("Content-Length") !== "0";
    if (hasBody) {
      const type = (c.req.header("Content-Type") ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (!BODY_TYPES.has(type)) {
        return c.text("Unsupported Media Type: use application/json", 415);
      }
    }
  }
  await next();
};
