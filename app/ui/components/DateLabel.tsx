import { useEffect, useState } from "preact/hooks";
import styles from "./DateLabel.module.css";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export function formatDate(d: Date): string {
  return `${d.getMonth() + 1}/${d.getDate()} ${WEEKDAYS[d.getDay()]}`;
}

export function DateLabel() {
  const [date, setDate] = useState(() => formatDate(new Date()));

  useEffect(() => {
    const timer = setInterval(() => setDate(formatDate(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);

  return <DateLabelView date={date} />;
}

export function DateLabelView({ date }: { date: string }) {
  return <div class={styles.date}>{date}</div>;
}
