import { audioPlayback, type AudioPlaybackData } from "../signals.ts";
import styles from "./AudioControls.module.css";

export function AudioControls() {
  return <AudioControlsView audio={audioPlayback.value} />;
}

export function AudioControlsView(
  { audio }: { audio: AudioPlaybackData },
) {
  if (audio.state === "idle") return null;

  const isPlaying = audio.state === "playing";

  return (
    <div class={styles.container}>
      <span class={styles.label}>{audio.label}</span>
      <div class={styles.buttons}>
        {isPlaying
          ? (
            <button
              class={styles.btn}
              onClick={() => postAudio("pause")}
              type="button"
            >
              PAUSE
            </button>
          )
          : (
            <button
              class={styles.btn}
              onClick={() => postAudio("resume")}
              type="button"
            >
              PLAY
            </button>
          )}
        <button
          class={styles.btn}
          onClick={() => postAudio("stop")}
          type="button"
        >
          STOP
        </button>
      </div>
    </div>
  );
}

function postAudio(action: "pause" | "resume" | "stop"): void {
  fetch(`/api/audio/${action}`, { method: "POST" }).catch(console.error);
}
