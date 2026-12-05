import { type ChildProcess, spawn } from "node:child_process";
import { createConnection } from "node:net";

export type PlaybackState = "idle" | "playing" | "paused";

const IPC_PATH = "/tmp/majel/mpv-ipc";
const AUDIO_DEVICE = "alsa/softvol";
const DEFAULT_VOLUME = 80;
const DUCK_VOLUME = 20;

let mpvProcess: ChildProcess | null = null;
/** mpv プロセス終了時に resolve される */
let mpvExited: Promise<void> | null = null;
let currentState: PlaybackState = "idle";
let currentLabel = "";

async function sendCommand(command: unknown[]): Promise<void> {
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
      // Read response to avoid broken pipe
      conn.once("data", () => {
        conn.end();
        resolve();
      });
    });
  } catch (e) {
    console.error("[audio-player] IPC command failed:", e);
  }
}

export function getPlaybackState(): PlaybackState {
  return currentState;
}

export function getPlaybackLabel(): string {
  return currentLabel;
}

export async function play(filePath: string, label: string): Promise<void> {
  if (mpvProcess) {
    await stop();
  }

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
  mpvProcess = proc;
  mpvExited = new Promise((resolve) => {
    // "error"（起動失敗）でも "close" は発火する
    proc.once("close", () => resolve());
  });
  proc.once("error", (e) => console.error("[audio-player] mpv failed:", e));
  currentState = "playing";
  currentLabel = label;
  console.log(`[audio-player] Playing: ${label} (${filePath})`);

  mpvExited.then(() => {
    if (mpvProcess !== proc) return; // 次の再生が始まっている
    mpvProcess = null;
    mpvExited = null;
    currentState = "idle";
    currentLabel = "";
    console.log("[audio-player] Playback ended");
  });
}

export async function pause(): Promise<void> {
  if (currentState !== "playing") return;
  await sendCommand(["set_property", "pause", true]);
  currentState = "paused";
}

export async function resume(): Promise<void> {
  if (currentState !== "paused") return;
  await sendCommand(["set_property", "pause", false]);
  currentState = "playing";
}

export async function stop(): Promise<void> {
  if (!mpvProcess) return;
  await sendCommand(["quit"]);
  const timeout = setTimeout(() => {
    try {
      mpvProcess?.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }, 2000);
  await mpvExited;
  clearTimeout(timeout);
  mpvProcess = null;
  mpvExited = null;
  currentState = "idle";
  currentLabel = "";
}

export async function duck(): Promise<void> {
  if (currentState !== "playing") return;
  await sendCommand(["set_property", "volume", DUCK_VOLUME]);
}

export async function unduck(): Promise<void> {
  if (currentState !== "playing") return;
  await sendCommand(["set_property", "volume", DEFAULT_VOLUME]);
}
