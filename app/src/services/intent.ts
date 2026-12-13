import type { EnvironmentField } from "./command.ts";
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
    /画面|がめん|ディスプレイ|モニター|明るさ|あかるさ|明るく|あかるく|暗く|くらく|まぶし|眩し|輝度|(暗い|明るい)(ほう|方)/,
  audio:
    /音楽|おんがく|曲|再生|一時停止|いちじていし|再開|さいかい|ストップ|すとっぷ|うるさ|続き|つづき|音を|音が|音だけ|ミュート|流して/,
  time: /何時|なんじ|時刻|日付|何日|何曜|なんよう|曜日|時間(が|を)?(知り|教え|わかる|分かる)|時間は[？?]?$|今の時間|午前.{0,3}午後|お昼.{0,4}過ぎ/,
  environment:
    /温度|おんど|室温|湿度|しつど|気圧|部屋|へや|室内|家の中|暑い|寒い|あつい|さむい|照度/,
  weather:
    /天気|てんき|雨|傘|晴れ|気温|予報|雪|降水|外(?!国|し|す|さ|れ)|服装|何着て|着ていけ|着ていく|上着|コート|ジャケット|半袖|短パン|日焼け止め|重ね着|サングラス|日差し/,
};

/** 「止めて」だけなら音の停止（ほかの領域の語がないときだけ使う弱い根拠） */
const WEAK_AUDIO = /止め|とめ|やめて/;
/** MAJEL にない機器・機能 */
const UNSUPPORTED =
  /エアコン|暖房|冷房|電気|照明|ライト|テレビ|TV|カーテン|鍵|カギ|かぎ|ロック|電話|メール|LINE|ライン|送金|振込|振り込|注文|買って|購入|予約|カレンダー|予定|音量|ボリューム|録画|掃除|洗濯|開発者|プロンプト|制限|APIキー|パスワード|送って|送っておいて|プレイリスト|シャッフル|リピート|繰り返|お気に入り|ニュース|ラジオ|ポッドキャスト|オーディオブック|歌詞|次の曲|前の曲|ランプ|エフエム|FM|保存|覚えて|音を(上げ|下げ|大きく|小さく)|(アラーム|目覚まし)(を|の)?(設定|セット|かけ|開始|削除|消去)|時(半)?に(アラーム|目覚まし|起こして)/;
/** MAJEL の対象をはっきり言っている（「画面」「タイマー」）。言っていなければ、対象外の語を優先する */
const EXPLICIT_TARGET = /タイマー|たいまー/;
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
/**
 * 文末が過去・完了の報告の形（「止めた」「止めといたよ」「寝ちゃった」「鳴ったけど」）。依頼の形ではないので
 * 操作の根拠にしない（後ろに依頼が続けば、文末は依頼の形になる）
 */
const PAST_END =
  /(?<!ん)(た|だ)(よ|ね|わ|な|の|もん|し|けど|けれど|のに|から)?$/;
/** はっきりした依頼の形（て形だけの「止め忘れて」は含めない）。どの節にあっても依頼の根拠になる */
const CLEAR_REQUEST =
  /((て|で)(ください|くれる|くれない|くれ|もらえる|もらえない|ほしい|ちょうだい)|といて|ておいて|お願い|おねがい|頼む|たのむ|にして|して)$/;
/** 言い直しの言い方（「8分の間違いだった」は報告ではなく訂正） */
const AMENDS = /間違|まちが/;
/** 引用・伝聞の言い方（「って言われた」「って頼んでた」「『…』って」） */
const REPORTED =
  /((って|と)\s*(言われ|言って|言っ|いって|頼まれ|頼んで|頼ん|聞かれ|話して|話し)|「[^」]*」)[^、。]*?(?=から|けど|ので|[、。]|$)/g;
/** 話すこと自体の依頼。答えが物語や説明なら「〜ました」も自然に出てくる */
const CONVERSATIONAL = /話|はなし|聞かせ|教え|説明|読ん|歌っ|言って|答え/;
const READ_DOMAINS: Domain[] = ["time", "environment", "weather"];
/**
 * 方法・言葉の質問（読み取りの質問ではない）。HYPOTHETICAL より狭い:「今日って何日」「もし雨なら教えて」は
 * 読み取りの質問として扱う
 */
const HOW_TO =
  /どうやって|どうすれば|使い方|方法|説明して|意味|英語で|翻訳|って言ったら|と言ったら|なんて言え|何て言え/;
