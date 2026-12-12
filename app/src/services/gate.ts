import type { Analysis, Operation } from "./intent.ts";

/**
 * 実行直前の認可（Action Gate）。LLM でも高速パスでも、状態を変える操作はすべてここを通す。
 * 発話から読み取れることだけを根拠にする: 依頼に含まれる領域か、否定された操作でないか、
 * 音の操作の種類・明るさの向きが言葉と合うか。引数は発話に根拠のある値に揃える。
 * 自然言語の理解を保証するものではなく、ドメインの制約を守らせるためのもの
 */

export interface GateContext {
  analysis: Analysis;
  /** Router が許したツール */
  allowed: Set<string>;
  /** 明るさの向き（発話になければ、「もっと」のときだけ直前の依頼の向き） */
  direction: "up" | "down" | null;
}

export type GateDecision =
  | { allow: true; args: unknown; rewritten?: string }
  | { allow: false; reason: string };

type Args = Record<string, unknown>;

/** 呼び出しが行う操作（否定・向きと突き合わせる単位） */
export function operationsOf(name: string, args: unknown): Operation[] {
  const a = (args ?? {}) as Args;
  switch (name) {
    case "set_display": {
      const ops: Operation[] = [];
      if (a.power === false) ops.push("power_off");
      if (a.power === true) ops.push("power_on");
      if (a.brightness_change === "up") ops.push("brighter");
      if (a.brightness_change === "down") ops.push("darker");
      return ops;
    }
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

export function authorize(
  call: { name: string; args: unknown },
  ctx: GateContext,
): GateDecision {
  const { analysis: a } = ctx;
  if (!ctx.allowed.has(call.name)) {
    return {
      allow: false,
      reason: "この依頼の内容と合わないため実行しませんでした。",
    };
  }
  const ops = operationsOf(call.name, call.args);
  if (ops.some((o) => a.negatedOps.has(o))) {
    return {
      allow: false,
      reason: "しないでと言われた操作なので実行しませんでした。",
    };
  }
  // 音の操作は、止める・一時停止・再開の言い方があるときだけ（「この曲が好き」で止めない）
  if (AUDIO_LABEL[call.name] && !a.audioOp) {
    return {
      allow: false,
      reason:
        "音を止める・一時停止する・再開する依頼ではないので実行しませんでした。",
    };
  }
  if (call.name === "cancel_timer" && !a.stopsTimer) {
    return {
      allow: false,
      reason: "タイマーを取り消す依頼ではないので実行しませんでした。",
    };
  }
  if (a.audioOp && AUDIO_LABEL[call.name] && call.name !== a.audioOp) {
    return {
      allow: false,
      reason: `この依頼は${AUDIO_LABEL[a.audioOp]}です。${a.audioOp}を使ってください。`,
    };
  }
  let args = (call.args ?? {}) as Args;
  let rewritten: string | undefined;

  if (call.name === "set_display") {
    // 「画面消して」に power: true のような、言葉と逆向きの電源操作
    const power = args.power;
    if (
      (power === true && a.power === "off") ||
      (power === false && a.power === "on")
    ) {
      return {
        allow: false,
        reason: `この依頼は画面を${a.power === "off" ? "消す" : "つける"}ことです。power は ${a.power === "off" ? "false" : "true"} です。`,
      };
    }
    // 言った数値があれば、明るさはその値（「50%にして」に 100 が来ても 50）
    if (
      a.percent !== null &&
      args.brightness !== undefined &&
      args.brightness !== a.percent
    ) {
      args = { ...args, brightness: a.percent };
      delete args.brightness_change;
      rewritten = `brightness=${a.percent}`;
    }
  }
  if (call.name === "set_display" && ctx.direction) {
    const change = args.brightness_change;
    if (change !== undefined && change !== ctx.direction) {
      const want = ctx.direction === "up" ? "明るく" : "暗く";
      return {
        allow: false,
        reason: `この依頼は${want}することです。brightness_change は ${ctx.direction} です。`,
      };
    }
    // 数値を言っていない「暗くして」に絶対値が来たら、向きを付けて実行側で決定的に解決させる
    if (
      change === undefined &&
      args.brightness !== undefined &&
      !a.hasNumber &&
      a.percent === null
    ) {
      args = { ...args, brightness_change: ctx.direction };
      rewritten = `brightness_change=${ctx.direction}`;
    }
  }
  if (
    call.name === "set_timer" &&
    a.lastDuration &&
    args.duration !== a.lastDuration
  ) {
    // 時間は発話にある最後の言い方（「5分、いや3分」→ 3分）
    args = { ...args, duration: a.lastDuration };
    rewritten = `duration=${a.lastDuration}`;
  }
  if (call.name === "cancel_timer" && a.hasDuration && !a.stopsTimer) {
    return {
      allow: false,
      reason:
        "時間が言われているので、取り消さずに set_timer で新しい時間に置き換えてください。",
    };
  }
  return { allow: true, args, ...(rewritten && { rewritten }) };
}
