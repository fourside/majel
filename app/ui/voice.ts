import { type Signal, signal } from "@preact/signals";
import type { VoiceStatus } from "../src/messages.ts";

export interface Exchange {
  asked: string;
  reply: string;
}

export type Tail =
  | { kind: "listening" }
  | { kind: "thinking"; asked: string }
  | { kind: "quiet" };

export type Voice =
  | { view: "idle" }
  | { view: "talk"; log: readonly Exchange[]; tail: Tail };

export interface Step {
  state: Voice;
  closeAfterMs: number | null;
}

export const IDLE: Voice = { view: "idle" };

export const DONE_HOLD_MS = 3000;
export const EMPTY_HOLD_MS = 800;
export const PHASE_MAX_MS = 75_000;

const open = (log: readonly Exchange[], tail: Tail): Step => ({
  state: { view: "talk", log, tail },
  closeAfterMs: PHASE_MAX_MS,
});
const unchanged = (state: Voice): Step => ({ state, closeAfterMs: null });
const logOf = (state: Voice) => (state.view === "talk" ? state.log : []);

export function reduce(state: Voice, status: VoiceStatus): Step {
  switch (status.phase) {
    case "listening":
      return open([], { kind: "listening" });
    case "thinking":
      return open(logOf(state), {
        kind: "thinking",
        asked: status.transcription,
      });
    case "speaking":
      return state.view === "talk" && state.tail.kind === "thinking"
        ? open(
            [...state.log, { asked: state.tail.asked, reply: status.response }],
            { kind: "quiet" },
          )
        : unchanged(state);
    case "followup":
      return open(logOf(state), { kind: "listening" });
    case "done":
      return state.view === "idle"
        ? unchanged(state)
        : {
            state: { ...state, tail: { kind: "quiet" } },
            closeAfterMs: state.log.length > 0 ? DONE_HOLD_MS : EMPTY_HOLD_MS,
          };
  }
}

export function voiceDriver(
  voice: Signal<Voice>,
): (status: VoiceStatus) => void {
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  return (status) => {
    const { state, closeAfterMs } = reduce(voice.value, status);
    voice.value = state;
    if (closeAfterMs === null) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => (voice.value = IDLE), closeAfterMs);
  };
}

export const voice = signal<Voice>(IDLE);
export const onVoiceStatus = voiceDriver(voice);
