import type { WSContext, WSEvents } from "hono/ws";

/** 接続中の WebSocket クライアント */
const clients = new Set<WSContext>();

/** WebSocket の readyState: OPEN */
const OPEN = 1;

/** 全クライアントにメッセージを送信 */
export function broadcast(type: string, data: unknown): void {
  if (clients.size === 0) return;
  const text = message(type, data);
  for (const ws of clients) {
    if (ws.readyState === OPEN) {
      ws.send(text);
    }
  }
}

function message(type: string, data: unknown): string {
  return JSON.stringify({ type, data, timestamp: new Date().toISOString() });
}

/** 接続直後に送る現在の状態（[type, data]）。なければ空配列 */
export type Snapshot = () => [string, unknown][];

/** /ws のイベントハンドラ（upgradeWebSocket に渡す）。
 *  接続したクライアントにだけ snapshot を送る（次の定期送信まで画面が空にならないように） */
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
