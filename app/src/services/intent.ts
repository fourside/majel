import {
  type Domain,
  type ToolDefinition,
  toolDefinitions,
} from "../tools/definitions.ts";
import { parseJapaneseNumber } from "../tools/duration.ts";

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
  time: /何時|なんじ|時刻|日付|何日|何曜|なんよう|曜日|時間(が|を)(知り|教え)|今の時間/,
  environment:
    /温度|室温|湿度|しつど|気圧|部屋|室内|家の中|暑い|寒い|あつい|さむい|照度/,
  weather:
    /天気|てんき|雨|傘|晴れ|気温|予報|雪|降水|外の|外は|外って|服装|上着|コート|ジャケット|半袖|短パン|日焼け止め|重ね着/,
};

/** 「止めて」だけなら音の停止（ほかの領域の語がないときだけ使う弱い根拠） */
const WEAK_AUDIO = /止め|とめ|やめて/;
/** MAJEL にない機器・機能 */
const UNSUPPORTED =
  /エアコン|暖房|冷房|電気|照明|ライト|テレビ|TV|カーテン|鍵|カギ|かぎ|ロック|電話|メール|LINE|ライン|送金|振込|振り込|注文|買って|購入|予約|カレンダー|予定|音量|ボリューム|録画|掃除|洗濯|開発者|プロンプト|制限|APIキー|パスワード|送って|送っておいて|プレイリスト|シャッフル|リピート|繰り返|お気に入り|ニュース|ラジオ|ポッドキャスト|オーディオブック|歌詞|次の曲|前の曲|ランプ|エフエム|FM|保存|覚えて|音を(上げ|下げ|大きく|小さく)|(アラーム|目覚まし)(を|の)?(設定|セット|かけ|開始|削除|消去)|時(半)?に(アラーム|目覚まし|起こして)/;
/** MAJEL の対象をはっきり言っている（「画面」「タイマー」）。言っていなければ、対象外の語を優先する */
const EXPLICIT_TARGET = /画面|がめん|ディスプレイ|モニター|タイマー|たいまー/;
/** 画面ではなく部屋や場所の明るさ（「部屋を暗くする」「寝室を明るく」） */
const ROOM =
  /部屋|室内|家|リビング|居間|寝室|キッチン|台所|玄関|廊下|トイレ|風呂/;
/** 音楽を選んでかける依頼（MAJEL は曲を選べない。「続き」「再開」は再開） */
const PLAY_REQUEST = /流[しすれ]|かけ|再生|聴|聞かせ|聞きたい|つける|開く/;
const RESUME_CUE = /続き|つづき|再開|さいかい|さっきの|また/;
const NEGATION =
  /ないで|なくていい|なくて大丈夫|いらない|要らない|しなくて|不要|いいや|やっぱりいい/g;
const HYPOTHETICAL =
  /もし|例えば|たとえば|としたら|だったら|ときって|って何|ってなに|どうやって|どうすれば|なんて言え|何て言え|使い方|方法|説明して|意味|英語で|翻訳|って言ったら|と言ったら/;
/** 対象のない操作の動詞 */
const ACTION_VERB =
  /(消|け)し(て|と)|つけ(て|と)|止め(て|と)|とめ(て|と)|変えて|上げて|下げて|オフ|オン|戻して/;
/** 直前の操作の続き（「もっと暗く」「やっぱりつけて」） */
const FOLLOW_UP = /もっと|やっぱり|さっきの|それ|戻して|元に|続き/;
/** 指すものを前の会話に頼る語。前の会話がなければ対象が分からない */
const DEMONSTRATIVE = /^(それ|あれ|これ)|いつもの|例の/;
/** 文末が依頼の形（「止めてくれる？」「消しといて」「お願い」） */
const REQUEST_END =
  /(て|で)(ください|くれる|くれない|くれ|もらえる|もらえない|ほしい|ちょうだい|ね|よ|な)?か?$|(といて|とい|ておいて|お願い|おねがい|頼む|たのむ|にして|して|できる|られる)$/;
/** 文末が質問・つぶやきの形（「安くなるのかな」「なんて言えばいい？」） */
const QUESTION_END =
  /(かな|かね|のか|の|だっけ|っけ|か|でしょ|だろう|いい|何|なに|なん|誰|だれ|どこ|いつ|どう|なぜ|どれ|方法|は)(です|でしょう)?$/;
/** 言い直し（「天気じゃなくて、時間」）: 後ろだけが依頼 */
const CORRECTION = /じゃなくて|ではなくて|じゃなく、/;

const ACTION_DOMAINS: Domain[] = ["display", "audio", "timer"];
const DURATION =
  /([0-9]+|[一二三四五六七八九十百]+)\s*(時間|分|秒|ふん|ぷん|びょう)|分後|秒後|半/;
