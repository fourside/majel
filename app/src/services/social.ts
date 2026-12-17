import {
  type Mode,
  type ToolDefinition,
  toolsFor,
} from "../tools/definitions.ts";

type Kind =
  | "greeting"
  | "thanks"
  | "goodnight"
  | "bye"
  | "no"
  | "fine"
  | "ack"
  | "done"
  | "stop";

type Answer = Extract<Kind, "no" | "fine" | "ack">;

interface Phrase {
  re: RegExp;
  kind: Kind;
  reply: string | null;
}

export const CLOSING = "わかりました。また何かあれば呼んでくださいね。";
const THANKED_CLOSING = "どういたしまして。また何かあれば呼んでくださいね。";

const PHRASES: Phrase[] = [
  {
    re: /^(?:おはよう(?:ございます)?|おはよー)$/,
    kind: "greeting",
    reply: "おはようございます！",
  },
  { re: /^(?:こんにち[はわ])$/, kind: "greeting", reply: "こんにちは！" },
  {
    re: /^(?:こんばん[はわ]|今晩は)$/,
    kind: "greeting",
    reply: "こんばんは！",
  },
  {
    re: /^(?:ありがとう(?:ございます|ございました)?(?:ね|よ)?|ありがと[うね]?|(?:有難|有り難)う(?:ございます|ございました)?|サンキュー?|どうもありがとう(?:ございます|ございました)?)$/,
    kind: "thanks",
    reply: "どういたしまして。",
  },
  {
    re: /^(?:おやすみ|お休み)(?:なさい)?$/,
    kind: "goodnight",
    reply: "おやすみなさい。",
  },
  { re: /^(?:バイバイ|じゃあね|またね)$/, kind: "bye", reply: "またね。" },
  {
    re: /^(?:もういい(?:よ|や|です)?|結構(?:です)?|いらない(?:です)?|(?:特に)?ない(?:です|よ)?|(?:特に)?ありません|特になし|なし|いいえ|ううん)$/,
    kind: "no",
    reply: CLOSING,
  },
  {
    re: /^(?:(?:もう|今は|いまは|特に)?大丈夫(?:です|だよ|よ)?)$/,
    kind: "fine",
    reply: CLOSING,
  },
  {
    re: /^(?:ok|okay|オーケー?|オッケー?|おっけー?)(?:です)?$|^(?:了解(?:です)?|りょうかい|わかった|分かった|わかりました|分かりました)$/i,
    kind: "ack",
    reply: CLOSING,
  },
  {
    re: /^(?:おしまい|以上(?:です)?|終わり|おわり)$/,
    kind: "done",
    reply: CLOSING,
  },
  { re: /^ストップ$/, kind: "stop", reply: null },
];

const ENDS: ReadonlySet<Kind> = new Set([
  "thanks",
  "goodnight",
  "bye",
  "no",
  "fine",
  "ack",
  "done",
  "stop",
]);

type Said = "offer" | "confirm" | "ask" | "anythingElse" | "statement";

const GOES_ON: Record<Said, ReadonlySet<Answer>> = {
  offer: new Set(["ack"]),
  confirm: new Set(["fine", "ack"]),
  ask: new Set(["ack"]),
  anythingElse: new Set(),
  statement: new Set(),
};

const ANYTHING_ELSE =
  /(?:ほか|他)に.*(?:あり|ござい)|何か.*(?:お手伝い|できること).*(?:あり|ござい)|何かあれば/;
const ASKS_BACK = /(?:か|[？?]|(?:教えて|言って|聞かせて)ください)[。」\s]*$/;
const CONFIRM =
  /(?:いい|よろしい|大丈夫|問題(?:ない|ありません)|オッケー|OK)(?:です|でしょう)?か[？?]?[。」\s]*$/;
const WHAT =
  /何|なに|どれ|どの|どう|いつ|どこ|どちら|どっち|いくつ|もらえ|いただけ|(?:教えて|言って|聞かせて)ください/;

function saidOf(reply: string): Said {
  const last =
    (reply.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? []).at(-1)?.trim() ?? "";
  if (ANYTHING_ELSE.test(last)) return "anythingElse";
  if (!ASKS_BACK.test(last)) return "statement";
  if (CONFIRM.test(last)) return "confirm";
  return WHAT.test(last) ? "ask" : "offer";
}

const NAME = /^(?:メイジェル|メージェル|めいじぇる)[、,\s]*/;
const FILLER =
  /^(?:それじゃあ|それじゃ|じゃあ|じゃ|えっと|あー|うん|はい|ええ|ううん|いや|いえ|あ)[、,\s]*/;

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

const isAnswer = (k: Kind): k is Answer =>
  k === "no" || k === "fine" || k === "ack";

function phrasesOf(text: string, previousReply: string): Phrase[] | null {
  const t = text.normalize("NFKC").trim();
  const named = t.replace(NAME, "");
  const found = match(t) ?? match(named) ?? match(named.replace(FILLER, ""));
  if (!found) return null;
  if (found.some((p) => p.kind === "goodnight" || p.kind === "bye"))
    return found;
  const goesOn = GOES_ON[saidOf(previousReply)];
  return found.some((p) => isAnswer(p.kind) && goesOn.has(p.kind))
    ? null
    : found;
}

function replyOf(found: readonly Phrase[]): string | null {
  if (found.some((p) => p.reply === null)) return null;
  const kinds = new Set(found.map((p) => p.kind));
  const closes = found.some((p) => p.reply === CLOSING);
  const parting = kinds.has("goodnight") || kinds.has("bye");
  if (closes && !parting)
    return kinds.has("thanks") ? THANKED_CLOSING : CLOSING;
  return [
    ...new Set(found.filter((p) => p.reply !== CLOSING).map((p) => p.reply)),
  ].join("");
}

export function socialReply(text: string, previousReply = ""): string | null {
  const found = phrasesOf(text, previousReply);
  return found ? replyOf(found) : null;
}

export function endsConversation(text: string, previousReply = ""): boolean {
  const found = phrasesOf(text, previousReply);
  return found !== null && found.some((p) => ENDS.has(p.kind));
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
