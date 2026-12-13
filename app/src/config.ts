/** 環境変数 LLM_PROVIDER。打ち間違いで黙ってクラウドに送らないよう、不明な値では起動しない */
export function parseProvider(value: string | undefined): "gemini" | "local" {
  if (value === undefined || value === "" || value === "gemini")
    return "gemini";
  if (value === "local") return "local";
  throw new Error(`LLM_PROVIDER must be "gemini" or "local", got "${value}"`);
}

/**
 * 環境変数 ASSISTANT_MODE。アシスタントの能力の集合（capability-policy.md）。
 * full: 一覧のすべて（既定）。read-only: 読み取りだけ（時刻・室内環境・天気）。不明な値では起動しない
 */
export function parseAssistantMode(
  value: string | undefined,
): "full" | "read-only" {
  if (value === undefined || value === "" || value === "full") return "full";
  if (value === "read-only") return "read-only";
  throw new Error(
    `ASSISTANT_MODE must be "full" or "read-only", got "${value}"`,
  );
}

export const config = {
  /** Gemini API キー（音声アシスタントの応答）。未設定なら /api/voice は 503 */
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",

  /** サーバーポート */
  port: parseInt(process.env.PORT ?? "3000"),

  /** アシスタントの能力の集合。read-only では操作のツールをモデルにも実行部にも渡さない */
  assistantMode: parseAssistantMode(process.env.ASSISTANT_MODE),
  /** 永続メモリの SQLite ファイル。空なら無効（既定）。登録・訂正・削除は memory-cli.ts だけ */
  memoryDb: process.env.MEMORY_DB ?? "",
  /** LLM の接続先。local は llama-server（OpenAI 互換 API）。local のとき外部 LLM には送らない */
  llmProvider: parseProvider(process.env.LLM_PROVIDER),
  /** 意図の判定（intent.ts）を LLM の前に行う。評価が済むまで既定はオフ */
  llmRouter: process.env.LLM_ROUTER === "on",
  /** LLM が提案した操作を、発話に根拠があるときだけ実行する。評価が済むまで既定はオフ */
  llmGate: process.env.LLM_GATE === "on",
  /**
   * 決定的な高速パス（hassil）の照合器を起動するコマンド（空白区切り）。空ならオフ（既定）。
   * 例: "python3 -I /opt/majel/fastpath/parse.py --serve"。照合器は機器も認証情報も扱わない
   */
  fastPathCommand: (process.env.FASTPATH_CMD ?? "").split(" ").filter(Boolean),
  /** local のときの llama-server の URL（同一 Pod 内の 127.0.0.1 を想定） */
  localLlmUrl: process.env.LOCAL_LLM_URL ?? "http://127.0.0.1:8081",

  /** LLM モデル。先頭が混雑（503/429）していたら次を使う */
  llmModels: ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"],
  llmGenerationConfig: { thinkingConfig: { thinkingLevel: "low" } },

  /** 追加で許可するホスト名（カンマ区切り。localhost は常に許可） */
  allowedHosts: process.env.ALLOWED_HOSTS ?? "",

  /** 天気 API デフォルト位置（川崎） */
  weatherLat: 35.5308,
  weatherLon: 139.703,
  weatherLocationName: "川崎",

  /** ディスプレイスケジュール（輝度は auto-brightness が制御） */
  displaySchedule: {
    offTime: "01:00",
    onTime: "06:00",
  },
} as const;
