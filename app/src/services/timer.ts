import * as audioPlayer from "./audio-player.ts";
import { broadcast } from "../routes/ws.ts";

const ALARM_FILE = new URL("../../static/alarm.mp3", import.meta.url).pathname;

export type TimerStatus =
  | { kind: "idle" }
  | { kind: "running"; remainingMs: number }
  | { kind: "ringing" };

type TimerState =
  | { kind: "idle" }
  | {
      kind: "running";
      endsAt: number;
      alarm: ReturnType<typeof setTimeout>;
    }
  | { kind: "ringing"; giveUp: ReturnType<typeof setTimeout> };

export const RING_MAX_MS = 90_000;

export interface TimerDeps {
  notify: (status: TimerStatus) => void;
  ring: () => Promise<void>;
  silence: () => Promise<void>;
  now?: () => number;
}

export interface Timer {
  set(durationSec: number, label: string): { replaced: boolean };
  cancel(): { ok: true } | { ok: false; reason: string };
  status(): TimerStatus;
}

export function createTimer({
  notify,
  ring,
  silence,
  now = Date.now,
}: TimerDeps): Timer {
  let state: TimerState = { kind: "idle" };

  const status = (): TimerStatus =>
    state.kind === "running"
      ? { kind: "running", remainingMs: Math.max(0, state.endsAt - now()) }
      : { kind: state.kind };

  const enter = (next: TimerState) => {
    if (state.kind === "running") clearTimeout(state.alarm);
    if (state.kind === "ringing") clearTimeout(state.giveUp);
    state = next;
    notify(status());
  };

  const quiet = () => {
    void silence().catch((e) =>
      console.error("[timer] Failed to stop alarm:", e),
    );
  };

  const fire = async (label: string) => {
    console.log(`[timer] Alarm! (${label})`);
    const ringing: TimerState = {
      kind: "ringing",
      giveUp: setTimeout(() => {
        if (state !== ringing) return;
        quiet();
        enter({ kind: "idle" });
      }, RING_MAX_MS),
    };
    enter(ringing);
    try {
      await ring();
    } catch (e) {
      console.error("[timer] Failed to play alarm:", e);
    }
    if (state === ringing) enter({ kind: "idle" });
  };

  return {
    set(durationSec, label) {
      const replaced = state.kind === "running";
      if (state.kind === "ringing") quiet();
      const alarm = setTimeout(() => void fire(label), durationSec * 1000);
      enter({
        kind: "running",
        endsAt: now() + durationSec * 1000,
        alarm,
      });
      console.log(`[timer] Set: ${label} (${durationSec}s)`);
      return { replaced };
    },
    cancel() {
      if (state.kind === "idle") {
        return { ok: false, reason: "セットされているタイマーはありません。" };
      }
      if (state.kind === "ringing") quiet();
      console.log("[timer] Cancelled");
      enter({ kind: "idle" });
      return { ok: true };
    },
    status,
  };
}

const timer = createTimer({
  notify: (status) => broadcast("timer", status),
  ring: async () => {
    const { finished } = await audioPlayer.play(ALARM_FILE, "タイマー");
    await finished;
  },
  silence: () => audioPlayer.stop(),
});

export const setTimer = timer.set;
export const cancelTimer = timer.cancel;
export const getTimerStatus = timer.status;
