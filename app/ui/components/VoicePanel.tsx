import {
  lastTranscription,
  responseError,
  responseText,
  statusPhase,
} from "../signals.ts";
import { voiceView } from "../voice.ts";
import { ResponseView } from "./Response.tsx";
import styles from "./VoicePanel.module.css";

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

export function Waiting() {
  return (
    <div class={styles.waiting} role="status" aria-label="聞いています">
      <span class={styles.block} />
      <span class={styles.block} />
      <span class={styles.block} />
    </div>
  );
}