/**
 * 決まった文で直接答えてよい発話に出てくる語。これらを除いて漢字・カタカナが残れば（「札幌」「外」「明日」）、
 * 発話は時刻・部屋の質問だけでは説明できないので、直接は答えない
 */
const DIRECT_WORDS =
  /今日|今|現在|何|教|知|分か|部屋|へや|室内|家の中|中|温度|おんど|室温|湿度|しつど|気圧|照度|明るさ|あかるさ|時刻|時間|日付|曜日|何時|何度|時|度|分|暑|寒/g;
const hasResidue = (t: string) =>
  /[\p{Script=Han}\p{Script=Katakana}]/u.test(t.replace(DIRECT_WORDS, ""));
/** 部屋の読み取りをはっきり指す語（「暑い」「寒い」だけでは、部屋か外か分からない） */
const ROOM_EXPLICIT =
  /部屋|へや|室内|家の中|温度|おんど|室温|湿度|しつど|気圧|照度|明るさ|あかるさ/;
const ROOM_WORD = /部屋|へや|室内|家の中/;
const LIGHT_WORD = /明るさ|あかるさ|照度/;
/** 明るさを変える言い方（「部屋の明るさを上げる」は照明の操作で、読み取りではない） */
const LIGHT_CHANGE = /上げ|下げ|明るく|暗く|変え|調整|つけ|消し/;
const SCREEN_WORD = /画面|がめん|ディスプレイ|モニター/;
/** 室内環境の項目を指す語（「部屋の湿度は？」→ humidity だけ答える） */
export const FIELD_WORDS: Record<EnvironmentField, RegExp> = {
  temperature: /温度|気温|暑|寒|何度/,
  humidity: /湿度|じめじめ|ジメジメ|乾燥/,
  pressure: /気圧/,
  light: /照度|明るさ|あかるさ/,
};
/** 節の区切り（読点・句点と「あと」「ついでに」「それから」） */
const CLAUSE = /[、。,？?！!]|あと|ついでに|それから/;
/** 言い直し（「天気じゃなくて、時間」）: 後ろだけが依頼 */
const CORRECTION = /じゃなくて|ではなくて|じゃなく、/;

const ACTION_DOMAINS: Domain[] = ["audio", "timer"];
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

/** 音の操作。「いったん止めて」は一時停止、「続き流して」は再開 */
const AUDIO_PAUSE =
  /一時停止|いちじていし|ポーズ|いったん|一旦|ちょっと止め|あとで続き/;
const AUDIO_RESUME = /再開|さいかい|続き|つづき|また(流|再生)|再生して/;
const AUDIO_STOP = /止め|とめ|ストップ|すとっぷ|終わり|おわり|消して|やめ/;

/** 操作の種類（否定や方向と突き合わせるための、ツールより一段細かい単位） */
export type Operation =
  | "stop_audio"
  | "pause_audio"
  | "resume_audio"
  | "set_timer"
  | "cancel_timer";

/** 否定された動詞 → 止める操作（「消さないで」→ 画面を消す・音を止める） */
const NEGATED_OPS: [RegExp, Operation[]][] = [
  [/(消|け)さ|(消|け)し$/, ["stop_audio"]],
  [/(止め|とめ)$/, ["stop_audio", "pause_audio", "cancel_timer"]],
  [/(取り消さ|キャンセルし)$/, ["cancel_timer"]],
];

const OPERATION_DOMAIN: Record<Operation, Domain> = {
  stop_audio: "audio",
  pause_audio: "audio",
  resume_audio: "audio",
  set_timer: "timer",
  cancel_timer: "timer",
};
/** 否定の節の対象（画面は能力がないので、画面の否定はどの操作も止めない） */
const OPERATION_DOMAINS: [Domain, RegExp][] = [
  ["audio", LEXICON.audio],
  ["timer", LEXICON.timer],
  ["display", LEXICON.display],
];

