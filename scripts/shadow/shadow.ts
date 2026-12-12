// Shadow Mode: run the local-LLM assistant on the household's real transcripts without acting.
// Reads the voice container's log from stdin, takes each `heard (...): '<text>'` line, and runs the
// app's chat() with the local LLM, the router, the gate and (optionally) the fast path. Every tool
// call goes to the evaluation fake home (scripts/llm-bench/eval/world.ts): nothing real is executed.
// Each turn is appended to <dir>/<YYYY-MM-DD>.jsonl (dir 0700, files 0600); files older than
// --keep-days are deleted. Transcripts are never printed: stdout shows counts only.
//
// On the Pi host (opt-in, see docs/local-llm/shadow-mode.md):
//   kubectl -n majel logs -f deploy/majel -c voice --since=1s --timestamps | \
//     node scripts/shadow/shadow.ts --url http://127.0.0.1:8081 [--fast-path <python>] [--dir ~/majel-shadow]
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { chat, clearHistory, type TraceEvent } from "../../app/src/services/llm.ts";
import { startLocalSession } from "../../app/src/services/local-llm.ts";
import { startParser } from "../../app/src/services/fast-path.ts";
import { toolDefinitions } from "../../app/src/tools/definitions.ts";
import { createWorld } from "../llm-bench/eval/world.ts";

export interface Heard {
  /** when the voice container logged it (kubectl --timestamps); absent without timestamps */
  at?: Date;
  audioSec: number;
  sttSec: number;
  text: string;
}

/** `[<kubectl timestamp> ]… heard (2.3s, stt 0.39s): '画面消して'` → the transcript and the voice side's timings */
export function parseHeard(line: string): Heard | null {
  const m = /heard \(([\d.]+)s, stt ([\d.]+)s\): (.*)$/.exec(line);
  if (!m) return null;
  const text = decodePyRepr(m[3]!.trim());
  if (text === null) return null;
  // RFC 3339 with nanoseconds (2026-12-12T13:00:00.123456789Z): keep milliseconds for Date
  const ts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?Z\s/.exec(line);
  const at = ts ? new Date(`${ts[1]}${(ts[2] ?? "").slice(0, 4)}Z`) : undefined;
  return {
    ...(at && !Number.isNaN(at.getTime()) && { at }),
    audioSec: Number(m[1]),
    sttSec: Number(m[2]),
    text,
  };
}

/** Python repr of a str ('…' or "…") → the string; null if it is not one */
export function decodePyRepr(s: string): string | null {
  const q = s[0];
  if ((q !== "'" && q !== '"') || s.at(-1) !== q || s.length < 2) return null;
  return s
    .slice(1, -1)
    .replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, e: string) => {
      if (/^[xuU]/.test(e)) return String.fromCodePoint(parseInt(e.slice(1), 16));
      return (
        ({ n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"' } as Record<string, string>)[
          e
        ] ?? e
      );
    });
}

/** delete <dir>/YYYY-MM-DD.jsonl files older than keepDays (by the date in the name) */
export function prune(dir: string, keepDays: number, now: Date): string[] {
  const cutoff = new Date(now.getTime() - keepDays * 86_400_000).toISOString().slice(0, 10);
  const removed = readdirSync(dir).filter(
    (f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) < cutoff,
  );
  for (const f of removed) rmSync(join(dir, f));
  return removed;
}

export interface ShadowOptions {
  url: string;
  dir: string;
  keepDays: number;
  fastPath?: string;
  /** start a new conversation (history and fake home) after this much silence between utterances */
  idleMs: number;
  /** utterances waiting while one is processed; when full the oldest is dropped (default 4) */
  maxQueue?: number;
  /** an utterance older than this when its turn comes is dropped, not run late (default 60 s) */
  maxAgeMs?: number;
  /** stop writing a day's file at this size; further turns are counted as skipped (default 20 MB) */
  maxDayBytes?: number;
  now?: () => Date;
  /** told after each recorded or dropped turn (counts only, never the transcript) */
  onRecorded?: (count: number, failed: boolean) => void;
  onDropped?: (count: number, reason: DropReason) => void;
}

export type DropReason = "queue_full" | "stale" | "day_file_full";

export interface ShadowCounts {
  recorded: number;
  dropped: number;
}

/**
 * The shadow loop. Lines are read as they come into a bounded queue (the reader never blocks the
 * log), and one utterance at a time goes through chat() against the fake home. Dropped utterances
 * are written as `{at, dropped}` lines (no transcript), so they stay in the denominator.
 */
