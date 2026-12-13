import type { ToolDefinition } from "../tools/definitions.ts";
import type { EnvironmentField } from "./command.ts";
import { FIELD_WORDS } from "./intent.ts";

export const LOOKUP_TOOL: ToolDefinition = {
  name: "lookup",
  description:
    "利用者の発話に答えるために読む情報を選ぶ。時刻・部屋の温度や湿度・天気のどれも要らない雑談なら、すべて false にする。",
  parameters: {
    type: "object",
    properties: {
      time: { type: "boolean", description: "今の時刻や日付が要る" },
      room: {
        type: "boolean",
        description: "家の中（部屋）の温度・湿度・気圧・明るさが要る",
      },
      weather: {
        type: "boolean",
        description: "外の天気・気温・雨の予報が要る",
      },
      place: {
        type: "string",
        description: "天気を調べる場所（利用者が言ったときだけ。例: 札幌）",
      },
      day: {
        type: "string",
        description:
          "天気の日。今日 か 明日（利用者が明日と言ったときだけ 明日）",
      },
    },
    required: [],
  },
};

export const FRAME_PROMPT = `あなたは音声アシスタント MAJEL の読み取り係です。
利用者の発話に答えるために、時刻・部屋（家の中の温度や湿度）・天気（外）のどれを読むかを選び、lookup を必ず 1 回呼びます。read には 時刻 / 部屋 / 天気 / なし を書きます。
- 傘・服装・洗濯物・外出・「外」・ほかの地名は天気
- 「遅い時間？」「お昼過ぎた？」のように時刻から分かることは時刻
- 「部屋」「家の中」や加湿器・エアコンの判断に使う部屋の様子は部屋
- どれも要らない雑談なら なし`;

const OTHER_DAY =
  /明後日|あさって|しあさって|[月火水木金土日]曜|週末|来週|今週末/;

export const OTHER_DAY_REPLY =
  "すみません、その日の予報は分かりません。今日と明日の天気ならお答えできます。";

export function asksOtherDay(utterance: string): boolean {
  return OTHER_DAY.test(utterance.normalize("NFKC"));
}

export interface ReadFrame {
  time: boolean;
  room: boolean;
  weather: boolean;
  place?: string;
  day: "今日" | "明日";
  fields: EnvironmentField[];
}

const TOMORROW = /明日|あした|あす/;
const OUTSIDE = /外|そと/;

export function normalizeFrame(
  raw: unknown,
  utterance: string,
  previousUtterance: string,
  home: string,
  asked: { time: boolean; room: boolean; weather: boolean } = {
    time: false,
    room: false,
    weather: false,
  },
): ReadFrame {
  const a = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const picked = typeof a.read === "string" ? a.read : "";
  const said = utterance.normalize("NFKC");
  const before = previousUtterance.normalize("NFKC");
  const placeRaw = typeof a.place === "string" ? a.place.trim() : "";
  const place =
    placeRaw !== "" &&
    placeRaw !== home &&
    (said.includes(placeRaw) || before.includes(placeRaw))
      ? placeRaw
      : undefined;
  let room = /部屋|室内|へや/.test(picked) || asked.room;
  let weather = /天気|外/.test(picked) || asked.weather || a.day === "明日";
  if (room && (place !== undefined || OUTSIDE.test(said))) {
    room = /部屋|へや|室内|家の中/.test(said);
    weather = true;
  }
  return {
    time: /時刻|時間|日付/.test(picked) || asked.time,
    room,
    weather: weather || place !== undefined,
    ...(place !== undefined && { place }),
    day:
      TOMORROW.test(said) || (a.day === "明日" && TOMORROW.test(before))
        ? "明日"
        : "今日",
    fields: (Object.keys(FIELD_WORDS) as EnvironmentField[]).filter((f) =>
      FIELD_WORDS[f].test(said),
    ),
  };
}

export function weatherSentence(
  result: string,
  day: "今日" | "明日",
  fallbackLocation: string,
): string | null {
  const r = JSON.parse(result) as Record<string, unknown>;
  const location =
    typeof r.location === "string" ? r.location : fallbackLocation;
  const summary = day === "明日" ? r.tomorrow : r.today;
  if (typeof summary === "string")
    return `${location}の${day}は${summary}です。`;
  if (
    day === "今日" &&
    typeof r.weatherDescription === "string" &&
    typeof r.temperature === "number"
  )
    return `${location}は今${r.weatherDescription}、気温は${r.temperature}度です。`;
  return `${location}の${day}の予報は取れませんでした。`;
}

export function plainChat(text: string): boolean {
  const t = text.normalize("NFKC");
  return !(
    /\d/.test(t) ||
    /[月火水木金土日]曜/.test(t) ||
    /晴|曇|くもり|雨|雪|台風|気温|室温|湿度|気圧|午前|午後|寒|暑|遅い|早い|過ぎ|時間|時刻|外/.test(
      t,
    )
  );
}

export const CANT_TELL_REPLY =
  "すみません、それは分かりません。時刻、部屋の温度や湿度、天気ならお答えできます。";
