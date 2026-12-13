import type { WSContext, WSEvents } from "hono/ws";

/** 接続中の WebSocket クライアント */
const clients = new Set<WSContext>();

const READY_STATE_OPEN = 1;

export function broadcast(type: string, data: unknown): void {
  if (clients.size === 0) return;
  const text = message(type, data);
  for (const ws of clients) {
    if (ws.readyState === READY_STATE_OPEN) {
      ws.send(text);
    }
  }
}

function message(type: string, data: unknown): string {
  return JSON.stringify({ type, data, timestamp: new Date().toISOString() });
}

export type Snapshot = () => [string, unknown][];

export function wsEvents(snapshot: Snapshot = () => []): WSEvents {
  return {
    onOpen(_event, ws) {
      clients.add(ws);
      console.log(`WebSocket connected (${clients.size} clients)`);
      broadcast("connected", { message: "MAJEL WebSocket connected" });
      for (const [type, data] of snapshot()) ws.send(message(type, data));
    },
    onMessage(event) {
      console.log("WebSocket message:", event.data);
    },
    onClose(_event, ws) {
      clients.delete(ws);
      console.log(`WebSocket disconnected (${clients.size} clients)`);
    },
    onError(event, ws) {
      console.error("WebSocket error:", event);
      clients.delete(ws);
    },
  };
}
