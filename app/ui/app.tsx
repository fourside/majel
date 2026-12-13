import { useEffect, useRef } from "preact/hooks";
import { handleWsClose, handleWsMessage, handleWsOpen } from "./ws.ts";
import { Clock } from "./components/Clock.tsx";
import { Weather } from "./components/Weather.tsx";
import { Sensors } from "./components/Sensors.tsx";
import { DateLabel } from "./components/DateLabel.tsx";
import { Sprite } from "./components/Sprite.tsx";
import { HourlyAnnounce } from "./components/HourlyAnnounce.tsx";
import { VoicePanel } from "./components/VoicePanel.tsx";
import { voiceView } from "./voice.ts";
import { Countdown } from "./components/Timer.tsx";
import { timerView } from "./timer.ts";

const WS_RETRY_MAX = 60000;

export function App() {
  const connectedOnce = useRef(false);
  const retryDelay = useRef(1000);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    function connect() {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${protocol}//${location.host}/ws`);

      ws.onopen = () => {
        if (connectedOnce.current) {
          location.reload();
          return;
        }
        connectedOnce.current = true;
        retryDelay.current = 1000;
        handleWsOpen();
      };

      ws.onmessage = (event) => {
        handleWsMessage(JSON.parse(event.data));
      };

      ws.onclose = () => {
        handleWsClose();
        if (!disposed) {
          retryTimer = setTimeout(connect, retryDelay.current);
          retryDelay.current = Math.min(retryDelay.current * 2, WS_RETRY_MAX);
        }
      };

      ws.onerror = () => ws?.close();
    }

    connect();

    return () => {
      disposed = true;
      if (retryTimer != null) clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  const timerActive = timerView.value.kind !== "idle";

  return (
    <div class={voiceView.value === "idle" ? "dashboard" : "dashboard voice"}>
      <div class="left">
        <div class="top-line">
          <DateLabel />
          {timerActive && <Clock compact />}
        </div>
        {timerActive ? <Countdown /> : <Clock />}
        <Sprite />
      </div>
      <div class="right">
        <Weather />
        {voiceView.value === "idle" ? <Sensors /> : <VoicePanel />}
      </div>
      <HourlyAnnounce />
    </div>
  );
}
