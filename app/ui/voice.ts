import { signal } from "@preact/signals";
import type { Phase } from "./signals.ts";

/**
 * What the dashboard shows for the voice assistant.
 * - idle: normal dashboard (sensors on the right)
 * - waiting: woken and waiting for the reply (loader; the transcript stays hidden)
 * - answer: the reply is in (transcript + typed-out reply)
 */
export type VoiceView = "idle" | "waiting" | "answer";

export const voiceView = signal<VoiceView>("idle");

/** Time to read the reply after it has finished typing (ms) */
export const READ_HOLD_MS = 5000;
/** Per-character typing time of the reply (matches Response's typewriter) */
export const TYPE_MS_PER_CHAR = 30;
/** Woken but nothing was asked: close quickly */
export const EMPTY_HOLD_MS = 800;
/** The reply stays up until voice reports the conversation done (after it is read aloud);
 *  close anyway if that never comes (voice restarted, or a reply requested without voice) */
export const ANSWER_MAX_MS = 120_000;

let closeTimer: ReturnType<typeof setTimeout> | null = null;

function cancelClose(): void {
  if (closeTimer !== null) clearTimeout(closeTimer);
  closeTimer = null;
}

/** Apply a voice phase from the server (WebSocket "status" message). */
export function onVoicePhase(phase: Phase, response?: string): void {
  if (phase === "done") {
    const hold =
      voiceView.value === "answer"
        ? READ_HOLD_MS + (response?.length ?? 0) * TYPE_MS_PER_CHAR
        : EMPTY_HOLD_MS;
    cancelClose();
    closeTimer = setTimeout(() => {
      closeTimer = null;
      voiceView.value = "idle";
    }, hold);
    return;
  }
  cancelClose();
  voiceView.value = phase === "speaking" ? "answer" : "waiting";
  if (phase === "speaking") {
    closeTimer = setTimeout(() => {
      closeTimer = null;
      voiceView.value = "idle";
    }, ANSWER_MAX_MS);
  }
}

/** For tests */
export function _resetVoice(): void {
  cancelClose();
  voiceView.value = "idle";
}
