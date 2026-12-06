import { useEffect, useState } from "preact/hooks";
import { currentSprite } from "../signals.ts";
import { formatDate } from "./DateLabel.tsx";
import { SpriteView } from "./Sprite.tsx";
import styles from "./HourlyAnnounce.module.css";

const DISPLAY_DURATION = 15_000;

export function HourlyAnnounce() {
  const { visible, date, time } = useHourlyAnnounce();

  return (
    <div class={`${styles.overlay} ${visible ? styles.visible : ""}`}>
      <div class={styles.date}>{date}</div>
      <div class={styles.time}>{time}</div>
      <div class={styles.sprite}>
        <SpriteView
          key={currentSprite.value ?? "none"}
          src={currentSprite.value}
        />
      </div>
    </div>
  );
}

function formatTime(d: Date): string {
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

interface HourlyAnnounceState {
  visible: boolean;
  date: string;
  time: string;
}

function useHourlyAnnounce(): HourlyAnnounceState {
  const [visible, setVisible] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    let lastTriggeredHour = -1;

    function check() {
      const now = new Date();
      if (now.getMinutes() === 0 && now.getHours() !== lastTriggeredHour) {
        lastTriggeredHour = now.getHours();
        setDate(formatDate(now));
        setTime(formatTime(now));
        setVisible(true);
        if (hideTimer !== null) clearTimeout(hideTimer);
        hideTimer = setTimeout(() => setVisible(false), DISPLAY_DURATION);
      }
    }

    check();
    const interval = setInterval(check, 1000);
    return () => {
      clearInterval(interval);
      if (hideTimer !== null) clearTimeout(hideTimer);
    };
  }, []);

  return { visible, date, time };
}
