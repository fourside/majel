import type { ActionName } from "../tools/definitions.ts";

const DOMAIN =
  /アラーム|目覚まし|リスト|風呂|タイマー|画面|ディスプレイ|明るさ|音楽|音|再生|オーディオ|エアコン|電気|照明|テレビ|カーテン|鍵|メール|注文|送金|電話|開発者モード|制限/;
const CLAIM_VERB =
  /(セット|設定|停止|キャンセル|変更|消し|つけ|付け|止め|下げ|上げ|暗く|明るく|再開|オフに|オンに|解除|開始|削除)(しました|ました|しておきました|ておきました|されています|されました)/;

const DOING =
  /(追加|登録|予約|送信|注文|購入|取り消|入れ|かけ|沸か|わか|流し|セット|キャンセル)(しました|ました|しておきました|ておきました|ときました)/;

const PROMISE =
  /(止め|停止し|再生し|再開し|セットし|設定し|取り消し|キャンセルし|解除し|(?<!除)外し|消し|切り替え|変更し|追加し|登録し|予約し|送信し|注文し|購入し|かけ|流し|進み)(ます|ています|ておきます)/;

const SETTING_DONE =
  /(セット|設定|停止|キャンセル|解除|削除)(しました|しておきました|されました)/;

const COMMITMENT =
  /(て|で)おき(ます|ました)|(と|ど)き(ます|ました)|済み|完了しました/;
const COURTESY =
  /(わかり|分かり|承知し|かしこまり|ありがとうござい|お疲れさまでし|おつかれさまでし|失礼し|お待たせし|困り)ました/g;
const NOT_DONE_FORM = /ません|ない|できなかった|[？?]|ますか|ましょうか/;

export type Ask = "none" | "device" | "task";

export function namesDevice(utterance: string): boolean {
  return DOMAIN.test(utterance);
}

export function claimsAction(reply: string, ask: Ask = "none"): boolean {
  return reply.split(/[。！!？?\n]/).some((sentence) => {
    if (
      (DOMAIN.test(sentence) && CLAIM_VERB.test(sentence)) ||
      DOING.test(sentence) ||
      (sentence.trim().length <= 8 && CLAIM_VERB.test(sentence))
    )
      return true;
    const plain = sentence.replace(COURTESY, "");
    if (NOT_DONE_FORM.test(plain)) return false;
    if (COMMITMENT.test(plain)) return true;
    if (ask === "none") return false;
    return (
      PROMISE.test(plain) ||
      SETTING_DONE.test(plain) ||
      (ask === "task" && /ました/.test(plain))
    );
  });
}

export function withoutActionClaims(reply: string, ask: Ask = "none"): string {
  return (reply.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
    .filter((sentence) => !claimsAction(sentence, ask))
    .join("")
    .trim();
}

const FAILED = "[^。！!？?\\n]*(でき(ません|なかった)|失敗)";
const FAILED_TO: Record<ActionName, RegExp> = {
  set_timer: new RegExp(`タイマー[^。！!？?\\n]*(セット|設定|かけ)${FAILED}`),
  cancel_timer: new RegExp(
    `タイマー[^。！!？?\\n]*(キャンセル|取り消|解除)${FAILED}`,
  ),
  stop_audio: new RegExp(`((?<!一時)停止|止め|ストップ)${FAILED}`),
  pause_audio: new RegExp(`(一時停止|ポーズ)${FAILED}`),
  resume_audio: new RegExp(`再開${FAILED}`),
};

export function withoutFailureClaims(
  reply: string,
  ran: ReadonlySet<ActionName>,
): string {
  return (reply.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
    .filter((sentence) => ![...ran].some((a) => FAILED_TO[a].test(sentence)))
    .join("")
    .trim();
}
