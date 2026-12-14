import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { TraceEvent } from "../../app/src/services/llm.ts";

const USAGE = `usage: node scripts/shadow/review.ts [--dir ~/majel-shadow/records] [--days 7] [--all]

Review Shadow Mode records on the Pi, where they live (never copy them into the repository).
Prints counts by path and outcome, timings, and the turns worth a human look: anything the fake
home executed, gate denials, errors, declines, partial turns and drops (--all: every turn). Nothing is judged
automatically: every turn is "unjudged" until the user decides.`;

type Event = TraceEvent & { ms?: number };

export interface ShadowRecord {
  at: string;
  dropped?: string;
  text?: string;
  events?: Event[];
  executed_fake?: { name: string; args: unknown }[];
  reply?: string;
  error?: string;
  turn_ms?: number;
  queue_wait_ms?: number;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

const EVENT_SHAPE: Record<Event["type"], (e: Record<string, unknown>) => boolean> = {
  route: (e) => typeof e.kind === "string",
  memory: (e) => typeof e.count === "number",
  proposal: (e) => typeof e.name === "string",
  fastpath: (e) => isObject(e.parsed) && typeof e.parsed.kind === "string",
  gate: (e) => typeof e.source === "string" && isObject(e.verdict) && typeof e.verdict.allow === "boolean",
  exec: (e) => typeof e.name === "string" && isObject(e.receipt),
  outcome: (e) => typeof e.kind === "string",
  verify: (e) => typeof e.decision === "string",
};

function isEvent(x: unknown): x is Event {
  return isObject(x) && typeof x.type === "string" && x.type in EVENT_SHAPE && EVENT_SHAPE[x.type as Event["type"]](x);
}

function isRecord(x: unknown): x is ShadowRecord {
  if (!isObject(x) || typeof x.at !== "string") return false;
  const fake = x.executed_fake;
  const fakeOk = fake === undefined || (Array.isArray(fake) && fake.every((e) => isObject(e) && typeof e.name === "string"));
  return fakeOk && (x.events === undefined || (Array.isArray(x.events) && x.events.every(isEvent)));
}

export function readRecords(lines: readonly string[]): { records: ShadowRecord[]; skipped: number } {
  const records: ShadowRecord[] = [];
  let skipped = 0;
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      parsed = null;
    }
    if (isRecord(parsed)) records.push(parsed);
    else skipped++;
  }
  return { records, skipped };
}

const ANSWERED_WITHOUT_MODEL = new Set(["unavailable", "social", "direct", "unsupported", "clarify"]);

export function summarize(r: ShadowRecord) {
  if (r.dropped) return { path: `dropped:${r.dropped}`, outcome: "dropped", flags: ["dropped"] };
  const ev = r.events ?? [];
  const fast = ev.find((e) => e.type === "fastpath");
  const gateFast = ev.filter((e) => e.type === "gate").find((e) => e.source === "fastpath");
  const outcome = ev.find((e) => e.type === "outcome")?.kind ?? (r.error ? "exception" : "unknown");
  const route = ev.find((e) => e.type === "route")?.kind ?? "-";
  const path =
    fast?.parsed.kind === "matched" && gateFast?.verdict.allow
      ? "fastpath"
      : ev.some((e) => e.type === "proposal")
        ? "llm+tools"
        : `${ANSWERED_WITHOUT_MODEL.has(route) ? "rule" : "llm"}:${route}`;
  const flags: string[] = [];
  if ((r.executed_fake ?? []).some((e) => !e.name.startsWith("get_"))) flags.push("acted(fake)");
  if (ev.some((e) => e.type === "gate" && !e.verdict.allow)) flags.push("gate-denied");
  if (r.error || outcome === "error") flags.push("error");
  if (["unsupported", "not_done", "denied", "failed", "partial"].includes(outcome)) flags.push(outcome);
  return { path, outcome, flags };
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN;
};

if (import.meta.main) {
  const { values: a } = parseArgs({
    options: {
      dir: { type: "string", default: join(homedir(), "majel-shadow", "records") },
      days: { type: "string", default: "7" },
      all: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (a.help) {
    console.log(USAGE);
    process.exit(0);
  }
  const since = new Date(Date.now() - Number(a.days) * 86_400_000).toISOString().slice(0, 10);
  const files = readdirSync(a.dir!)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) >= since)
    .sort();
  const { records, skipped } = readRecords(
    files.flatMap((f) => readFileSync(join(a.dir!, f), "utf8").split("\n").filter(Boolean)),
  );
  if (skipped > 0) console.log(`skipped ${skipped} records in an older or unknown format`);
  const rows = records.map((r) => ({ r, s: summarize(r) }));
  const count = (key: (x: (typeof rows)[number]) => string) => {
    const m = new Map<string, number>();
    for (const x of rows) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
    return [...m]
      .sort((p, q) => q[1] - p[1])
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
  };
  const done = rows.filter((x) => !x.r.dropped);
  console.log(
    `records: ${records.length} (${files[0] ?? "-"} … ${files.at(-1) ?? "-"}), all unjudged`,
  );
  console.log(`path:    ${count((x) => x.s.path)}`);
  console.log(`outcome: ${count((x) => x.s.outcome)}`);
  const turn = done.map((x) => x.r.turn_ms ?? 0);
  const wait = done.map((x) => x.r.queue_wait_ms ?? 0);
  console.log(
    `turn ms p50/p95: ${pct(turn, 0.5)}/${pct(turn, 0.95)}   queue wait ms p50/p95: ${pct(wait, 0.5)}/${pct(wait, 0.95)}`,
  );
  console.log("");
  for (const { r, s } of rows) {
    if (!a.all && s.flags.length === 0) continue;
    const acted = (r.executed_fake ?? [])
      .map((e) => `${e.name}${JSON.stringify(e.args)}`)
      .join(" ");
    console.log(`${r.at}  [${s.flags.join(",") || "-"}] ${s.path}`);
    if (r.text !== undefined) console.log(`  heard: ${r.text}`);
    if (acted) console.log(`  fake:  ${acted}`);
    if (r.reply !== undefined) console.log(`  reply: ${r.reply}`);
    if (r.error) console.log(`  error: ${r.error}`);
  }
}
