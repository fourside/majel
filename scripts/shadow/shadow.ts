// Shadow Mode: run the local-LLM assistant on the household's real transcripts without acting.
// Reads the voice container's log from stdin, takes each `heard (...): '<text>'` line, and runs the
// app's chat() with the local LLM, the router, the gate and (optionally) the fast path. Every tool
// call goes to the evaluation fake home (scripts/llm-bench/eval/world.ts): nothing real is executed.
// Each turn is appended to <dir>/<YYYY-MM-DD>.jsonl (dir 0700, files 0600); files older than
// --keep-days are deleted. Transcripts are never printed: stdout shows counts only.
//
// On the Pi host (opt-in, see docs/local-llm/shadow-mode.md):
//   kubectl -n majel logs -f deploy/majel -c voice --since=1s | \
//     node scripts/shadow/shadow.ts --url http://127.0.0.1:8081 [--fast-path <python>] [--dir ~/majel-shadow]
import { appendFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { chat, clearHistory, type TraceEvent } from "../../app/src/services/llm.ts";
import { startLocalSession } from "../../app/src/services/local-llm.ts";
import { startParser } from "../../app/src/services/fast-path.ts";
import { toolDefinitions } from "../../app/src/tools/definitions.ts";
import { createWorld } from "../llm-bench/eval/world.ts";

/** `heard (2.3s, stt 0.39s): '画面消して'` → the transcript and the voice side's timings */
export function parseHeard(line: string): { audioSec: number; sttSec: number; text: string } | null {
  const m = /heard \(([\d.]+)s, stt ([\d.]+)s\): (.*)$/.exec(line);
  if (!m) return null;
  const text = decodePyRepr(m[3]!.trim());
  return text === null ? null : { audioSec: Number(m[1]), sttSec: Number(m[2]), text };
}

/** Python repr of a str ('…' or "…") → the string; null if it is not one */
export function decodePyRepr(s: string): string | null {
  const q = s[0];
  if ((q !== "'" && q !== '"') || s.at(-1) !== q || s.length < 2) return null;
  return s.slice(1, -1).replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, e: string) => {
    if (/^[xuU]/.test(e)) return String.fromCodePoint(parseInt(e.slice(1), 16));
    return ({ n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"' } as Record<string, string>)[e] ?? e;
  });
}

/** delete <dir>/YYYY-MM-DD.jsonl files older than keepDays (by the date in the name) */
export function prune(dir: string, keepDays: number, now: Date): string[] {
  const cutoff = new Date(now.getTime() - keepDays * 86_400_000).toISOString().slice(0, 10);
  const removed = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) < cutoff);
  for (const f of removed) rmSync(join(dir, f));
  return removed;
}

export interface ShadowOptions {
  url: string;
  dir: string;
  keepDays: number;
  fastPath?: string;
  /** start a new conversation (history and fake home) after this much silence */
  idleMs: number;
  now?: () => Date;
  /** told after each recorded turn (counts only, never the transcript) */
  onRecorded?: (count: number, failed: boolean) => void;
}

/** the shadow loop over transcript lines; returns how many turns were recorded */
export async function runShadow(lines: AsyncIterable<string>, o: ShadowOptions): Promise<number> {
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  const now = o.now ?? (() => new Date());
  const parser = o.fastPath ? startParser([o.fastPath, "-I", new URL("../../fastpath/parse.py", import.meta.url).pathname, "--serve"]) : undefined;
  let world = createWorld(toolDefinitions, {});
  let lastTurn = 0;
  let recorded = 0;
  prune(o.dir, o.keepDays, now());
  for await (const line of lines) {
    const heard = parseHeard(line);
    if (!heard) continue;
    const t = now();
    if (t.getTime() - lastTurn > o.idleMs) {
      clearHistory();
      world = createWorld(toolDefinitions, {});
    }
    lastTurn = t.getTime();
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
      at: t.toISOString(),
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
    const day = t.toISOString().slice(0, 10);
    appendFileSync(join(o.dir, `${day}.jsonl`), JSON.stringify(record) + "\n", { mode: 0o600 });
    recorded++;
    prune(o.dir, o.keepDays, t);
    o.onRecorded?.(recorded, error !== undefined);
  }
  parser?.close();
  return recorded;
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
    onRecorded: (k, failed) => log(`shadow: recorded ${k} turn(s)${failed ? " (this one failed)" : ""}`),
    ...(a["fast-path"] && { fastPath: a["fast-path"] }),
  });
  log(`shadow: input closed after ${n} turn(s)`);
}
