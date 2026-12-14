import {
  type Domain,
  isActionName,
  TOOL,
  type ToolName,
} from "../tools/definitions.ts";
import type { Read, Receipt } from "../tools/receipt.ts";
import type { EnvFields, EnvironmentField } from "./command.ts";
import { type Attempt, toolOf } from "./disposition.ts";
import { UNSUPPORTED_REPLY } from "./plan.ts";
import {
  OTHER_DAY_REPLY,
  type ReadFrame,
  weatherSentence,
} from "./read-frame.ts";

export type Outcome =
  | "answered"
  | "executed"
  | "unchanged"
  | "clarification"
  | "unsupported"
  | "denied"
  | "not_done"
  | "failed"
  | "error";

export type Said =
  | { kind: "receipts" }
  | { kind: "reads"; fields: EnvFields }
  | {
      kind: "frame";
      fields: EnvFields;
      day: ReadFrame["day"];
      otherDay: boolean;
    }
  | { kind: "text"; text: string }
  | { kind: "claimed" }
  | { kind: "ungrounded" }
  | { kind: "nothing"; because: "empty" | "denied" }
  | { kind: "tooComplex" };

export type TurnResult =
  | { kind: "unavailable" }
  | { kind: "unsupported" }
  | { kind: "social"; reply: string }
  | { kind: "clarify"; ask: string }
  | { kind: "ran"; attempts: readonly Attempt[]; said: Said };

export interface Declines {
  screen: boolean;
  otherDevice: boolean;
  unavailable: boolean;
}

export const NOT_DONE_REPLY = "すみません、その操作はできませんでした。";
export const GATE_DENIED_REPLY =
  "すみません、どうすればいいか分かりませんでした。もう一度言ってもらえますか？";
export const EMPTY_REPLY =
  "すみません、うまく答えられませんでした。もう一度言ってもらえますか？";
export const UNGROUNDED_REPLY = "すみません、その値は確認できませんでした。";
export const UNAVAILABLE_REPLY =
  "今は情報を答えるモードなので、タイマーや音の操作はできません。";
export const DECLINED_NOTE = "画面の操作には対応していません。";
export const OTHER_DECLINED_NOTE = "そのほかの操作には対応していません。";
export const UNAVAILABLE_NOTE =
  "タイマーや音の操作は、今のモードではできません。";
const READ_FAILED_REPLY = "すみません、情報を取得できませんでした。";
const TOO_COMPLEX_REPLY =
  "すみません、処理が複雑すぎるようです。もう少し簡単に聞いていただけますか？";
const SCREEN_WORD = /画面|ディスプレイ|モニター/;
const SCREEN_DECLINED =
  /(画面|ディスプレイ)[^。！？]*(対応して(い)?ません|できません)/;

const FAILURE_WHAT: Record<Domain, string> = {
  time: "時刻を取得",
  environment: "部屋の温度や湿度を取得",
  weather: "天気を取得",
  display: "画面を操作",
  audio: "音を操作",
  timer: "タイマーを操作",
};

const FIELD_LABEL: Record<EnvironmentField, [string, string]> = {
  temperature: ["室温", "度"],
  humidity: ["湿度", "パーセント"],
  pressure: ["気圧", "ヘクトパスカル"],
  light: ["照度", "ルクス"],
};

const DEFAULT_FIELDS: EnvironmentField[] = [
  "temperature",
  "humidity",
  "pressure",
];

export function isFailure(receipt: Receipt): boolean {
  return receipt.kind === "ask" || receipt.kind === "failed";
}

function failureReply(tool: ToolName): string {
  return `すみません、${FAILURE_WHAT[TOOL[tool].domain]}できませんでした。`;
}

function spokenOnce(texts: string[]): string {
  return [...new Set(texts)].join("");
}

export function readReply(read: Read, fields: EnvFields = "default"): string {
  switch (read.of) {
    case "time":
      return `今は${read.data.datetime}です。`;
    case "environment": {
      const parts = (fields === "default" ? DEFAULT_FIELDS : fields).map(
        (f) => {
          const [label, unit] = FIELD_LABEL[f];
          const v = read.data[f];
          return v !== null
            ? `${label}は${v}${unit}`
            : `${label}は取得できませんでした`;
        },
      );
      return `${parts.join("、")}です。`.replace(
        "できませんでしたです",
        "できませんでした",
      );
    }
    case "weather": {
      const { location, today, weatherDescription, temperature } = read.data;
      if (today !== undefined) return `${location}の今日の天気は${today}です。`;
      if (weatherDescription !== undefined && temperature !== undefined)
        return `${location}は${weatherDescription}、気温は${temperature}度です。`;
      return READ_FAILED_REPLY;
    }
  }
}

