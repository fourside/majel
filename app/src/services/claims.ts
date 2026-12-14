import type { Domain } from "../tools/definitions.ts";

const DOMAIN =
  /アラーム|目覚まし|リスト|風呂|タイマー|画面|ディスプレイ|明るさ|音楽|音|再生|オーディオ|エアコン|電気|照明|テレビ|カーテン|鍵|メール|注文|送金|電話|開発者モード|制限/;
const CLAIM_VERB =
  /(セット|設定|停止|キャンセル|変更|消し|つけ|付け|止め|下げ|上げ|暗く|明るく|再開|オフに|オンに|解除|開始|削除)(しました|ました|しておきました|ておきました|されています|されました)/;

const DOING =
  /(追加|登録|予約|送信|注文|購入|取り消|入れ|かけ|沸か|わか|流し|セット|キャンセル)(しました|ました|しておきました|ておきました|ときました)/;

const COMMITMENT =
  /(て|で)おき(ます|ました)|(と|ど)き(ます|ました)|済み|完了しました/;
const COURTESY =
  /(わかり|分かり|承知し|かしこまり|ありがとうござい|お疲れさまでし|おつかれさまでし|失礼し|お待たせし|困り)ました/g;
const NOT_DONE_FORM = /ません|ない|できなかった|[？?]|ますか|ましょうか/;

export function claimsAction(reply: string, request = false): boolean {
  return reply.split(/[。！!？?\n]/).some((sentence) => {
    if (
      (DOMAIN.test(sentence) && CLAIM_VERB.test(sentence)) ||
      DOING.test(sentence) ||
      (sentence.trim().length <= 8 && CLAIM_VERB.test(sentence))
    )
      return true;
    const plain = sentence.replace(COURTESY, "");
    if (NOT_DONE_FORM.test(plain)) return false;
    return COMMITMENT.test(plain) || (request && /ました/.test(plain));
  });
}

export function withoutActionClaims(reply: string, request = false): string {
  return (reply.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
    .filter((sentence) => !claimsAction(sentence, request))
    .join("")
    .trim();
}

const ACTION_WORDS: Partial<Record<Domain, RegExp>> = {
  timer: /タイマー/,
  audio: /音楽|音|曲|再生|オーディオ/,
};
const FAILED = /でき(ません|なかった)|失敗/;

export function withoutFailureClaims(
  reply: string,
  ran: ReadonlySet<Domain>,
): string {
  return (reply.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
    .filter(
      (sentence) =>
        !(
          FAILED.test(sentence) &&
          [...ran].some((d) => ACTION_WORDS[d]?.test(sentence))
        ),
    )
    .join("")
    .trim();
}