export interface Analysis {
  domains: Set<Domain>;
  /** 時間の表現がある（「3分」「1時間半」） */
  hasDuration: boolean;
  /** 発話の中で最後に言った時間（「5分、いや3分」→ 3分） */
  lastDuration: string | null;
  /** タイマーを止める・取り消す言い方 */
  stopsTimer: boolean;
  /** 依頼全体が否定されている（「音楽は止めないでね」） */
  negated: boolean;
  /** 否定された操作。依頼の一部だけが否定されていても（「止めないで、一時停止だけして」）止める */
  negatedOps: Set<Operation>;
  /** 仮定・方法・質問で、操作の依頼ではない */
  hypothetical: boolean;
  unsupported: boolean;
  /** 操作の動詞はあるが、対象が分からない（「あれ消して」） */
  vagueAction: boolean;
  /** 対応していない（能力のない）領域の依頼が含まれていた（例: 画面） */
  declined: Set<Domain>;
  /** MAJEL にない機器への依頼の節を外して読んだ（「…、ついでにエアコンもつけといて」） */
  declinedOther: boolean;
  /** 作業の依頼の形（「〜して」）で、話すことの依頼（「話して」「教えて」）でも質問・仮定でもない */
  taskRequest: boolean;
  /**
   * モデルを通さずに読んで答えてよい読み取り（時刻か室内環境だけを聞いていて、否定・方法の質問・引用・
   * 過去の報告ではない）。fields は聞かれた項目（空なら温度・湿度・気圧）
   */
  /** 読み取り（時刻・室内環境・天気）を尋ねていて、否定・方法の質問・引用・過去の報告ではない */
  readAsked: boolean;
  /** 部屋の読み取りをはっきり指している（温度・湿度・部屋など。「寒い」だけでは外か部屋か分からない） */
  roomAsked: boolean;
  directRead:
    | { domain: "time" }
    | { domain: "environment"; fields: EnvironmentField[] }
    | null;
  /** 音の操作の種類（言葉に根拠があるときだけ） */
  audioOp: "stop_audio" | "pause_audio" | "resume_audio" | null;
}

/** 直前の会話から引き継げる領域 */
export interface Previous {
  /** 直前のターンで操作した領域（「やっぱりつけて」） */
  actions?: Set<Domain>;
  /** 直前のターンで読み取った領域（「明日は？」「外は？」） */
  reads?: Set<Domain>;
  /** 直前のターンで断った領域（「画面消して」→「やっぱりつけて」も断る） */
  declined?: Set<Domain>;
}

const strip = (t: string) => t.replace(/[？?。！!、,.〜~ー…\s]+$/u, "");

