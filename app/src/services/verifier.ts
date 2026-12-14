import type { Command } from "./command.ts";
import { formatDuration } from "../tools/definitions.ts";

export interface VerificationInput {
  utterance: string;
  previousUtterance?: string;
  command: Command;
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

export function describe(command: Command): string {
  switch (command.kind) {
    case "stop_audio":
      return "再生中の音楽や音を止める";
    case "pause_audio":
      return "再生中の音楽や音を一時停止する";
    case "resume_audio":
      return "一時停止している音楽や音を再開する";
    case "set_timer": {
      const label = command.label !== null ? `${command.label}の` : "";
      return `${label}タイマーを${formatDuration(command.seconds)}でセットする`;
    }
    case "cancel_timer":
      return "セット中のタイマーを取り消す";
    default:
      return `「${command.kind}」という操作をする`;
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
              content: `${context}発話: 「${input.utterance}」\nしようとしている操作: ${describe(input.command)}\n利用者は今この操作を依頼していますか？`,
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
