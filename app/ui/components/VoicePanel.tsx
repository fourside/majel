import { Fragment } from "preact";
import type { Voice } from "../voice.ts";
import { Asked, Reply, Thread } from "./Response.tsx";
import styles from "./VoicePanel.module.css";

export function VoicePanel({
  voice: { log, tail },
}: {
  voice: Extract<Voice, { view: "talk" }>;
}) {
  if (log.length === 0 && tail.kind !== "thinking") return <Waiting />;
  return (
    <Thread>
      {log.map((e, i) => (
        <Fragment key={i}>
          <Asked text={e.asked} />
          <Reply text={e.reply} />
        </Fragment>
      ))}
      {tail.kind === "thinking" && (
        <>
          <Asked text={tail.asked} />
          <Thinking />
        </>
      )}
      {tail.kind === "listening" && <FollowUp />}
    </Thread>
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

export function Thinking() {
  return (
    <div class={styles.followup} role="status" aria-label="考えています">
      <span class={styles.block} />
      <span class={styles.block} />
      <span class={styles.block} />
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