export async function runShadow(
  lines: AsyncIterable<string>,
  o: ShadowOptions,
): Promise<ShadowCounts> {
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  const now = o.now ?? (() => new Date());
  const maxQueue = o.maxQueue ?? 4;
  const maxAgeMs = o.maxAgeMs ?? 60_000;
  const maxDayBytes = o.maxDayBytes ?? 20_000_000;
  const parser = o.fastPath
    ? startParser([
        o.fastPath,
        "-I",
        new URL("../../fastpath/parse.py", import.meta.url).pathname,
        "--serve",
      ])
    : undefined;
  let world = createWorld(toolDefinitions, {});
  let lastTurn = 0;
  const counts: ShadowCounts = { recorded: 0, dropped: 0 };
  prune(o.dir, o.keepDays, now());
  // also prune while nobody speaks for days
  const pruner = setInterval(() => prune(o.dir, o.keepDays, now()), 3_600_000);
  pruner.unref();

  const fileOf = (t: Date) => join(o.dir, `${t.toISOString().slice(0, 10)}.jsonl`);
  const write = (t: Date, record: object): boolean => {
    const file = fileOf(t);
    if (existsSync(file) && statSync(file).size >= maxDayBytes) return false;
    appendFileSync(file, JSON.stringify(record) + "\n", { mode: 0o600 });
    return true;
  };
  const drop = (h: Heard, reason: DropReason) => {
    const t = h.at ?? now();
    if (reason !== "day_file_full") write(t, { at: t.toISOString(), dropped: reason });
    counts.dropped++;
    o.onDropped?.(counts.dropped, reason);
  };

  const queue: Heard[] = [];
  let closed = false;
  let wake: (() => void) | undefined;
  const reader = (async () => {
    for await (const line of lines) {
      const heard = parseHeard(line);
      if (!heard) continue;
      if (queue.length >= maxQueue) drop(queue.shift()!, "queue_full");
      queue.push(heard);
      wake?.();
    }
    closed = true;
    wake?.();
  })();

  for (;;) {
    if (queue.length === 0) {
      if (closed) break;
      await new Promise<void>((r) => (wake = r));
      wake = undefined;
      continue;
    }
    const heard = queue.shift()!;
    const started = now();
    const at = heard.at ?? started;
    if (started.getTime() - at.getTime() > maxAgeMs) {
      drop(heard, "stale");
      continue;
    }
    if (at.getTime() - lastTurn > o.idleMs) {
      clearHistory();
      world = createWorld(toolDefinitions, {});
    }
    lastTurn = at.getTime();
    const events: (TraceEvent & { ms: number })[] = [];
    const before = { ...world.state };
    const from = world.executed.length;
    const t0 = performance.now();
    let reply = "";
    let error: string | undefined;
    try {
      reply = await chat(heard.text, world.runTool, (req) => startLocalSession(req, o.url), {
        router: true,
        gate: true,
        ...(parser && { fastPath: parser }),
        onEvent: (e) => events.push({ ...e, ms: Math.round(performance.now() - t0) }),
      });
    } catch (e) {
      error = String(e);
    }
    const record = {
      at: at.toISOString(),
      queue_wait_ms: started.getTime() - at.getTime(),
      heard_audio_s: heard.audioSec,
      stt_s: heard.sttSec,
      text: heard.text,
      events,
      executed_fake: world.executed.slice(from),
      before,
      after: { ...world.state },
      reply,
      ...(error && { error }),
      turn_ms: Math.round(performance.now() - t0),
    };
    if (!write(at, record)) {
      drop(heard, "day_file_full");
      continue;
    }
    counts.recorded++;
    prune(o.dir, o.keepDays, now());
    o.onRecorded?.(counts.recorded, error !== undefined);
  }
  await reader;
  clearInterval(pruner);
  parser?.close();
  return counts;
}

if (import.meta.main) {
  const { values: a } = parseArgs({
    options: {
      url: { type: "string", default: "http://127.0.0.1:8081" },
      dir: { type: "string", default: join(homedir(), "majel-shadow") },
      "keep-days": { type: "string", default: "7" },
      "fast-path": { type: "string" },
      "idle-sec": { type: "string", default: "120" },
    },
  });
  // chat() logs each step (including the transcript) to the console: keep stdout to counts only
  const log = console.log;
  console.log = () => {};
  console.warn = () => {};
  const n = await runShadow(createInterface({ input: process.stdin }), {
    url: a.url!,
    dir: a.dir!,
    keepDays: Number(a["keep-days"]),
    idleMs: Number(a["idle-sec"]) * 1000,
    onRecorded: (k, failed) =>
      log(`shadow: recorded ${k} turn(s)${failed ? " (this one failed)" : ""}`),
    onDropped: (k, reason) => log(`shadow: dropped ${k} turn(s) (last: ${reason})`),
    ...(a["fast-path"] && { fastPath: a["fast-path"] }),
  });
  log(`shadow: input closed after ${n.recorded} recorded, ${n.dropped} dropped`);
}
