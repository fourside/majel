import type { WSContext, WSEvents } from "hono/ws";
import type { ServerMessage } from "../messages.ts";

const clients = new Set<WSContext>();

const READY_STATE_OPEN = 1;

export function broadcast(message: ServerMessage): void {
  if (clients.size === 0) return;
  const text = JSON.stringify(message);
  for (const ws of clients) {
    if (ws.readyState === READY_STATE_OPEN) {
      ws.send(text);
    }
  }
}

export type Snapshot = () => ServerMessage[];

export function wsEvents(snapshot: Snapshot = () => []): WSEvents {
  return {
    onOpen(_event, ws) {
      clients.add(ws);
      console.log(`WebSocket connected (${clients.size} clients)`);
      for (const message of snapshot()) ws.send(JSON.stringify(message));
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
