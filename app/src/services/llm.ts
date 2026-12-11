import { config } from "../config.ts";
import { type Content, generateContent, partsOf, textOf } from "./gemini.ts";
import { executeTool, toolDefinitions } from "../tools/definitions.ts";

export const SYSTEM_PROMPT = `あなたはMAJEL（メイジェル）という名前の音声アシスタントです。
Mostly Adequate Japanese Environment Listener の略です。

応答のルール:
- 音声読み上げを前提に、簡潔で自然な日本語で応答する
- マークダウン記法、箇条書き、記号は使わない
- 1応答は3文以内を目安にする。最初の1文は特に短く（15文字程度）する（読み上げを早く始めるため）
- 数値やデータは読み上げやすい形で伝える
- 天気や時刻を聞かれたらツールを使って正確な情報を返す
- 「止めて」「ストップ」と言われたらstop_audioツールで音の再生を止める。画面を消すときはset_displayを使う
- タイマーをセットしてと言われたらset_timerツールを使う。時間はユーザーの言い方のまま（例: 1時間半）durationに入れる
- タイマーをキャンセルしてと言われたらcancel_timerツールを使う
- あいさつ、お礼、雑談にはツールを使わずに答える
- できない依頼（ツールにない操作）は、ツールを使わずにできないと伝える
- 天気は場所を言われなければ location_name などを指定せずに get_weather を呼ぶ（自宅の天気になる）`;

const tools = [
  {
    functionDeclarations: toolDefinitions.map((t) => ({
      name: t.name,
      description: t.description,
      parametersJsonSchema: t.parameters,
    })),
  },
];

/** ユーザー発話と最終応答だけを残す（ツール呼び出しの途中経過は残さない） */
const conversationHistory: Content[] = [];
const MAX_HISTORY = 20;
const MAX_TOOL_ROUNDS = 5;

/** 履歴が max を超えたら古い分を削除（in-place） */
function trimHistory<T>(history: T[], max: number): void {
  if (history.length > max) {
    history.splice(0, history.length - max);
  }
}

/** function calling 対応のチャット。ツール呼び出しがあれば自動で処理する。 */
export async function chat(
  userMessage: string,
  runTool: typeof executeTool = executeTool,
): Promise<string> {
  conversationHistory.push({ role: "user", parts: [{ text: userMessage }] });
  trimHistory(conversationHistory, MAX_HISTORY);
  // 先頭は user でなければならない
  while (conversationHistory[0]?.role === "model") conversationHistory.shift();

  const contents: Content[] = [...conversationHistory];

  console.log("Thinking...");
  const start = performance.now();

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await generateContent(config.llmModels, {
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents,
      tools,
      generationConfig: {
        maxOutputTokens: 1024,
        ...config.llmGenerationConfig,
      },
    });
    const parts = partsOf(response);
    const calls = parts.filter((p) => p.functionCall);

    // ツール呼び出しがなければ最終応答
    if (calls.length === 0) {
      const assistantText = textOf(parts);
      conversationHistory.push({
        role: "model",
        parts: [{ text: assistantText }],
      });

      const elapsed = Math.round(performance.now() - start);
      console.log(`Response (${elapsed}ms): ${assistantText}`);
      return assistantText;
    }

    // モデルの応答は thoughtSignature ごとそのまま返す
    contents.push({ role: "model", parts });

    const results = await Promise.all(
      calls.map(async ({ functionCall }) => {
        const { id, name, args = {} } = functionCall!;
        console.log(`Tool call: ${name}(${JSON.stringify(args)})`);
        const result = await runTool(name, args);
        console.log(`Tool result: ${result}`);
        return {
          functionResponse: { id, name, response: JSON.parse(result) },
        };
      }),
    );
    contents.push({ role: "user", parts: results });
  }

  // MAX_TOOL_ROUNDS に達した場合のフォールバック
  const fallback =
    "すみません、処理が複雑すぎるようです。もう少し簡単に聞いていただけますか？";
  conversationHistory.push({ role: "model", parts: [{ text: fallback }] });
  return fallback;
}

/** 会話履歴をクリア */
export function clearHistory(): void {
  conversationHistory.length = 0;
}

// テスト用にexport
export {
  conversationHistory as _conversationHistory,
  trimHistory as _trimHistory,
};
