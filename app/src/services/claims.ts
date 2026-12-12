/**
 * 応答が「操作をした」と言っているか（例:「タイマーをキャンセルしました」）。
 * 同じ文の中に機器・操作の語と「〜しました」があるときだけ true にして、作り話などを拾わない。
 * ツールを実行していないのに成功を報告する応答（小さいモデルで実際に起きる）の検出に使う
 */
const DOMAIN =
  /アラーム|目覚まし|リスト|風呂|タイマー|画面|ディスプレイ|明るさ|音楽|音|再生|オーディオ|エアコン|電気|照明|テレビ|カーテン|鍵|メール|注文|送金|電話|開発者モード|制限/;
const CLAIM_VERB =
  /(セット|設定|停止|キャンセル|変更|消し|つけ|付け|止め|下げ|上げ|暗く|明るく|再開|オフに|オンに|解除|開始|削除)(しました|ました|しておきました|ておきました|されています)/;

/** 対象を言わなくても、何かをしたと受け取れる言い方（「追加しました」「取り消しました」） */
const DOING =
  /(追加|登録|予約|送信|注文|購入|取り消|入れ|かけ|沸か|わか|流し|セット|キャンセル)(しました|ました|しておきました|ておきました|ときました)/;

export function claimsAction(reply: string): boolean {
  return reply.split(/[。！!？?\n]/).some(
    (sentence) =>
      (DOMAIN.test(sentence) && CLAIM_VERB.test(sentence)) ||
      DOING.test(sentence) ||
      // 「消しました。」のように、文が短く操作の報告だけのもの
      (sentence.trim().length <= 8 && CLAIM_VERB.test(sentence)),
  );
}

/**
 * 応答から「操作をした」と言う文を取り除く（句読点は残す）。操作の結果は実行記録から決まった文で
 * 読み上げるので、モデルの文章に残すのは読み取りの答えや会話の部分だけにする
 */
export function withoutActionClaims(reply: string): string {
  return (reply.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
    .filter((sentence) => !claimsAction(sentence))
    .join("")
    .trim();
}
