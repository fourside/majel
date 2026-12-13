import { Hono } from "hono";
import { getWeather } from "../services/weather.ts";
import { getSensorData } from "../services/sensors.ts";
import { chat, clearHistory, configuredChatOptions } from "../services/llm.ts";
import { executorFor } from "../tools/executor.ts";
import {
  MemoryStore,
  memoryContext,
  parseMemoryInput,
} from "../services/memory.ts";
import * as audioPlayer from "../services/audio-player.ts";
import {
  getBrightness,
  isDisplayOn,
  setBrightness,
  setPower,
} from "../services/display.ts";
import { suppressAutoBrightness } from "../services/auto-brightness.ts";
import { listSprites } from "../services/sprites.ts";
import { config } from "../config.ts";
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

  // ダッシュボードの表示用（座標で指定）。アシスタントの経路は場所の名前から resolvePlace() で決める
  const weather = await getWeather({
    name: name ?? config.weatherLocationName,
    latitude: lat ?? config.weatherLat,
    longitude: lon ?? config.weatherLon,
  });
  return c.json(weather);
});

// ── 永続メモリの管理（登録・訂正・削除はここだけ。声からは書かない） ──

const memoryStore = config.memoryDb ? new MemoryStore(config.memoryDb) : null;

apiRoutes.get("/memory", (c) =>
  memoryStore
    ? c.json({ memories: memoryStore.list() })
    : c.json({ error: "memory is disabled" }, 503),
);

apiRoutes.post("/memory", async (c) => {
  if (!memoryStore) return c.json({ error: "memory is disabled" }, 503);
  const input = parseMemoryInput(await c.req.json().catch(() => null));
  if (!input.ok) return c.json({ error: input.error }, 400);
  return c.json(memoryStore.add(input.value), 201);
});

apiRoutes.put("/memory/:id", async (c) => {
  if (!memoryStore) return c.json({ error: "memory is disabled" }, 503);
  const id = Number(c.req.param("id"));
  const input = parseMemoryInput(await c.req.json().catch(() => null));
  if (!Number.isInteger(id) || !input.ok)
    return c.json({ error: input.ok ? "bad id" : input.error }, 400);
  const m = memoryStore.update(id, input.value);
  return m ? c.json(m) : c.json({ error: "not found" }, 404);
});

apiRoutes.delete("/memory/:id", (c) => {
  if (!memoryStore) return c.json({ error: "memory is disabled" }, 503);
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "bad id" }, 400);
  return memoryStore.remove(id)
    ? c.body(null, 204)
    : c.json({ error: "not found" }, 404);
});

/** スプライト画像の一覧（/sprites/<name> で取得できる） */
apiRoutes.get("/sprites", async (c) => {
  return c.json({ sprites: await listSprites() });
});

/** センサー現在値 + 照度履歴 */
apiRoutes.get("/sensors", (c) => {
  return c.json(getSensorData());
});

/** 音声アシスタントの状態（voice コンテナから）: ウェイクワード検出 / 会話終了。
 *  画面に反映し、画面が消えているか返す（消えていれば voice 側がビープで知らせる） */
apiRoutes.post("/voice/phase", async (c) => {
  const body = await c.req.json().catch(() => null);
  const phase: unknown = body?.phase;
  if (phase !== "listening" && phase !== "followup" && phase !== "done") {
    return c.json({ error: "phase must be listening, followup or done" }, 400);
  }
  broadcast("status", { phase });
  return c.json({ displayOn: isDisplayOn() });
});

/** 会話を終える一言（それだけの発話）。返事はするが、続きは聞かない */
const CONVERSATION_END =
  /^(?:(?:あ|うん|はい|ええ|じゃあ|じゃ)[、,\s]*)?(?:ありがとう(?:ございます|ございました)?(?:ね|よ)?|ありがと[うー]?|有難う|サンキュー|どうも(?:ありがとう)?|もういい(?:よ|や|です)?|もう大丈夫(?:です)?|大丈夫(?:です)?|結構です|いらない|おしまい|以上(?:です)?|終わり|おわり|ストップ|バイバイ|じゃあね|またね|おやすみ(?:なさい)?)[。、！!．.ー〜\s]*$/;

export function endsConversation(text: string): boolean {
  return CONVERSATION_END.test(text.trim());
}

/** 音声アシスタントへの依頼文の上限（文字数） */
const MAX_VOICE_TEXT = 500;

/** 音声アシスタント: voice コンテナが文字起こしした依頼文 → LLM の応答文
 *  音声の録音・文字起こし・読み上げは voice コンテナ（Pi 上）で行う */
apiRoutes.post("/voice", async (c) => {
  if (config.llmProvider === "gemini" && !config.geminiApiKey) {
    return c.json({ error: "GEMINI_API_KEY is not set" }, 503);
  }
  const body = await c.req.json().catch(() => null);
  const text: unknown = body?.text;
  if (
    typeof text !== "string" ||
    !text.trim() ||
    text.length > MAX_VOICE_TEXT
  ) {
    return c.json({ error: `text must be 1-${MAX_VOICE_TEXT} chars` }, 400);
  }

  try {
    broadcast("status", { phase: "thinking", transcription: text });
    const t0 = performance.now();
    // 実行部もモデルに見せる一覧と同じ能力の集合に限る（ASSISTANT_MODE）
    const opts = {
      ...configuredChatOptions(),
      ...(memoryStore && {
        recall: (u: string) => memoryContext(memoryStore.search(u)),
      }),
    };
    const response = await chat(
      text,
      executorFor(opts.tools ?? []),
      undefined,
      opts,
    );
    console.log(`[voice] chat: ${Math.round(performance.now() - t0)}ms`);
    broadcast("status", { phase: "speaking", response });
    // 音楽が鳴っている（声と聞き分けられない）か、会話を終える一言なら続きを聞かない
    const skipFollowup =
      audioPlayer.getPlaybackState() === "playing" || endsConversation(text);
    return c.json({ transcription: text, response, skipFollowup });
  } catch (e) {
    console.error("voice error:", e);
    broadcast("status", { phase: "done" });
    return c.json({ error: "LLM request failed" }, 502);
  }
  // 成功時の会話終了（done）は voice が読み上げと聞き返しを終えてから /voice/phase で送る。
  // ここで送ると、読み上げの途中で画面の返事が閉じる
});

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
