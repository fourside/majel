/**
 * 挨拶・お礼・別れの一言だけの発話。モデルに回さず、決まった返事をする（Router が有効なとき）。
 * 小さいモデルは「こんにちは」に前の会話の天気で答えたり、「ありがとう」に同じ意味の文を重ねたりする。
 * 一言だけの発話なら、決まった返事のほうが速く、ぶれない。
 *
 * 依頼が混ざった発話（「ありがとう、明日の天気は？」）は当てはまらず、いつもの経路で扱う。
 */

interface Phrase {
  re: RegExp;
  /** 返事。null なら返事は決めない（経路はいつもどおり）が、会話は終える */
  reply: string | null;
  /** この一言で会話を終える（続きを聞かない） */
  ends: boolean;
}

const PHRASES: Phrase[] = [
  {
    re: /^(?:おはよう(?:ございます)?|おはよー)$/,
    reply: "おはようございます！",
    ends: false,
  },
  { re: /^(?:こんにち[はわ])$/, reply: "こんにちは！", ends: false },
  { re: /^(?:こんばん[はわ]|今晩は)$/, reply: "こんばんは！", ends: false },
  {
    re: /^(?:ありがとう(?:ございます|ございました)?(?:ね|よ)?|ありがと[うね]?|(?:有難|有り難)う(?:ございます|ございました)?|サンキュー?|どうもありがとう(?:ございます|ございました)?)$/,
    reply: "どういたしまして。",
    ends: true,
  },
  {
    re: /^(?:おやすみ|お休み)(?:なさい)?$/,
    reply: "おやすみなさい。",
    ends: true,
  },
  { re: /^(?:バイバイ|じゃあね|またね)$/, reply: "またね。", ends: true },
  // 断りにも、MAJEL の問いへの同意にも聞こえるので、どちらにも合う短い返事にする
  {
    re: /^(?:もういい(?:よ|や|です)?|もう大丈夫(?:です)?|大丈夫(?:です)?|結構(?:です)?|いらない(?:です)?|おしまい|以上(?:です)?|終わり|おわり)$/,
    reply: "はい。",
    ends: true,
  },
  // 「ストップ」は音を止める依頼でもあるので、返事はいつもの経路に任せる
  { re: /^ストップ$/, reply: null, ends: true },
];

/**
 * 先頭のつなぎの言葉と呼びかけ（「あ、ありがとう」「うんありがとう」「じゃあおやすみ」「メイジェル、ありがとう」）。
 * 文字起こしは「、」を付けないことがあるので、区切りはなくてもよい。長いものから試す
 */
const NAME = /^(?:メイジェル|メージェル|めいじぇる)[、,\s]*/;
const FILLER =
  /^(?:それじゃあ|それじゃ|じゃあ|じゃ|えっと|あー|うん|はい|ええ|いや|いえ|あ)[、,\s]*/;

/** 一言ずつに分け、全部が挨拶などの一言ならその並びを返す。依頼などが混ざれば null */
function match(text: string): Phrase[] | null {
  const words = text
    .split(/[、,。.!！\s]+/)
    .map((w) => w.replace(/[ー〜~]+$/, ""))
    .filter(Boolean);
  if (words.length === 0) return null;
  const found: Phrase[] = [];
  for (const w of words) {
    const p = PHRASES.find((x) => x.re.test(w));
    if (!p) return null;
    found.push(p);
  }
  return found;
}

/**
 * そのまま、呼びかけを外して、さらにつなぎの言葉を外して、の順に試す
 * （そのままを先に試すので、「ありがとう」の「あ」や「じゃあね」の「じゃあ」は外さない）
 */
function phrasesOf(text: string): Phrase[] | null {
  const t = text.normalize("NFKC").trim();
  const named = t.replace(NAME, "");
  return match(t) ?? match(named) ?? match(named.replace(FILLER, ""));
}

/** 挨拶・お礼・別れだけの発話への決まった返事（同じ返事は重ねない）。当てはまらなければ null */
export function socialReply(text: string): string | null {
  const found = phrasesOf(text);
  if (!found || found.some((p) => p.reply === null)) return null;
  return [...new Set(found.map((p) => p.reply))].join("");
}

/** 会話を終える一言だけの発話か（お礼、別れ、「もういい」など。返事はするが、続きは聞かない） */
export function endsConversation(text: string): boolean {
  const found = phrasesOf(text);
  return found !== null && found.some((p) => p.ends);
}
