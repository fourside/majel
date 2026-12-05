import type { WSContext, WSEvents } from "hono/ws";

/** 接続中の WebSocket クライアント */
const clients = new Set<WSContext>();

/** WebSocket の readyState: OPEN */
const OPEN = 1;

/** 全クライアントにメッセージを送信 */
export function broadcast(type: string, data: unknown): void {
  if (clients.size === 0) return;
  const message = JSON.stringify({
    type,
    data,
    timestamp: new Date().toISOString(),
  });
  for (const ws of clients) {
    if (ws.readyState === OPEN) {
      ws.send(message);
    }
  }
}

/** /ws のイベントハンドラ（upgradeWebSocket に渡す） */
export function wsEvents(): WSEvents {
  return {
    onOpen(_event, ws) {
      clients.add(ws);
      console.log(`WebSocket connected (${clients.size} clients)`);
      broadcast("connected", { message: "MAJEL WebSocket connected" });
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
