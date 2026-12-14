import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const USAGE = `usage: node scripts/shadow/review.ts [--dir ~/majel-shadow/records] [--days 7] [--all]

Review Shadow Mode records on the Pi, where they live (never copy them into the repository).
Prints counts by path and outcome, timings, and the turns worth a human look: anything the fake
home executed, gate denials, errors, declines and drops (--all: every turn). Nothing is judged
automatically: every turn is "unjudged" until the user decides.`;

interface Event {
  type: string;
  kind?: string;
  name?: string;
  allow?: boolean;
  source?: string;
  reason?: string;
  ms?: number;
}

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

const ANSWERED_WITHOUT_MODEL = new Set(["unavailable", "social", "direct", "unsupported", "clarify"]);

export function summarize(r: ShadowRecord) {
  if (r.dropped) return { path: `dropped:${r.dropped}`, outcome: "dropped", flags: ["dropped"] };
  const ev = r.events ?? [];
  const fast = ev.find((e) => e.type === "fastpath");
  const gateFast = ev.find((e) => e.type === "gate" && e.source === "fastpath");
  const outcome = ev.find((e) => e.type === "outcome")?.kind ?? (r.error ? "exception" : "unknown");
  const route = ev.find((e) => e.type === "route")?.kind ?? "-";
  const path =
    fast?.kind === "matched" && gateFast?.allow
      ? "fastpath"
      : ev.some((e) => e.type === "proposal")
        ? "llm+tools"
        : `${ANSWERED_WITHOUT_MODEL.has(route) ? "rule" : "llm"}:${route}`;
  const flags: string[] = [];
  if ((r.executed_fake ?? []).some((e) => !e.name.startsWith("get_"))) flags.push("acted(fake)");
  if (ev.some((e) => e.type === "gate" && e.allow === false)) flags.push("gate-denied");
  if (r.error || outcome === "error") flags.push("error");
  if (["unsupported", "not_done", "denied", "failed"].includes(outcome)) flags.push(outcome);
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
  const records = files.flatMap((f) =>
    readFileSync(join(a.dir!, f), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ShadowRecord),
  );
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
