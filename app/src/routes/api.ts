import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getWeather } from "../services/weather.ts";
import { getSensorData } from "../services/sensors.ts";
import { chat, clearHistory } from "../services/llm.ts";
import { transcribe } from "../services/stt.ts";
import { synthesize } from "../services/tts.ts";
import * as audioPlayer from "../services/audio-player.ts";
import { getBrightness, setBrightness, setPower } from "../services/display.ts";
import { suppressAutoBrightness } from "../services/auto-brightness.ts";
import { removeKanji } from "../services/kana.ts";
import { listSprites } from "../services/sprites.ts";
import { isWav } from "../services/wav.ts";
import { broadcast } from "./ws.ts";

export const apiRoutes = new Hono();

/** ヘルスチェック */
apiRoutes.get("/health", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

const MAX_LOCATION_NAME = 50;

/** 緯度・経度のクエリ値を検証。未指定は undefined、不正なら null */
function parseCoordinate(
  value: string | undefined,
  limit: number,
): number | undefined | null {
  if (value === undefined || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < -limit || n > limit) return null;
  return n;
}

/** 天気取得 */
apiRoutes.get("/weather", async (c) => {
  const lat = parseCoordinate(c.req.query("lat"), 90);
  const lon = parseCoordinate(c.req.query("lon"), 180);
  const name = c.req.query("name");
  if (lat === null || lon === null) {
    return c.json({ error: "lat must be -90..90 and lon -180..180" }, 400);
  }
  if (name !== undefined && name.length > MAX_LOCATION_NAME) {
    return c.json({ error: "name is too long" }, 400);
  }

  const weather = await getWeather(lat, lon, name);
  return c.json(weather);
});

/** スプライト画像の一覧（/sprites/<name> で取得できる） */
apiRoutes.get("/sprites", async (c) => {
  return c.json({ sprites: await listSprites() });
});

/** センサー現在値 + 照度履歴 */
apiRoutes.get("/sensors", (c) => {
  return c.json(getSensorData());
});

/** 音声リクエストの上限（16 kHz mono 16-bit で約 30 秒） */
const MAX_VOICE_BYTES = 1_000_000;

/** 音声で質問 → 音声応答の完全パイプライン
 *  wakeword listener が録音した WAV を本文（Content-Type: audio/wav）で受け取る */
apiRoutes.post(
  "/voice",
  bodyLimit({
    maxSize: MAX_VOICE_BYTES,
    onError: (c) => c.json({ error: "audio too large" }, 413),
  }),
  async (c) => {
    if (!c.req.header("content-type")?.startsWith("audio/wav")) {
      return c.json({ error: "Content-Type must be audio/wav" }, 415);
    }
    const wav = new Uint8Array(await c.req.arrayBuffer());
    if (!isWav(wav)) {
      return c.json({ error: "body is not a WAV file" }, 400);
    }

    const pipelineStart = performance.now();
    try {
      // 1. 文字起こし → 漢字除去
      broadcast("status", { phase: "transcribing" });
      let t0 = performance.now();
      let text = await transcribe(wav);
      if (!text) {
        return c.json({ error: "No speech detected", transcription: "" }, 400);
      }
      text = removeKanji(text);
      const transcribeMs = Math.round(performance.now() - t0);

      // 2. LLM 応答
      broadcast("status", { phase: "thinking", transcription: text });
      t0 = performance.now();
      const response = await chat(text);
      const chatMs = Math.round(performance.now() - t0);

      // 3. 音声合成
      broadcast("status", { phase: "speaking", response });
      t0 = performance.now();
      const audioBytes = await synthesize(response);
      const synthesizeMs = Math.round(performance.now() - t0);

      const totalMs = Math.round(performance.now() - pipelineStart);
      console.log(
        `[voice] transcribe: ${transcribeMs}ms, chat: ${chatMs}ms, synthesize: ${synthesizeMs}ms, total: ${totalMs}ms`,
      );

      const audioBase64 = Buffer.from(audioBytes).toString("base64");
      const skipFollowup = audioPlayer.getPlaybackState() === "playing";
      return c.json({
        transcription: text,
        response,
        audio: audioBase64,
        skipFollowup,
      });
    } catch (e) {
      console.error("voice error:", e);
      return c.json({ error: "すみません、接続に問題があるようです。" }, 500);
    } finally {
      broadcast("status", { phase: "done" });
    }
  },
);

/** ディスプレイ明るさ設定 */
apiRoutes.post("/display/brightness", async (c) => {
  const body = await c.req.json();
  const value = body.value;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 100
  ) {
    return c.json({ error: "value must be a number between 0-100" }, 400);
  }
  suppressAutoBrightness();
  await setBrightness(value);
  return c.json({ ok: true, brightness: value });
});

/** ディスプレイ電源制御 */
apiRoutes.post("/display/power", async (c) => {
  const body = await c.req.json();
  const on = body.on as boolean;
  if (typeof on !== "boolean") {
    return c.json({ error: "on must be a boolean" }, 400);
  }
  await setPower(on);
  return c.json({ ok: true, power: on });
});

/** ディスプレイ状態取得 */
apiRoutes.get("/display/status", async (c) => {
  const brightness = await getBrightness();
  return c.json({ brightness });
});

/** オーディオ再生停止（UIからのフォールバック用） */
apiRoutes.post("/audio/stop", async (c) => {
  await audioPlayer.stop();
  return c.json({ ok: true });
});

/** オーディオ再生状態取得 */
apiRoutes.get("/audio/status", (c) => {
  return c.json({
    state: audioPlayer.getPlaybackState(),
    label: audioPlayer.getPlaybackLabel(),
  });
});

/** オーディオ音量ダッキング（wakeword検出時用） */
apiRoutes.post("/audio/duck", async (c) => {
  await audioPlayer.duck();
  return c.json({ ok: true });
});

/** オーディオ音量ダッキング解除 */
apiRoutes.post("/audio/unduck", async (c) => {
  await audioPlayer.unduck();
  return c.json({ ok: true });
});

/** 会話履歴クリア */
apiRoutes.post("/clear", (c) => {
  clearHistory();
  return c.json({ status: "cleared" });
});
