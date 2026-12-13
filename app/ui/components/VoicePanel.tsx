import {
  lastTranscription,
  responseError,
  responseText,
  statusPhase,
} from "../signals.ts";
import { voiceView } from "../voice.ts";
import { ResponseView } from "./Response.tsx";
import styles from "./VoicePanel.module.css";

/** Right-hand panel while MAJEL is talking: a waiting loader, then the exchange. */
export function VoicePanel() {
  return voiceView.value === "waiting" ? (
    <Waiting />
  ) : (
    <ResponseView
      user={lastTranscription.value}
      text={responseText.value}
      error={responseError.value}
    >
      {statusPhase.value === "followup" && <FollowUp />}
    </ResponseView>
  );
}

/** The reply has been read aloud and MAJEL listens on: say so, so the next request needs no wake word. */
export function FollowUp() {
  return (
    <div class={styles.followup} role="status">
      <span class={styles.block} />
      <span class={styles.block} />
      <span class={styles.block} />
      <span class={styles.followupLabel}>つづけてどうぞ</span>
    </div>
  );
}

/** Three pixel blocks lit one after another: MAJEL heard the wake word and is working. */
export function Waiting() {
  return (
    <div class={styles.waiting} role="status" aria-label="聞いています">
      <span class={styles.block} />
      <span class={styles.block} />
      <span class={styles.block} />
    </div>
  );
}
