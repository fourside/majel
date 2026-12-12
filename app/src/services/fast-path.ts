import { spawn, type ChildProcess } from "node:child_process";
import type { Command, EnvironmentField } from "./command.ts";

/**
 * 決定的な高速パス: hassil の照合器（fastpath/parse.py --serve、別プロセス）に発話を渡し、
 * 発話「全体」が文法に一致したときだけ型付きのコマンドを返す。
 * ここで返すのは提案だけで、実行するかは llm.ts が共通の Gate（gate.ts の authorize）で決める。
 * 照合器の停止・遅延・壊れた応答は "error" として返し、呼び出し側は通常の経路（LLM）に進む
 */
export type ParseResult =
  | { kind: "matched"; intent: string; command: Command }
  | { kind: "ambiguous" }
  | { kind: "unmatched" }
  /** IPC の失敗（照合の結果ではない）。未一致と区別して数える */
  | { kind: "error"; reason: string };

export interface Parser {
  parse(text: string): Promise<ParseResult>;
  close(): void;
}

const PROTOCOL = 1;
const MAX_LINE = 64 * 1024;
const FIELDS = new Set<EnvironmentField>([
  "temperature",
  "humidity",
  "pressure",
  "light",
]);

/** 照合器の Intent + slot → コマンド。想定外の形なら null（実行しない） */
export function intentToCommand(
  intent: unknown,
  slots: unknown,
): Command | null {
  const s = (
    typeof slots === "object" && slots !== null ? slots : {}
  ) as Record<string, unknown>;
  const int = (v: unknown, min: number, max: number) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max
      ? (v as number)
      : null;
  switch (intent) {
    case "GetTime":
      return { kind: "read_time" };
    case "GetEnvironment": {
      const f = s.fields;
      if (
        !Array.isArray(f) ||
        !f.every((x) => FIELDS.has(x as EnvironmentField))
      )
        return null;
      return { kind: "read_environment", fields: f as EnvironmentField[] };
    }
    case "SetTimer": {
      const seconds = int(s.seconds, 1, 24 * 3600 - 1);
      return seconds === null ? null : { kind: "set_timer", seconds };
    }
    case "CancelTimer":
      return { kind: "cancel_timer" };
    case "DisplayOff":
      return { kind: "display", power: false };
    case "DisplayOn":
      return { kind: "display", power: true };
    case "BrightnessSet": {
      const brightness = int(s.brightness, 0, 100);
      return brightness === null ? null : { kind: "display", brightness };
    }
    case "BrightnessStep":
      return s.change === "up" || s.change === "down"
        ? { kind: "display", change: s.change }
        : null;
    case "StopAudio":
      return { kind: "stop_audio" };
    case "PauseAudio":
      return { kind: "pause_audio" };
    case "ResumeAudio":
      return { kind: "resume_audio" };
  }
  return null;
}

/** 照合器の 1 行の応答を検証する（プロセスの外から来たデータとして扱う） */
export function decodeReply(
  line: string,
): { id: unknown; result: ParseResult } | null {
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof r !== "object" || r === null || r.v !== PROTOCOL) return null;
  switch (r.kind) {
    case "matched": {
      const command = intentToCommand(r.intent, r.slots);
      return {
        id: r.id,
        result: command
          ? { kind: "matched", intent: String(r.intent), command }
          : { kind: "error", reason: `bad intent ${String(r.intent)}` },
      };
    }
    case "ambiguous":
    case "unmatched":
      return { id: r.id, result: { kind: r.kind } };
    case "error":
      return { id: r.id, result: { kind: "error", reason: String(r.reason) } };
  }
  return null;
}

function isReadyLine(line: string): boolean {
  try {
    const r = JSON.parse(line) as { v?: unknown; ready?: unknown };
    return r.v === PROTOCOL && r.ready === true;
  } catch {
    return false;
  }
}

/**
 * 照合器を起動する。応答は id で突き合わせ、timeout を過ぎたら error（遅れて来た応答は捨てる）。
 * プロセスが落ちたら次の要求で起動し直す
 */
export function startParser(
  command: string[],
  opts: { timeoutMs?: number; startTimeoutMs?: number } = {},
): Parser {
  const timeoutMs = opts.timeoutMs ?? 300;
  const startTimeoutMs = opts.startTimeoutMs ?? 10_000;
  let child: ChildProcess | null = null;
  let ready: Promise<void> | null = null;
  let buffer = "";
  let nextId = 1;
  const pending = new Map<number, (r: ParseResult) => void>();

  const failAll = (reason: string) => {
    for (const resolve of pending.values()) resolve({ kind: "error", reason });
    pending.clear();
  };

  function start(): Promise<void> {
    const [cmd, ...args] = command;
    const p = spawn(cmd!, args, { stdio: ["pipe", "pipe", "inherit"] });
    child = p;
    buffer = "";
    return new Promise((resolve, reject) => {
      let isReady = false;
      // 起動しないまま待ち続けない（文法の読み込みは Pi で約 0.2 秒）
      const startTimer = setTimeout(() => {
        reject(new Error("parser did not become ready"));
        p.kill();
      }, startTimeoutMs);
      p.stdout!.setEncoding("utf8");
      p.stdout!.on("data", (chunk: string) => {
        buffer += chunk;
        if (buffer.length > MAX_LINE) {
          p.kill();
          return;
        }
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (!isReady) {
            isReady = isReadyLine(line);
            if (isReady) {
              clearTimeout(startTimer);
              resolve();
            }
            continue;
          }
          const d = decodeReply(line);
          const resolveOne =
            typeof d?.id === "number" ? pending.get(d.id) : undefined;
          if (d && resolveOne) {
            pending.delete(d.id as number);
            resolveOne(d.result);
          }
        }
      });
      p.on("error", (e) => reject(e));
      p.on("exit", (code) => {
        if (child === p) {
          child = null;
          ready = null;
        }
        failAll(`parser exited (${code})`);
        clearTimeout(startTimer);
        if (!isReady) reject(new Error(`parser exited before ready (${code})`));
      });
    });
  }

  return {
    async parse(text: string): Promise<ParseResult> {
      if (!ready) ready = start();
      try {
        // 起動（文法の読み込み）は 1 回目だけ。待ち時間は timeout に含めない
        await ready;
      } catch (e) {
        ready = null;
        return { kind: "error", reason: String(e) };
      }
      const id = nextId++;
      return new Promise<ParseResult>((resolve) => {
        pending.set(id, resolve);
        setTimeout(() => {
          if (pending.delete(id)) resolve({ kind: "error", reason: "timeout" });
        }, timeoutMs);
        child?.stdin?.write(`${JSON.stringify({ id, text })}\n`);
      });
    },
    close() {
      child?.kill();
      child = null;
      ready = null;
    },
  };
}
