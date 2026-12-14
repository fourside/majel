import type { Voice } from "../voice.ts";
import { ResponseView } from "./Response.tsx";
import styles from "./VoicePanel.module.css";

export function VoicePanel({
  voice,
}: {
  voice: Exclude<Voice, { view: "idle" }>;
}) {
  return voice.view === "waiting" ? (
    <Waiting />
  ) : (
    <ResponseView user={voice.transcript} text={voice.reply}>
      {voice.listening && <FollowUp />}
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