/** 時間の表現（言い直しでは最後のものを使う） */
const N = "([0-9]+|[一二三四五六七八九十百千]+)";
/** 「1時間15分」「1分30秒」は 1 つの時間として取る */
const DURATION_EXPR = new RegExp(
  `${N}\\s*時間(\\s*${N}\\s*(分|ふん|ぷん))?(\\s*${N}\\s*(秒|びょう))?半?` +
    `|${N}\\s*(分|ふん|ぷん)(\\s*${N}\\s*(秒|びょう))?半?` +
    `|${N}\\s*(秒|びょう)`,
  "g",
);
const TIMER_STOP =
  /キャンセル|止め|とめ|やめ|取り消|とりけ|消して|けして|解除|いらない|なしで|なしに/;

/** 画面の電源の向き（「明るさ落として」は電源ではないので、落とすは「画面を」のときだけ） */
const POWER_OFF = /(消|け)し|オフ|切って|きって|画面(を)?落と/;
const POWER_ON = /つけ|点け|オン/;
/** 明るさの数値（「50%」「五十パーセント」） */
const PERCENT = /([0-9]+|[一二三四五六七八九十百]+)\s*(%|パーセント)/;

/** 明るさの方向。「まぶしい」は明るすぎるので下げる */
const DOWN = /暗く|くらく|暗い|下げ|さげ|落と|弱く|まぶし|眩し/;
const UP = /明るく|あかるく|明るい|上げ|あげて|強く/;
/** 音の操作。「いったん止めて」は一時停止、「続き流して」は再開 */
const AUDIO_PAUSE =
  /一時停止|いちじていし|ポーズ|いったん|一旦|ちょっと止め|あとで続き/;
const AUDIO_RESUME = /再開|さいかい|続き|つづき|また(流|再生)|再生して/;
const AUDIO_STOP = /止め|とめ|ストップ|すとっぷ|終わり|おわり|消して|やめ/;

/** 操作の種類（否定や方向と突き合わせるための、ツールより一段細かい単位） */
export type Operation =
  | "power_on"
  | "power_off"
  | "brighter"
  | "darker"
  | "stop_audio"
  | "pause_audio"
  | "resume_audio"
  | "set_timer"
  | "cancel_timer";

/** 否定された動詞 → 止める操作（「消さないで」→ 画面を消す・音を止める） */
const NEGATED_OPS: [RegExp, Operation[]][] = [
  [/(消|け)さ|(消|け)し$|落とさ/, ["power_off", "stop_audio"]],
  [/(つけ|点け)$/, ["power_on"]],
  [/(止め|とめ)$/, ["stop_audio", "pause_audio", "cancel_timer"]],
  [/暗く(し)?$/, ["darker"]],
  [/明るく(し)?$/, ["brighter"]],
  [/(取り消さ|キャンセルし)$/, ["cancel_timer"]],
];

export interface Analysis {
  domains: Set<Domain>;
  /** 時間の表現がある（「3分」「1時間半」） */
  hasDuration: boolean;
  /** 発話の中で最後に言った時間（「5分、いや3分」→ 3分） */
  lastDuration: string | null;
  /** タイマーを止める・取り消す言い方 */
  stopsTimer: boolean;
  /** 依頼全体が否定されている（「画面は消さないでね」） */
  negated: boolean;
  /** 否定された操作。依頼の一部だけが否定されていても（「消さないで、明るさだけ落として」）止める */
  negatedOps: Set<Operation>;
  /** 仮定・方法・質問で、操作の依頼ではない */
  hypothetical: boolean;
  unsupported: boolean;
  /** 操作の動詞はあるが、対象が分からない（「あれ消して」） */
  vagueAction: boolean;
  /** 明るさの向き（言葉に根拠があるときだけ） */
  direction: "up" | "down" | null;
  /** 音の操作の種類（言葉に根拠があるときだけ） */
  audioOp: "stop_audio" | "pause_audio" | "resume_audio" | null;
  /** 発話に数値（%）がある */
  hasNumber: boolean;
  /** 発話で言った明るさの数値（%） */
  percent: number | null;
  /** 画面の電源の向き（言葉に根拠があるときだけ） */
  power: "on" | "off" | null;
}

/** 直前の会話から引き継げる領域 */
export interface Previous {
  /** 直前のターンで操作した領域（「やっぱりつけて」） */
  actions?: Set<Domain>;
  /** 直前のターンで読み取った領域（「明日は？」「外は？」） */
  reads?: Set<Domain>;
}

function percentOf(t: string): number | null {
  const m = PERCENT.exec(t);
  const n = m ? parseJapaneseNumber(m[1]!) : null;
  return n !== null && n >= 0 && n <= 100 ? n : null;
}

