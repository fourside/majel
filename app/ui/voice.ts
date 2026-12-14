import { type Signal, signal } from "@preact/signals";
import type { VoiceStatus } from "../src/messages.ts";

export type Voice =
  | { view: "idle" }
  | { view: "waiting"; asked: string | null }
  | { view: "answer"; transcript: string; reply: string; listening: boolean };

export interface Step {
  state: Voice;
  closeAfterMs: number | null;
}

export const IDLE: Voice = { view: "idle" };

export const DONE_HOLD_MS = 3000;
export const EMPTY_HOLD_MS = 800;
export const PHASE_MAX_MS = 75_000;

const open = (state: Voice): Step => ({ state, closeAfterMs: PHASE_MAX_MS });
const unchanged = (state: Voice): Step => ({ state, closeAfterMs: null });

export function reduce(state: Voice, status: VoiceStatus): Step {
  switch (status.phase) {
    case "listening":
      return open({ view: "waiting", asked: null });
    case "thinking":
      return open({ view: "waiting", asked: status.transcription });
    case "speaking":
      return state.view === "waiting" && state.asked !== null
        ? open({
            view: "answer",
            transcript: state.asked,
            reply: status.response,
            listening: false,
          })
        : unchanged(state);
    case "followup":
      return open(
        state.view === "answer"
          ? { ...state, listening: true }
          : { view: "waiting", asked: null },
      );
    case "done":
      switch (state.view) {
        case "idle":
          return unchanged(state);
        case "waiting":
          return {
            state: { view: "waiting", asked: null },
            closeAfterMs: EMPTY_HOLD_MS,
          };
        case "answer":
          return {
            state: { ...state, listening: false },
            closeAfterMs: DONE_HOLD_MS,
          };
      }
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
