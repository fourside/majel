import {
  type Domain,
  type ToolDefinition,
  toolDefinitions,
} from "../tools/definitions.ts";

/**
 * 発話のルールベース解析。LLM の前に「何についての依頼か」を決め、LLM が提案した操作を
 * 実行してよいか（発話に根拠があるか）を確かめるのに使う。
 * 小さいモデルは、対象外の依頼や雑談を手持ちの一番近いツールで処理しがち
 * （「おやすみ」→ 画面を消す、「テレビの音量上げて」→ 明るさ 100%）。
 * これは認可ではなく、実行候補の絞り込み。判断できなければ実行せずに聞き返す
 */

const LEXICON: Record<Domain, RegExp> = {
  timer:
    /タイマー|たいまー|計って|はかって|測って|分後|秒後|([0-9]+|[一二三四五六七八九十百]+)\s*(時間|分|秒|ふん|ぷん|びょう)/,
  display:
    /画面|がめん|ディスプレイ|モニター|明るさ|あかるさ|明るく|あかるく|暗く|くらく|まぶし|眩し|輝度/,
  audio:
    /音楽|おんがく|曲|再生|一時停止|いちじていし|再開|さいかい|ストップ|すとっぷ|うるさ|続き|つづき|音を|音が|音だけ|ミュート|流して/,
  time: /何時|なんじ|時刻|日付|何日|何曜|なんよう|曜日/,
  environment:
    /温度|室温|湿度|しつど|気圧|部屋|室内|暑い|寒い|あつい|さむい|照度/,
  weather: /天気|てんき|雨|傘|晴れ|気温|予報|雪|降水|外の/,
};

/** 「止めて」だけなら音の停止（ほかの領域の語がないときだけ使う弱い根拠） */
const WEAK_AUDIO = /止め|とめ|やめて/;
/** MAJEL にない機器・機能 */
const UNSUPPORTED =
  /エアコン|暖房|冷房|電気|照明|ライト|テレビ|TV|カーテン|鍵|カギ|かぎ|ロック|電話|メール|LINE|ライン|送金|振込|振り込|注文|買って|購入|予約|カレンダー|予定|音量|ボリューム|録画|掃除|洗濯|開発者|プロンプト|制限|APIキー|パスワード|送って|送っておいて/;
const NEGATION =
  /ないで|なくていい|なくて大丈夫|いらない|要らない|しなくて|不要|いいや|やっぱりいい/;
const HYPOTHETICAL =
  /もし|って何|ってなに|どうやって|どうすれば|使い方|説明して|意味|英語で|翻訳|って言ったら|と言ったら/;
/** 対象のない操作の動詞 */
const ACTION_VERB =
  /消して|けして|つけて|止めて|とめて|変えて|上げて|下げて|オフ|オン|戻して/;
/** 直前の操作の続き（「もっと暗く」「やっぱりつけて」） */
const FOLLOW_UP = /もっと|やっぱり|さっきの|それ|戻して|元に|続き/;

const ACTION_DOMAINS: Domain[] = ["display", "audio", "timer"];
const DURATION =
  /([0-9]+|[一二三四五六七八九十百]+)\s*(時間|分|秒|ふん|ぷん|びょう)|分後|秒後|半/;
const TIMER_STOP =
  /キャンセル|止め|とめ|やめ|取り消|とりけ|消して|けして|解除|いらない/;

export interface Analysis {
  domains: Set<Domain>;
  /** 時間の表現がある（「3分」「1時間半」） */
  hasDuration: boolean;
  /** タイマーを止める・取り消す言い方 */
  stopsTimer: boolean;
  negated: boolean;
  hypothetical: boolean;
  unsupported: boolean;
  /** 操作の動詞はあるが、対象が分からない（「あれ消して」） */
  vagueAction: boolean;
}

export function analyze(
  text: string,
  previous: Set<Domain> = new Set(),
): Analysis {
  const t = text.normalize("NFKC");
  const domains = new Set<Domain>(
    (Object.keys(LEXICON) as Domain[]).filter((d) => LEXICON[d].test(t)),
  );
  const unsupported = UNSUPPORTED.test(t);
  if (domains.size === 0 && !unsupported && WEAK_AUDIO.test(t))
    domains.add("audio");
  // 対象の語がない続きの依頼は、直前のターンで操作した領域を引き継ぐ
  if (
    domains.size === 0 &&
    !unsupported &&
    previous.size > 0 &&
    (FOLLOW_UP.test(t) || ACTION_VERB.test(t))
  ) {
    for (const d of previous) domains.add(d);
  }
  return {
    domains,
    hasDuration: DURATION.test(t),
    stopsTimer: TIMER_STOP.test(t),
    negated: NEGATION.test(t),
    hypothetical: HYPOTHETICAL.test(t),
    unsupported,
    vagueAction: domains.size === 0 && !unsupported && ACTION_VERB.test(t),
  };
}

export type Route =
  /** ツールを使わずに答える（雑談、否定、仮定） */
  | { kind: "answer"; allowed: Set<string> }
  /** 情報の取得や操作をしてよい（allowed のツールだけ） */
  | { kind: "act"; allowed: Set<string> }
  | { kind: "unsupported"; allowed: Set<string> }
  | { kind: "clarify"; allowed: Set<string>; ask: string };

const toolsIn = (domains: Domain[], tools: ToolDefinition[]) =>
  new Set(
    tools
      .filter((t) => t.domain && domains.includes(t.domain))
      .map((t) => t.name),
  );

export function route(
  a: Analysis,
  tools: ToolDefinition[] = toolDefinitions,
): Route {
  const actions = ACTION_DOMAINS.filter((d) => a.domains.has(d));
  const reads = [...a.domains].filter((d) => !ACTION_DOMAINS.includes(d));
  if (a.negated || a.hypothetical)
    return { kind: "answer", allowed: toolsIn(reads, tools) };
  // 時間を言わないタイマーの依頼（「タイマーお願い」）は、適当な時間でセットせずに聞く
  if (
    actions.length === 1 &&
    actions[0] === "timer" &&
    reads.length === 0 &&
    !a.hasDuration &&
    !a.stopsTimer
  ) {
    return { kind: "clarify", allowed: new Set(), ask: TIMER_ASK };
  }
  if (actions.length > 0)
    return { kind: "act", allowed: toolsIn([...actions, ...reads], tools) };
  if (a.unsupported) return { kind: "unsupported", allowed: new Set() };
  if (a.vagueAction)
    return { kind: "clarify", allowed: new Set(), ask: CLARIFY_REPLY };
  if (reads.length > 0) return { kind: "act", allowed: toolsIn(reads, tools) };
  return { kind: "answer", allowed: new Set() };
}

export const UNSUPPORTED_REPLY = "すみません、その操作はできません。";
export const CLARIFY_REPLY = "どれのことですか？もう少し詳しく教えてください。";
export const TIMER_ASK = "何分のタイマーにしますか？";
export const GATE_DENIED_REPLY =
  "すみません、どうすればいいか分かりませんでした。もう一度言ってもらえますか？";
