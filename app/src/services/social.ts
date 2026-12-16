import {
  type Mode,
  type ToolDefinition,
  toolsFor,
} from "../tools/definitions.ts";

interface Phrase {
  re: RegExp;
  reply: string | null;
  ends: boolean;
  acceptsOffer?: true;
}

const CLOSING = "わかりました。また何かあれば呼んでくださいね。";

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
    re: /^(?:もういい(?:よ|や|です)?|(?:もう|今は|いまは|特に)?大丈夫(?:です|だよ|よ)?|結構(?:です)?|いらない(?:です)?|(?:特に)?ない(?:です|よ)?|特になし|なし|いいえ|おしまい|以上(?:です)?|終わり|おわり)$/,
    reply: CLOSING,
    ends: true,
  },
  {
    re: /^(?:ok|okay|オーケー?|オッケー?|おっけー?|了解(?:です)?|りょうかい|わかった|分かった|わかりました|分かりました)$/i,
    reply: CLOSING,
    ends: true,
    acceptsOffer: true,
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

const OFFER_ANYTHING_ELSE = /ほか|他に|何か(?:あれば|ありますか|お手伝い)/;
const QUESTION_END = /(?:か|[？?])[。」\s]*$/;

export function offersSomething(reply: string): boolean {
  const last = (reply.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? []).at(-1) ?? "";
  return QUESTION_END.test(last.trim()) && !OFFER_ANYTHING_ELSE.test(last);
}

function phrasesOf(text: string, previousReply: string): Phrase[] | null {
  const t = text.normalize("NFKC").trim();
  const named = t.replace(NAME, "");
  const found = match(t) ?? match(named) ?? match(named.replace(FILLER, ""));
  if (found?.some((p) => p.acceptsOffer) && offersSomething(previousReply))
    return null;
  return found;
}

export function socialReply(text: string, previousReply = ""): string | null {
  const found = phrasesOf(text, previousReply);
  if (!found || found.some((p) => p.reply === null)) return null;
  return [...new Set(found.map((p) => p.reply))].join("");
}

export function endsConversation(text: string, previousReply = ""): boolean {
  const found = phrasesOf(text, previousReply);
  return found !== null && found.some((p) => p.ends);
}

const CAN_DO: Record<ToolDefinition["domain"], string> = {
  weather: "天気",
  time: "時刻",
  environment: "部屋の温度や湿度",
  timer: "タイマーのセットや取り消し",
  audio: "音の停止や再開",
};

export function capabilityWords(
  mode: Mode,
  kind: ToolDefinition["kind"],
): string[] {
  const domains = toolsFor(mode)
    .filter((t) => t.kind === kind)
    .map((t) => t.domain);
  return [...new Set(domains)].map((d) => CAN_DO[d]);
}

const ASKS_CAPABILITIES =
  /(?:何|なに|どんな(?:こと)?|どういう(?:こと)?)が(?:でき|出来)|(?:でき|出来)ること/;

export function asksCapabilities(text: string): boolean {
  return ASKS_CAPABILITIES.test(text.normalize("NFKC").replace(/\s+/g, ""));
}

export function capabilityReply(mode: Mode): string {
  const reads = capabilityWords(mode, "read");
  const actions = capabilityWords(mode, "action");
  return [
    `${reads.join("、")}をお答えできます。`,
    ...(actions.length > 0 ? [`${actions.join("、")}もできます。`] : []),
  ].join("");
}
