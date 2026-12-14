import type { Analysis } from "./intent.ts";
import { type Command, isAction, type Proposal } from "./command.ts";
import type {
  ActionName,
  AudioActionName,
  ToolName,
} from "../tools/definitions.ts";
import { type Capabilities, isCapabilities } from "../tools/capabilities.ts";
import { parseDuration } from "../tools/duration.ts";

export interface GateContext {
  analysis: Analysis;
  allowed: ReadonlySet<ToolName>;
  utterance: string;
  previousUtterance?: string;
}

let mint: (command: Command) => Authorized;
let brand: (x: unknown) => boolean;

class Authorized {
  readonly #command: Command;
  private constructor(command: Command) {
    this.#command = command;
  }
  get command(): Command {
    return this.#command;
  }
  static {
    mint = (command) => new Authorized(command);
    brand = (x) => typeof x === "object" && x !== null && #command in x;
  }
}

export type { Authorized };

export function isAuthorized(x: unknown): x is Authorized {
  return brand(x);
}

export type GateDecision =
  | { allow: true; authorized: Authorized; rewritten?: string }
  | { allow: false; reason: string };

export function operationsOf(p: Proposal): ActionName[] {
  return p.kind === "set_timer" || isAction(p) ? [p.kind] : [];
}

const AUDIO_LABEL: Record<AudioActionName, string> = {
  stop_audio: "停止",
  pause_audio: "一時停止",
  resume_audio: "再開",
};

const deny = (reason: string): GateDecision => ({ allow: false, reason });

const allow = (command: Command, rewritten?: string): GateDecision => ({
  allow: true,
  authorized: mint(command),
  ...(rewritten && { rewritten }),
});

export function authorize(command: Proposal, ctx: GateContext): GateDecision {
  const { analysis: a } = ctx;
  if (!ctx.allowed.has(command.kind)) {
    return deny("この依頼の内容と合わないため実行しませんでした。");
  }
  const { speech } = a;
  if (
    speech.kind === "request" &&
    operationsOf(command).some((o) => speech.negated.has(o))
  ) {
    return deny("しないでと言われた操作なので実行しませんでした。");
  }
  const text = ctx.utterance.normalize("NFKC");

  switch (command.kind) {
    case "stop_audio":
    case "pause_audio":
    case "resume_audio":
      if (!a.audioOp) {
        return deny(
          "音を止める・一時停止する・再開する依頼ではないので実行しませんでした。",
        );
      }
      if (command.kind !== a.audioOp) {
        return deny(
          `この依頼は${AUDIO_LABEL[a.audioOp]}です。${a.audioOp}を使ってください。`,
        );
      }
      return allow(command);
    case "cancel_timer":
      if (!a.stopsTimer) {
        return deny("タイマーを取り消す依頼ではないので実行しませんでした。");
      }
      if (a.lastDuration) {
        return deny(
          "時間が言われているので、取り消さずに set_timer で新しい時間に置き換えてください。",
        );
      }
      return allow(command);
    case "set_timer": {
      const said = a.lastDuration;
      if (!said) {
        return deny(
          "時間が言われていないので、何分のタイマーか聞き返してください。",
        );
      }
      const seconds = parseDuration(said);
      if (seconds === null) {
        return deny(
          `「${said}」を時間として解釈できませんでした。何分か聞き返してください。`,
        );
      }
      const { duration } = command;
      if (duration.kind === "seconds" && duration.seconds !== seconds) {
        return deny(
          `言われた時間は「${said}」で、${duration.seconds}秒ではないので実行しませんでした。`,
        );
      }
      const timerClauses = text
        .split(/[、。,]|あと|それから|ついでに/)
        .filter(
          (c) =>
            c.includes(said) || /タイマー|名前|ラベル|計って|はかって/.test(c),
        );
      const heard = [
        ...timerClauses,
        (ctx.previousUtterance ?? "").normalize("NFKC"),
      ];
      const label = command.label;
      const grounded =
        label !== null &&
        label.length > 0 &&
        heard.some((c) => c.includes(label)) &&
        !/[0-9]|明るさ|画面|音楽|天気|温度/.test(label)
          ? label
          : null;
      const reworded =
        duration.kind !== "seconds" &&
        !(duration.kind === "words" && duration.words === said);
      return allow(
        { kind: "set_timer", seconds, label: grounded },
        reworded || grounded !== label
          ? `duration=${said}${grounded !== label ? ", label dropped" : ""}`
          : undefined,
      );
    }
    case "get_weather": {
      const place = command.place?.trim() ?? "";
      if (place !== "" && text.includes(place)) {
        return allow({ kind: "get_weather", place });
      }
      return allow(
        { kind: "get_weather", place: null },
        command.place === null ? undefined : "location dropped",
      );
    }
    case "get_current_time":
    case "get_environment":
      return allow(command);
  }
}

export function admitWithoutGate(
  command: Command,
  capabilities: Capabilities,
): Authorized | null {
  return isCapabilities(capabilities) &&
    capabilities.tools.some((t) => t.name === command.kind)
    ? mint(command)
    : null;
}
