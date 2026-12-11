import { lastTranscription, responseError, responseText } from "../signals.ts";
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
    />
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
