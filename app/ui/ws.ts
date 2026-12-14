import { parseServerMessage } from "../src/messages.ts";
import { sensorData } from "./signals.ts";
import { timerView, timerViewFrom } from "./timer.ts";
import { onVoiceStatus } from "./voice.ts";

export function handleWsMessage(text: string): void {
  const message = parseServerMessage(text);
  if (!message) return;
  switch (message.type) {
    case "sensors":
      sensorData.value = message.data;
      break;
    case "timer":
      timerView.value = timerViewFrom(message.data, Date.now());
      break;
    case "status":
      onVoiceStatus(message.data);
      break;
  }
}