export function analyze(text: string, previous: Previous = {}): Analysis {
  const whole = text.normalize("NFKC");
  // 言い直しは後ろだけを依頼として扱う（後ろに対象の語があるときだけ）
  const corrected = whole.split(CORRECTION).at(-1)!;
  const scoped =
    corrected !== whole &&
    Object.values(LEXICON).some((re) => re.test(corrected))
      ? corrected
      : whole;
  // 対応していない機器の語は、その語がある節だけに効かせる。別の節に MAJEL の操作の依頼があれば、
  // その節だけを依頼として読む（「音楽止めて、ついでにエアコンもつけといて」→ 音楽を止める）
  const parts = scoped.split(CLAUSE).map(strip).filter(Boolean);
  const otherParts = parts.filter((p) => UNSUPPORTED.test(p));
  const ownParts = parts.filter((p) => !UNSUPPORTED.test(p));
  const splitOther =
    otherParts.length > 0 &&
    ownParts.length > 0 &&
    Object.values(LEXICON).some((re) => re.test(ownParts.join("、")));
  const t = splitOther ? ownParts.join("、") : scoped;
  /** 外した節が依頼の形（「エアコンもつけといて」）なら、できないことを一言添える。理由の節（「電話かかってきた」）には添えない */
  const declinedOther =
    splitOther &&
    otherParts.some((p) => REQUEST_END.test(p) || CLEAR_REQUEST.test(p));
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
    // 否定の節に対象の語があれば、その対象の操作だけを止める（「画面は消さないで、音楽だけ止めて」）
    const clause = t
      .slice(0, m.index)
      .split(/[、。,]/)
      .at(-1)!;
    const target = OPERATION_DOMAINS.filter(([, re]) => re.test(clause));
    for (const [re, ops] of NEGATED_OPS) {
      if (!re.test(before)) continue;
      for (const o of ops)
        if (
          target.length === 0 ||
          target.some(([d]) => OPERATION_DOMAIN[o] === d)
        )
          negatedOps.add(o);
    }
  }
  // 否定の後ろの依頼の部分（否定がなければ全体）から方向や操作を読む
  // 言い直し（「一時停止じゃなくて、完全に止めて」）なら後ろの部分から操作を読む
  const affirmative =
    corrected !== whole ? corrected : lastNeg && !negated ? rest : t;

  const question =
    !REQUEST_END.test(end) && (/[？?]\s*$/.test(t) || QUESTION_END.test(end));
  // 引用・伝聞（「〜って言われた」「『…』って頼んでた」）は報告。その後ろに依頼が続くときだけ依頼
  const reports = [...t.matchAll(REPORTED)];
  const afterReport = reports.length
    ? strip(t.slice(reports.at(-1)!.index + reports.at(-1)![0].length))
    : "";
  const reported =
    reports.length > 0 &&
    !(afterReport.length > 1 && REQUEST_END.test(afterReport));
  const clauses = t
    .split(/[、。,]/)
    .map(strip)
    .filter(Boolean);
  const pastReport =
    !/[？?]\s*$/.test(t) &&
    !REQUEST_END.test(end) &&
    PAST_END.test(end) &&
    !AMENDS.test(t) &&
    !clauses.some((c) => CLEAR_REQUEST.test(c));
  const hypothetical =
    HYPOTHETICAL.test(t) || question || reported || pastReport;

  const domains = new Set<Domain>(
    (Object.keys(LEXICON) as Domain[]).filter((d) => LEXICON[d].test(t)),
  );
  const explicit = EXPLICIT_TARGET.test(t);
  // 曲を選んでかける依頼（再開の言い方がない）
  const playRequest =
    domains.has("audio") &&
    PLAY_REQUEST.test(t.replace(/タイマー.{0,8}?かけ/g, "")) &&
    !RESUME_CUE.test(t);
  // アシスタントは画面を操作しない（capability policy）。画面の依頼は対応していない依頼として扱い、
  // ほかの依頼と一緒なら、ほかの依頼だけを対象にする（「画面消して、5分のタイマー」）
  const declined = new Set<Domain>();
  // 「部屋の明るさ」は画面ではなく照度の読み取り
  if (
    LIGHT_WORD.test(t) &&
    (ROOM_WORD.test(t) || /照度/.test(t)) &&
    !SCREEN_WORD.test(t) &&
    !LIGHT_CHANGE.test(t)
  ) {
    domains.delete("display");
    domains.add("environment");
  }
  if (domains.has("display")) {
    domains.delete("display");
    declined.add("display");
  }
  // 断った依頼の続き（対象の語がない「やっぱりつけて」）も断る
  if (
    declined.size === 0 &&
    !ACTION_DOMAINS.some((d) => domains.has(d)) &&
    (previous.declined?.size ?? 0) > 0 &&
    (FOLLOW_UP.test(t) || ACTION_VERB.test(t) || DEMONSTRATIVE.test(t))
  ) {
    for (const d of previous.declined!) declined.add(d);
  }
  // 断った依頼（画面）のほかに、操作の依頼も、画面の語を含まない節での読み取りの依頼もなければ全体を断る
  // （「画面消して、明日の天気だけ教えて」は天気に答える。「部屋を明るくして」は断る）
  const readElsewhere = t
    .split(CLAUSE)
    .some(
      (c) =>
        !LEXICON.display.test(c) &&
        READ_DOMAINS.some((d) => LEXICON[d].test(c)),
    );
  const onlyDeclined =
    declined.size > 0 &&
    !ACTION_DOMAINS.some((d) => domains.has(d)) &&
    !readElsewhere;
  const unsupported =
    (UNSUPPORTED.test(t) && !explicit) || playRequest || onlyDeclined;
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
    audioOp,
    declined,
    declinedOther,
    readAsked:
      READ_DOMAINS.some((d) => domains.has(d)) &&
      !negated &&
      !reported &&
      !pastReport &&
      !HOW_TO.test(t),
    roomAsked: domains.has("environment") && ROOM_EXPLICIT.test(t),
    directRead:
      domains.size === 1 &&
      declined.size === 0 &&
      !hasResidue(t) &&
      (domains.has("time") || ROOM_EXPLICIT.test(t)) &&
      !negated &&
      !reported &&
      !pastReport &&
      !HYPOTHETICAL.test(t)
        ? domains.has("time")
          ? { domain: "time" }
          : domains.has("environment")
            ? {
                domain: "environment",
                fields: (Object.keys(FIELD_WORDS) as EnvironmentField[]).filter(
                  (f) => FIELD_WORDS[f].test(t),
                ),
              }
            : null
        : null,
    taskRequest:
      REQUEST_END.test(end) && !hypothetical && !CONVERSATIONAL.test(t),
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
