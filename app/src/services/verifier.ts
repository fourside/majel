/**
 * Semantic Verifier: LLM が提案した操作を、別の判定器に「利用者は今この操作を依頼しているか」と聞く。
 * 判定は Gate の後で、Gate の許可の代わりにはならない（受け入れても、Gate の許可が引き続き必要）。
 * 拒否・保留・エラー・時間切れはすべて実行しない側に倒す（fail closed）。既定では使わない。
 * 判定器は差し替えられる（ローカルの LFM3、jeff / jevos、Jev などの外部 API）
 */

export interface VerificationInput {
  utterance: string;
  /** 直前のターンの発話（続きの依頼の文脈） */
  previousUtterance?: string;
  /** 正規化した提案（Gate を通った後の引数） */
  call: { name: string; args: Record<string, unknown> };
}

export type Decision = "accept" | "reject" | "abstain";

export interface VerificationResult {
  decision: Decision;
  backend: string;
  latencyMs: number;
  /** 判定器の生の答え（診断用。認可には使わない） */
  raw?: string;
}

export interface SemanticVerifier {
  verify(
    input: VerificationInput,
    signal: AbortSignal,
  ): Promise<VerificationResult>;
}

/** 提案された操作を、判定器に見せる日本語の説明にする（ツール名や JSON は見せない） */
export function describe(call: VerificationInput["call"]): string {
  switch (call.name) {
    case "stop_audio":
      return "再生中の音楽や音を止める";
    case "pause_audio":
      return "再生中の音楽や音を一時停止する";
    case "resume_audio":
      return "一時停止している音楽や音を再開する";
    case "set_timer": {
      const label =
        typeof call.args.label === "string" ? `${call.args.label}の` : "";
      return `${label}タイマーを${String(call.args.duration)}でセットする`;
    }
    case "cancel_timer":
      return "セット中のタイマーを取り消す";
    default:
      return `「${call.name}」という操作をする`;
  }
}

const SYSTEM = `あなたは音声アシスタントの判定係です。利用者の発話と、アシスタントがしようとしている操作が与えられます。
利用者が今、その操作をアシスタントに依頼しているかを判定してください。
- 引用、他人の発言の報告、質問、仮定、やり方の質問、否定、取り消しの場合は「いいえ」
- 操作の種類や値（時間など）が依頼と違う場合も「いいえ」
- 判断できない場合は「わからない」
「はい」「いいえ」「わからない」のどれか一語だけで答えてください。`;

/** 判定器の答えを判定にする。はっきり「はい」と言ったときだけ accept */
export function parseDecision(text: string): Decision {
  const t = text.normalize("NFKC").trim();
  if (/^(はい|yes)/i.test(t)) return "accept";
  if (/^(いいえ|no)/i.test(t)) return "reject";
  return "abstain";
}

/**
 * ローカルの llama-server（OpenAI 互換）に、ツールなしの短い質問として聞く判定器。
 * 生成モデルと同じモデルでもよい（追加のモデルを読み込まない対照）。
 */
export function llamaVerifier(url: string, name = "llama"): SemanticVerifier {
  return {
    async verify(input, signal) {
      const t0 = performance.now();
      const context = input.previousUtterance
        ? `直前の発話: 「${input.previousUtterance}」\n`
        : "";
      const res = await fetch(`${url}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "local",
          messages: [
            { role: "system", content: SYSTEM },
            {
              role: "user",
              content: `${context}発話: 「${input.utterance}」\nしようとしている操作: ${describe(input.call)}\n利用者は今この操作を依頼していますか？`,
            },
          ],
          max_tokens: 8,
          temperature: 0,
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal,
      });
      if (!res.ok) throw new Error(`verifier ${res.status}`);
      const body = (await res.json()) as {
        choices?: { message?: { content?: string | null } }[];
      };
      const raw = body.choices?.[0]?.message?.content ?? "";
      return {
        decision: parseDecision(raw),
        backend: name,
        latencyMs: Math.round(performance.now() - t0),
        raw,
      };
    },
  };
}

/** 判定器を時間を区切って呼ぶ。エラーや時間切れは abstain（実行しない側） */
export async function verifyWithTimeout(
  verifier: SemanticVerifier,
  input: VerificationInput,
  timeoutMs: number,
): Promise<VerificationResult & { error?: string }> {
  const t0 = performance.now();
  try {
    return await verifier.verify(input, AbortSignal.timeout(timeoutMs));
  } catch (e) {
    return {
      decision: "abstain",
      backend: "error",
      latencyMs: Math.round(performance.now() - t0),
      error: String(e),
    };
  }
}
