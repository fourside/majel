import { signal } from "@preact/signals";
import type { Phase } from "./signals.ts";

/**
 * What the dashboard shows for the voice assistant.
 * - idle: normal dashboard (sensors on the right)
 * - waiting: woken and waiting for the reply (loader; the transcript stays hidden)
 * - answer: the reply is in (transcript + typed-out reply); it stays while it is read
 *   aloud and while MAJEL listens for a follow-up (phase "followup")
 */
export type VoiceView = "idle" | "waiting" | "answer";

export const voiceView = signal<VoiceView>("idle");

/** After voice reports the conversation done (the reply was read aloud and nobody spoke
 *  in the follow-up window): a short beat, then back to the dashboard */
export const DONE_HOLD_MS = 3000;
/** Woken but nothing was asked: close quickly */
export const EMPTY_HOLD_MS = 800;
/**
 * Each phase restarts this; close anyway if the next never comes (voice restarted mid-read,
 * a lost "done", or a reply requested without voice). Longer than one read-aloud plus the
 * follow-up window
 */
export const PHASE_MAX_MS = 45_000;

let closeTimer: ReturnType<typeof setTimeout> | null = null;
/** Between the wake word (or a request) and voice's "done" */
let open = false;

function closeAfter(ms: number): void {
  if (closeTimer !== null) clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    closeTimer = null;
    open = false;
    voiceView.value = "idle";
  }, ms);
}

/** Apply a voice phase from the server (WebSocket "status" message). */
export function onVoicePhase(phase: Phase): void {
  if (phase === "done") {
    open = false;
    if (voiceView.value !== "idle")
      closeAfter(voiceView.value === "answer" ? DONE_HOLD_MS : EMPTY_HOLD_MS);
    return;
  }
  // A reply that arrives after voice already gave up on it (and said "done") stays closed
  if (phase === "speaking" && !open) return;
  open = true;
  // "followup": the reply has been read aloud and MAJEL listens on; keep the reply up
  const answering =
    phase === "speaking" ||
    (phase === "followup" && voiceView.value === "answer");
  voiceView.value = answering ? "answer" : "waiting";
  closeAfter(PHASE_MAX_MS);
}

/** For tests */
export function _resetVoice(): void {
  if (closeTimer !== null) clearTimeout(closeTimer);
  closeTimer = null;
  open = false;
  voiceView.value = "idle";
}
