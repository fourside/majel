import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";

const DEFAULT_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function parseAllowedHosts(value: string | undefined): Set<string> {
  const extra = (value ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
  return new Set([...DEFAULT_HOSTS, ...extra]);
}

export function hostnameOf(hostHeader: string): string | null {
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedOrigin(
  origin: string,
  allowed: ReadonlySet<string>,
): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return allowed.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function hostOriginGuard(
  allowed: ReadonlySet<string>,
): MiddlewareHandler {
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

export const requireJsonBody: MiddlewareHandler = async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const hasBody =
      c.req.raw.body !== null && c.req.header("Content-Length") !== "0";
    if (hasBody) {
      const type = (c.req.header("Content-Type") ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (type !== "application/json") {
        return c.text("Unsupported Media Type: use application/json", 415);
      }
    }
  }
  await next();
};

export type PeerOf = (c: Context) => string | undefined;

export const nodePeer: PeerOf = (c) => getConnInfo(c).remote.address;

const LOOPBACK = /^(?:127\.|::1$|::ffff:127\.)/;

export function podOnly(peerOf: PeerOf): MiddlewareHandler {
  return async (c, next) => {
    const peer = peerOf(c);
    if (peer === undefined || !LOOPBACK.test(peer))
      return c.text("Forbidden: only from inside the Pod", 403);
    await next();
  };
}