function readsReply(
  attempts: readonly Attempt[],
  fields: EnvFields = "default",
): string | null {
  const latest = new Map<ToolName, Read>();
  for (const a of attempts)
    if (a.kind === "executed" && a.receipt.kind === "read")
      latest.set(a.command.kind, a.receipt);
  const parts = [...latest.values()].map((r) => readReply(r, fields));
  return parts.length > 0 ? parts.join("") : null;
}

function actionsReply(attempts: readonly Attempt[]): string {
  return spokenOnce(
    attempts
      .filter((a) => isActionName(toolOf(a)))
      .flatMap((a) =>
        a.receipt.kind === "done"
          ? [a.receipt.spoken]
          : isFailure(a.receipt)
            ? [failureReply(toolOf(a))]
            : [],
      ),
  );
}

function readTrouble(attempts: readonly Attempt[]): string {
  return spokenOnce(
    attempts
      .filter((a) => !isActionName(toolOf(a)) && isFailure(a.receipt))
      .map((a) =>
        a.receipt.kind === "ask" ? a.receipt.question : failureReply(toolOf(a)),
      ),
  );
}

function frameReply(
  attempts: readonly Attempt[],
  said: Extract<Said, { kind: "frame" }>,
): string {
  const parts = attempts.map((a) => {
    const r = a.receipt;
    if (r.kind === "ask") return r.question;
    if (r.kind !== "read") return failureReply(toolOf(a));
    return r.of === "weather"
      ? weatherSentence(r.data, said.day)
      : readReply(r, said.fields);
  });
  return [...parts, ...(said.otherDay ? [OTHER_DAY_REPLY] : [])].join("");
}

function saidReply(
  attempts: readonly Attempt[],
  said: Said,
  declines: Declines,
): string {
  switch (said.kind) {
    case "receipts":
      return "";
    case "reads":
      return readsReply(attempts, said.fields) ?? READ_FAILED_REPLY;
    case "frame":
      return frameReply(attempts, said);
    case "text":
      return said.text;
    case "claimed": {
      const reads = readsReply(attempts);
      if (!reads) return NOT_DONE_REPLY;
      return declines.unavailable ? reads : `${NOT_DONE_REPLY}${reads}`;
    }
    case "ungrounded":
      return readsReply(attempts) ?? UNGROUNDED_REPLY;
    case "nothing": {
      const reads = readsReply(attempts);
      if (reads) return reads;
      if (said.because === "denied") return GATE_DENIED_REPLY;
      return actionsReply(attempts) ? "" : EMPTY_REPLY;
    }
    case "tooComplex":
      return TOO_COMPLEX_REPLY;
  }
}

function noted(raw: string, declines: Declines): string {
  const text = declines.screen
    ? (raw.match(/[^。！!？?\n]+[。！!？?\n]*/g) ?? [])
        .filter((s) => !SCREEN_WORD.test(s) || SCREEN_DECLINED.test(s))
        .join("")
        .trim()
    : raw;
  return `${declines.screen && !SCREEN_DECLINED.test(text) ? `${text}${DECLINED_NOTE}` : text}${declines.otherDevice ? OTHER_DECLINED_NOTE : ""}${declines.unavailable ? UNAVAILABLE_NOTE : ""}`;
}

export function speak(result: TurnResult, declines: Declines): string {
  switch (result.kind) {
    case "unavailable":
      return UNAVAILABLE_REPLY;
    case "social":
      return result.reply;
    case "clarify":
      return result.ask;
    case "unsupported":
      return noted(UNSUPPORTED_REPLY, declines);
    case "ran": {
      const { attempts, said } = result;
      const body =
        (said.kind !== "frame" && readTrouble(attempts)) ||
        saidReply(attempts, said, declines);
      return noted(`${actionsReply(attempts)}${body}`, declines);
    }
  }
}

export function outcomeOf(result: TurnResult): Outcome {
  switch (result.kind) {
    case "unavailable":
    case "unsupported":
      return "unsupported";
    case "social":
      return "answered";
    case "clarify":
      return "clarification";
    case "ran":
      return ranOutcome(result.attempts, result.said);
  }
}

function ranOutcome(attempts: readonly Attempt[], said: Said): Outcome {
  const receipts = attempts.map((a) => a.receipt);
  if (receipts.some((r) => r.kind === "ask")) return "clarification";
  if (receipts.some((r) => r.kind === "failed")) return "failed";
  const done = receipts.filter((r) => r.kind === "done");
  if (done.length > 0)
    return done.some((r) => r.changed) ? "executed" : "unchanged";
  switch (said.kind) {
    case "receipts":
    case "reads":
    case "frame":
    case "text":
      return "answered";
    case "claimed":
    case "ungrounded":
      return "not_done";
    case "nothing":
      if (readsReply(attempts)) return "answered";
      return said.because === "empty" ? "error" : "denied";
    case "tooComplex":
      return "error";
  }
}