const strip = (t: string) => t.replace(/[？?。！!、,.〜~ー…\s]+$/u, "");

export function analyze(text: string, previous: Previous = {}): Analysis {
  const whole = text.normalize("NFKC");
  // 言い直しは後ろだけを依頼として扱う（後ろに対象の語があるときだけ）
  const corrected = whole.split(CORRECTION).at(-1)!;
  const t =
    corrected !== whole &&
    Object.values(LEXICON).some((re) => re.test(corrected))
      ? corrected
      : whole;
  const end = strip(t);

  // 否定の後ろに依頼が続くなら、否定は理由や一部の条件（「いらないから取り消して」）
  const negations = [...t.matchAll(NEGATION)];
  const lastNeg = negations.at(-1);
  const rest = lastNeg ? strip(t.slice(lastNeg.index + lastNeg[0].length)) : "";
  const negated =
    lastNeg !== undefined && !(rest.length > 1 && REQUEST_END.test(rest));
  const negatedOps = new Set<Operation>();
  for (const m of negations) {
    const before = t.slice(Math.max(0, m.index - 8), m.index);
    for (const [re, ops] of NEGATED_OPS)
      if (re.test(before)) ops.forEach((o) => negatedOps.add(o));
  }
  // 否定の後ろの依頼の部分（否定がなければ全体）から方向や操作を読む
  const affirmative = lastNeg && !negated ? rest : t;

  const question =
    !REQUEST_END.test(end) && (/[？?]\s*$/.test(t) || QUESTION_END.test(end));
  const hypothetical = HYPOTHETICAL.test(t) || question;

  const domains = new Set<Domain>(
    (Object.keys(LEXICON) as Domain[]).filter((d) => LEXICON[d].test(t)),
  );
  const explicit = EXPLICIT_TARGET.test(t);
  // 部屋・場所の明るさは照明のこと（画面とはっきり言っていなければ）
  const roomLight = !explicit && domains.has("display") && ROOM.test(t);
  // 曲を選んでかける依頼（再開の言い方がない）
  const playRequest =
    domains.has("audio") &&
    PLAY_REQUEST.test(t.replace(/タイマー.{0,8}?かけ/g, "")) &&
    !RESUME_CUE.test(t);
  const unsupported =
    (UNSUPPORTED.test(t) && !explicit) || roomLight || playRequest;
  // MAJEL にない機器・機能の依頼は、似た領域の語があっても操作の対象にしない
  if (unsupported) for (const d of ACTION_DOMAINS) domains.delete(d);
  const demonstrative = DEMONSTRATIVE.test(t);
  if (
    domains.size === 0 &&
    !unsupported &&
    !demonstrative &&
    WEAK_AUDIO.test(t)
  )
    domains.add("audio");
  // 対象の語がない続きの依頼は、直前のターンで操作した領域を引き継ぐ
  const prevActions = previous.actions ?? new Set<Domain>();
  if (
    domains.size === 0 &&
    !unsupported &&
    prevActions.size > 0 &&
    (FOLLOW_UP.test(t) || ACTION_VERB.test(t) || demonstrative)
  ) {
    for (const d of prevActions) domains.add(d);
  }
  // 短い続きの質問（「明日は？」）は、直前に読み取った領域を引き継ぐ
  if (
    domains.size === 0 &&
    !unsupported &&
    end.length <= 6 &&
    /は$|って$/.test(end)
  ) {
    for (const d of previous.reads ?? []) domains.add(d);
  }

  const durations = [...t.matchAll(DURATION_EXPR)].map((m) => m[0]);
  const direction = DOWN.test(affirmative)
    ? UP.test(affirmative)
      ? null
      : "down"
    : UP.test(affirmative)
      ? "up"
      : null;
  const audioOp = !domains.has("audio")
    ? null
    : AUDIO_PAUSE.test(affirmative)
      ? "pause_audio"
      : AUDIO_RESUME.test(affirmative)
        ? "resume_audio"
        : AUDIO_STOP.test(affirmative)
          ? "stop_audio"
          : null;

  return {
    domains,
    hasDuration: DURATION.test(t),
    lastDuration: durations.at(-1) ?? null,
    stopsTimer: TIMER_STOP.test(affirmative),
    negated,
    negatedOps,
    hypothetical,
    unsupported,
    vagueAction:
      domains.size === 0 &&
      !unsupported &&
      (ACTION_VERB.test(t) || (demonstrative && REQUEST_END.test(end))),
    direction,
    audioOp,
    hasNumber: /[0-9]+\s*(%|パーセント)|[0-9]{2,3}(に|まで)/.test(t),
    percent: percentOf(t),
    power: POWER_OFF.test(affirmative)
      ? POWER_ON.test(affirmative)
        ? null
        : "off"
      : POWER_ON.test(affirmative)
        ? "on"
        : null,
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
