import type { Analysis, Operation } from "./intent.ts";

/**
 * 実行直前の認可（Action Gate）。LLM でも高速パスでも、ツールの実行はすべてここを通す。
 * 「禁止と判定できない」ことを許可の根拠にしない: 操作の種類と、変える引数のそれぞれに、
 * 発話の中の肯定的な根拠を求める。根拠のない引数は使わないか、聞き返す。
 * 能力そのものの許可（capability policy）はツールの一覧で決まり、ここでは今回の依頼に対する許可だけを見る。
 * 自然言語の理解を保証するものではなく、ドメインの制約を守らせるためのもの
 */

export interface GateContext {
  analysis: Analysis;
  allowed: Set<string>;
  utterance: string;
  previousUtterance?: string;
}

export type GateDecision =
  | { allow: true; args: Record<string, unknown>; rewritten?: string }
  | { allow: false; reason: string };

type Args = Record<string, unknown>;

export function operationsOf(name: string): Operation[] {
  switch (name) {
    case "stop_audio":
    case "pause_audio":
    case "resume_audio":
    case "set_timer":
    case "cancel_timer":
      return [name];
    default:
      return [];
  }
}

const AUDIO_LABEL: Record<string, string> = {
  stop_audio: "停止",
  pause_audio: "一時停止",
  resume_audio: "再開",
};

const deny = (reason: string): GateDecision => ({ allow: false, reason });

export function authorize(
  call: { name: string; args: unknown },
  ctx: GateContext,
): GateDecision {
  const { analysis: a } = ctx;
  if (!ctx.allowed.has(call.name)) {
    return deny("この依頼の内容と合わないため実行しませんでした。");
  }
  if (operationsOf(call.name).some((o) => a.negatedOps.has(o))) {
    return deny("しないでと言われた操作なので実行しませんでした。");
  }
  const args = { ...((call.args ?? {}) as Args) };
  const text = ctx.utterance.normalize("NFKC");

  switch (call.name) {
    case "stop_audio":
    case "pause_audio":
    case "resume_audio":
      if (!a.audioOp) {
        return deny(
          "音を止める・一時停止する・再開する依頼ではないので実行しませんでした。",
        );
      }
      if (call.name !== a.audioOp) {
        return deny(
          `この依頼は${AUDIO_LABEL[a.audioOp]}です。${a.audioOp}を使ってください。`,
        );
      }
      return { allow: true, args: {} };
    case "cancel_timer":
      if (!a.stopsTimer) {
        return deny("タイマーを取り消す依頼ではないので実行しませんでした。");
      }
      if (a.lastDuration) {
        return deny(
          "時間が言われているので、取り消さずに set_timer で新しい時間に置き換えてください。",
        );
      }
      return { allow: true, args: {} };
    case "set_timer": {
      if (!a.lastDuration) {
        return deny(
          "時間が言われていないので、何分のタイマーか聞き返してください。",
        );
      }
      const out: Args = { duration: a.lastDuration };
      const timerClauses = text
        .split(/[、。,]|あと|それから|ついでに/)
        .filter(
          (c) =>
            c.includes(a.lastDuration!) ||
            /タイマー|名前|ラベル|計って|はかって/.test(c),
        );
      const said = [
        ...timerClauses,
        (ctx.previousUtterance ?? "").normalize("NFKC"),
      ];
      if (
        typeof args.label === "string" &&
        args.label.length > 0 &&
        said.some((c) => c.includes(args.label as string)) &&
        !/[0-9]|明るさ|画面|音楽|天気|温度/.test(args.label)
      ) {
        out.label = args.label;
      }
      const rewritten =
        args.duration !== a.lastDuration || out.label !== args.label
          ? `duration=${a.lastDuration}${out.label === undefined && args.label !== undefined ? ", label dropped" : ""}`
          : undefined;
      return { allow: true, args: out, ...(rewritten && { rewritten }) };
    }
    case "get_weather": {
      const place =
        typeof args.location_name === "string" ? args.location_name.trim() : "";
      if (place !== "" && text.includes(place)) {
        return { allow: true, args: { location_name: place } };
      }
      const hadPlace = Object.keys(args).length > 0;
      return {
        allow: true,
        args: {},
        ...(hadPlace && { rewritten: "location dropped" }),
      };
    }
    default:
      return { allow: true, args: {} };
  }
}
