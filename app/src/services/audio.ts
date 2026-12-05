import { rm, writeFile } from "node:fs/promises";
import { isCommandNotFound, run } from "./run.ts";

/** WSL パスを Windows パス (\\wsl$\...) に変換 */
async function toWinPath(wslPath: string): Promise<string> {
  const abs = wslPath.startsWith("/") ? wslPath : `${process.cwd()}/${wslPath}`;
  const { stdout } = await run("wslpath", ["-w", abs]);
  return stdout.trim();
}

export interface RecordOptions {
  duration?: number;
  output?: string;
}

/** マイクから録音して WAV ファイルを生成 */
export async function record(options: RecordOptions = {}): Promise<string> {
  const { duration = 5, output = "recording.wav" } = options;

  const winOutput = await toWinPath(output);
  const scriptDir = new URL("../", import.meta.url).pathname;
  const winScript = await toWinPath(`${scriptDir}../scripts/record.ps1`);

  console.log(`Recording for ${duration} seconds...`);
  const { code, stdout, stderr } = await run("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    winScript,
    "-Seconds",
    String(duration),
    "-OutputPath",
    winOutput,
  ]);
  const out = stdout.trim();
  if (out) console.log(out);

  if (code !== 0) {
    throw new Error(`Recording failed: ${stderr}`);
  }

  console.log(`Saved: ${output}`);
  return output;
}

/** Windows 側で WAV ファイルを再生 (WSL 開発用) */
export async function playAudio(wavPath: string): Promise<void> {
  const winSrc = await toWinPath(wavPath);

  const { code, stderr } = await run("powershell.exe", [
    "-NoProfile",
    "-Command",
    [
        `Add-Type -AssemblyName PresentationCore`,
        `$tmp = Join-Path $env:TEMP 'majel_response.wav'`,
        `Copy-Item -LiteralPath '${
          winSrc.replace(/'/g, "''")
        }' -Destination $tmp -Force`,
        `$p = New-Object System.Windows.Media.MediaPlayer`,
        `$p.Open([Uri]::new($tmp))`,
        `Start-Sleep -Milliseconds 200`,
        `$p.Play()`,
        `while ($p.NaturalDuration.HasTimeSpan -eq $false) { Start-Sleep -Milliseconds 100 }`,
        `Start-Sleep -Milliseconds ([int]$p.NaturalDuration.TimeSpan.TotalMilliseconds + 200)`,
        `$p.Close()`,
        `Remove-Item $tmp -Force -ErrorAction SilentlyContinue`,
    ].join("; "),
  ]);
  if (code !== 0) {
    throw new Error(`Audio playback failed: ${stderr}`);
  }
}

/** ALSA でスピーカー再生 (RPi 用) */
async function playAlsa(wavPath: string): Promise<void> {
  const device = process.env.ALSA_PLAYBACK_DEVICE ?? "plughw:2,0";
  const { code, stderr } = await run("aplay", ["-D", device, wavPath]);
  if (code !== 0) {
    throw new Error(`aplay failed: ${stderr}`);
  }
}

/** TTS 結果のバイト列をスピーカーで再生（aplay があれば ALSA、なければスキップ） */
export function playResponse(audioBytes: Uint8Array): void {
  const tmpFile = "/tmp/majel/response.wav";
  // Fire-and-forget: don't block the HTTP response
  writeFile(tmpFile, audioBytes)
    .then(() => playAlsa(tmpFile))
    .then(() => console.log("Played response via ALSA"))
    .catch((e: Error) => {
      if (isCommandNotFound(e)) {
        console.log("ALSA playback not available, skipping speaker output");
      } else {
        console.error("ALSA playback error:", e.message);
      }
    })
    .finally(() => rm(tmpFile, { force: true }).catch(() => {}));
}
