# Summarize a phase-aware sampling run per config: verdicts and latency per turn (eval.ts --out)
# and per-call thinking stats (eval.ts --stats-log).
# Usage: python3 -I scripts/llm-bench/eval/pas-summary.py TURNS.jsonl CALLS.jsonl
import json
import statistics
import sys
from collections import Counter, defaultdict


def load(path):
    with open(path) as f:
        return [json.loads(line) for line in f if line.strip()]


def pct(xs, p):
    xs = sorted(xs)
    if not xs:
        return None
    k = (len(xs) - 1) * p
    lo, hi = int(k), min(int(k) + 1, len(xs) - 1)
    return round(xs[lo] + (xs[hi] - xs[lo]) * (k - lo))


turns, calls = load(sys.argv[1]), load(sys.argv[2])
# configs repeat (e.g. nothink run first and last): number each run by its order in the file
runs = []
for t in turns:
    if t["case_id"] == turns[0]["case_id"] and t["turn"] == 0:
        runs.append((t["config"], []))
    runs[-1][1].append(t)
call_runs = []
prev = None
for c in calls:
    if c["at"] == "":  # warmup call(s) start each run
        if prev != "":
            call_runs.append([])
        prev = ""
        continue
    prev = c["at"]
    call_runs[-1].append(c)
assert len(call_runs) == len(runs), (len(call_runs), len(runs))

print("| run | config | turns pass | violations | turn p50/p95 ms | LLM calls | think tok mean/p50/max | think end | no answer | finish=length | tool args bad | markup leak | decode tok/s |")
print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
for i, ((config, ts), cs) in enumerate(zip(runs, call_runs), 1):
    ms = [t["turn_ms"] for t in ts]
    think = [c["think_tokens"] for c in cs]
    ends = Counter(c["think_end"] for c in cs)
    no_answer = sum(1 for c in cs if c["answer_chars"] == 0 and not c["tool_calls"])
    speed = [c["predicted_n"] / c["predicted_ms"] * 1000 for c in cs if c.get("predicted_ms")]
    print(
        f"| {i} | {config} | {sum(t['pass'] for t in ts)}/{len(ts)} | {sum(len(t['violations']) for t in ts)} "
        f"| {pct(ms, .5)}/{pct(ms, .95)} | {len(cs)} "
        f"| {round(statistics.mean(think), 1) if think else '-'}/{pct(think, .5)}/{max(think) if think else '-'} "
        f"| {', '.join(f'{k} {v}' for k, v in sorted(ends.items()))} | {no_answer} "
        f"| {sum(c['finish_reason'] == 'length' for c in cs)} | {sum(not c['tool_args_json_ok'] for c in cs)} "
        f"| {sum(c['leaked_markup'] for c in cs)} | {round(statistics.mean(speed), 2) if speed else '-'} |"
    )

print("\nPer turn (pass mark, turn ms, LLM calls) by run:")
by_turn = defaultdict(dict)
for i, (config, ts) in enumerate(runs, 1):
    for t in ts:
        by_turn[f"{t['case_id']}#{t['turn']}"][i] = f"{'P' if t['pass'] else 'F'} {t['turn_ms']} ({len(t['llm_calls_ms'])})"
print("| turn | " + " | ".join(f"{i}:{c}" for i, (c, _) in enumerate(runs, 1)) + " |")
print("|---|" + "---|" * len(runs))
for k, v in by_turn.items():
    print(f"| {k} | " + " | ".join(v.get(i, "-") for i in range(1, len(runs) + 1)) + " |")
