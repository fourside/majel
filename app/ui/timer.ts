import { signal } from "@preact/signals";
import type { TimerStatus } from "../src/messages.ts";

export type TimerView =
  | { kind: "idle" }
  | { kind: "running"; endsAt: number }
  | { kind: "ringing" };

export const timerView = signal<TimerView>({ kind: "idle" });

export function timerViewFrom(status: TimerStatus, now: number): TimerView {
  return status.kind === "running"
    ? { kind: "running", endsAt: now + status.remainingMs }
    : status;
}

export interface TimerFace {
  text: string;
  ringing: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function timerFace(view: TimerView, now: number): TimerFace | null {
  if (view.kind === "idle") return null;
  if (view.kind === "ringing") return { text: "00:00", ringing: true };
  const total = Math.max(0, Math.ceil((view.endsAt - now) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return {
    text: h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`,
    ringing: false,
  };
}
