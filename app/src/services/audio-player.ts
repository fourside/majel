import { spawn } from "node:child_process";
import { createConnection } from "node:net";

export type PlaybackState = "idle" | "playing" | "paused";

const IPC_PATH = "/tmp/majel/mpv-ipc";
const AUDIO_DEVICE = "alsa/softvol";
const DEFAULT_VOLUME = 80;
const DUCK_VOLUME = 20;

export interface Mpv {
  finished: Promise<void>;
  kill(): void;
}

export interface AudioDeps {
  start: (filePath: string) => Mpv;
  send: (command: unknown[]) => Promise<boolean>;
  killAfterMs?: number;
}

type Player =
  | { kind: "idle" }
  | { kind: "playing" | "paused"; mpv: Mpv; label: string };

export function createAudioPlayer({
  start,
  send,
  killAfterMs = 2000,
}: AudioDeps) {
  let player: Player = { kind: "idle" };
  let queue: Promise<unknown> = Promise.resolve();

  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };

  const quit = async () => {
    const current = player;
    if (current.kind === "idle") return;
    await send(["quit"]);
    const kill = setTimeout(() => current.mpv.kill(), killAfterMs);
    await current.mpv.finished;
    clearTimeout(kill);
  };

  const switchTo = (
    from: "playing" | "paused",
    to: "playing" | "paused",
    command: unknown[],
  ) =>
    exclusive(async () => {
      const current = player;
      if (current.kind !== from) return;
      if ((await send(command)) && player === current) {
        player = { ...current, kind: to };
      }
    });

  const setVolume = (volume: number) =>
    exclusive(async () => {
      if (player.kind === "playing") {
        await send(["set_property", "volume", volume]);
      }
    });

  return {
    state: (): PlaybackState => player.kind,
    label: (): string => (player.kind === "idle" ? "" : player.label),
    play: (filePath: string, label: string) =>
      exclusive(async () => {
        await quit();
        const mpv = start(filePath);
        player = { kind: "playing", mpv, label };
        console.log(`[audio-player] Playing: ${label} (${filePath})`);
        void mpv.finished.then(() => {
          if (player.kind === "idle" || player.mpv !== mpv) return;
          player = { kind: "idle" };
          console.log("[audio-player] Playback ended");
        });
        return { finished: mpv.finished };
      }),
    stop: () => exclusive(quit),
    pause: () => switchTo("playing", "paused", ["set_property", "pause", true]),
    resume: () =>
      switchTo("paused", "playing", ["set_property", "pause", false]),
    duck: () => setVolume(DUCK_VOLUME),
    unduck: () => setVolume(DEFAULT_VOLUME),
  };
}

function startMpv(filePath: string): Mpv {
  const proc = spawn(
    "mpv",
    [
      `--input-ipc-server=${IPC_PATH}`,
      `--volume=${DEFAULT_VOLUME}`,
      `--audio-device=${AUDIO_DEVICE}`,
      "--no-video",
      "--really-quiet",
      filePath,
    ],
    { stdio: "ignore" },
  );
  proc.once("error", (e) => console.error("[audio-player] mpv failed:", e));
  return {
    finished: new Promise((resolve) => proc.once("close", () => resolve())),
    kill: () => proc.kill("SIGTERM"),
  };
}

async function sendCommand(command: unknown[]): Promise<boolean> {
  try {
    const msg = JSON.stringify({ command }) + "\n";
    await new Promise<void>((resolve, reject) => {
      const conn = createConnection({ path: IPC_PATH });
      conn.setTimeout(2000, () => {
        conn.destroy();
        reject(new Error("mpv IPC timeout"));
      });
      conn.once("error", reject);
      conn.once("connect", () => conn.write(msg));
      conn.once("data", () => {
        conn.end();
        resolve();
      });
    });
    return true;
  } catch (e) {
    console.error("[audio-player] IPC command failed:", e);
    return false;
  }
}

const audioPlayer = createAudioPlayer({ start: startMpv, send: sendCommand });

export const getPlaybackState = audioPlayer.state;
export const getPlaybackLabel = audioPlayer.label;
export const play = audioPlayer.play;
export const stop = audioPlayer.stop;
export const pause = audioPlayer.pause;
export const resume = audioPlayer.resume;
export const duck = audioPlayer.duck;
export const unduck = audioPlayer.unduck;
