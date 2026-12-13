import { useEffect, useState } from "preact/hooks";
import { type TimerFace, timerFace, timerView } from "../timer.ts";
import clockStyles from "./Clock.module.css";
import styles from "./Timer.module.css";

const TICK_MS = 250;

export function Countdown() {
  const [now, setNow] = useState(() => Date.now());
  const view = timerView.value;

  useEffect(() => {
    setNow(Date.now());
    if (view.kind !== "running") return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [view]);

  const face = timerFace(view, now);
  return face ? <CountdownView face={face} /> : null;
}

export function CountdownView({ face }: { face: TimerFace }) {
  return (
    <div
      class={[
        clockStyles.clock,
        face.text.length > 5 ? styles.long : "",
        face.ringing ? styles.ringing : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="timer"
      aria-label={
        face.ringing ? "タイマーが鳴っています" : `タイマー 残り ${face.text}`
      }
    >
      {[...face.text].map((ch, i) => (
        <span key={i} class={ch === ":" ? clockStyles.sep : clockStyles.digit}>
          {ch}
        </span>
      ))}
    </div>
  );
}
