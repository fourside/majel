import OpenAI from "openai";
import { config } from "../config.ts";

const client = new OpenAI();

/** WAV 音声を OpenAI Whisper API でテキストに変換 */
export async function transcribe(
  wav: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const file = new File([wav], "recording.wav", { type: "audio/wav" });

  console.log("Transcribing...");
  const start = performance.now();

  const result = await client.audio.transcriptions.create({
    model: "whisper-1",
    file,
    language: config.sttLanguage,
  });

  const elapsed = Math.round(performance.now() - start);
  console.log(`Transcribed (${elapsed}ms): ${result.text}`);
  return result.text;
}
