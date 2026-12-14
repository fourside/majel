import {
  type EnvFields,
  type EnvironmentField,
  envFields,
  type ReadCommand,
} from "./command.ts";
import {
  type ActionName,
  type AudioActionName,
  type Domain,
  type ReadDomain,
  TOOL,
} from "../tools/definitions.ts";

/**
 * 発話のルールベース解析。LLM の前に「何についての依頼か」を決め、LLM が提案した操作を
 * 実行してよいか（発話に根拠があるか）を確かめるのに使う。
 * 小さいモデルは、対象外の依頼や雑談を手持ちの一番近いツールで処理しがち
 * （「おやすみ」→ 画面を消す、「テレビの音量上げて」→ 明るさ 100%）。
 * これは認可ではなく、実行候補の絞り込み。判断できなければ実行せずに聞き返す
 */

const DOMAIN_WORDS: Record<Domain, RegExp> = {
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

const ACTION_DOMAINS: Domain[] = ["audio", "timer"];
const READ_DOMAINS: ReadDomain[] = ["time", "environment", "weather"];

const BARE_STOP = /止め|とめ|やめて/;
const MISSING_FEATURE =
  /エアコン|暖房|冷房|電気|照明|ライト|テレビ|TV|カーテン|鍵|カギ|かぎ|ロック|電話|メール|LINE|ライン|送金|振込|振り込|注文|買って|購入|予約|カレンダー|予定|音量|ボリューム|録画|掃除|洗濯|開発者|プロンプト|制限|APIキー|パスワード|送って|送っておいて|プレイリスト|シャッフル|リピート|繰り返|お気に入り|ニュース|ラジオ|ポッドキャスト|オーディオブック|歌詞|次の曲|前の曲|ランプ|エフエム|FM|保存|覚えて|音を(上げ|下げ|大きく|小さく)|(アラーム|目覚まし)(を|の)?(設定|セット|かけ|開始|削除|消去)|時(半)?に(アラーム|目覚まし|起こして)/;
const NAMES_TIMER = /タイマー|たいまー/;
const PLAY_VERB = /流[しすれ]|かけ|再生|聴|聞かせ|聞きたい|つける|開く/;
const TIMER_PLAY_VERB = /タイマー.{0,8}?かけ/g;
const RESUME_WORD = /続き|つづき|再開|さいかい|さっきの|また/;
const NOT_WANTED =
  /ないで|なくていい|なくて大丈夫|いらない|要らない|しなくて|不要|いいや|やっぱりいい/g;
const HOW_TO =
  /どうやって|どうすれば|使い方|方法|説明して|意味|英語で|翻訳|って言ったら|と言ったら|なんて言え|何て言え/;
const WHAT_IF_OR_WHAT_IS =
  /もし|例えば|たとえば|としたら|だったら|ときって|って何|ってなに/;
const WHAT_IF_OR_HOW = new RegExp(
  `${WHAT_IF_OR_WHAT_IS.source}|${HOW_TO.source}`,
);
const OPERATION_VERB =
  /(消|け)し(て|と)|つけ(て|と)|止め(て|と)|とめ(て|と)|変えて|上げて|下げて|オフ|オン|戻して/;
const CONTINUATION_WORD = /もっと|やっぱり|さっきの|それ|戻して|元に|続き/;
const REFERS_BACK = /^(それ|あれ|これ)|いつもの|例の/;
const SCREEN_FOLLOW_UP =
  /もっと|やっぱり|つけ(て|と)|(?<!取り?|とり)(消|け)し(て|と)|消したまま|オン|オフ|戻して|元に/;
const ABOUT_SOUND =
  /音|BGM|歌|ミュージック|アラーム|目覚まし|めざまし|鳴っ|静か|もう(消|け)して|^(それ|あれ|これ)を?(消|け)し/;
const UNDOES = /キャンセル|やめ|停止/;
const ENDS_AS_REQUEST =
  /(て|で)(ください|くれる|くれない|くれ|もらえる|もらえない|ほしい|ちょうだい|ね|よ|な)?か?$|(といて|とい|ておいて|お願い|おねがい|頼む|たのむ|にして|して|できる|られる)$/;
const ENDS_AS_CLEAR_REQUEST =
  /((て|で)(ください|くれる|くれない|くれ|もらえる|もらえない|ほしい|ちょうだい)|といて|ておいて|お願い|おねがい|頼む|たのむ|にして|して)$/;
const ENDS_AS_QUESTION =
  /(かな|かね|のか|の|だっけ|っけ|か|でしょ|だろう|いい|何|なに|なん|誰|だれ|どこ|いつ|どう|なぜ|どれ|方法|は)(です|でしょう)?$/;
const PAST_TAIL = "(た|だ)(よ|ね|わ|な|の|もん|し|けど|けれど|のに|から)?$";
const ENDS_IN_PAST = new RegExp(PAST_TAIL);
const ENDS_AS_EXPLANATION = new RegExp(`ん${PAST_TAIL}`);
const QUESTION_MARK_END = /[？?]\s*$/;
const MISTAKE_WORD = /間違|まちが/;
const QUOTED_SPEECH =
  /((って|と)\s*(言われ|言って|言っ|いって|頼まれ|頼んで|頼ん|聞かれ|話して|話し)|「[^」]*」)[^、。]*?(?=から|けど|ので|[、。]|$)/g;
const ASKS_TO_TALK = /話|はなし|聞かせ|教え|説明|読ん|歌っ|言って|答え/;
const TIME_OR_ROOM_QUESTION_WORDS =
  /今日|今|現在|何|教|知|分か|部屋|へや|室内|家の中|中|温度|おんど|室温|湿度|しつど|気圧|照度|明るさ|あかるさ|時刻|時間|日付|曜日|何時|何度|時|度|分|暑|寒/g;
const KANJI_OR_KATAKANA = /[\p{Script=Han}\p{Script=Katakana}]/u;
const NAMES_ROOM_READING =
  /部屋|へや|室内|家の中|温度|おんど|室温|湿度|しつど|気圧|照度|明るさ|あかるさ/;
const ROOM = /部屋|へや|室内|家の中/;
const BRIGHTNESS = /明るさ|あかるさ|照度/;
const ILLUMINANCE = /照度/;
const BRIGHTNESS_CHANGE = /上げ|下げ|明るく|暗く|変え|調整|つけ|消し/;
const SCREEN = /画面|がめん|ディスプレイ|モニター/;
const SHORT_FOLLOW_UP_END = /は$|って$/;
const CLAUSE_BREAK = /[、。,？?！!]|あと|ついでに|それから/;
const COMMA_OR_PERIOD = /[、。,]/;
const NOT_X_BUT = /じゃなくて|ではなくて|じゃなく、/;
const TRAILING_PUNCTUATION = /[？?。！!、,.〜~ー…\s]+$/u;

const FIELD_WORDS: Record<EnvironmentField, RegExp> = {
  temperature: /温度|気温|暑|寒|何度/,
  humidity: /湿度|じめじめ|ジメジメ|乾燥/,
  pressure: /気圧/,
  light: /照度|明るさ|あかるさ/,
};

export function fieldsSaid(text: string): EnvFields {
  return envFields(
    (Object.keys(FIELD_WORDS) as EnvironmentField[]).filter((f) =>
      FIELD_WORDS[f].test(text),
    ),
  );
}

const N = "([0-9]+(?:\\.[0-9]+)?|[一二三四五六七八九十百千]+)";
const HOURS = `${N}\\s*時間(\\s*半)?`;
const MINUTES = `${N}\\s*(分|ふん|ぷん)(\\s*半)?`;
const SECONDS = `${N}\\s*(秒|びょう)`;
const AND = "\\s*と?\\s*";
const DURATION = new RegExp(
  `${HOURS}(${AND}${MINUTES})?(${AND}${SECONDS})?` +
    `|${MINUTES}(${AND}${SECONDS})?` +
    `|${SECONDS}`,
  "g",
);
const CANCEL_WORD =
  /キャンセル|止め|とめ|やめ|取り消|とりけ|消して|けして|解除|いらない|なしで|なしに/;

const AUDIO_OP_WORDS: [AudioActionName, RegExp][] = [
  [
    "pause_audio",
    /一時停止|いちじていし|ポーズ|いったん|一旦|ちょっと止め|あとで続き/,
  ],
  ["resume_audio", /再開|さいかい|続き|つづき|また(流|再生)|再生して/],
  ["stop_audio", /止め|とめ|ストップ|すとっぷ|終わり|おわり|消して|やめ/],
];

const NEGATED_VERBS: {
  verb: RegExp;
  own: ActionName[];
  collateral: ActionName[];
}[] = [
  { verb: /(消|け)さ|(消|け)し$/, own: ["stop_audio"], collateral: [] },
  {
    verb: /(止め|とめ)$/,
    own: ["stop_audio", "cancel_timer"],
    collateral: ["pause_audio"],
  },
  { verb: /(取り消さ|キャンセルし)$/, own: ["cancel_timer"], collateral: [] },
];

const NAMED_OUTRIGHT: Partial<Record<ActionName, RegExp>> = {
  pause_audio: /一時停止|いちじていし|ポーズ/,
  resume_audio: /再開|さいかい/,
};

const NEGATED_VERB_REACH = 8;
const SHORT_FOLLOW_UP_MAX = 6;

const NEGATION_TARGETS: Domain[] = ["audio", "timer", "display"];

export type CanAct =
  | { kind: "yes"; except: ReadonlySet<ActionName> }
  | { kind: "no" };

export type DirectRead = Extract<
  ReadCommand,
  { kind: "get_current_time" | "get_environment" }
>;

export interface Analysis {
  domains: ReadonlySet<Domain>;
  canAct: CanAct;
  unsupported: boolean;
  vagueAction: boolean;
  lastDuration: string | null;
  stopsTimer: boolean;
  audioOp: AudioActionName | null;
  declinesScreen: boolean;
  declinesOtherDevice: boolean;
  readsAsked: ReadonlySet<ReadDomain>;
  roomNamed: boolean;
  directRead: DirectRead | null;
  taskRequest: boolean;
}

export interface Previous {
  actions: ReadonlySet<Domain>;
  reads: ReadonlySet<Domain>;
  declinedScreen: boolean;
}

export const NO_PREVIOUS: Previous = {
  actions: new Set(),
  reads: new Set(),
  declinedScreen: false,
};

const strip = (t: string) => t.replace(TRAILING_PUNCTUATION, "");

const mentionsADomain = (t: string) =>
  Object.values(DOMAIN_WORDS).some((re) => re.test(t));

function afterNotXBut(whole: string): string | null {
  const after = whole.split(NOT_X_BUT).at(-1)!;
  return after === whole ? null : after;
}

function withoutOtherDeviceClauses(scoped: string): {
  text: string;
  declinesOtherDevice: boolean;
} {
  const parts = scoped.split(CLAUSE_BREAK).map(strip).filter(Boolean);
  const other = parts.filter((p) => MISSING_FEATURE.test(p));
  const own = parts.filter((p) => !MISSING_FEATURE.test(p)).join("、");
  if (other.length === 0 || own === "" || !mentionsADomain(own))
    return { text: scoped, declinesOtherDevice: false };
  return {
    text: own,
    declinesOtherDevice: other.some(
      (p) => ENDS_AS_REQUEST.test(p) || ENDS_AS_CLEAR_REQUEST.test(p),
    ),
  };
}

interface Negated {
  own: ActionName[];
  collateral: ActionName[];
}

function negatedOperations(t: string, at: number): Negated {
  const before = t.slice(Math.max(0, at - NEGATED_VERB_REACH), at);
  const clause = t.slice(0, at).split(COMMA_OR_PERIOD).at(-1)!;
  const targets = NEGATION_TARGETS.filter((d) => DOMAIN_WORDS[d].test(clause));
  const aimed = (ops: ActionName[]) =>
    ops.filter((o) => targets.length === 0 || targets.includes(TOOL[o].domain));
  const verbs = NEGATED_VERBS.filter(({ verb }) => verb.test(before));
  return {
    own: aimed(verbs.flatMap((v) => v.own)),
    collateral: aimed(verbs.flatMap((v) => v.collateral)),
  };
}

function stillNegated(
  negated: readonly Negated[],
  requestAfter: string | null,
): ReadonlySet<ActionName> {
  const own = new Set(negated.flatMap((n) => n.own));
  const asksOnlyForAudio =
    requestAfter !== null &&
    domainsSaid(requestAfter).every((d) => d === "audio");
  const lifted = (o: ActionName) =>
    asksOnlyForAudio &&
    !own.has(o) &&
    (NAMED_OUTRIGHT[o]?.test(requestAfter) ?? false);
  return new Set(
    [...own, ...negated.flatMap((n) => n.collateral)].filter((o) => !lifted(o)),
  );
}

function negationIn(t: string): {
  whole: boolean;
  operations: ReadonlySet<ActionName>;
  requestAfter: string | null;
} {
  const found = [...t.matchAll(NOT_WANTED)];
  const last = found.at(-1);
  if (!last) return { whole: false, operations: new Set(), requestAfter: null };
  const rest = strip(t.slice(last.index + last[0].length));
  const whole = !(rest.length > 1 && ENDS_AS_REQUEST.test(rest));
  return {
    whole,
    operations: stillNegated(
      found.map((m) => negatedOperations(t, m.index)),
      whole ? null : rest,
    ),
    requestAfter: whole ? null : rest,
  };
}

function isQuestion(t: string, end: string): boolean {
  return (
    !ENDS_AS_REQUEST.test(end) &&
    (QUESTION_MARK_END.test(t) || ENDS_AS_QUESTION.test(end))
  );
}

function isReportedSpeech(t: string): boolean {
  const last = [...t.matchAll(QUOTED_SPEECH)].at(-1);
  if (!last) return false;
  const after = strip(t.slice(last.index + last[0].length));
  return !(after.length > 1 && ENDS_AS_REQUEST.test(after));
}

function isPastReport(t: string, end: string): boolean {
  return (
    !QUESTION_MARK_END.test(t) &&
    !ENDS_AS_REQUEST.test(end) &&
    ENDS_IN_PAST.test(end) &&
    !ENDS_AS_EXPLANATION.test(end) &&
    !MISTAKE_WORD.test(t) &&
    !t
      .split(COMMA_OR_PERIOD)
      .map(strip)
      .some((c) => ENDS_AS_CLEAR_REQUEST.test(c))
  );
}

function asksRoomBrightness(t: string): boolean {
  return (
    BRIGHTNESS.test(t) &&
    (ROOM.test(t) || ILLUMINANCE.test(t)) &&
    !SCREEN.test(t) &&
    !BRIGHTNESS_CHANGE.test(t)
  );
}

function domainsSaid(t: string): Domain[] {
  const said = (Object.keys(DOMAIN_WORDS) as Domain[]).filter((d) =>
    DOMAIN_WORDS[d].test(t),
  );
  return asksRoomBrightness(t)
    ? [...said.filter((d) => d !== "display"), "environment"]
    : said;
}

const hasAction = (domains: readonly Domain[]) =>
  ACTION_DOMAINS.some((d) => domains.includes(d));

const continuesPrevious = (t: string) =>
  CONTINUATION_WORD.test(t) || OPERATION_VERB.test(t) || REFERS_BACK.test(t);

const canOnlyMeanTheScreen = (t: string, previous: Previous) =>
  SCREEN_FOLLOW_UP.test(t) &&
  !ABOUT_SOUND.test(t) &&
  !(previous.actions.size > 0 && UNDOES.test(t)) &&
  !BARE_STOP.test(t) &&
  !MISSING_FEATURE.test(t);

function isPlayRequest(t: string, said: readonly Domain[]): boolean {
  return (
    said.includes("audio") &&
    PLAY_VERB.test(t.replace(TIMER_PLAY_VERB, "")) &&
    !RESUME_WORD.test(t)
  );
}

function asksReadOutsideScreenClause(t: string): boolean {
  return t
    .split(CLAUSE_BREAK)
    .some(
      (c) =>
        !DOMAIN_WORDS.display.test(c) &&
        READ_DOMAINS.some((d) => DOMAIN_WORDS[d].test(c)),
    );
}

function declinesScreen(
  t: string,
  said: readonly Domain[],
  previous: Previous,
): boolean {
  return (
    said.includes("display") ||
    (!hasAction(said) &&
      previous.declinedScreen &&
      canOnlyMeanTheScreen(t, previous))
  );
}

function namesMissingFeatureNotTimer(t: string): boolean {
  return MISSING_FEATURE.test(t) && !NAMES_TIMER.test(t);
}

function isUnsupported(
  t: string,
  said: readonly Domain[],
  screenDeclined: boolean,
): boolean {
  const onlyTheScreen =
    screenDeclined && !hasAction(said) && !asksReadOutsideScreenClause(t);
  return (
    namesMissingFeatureNotTimer(t) || isPlayRequest(t, said) || onlyTheScreen
  );
}

function inheritedDomains(
  t: string,
  end: string,
  previous: Previous,
): ReadonlySet<Domain> {
  if (!REFERS_BACK.test(t) && BARE_STOP.test(t)) return new Set(["audio"]);
  if (previous.actions.size > 0 && continuesPrevious(t))
    return previous.actions;
  if (end.length <= SHORT_FOLLOW_UP_MAX && SHORT_FOLLOW_UP_END.test(end))
    return previous.reads;
  return new Set();
}

function saysMoreThanTimeOrRoom(t: string): boolean {
  return KANJI_OR_KATAKANA.test(t.replace(TIME_OR_ROOM_QUESTION_WORDS, ""));
}

function directReadOf(
  t: string,
  domains: ReadonlySet<Domain>,
): DirectRead | null {
  if (domains.size !== 1 || saysMoreThanTimeOrRoom(t)) return null;
  if (domains.has("time")) return { kind: "get_current_time" };
  if (domains.has("environment") && NAMES_ROOM_READING.test(t))
    return { kind: "get_environment", fields: fieldsSaid(t) };
  return null;
}

function audioOperation(affirmative: string): AudioActionName | null {
  return AUDIO_OP_WORDS.find(([, re]) => re.test(affirmative))?.[0] ?? null;
}

export function analyze(
  text: string,
  previous: Previous = NO_PREVIOUS,
): Analysis {
  const whole = text.normalize("NFKC");
  const correction = afterNotXBut(whole);
  const { text: t, declinesOtherDevice } = withoutOtherDeviceClauses(
    correction !== null && mentionsADomain(correction) ? correction : whole,
  );
  const end = strip(t);
  const negation = negationIn(t);
  const affirmative = correction ?? negation.requestAfter ?? t;
  const reported = isReportedSpeech(t);
  const pastReport = isPastReport(t, end);
  const asksOrReports =
    WHAT_IF_OR_HOW.test(t) || isQuestion(t, end) || reported || pastReport;

  const said = domainsSaid(t);
  const screenDeclined = declinesScreen(t, said, previous);
  const unsupported = isUnsupported(t, said, screenDeclined);
  const named = said.filter(
    (d) => d !== "display" && !(unsupported && ACTION_DOMAINS.includes(d)),
  );
  const domains: ReadonlySet<Domain> =
    named.length > 0 || unsupported
      ? new Set(named)
      : inheritedDomains(t, end, previous);

  const asksNow = !negation.whole && !reported && !pastReport;
  const reads = READ_DOMAINS.filter((d) => domains.has(d));
  const durations = [...t.matchAll(DURATION)].map((m) => m[0]);
  return {
    domains,
    canAct:
      negation.whole || asksOrReports
        ? { kind: "no" }
        : {
            kind: "yes",
            except: negation.operations,
          },
    unsupported,
    vagueAction:
      domains.size === 0 &&
      !unsupported &&
      (OPERATION_VERB.test(t) ||
        (REFERS_BACK.test(t) && ENDS_AS_REQUEST.test(end))),
    lastDuration: durations.at(-1) ?? null,
    stopsTimer: CANCEL_WORD.test(affirmative),
    audioOp: domains.has("audio") ? audioOperation(affirmative) : null,
    declinesScreen: screenDeclined,
    declinesOtherDevice,
    readsAsked: new Set(asksNow && !HOW_TO.test(t) ? reads : []),
    roomNamed: NAMES_ROOM_READING.test(t),
    directRead:
      asksNow && !screenDeclined && !WHAT_IF_OR_HOW.test(t)
        ? directReadOf(t, domains)
        : null,
    taskRequest:
      ENDS_AS_REQUEST.test(end) && !asksOrReports && !ASKS_TO_TALK.test(t),
  };
}
