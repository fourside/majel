interface Phrase {
  re: RegExp;
  reply: string | null;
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
  {
    re: /^(?:もういい(?:よ|や|です)?|もう大丈夫(?:です)?|大丈夫(?:です)?|結構(?:です)?|いらない(?:です)?|おしまい|以上(?:です)?|終わり|おわり)$/,
    reply: "はい。",
    ends: true,
  },
  { re: /^ストップ$/, reply: null, ends: true },
];

const NAME = /^(?:メイジェル|メージェル|めいじぇる)[、,\s]*/;
const FILLER =
  /^(?:それじゃあ|それじゃ|じゃあ|じゃ|えっと|あー|うん|はい|ええ|いや|いえ|あ)[、,\s]*/;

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

function phrasesOf(text: string): Phrase[] | null {
  const t = text.normalize("NFKC").trim();
  const named = t.replace(NAME, "");
  return match(t) ?? match(named) ?? match(named.replace(FILLER, ""));
}

export function socialReply(text: string): string | null {
  const found = phrasesOf(text);
  if (!found || found.some((p) => p.reply === null)) return null;
  return [...new Set(found.map((p) => p.reply))].join("");
}

export function endsConversation(text: string): boolean {
  const found = phrasesOf(text);
  return found !== null && found.some((p) => p.ends);
}
