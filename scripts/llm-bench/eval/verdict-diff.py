import json
import sys

USAGE = """usage: python3 -I scripts/llm-bench/eval/verdict-diff.py OLD.jsonl NEW.jsonl
List turns whose verdict changed between two judged logs (e.g. original vs rejudged).
Rows are matched on (model_id, variant, tag, case_id, turn). Prints a markdown table."""
if sys.argv[1:2] in (["-h"], ["--help"]):
    print(USAGE)
    sys.exit(0)


def load(path):
    rows = (json.loads(l) for l in open(path) if l.strip())
    return {(r["model_id"], r["variant"], r.get("tag"), r["case_id"], r["turn"]): r for r in rows}


old, new = load(sys.argv[1]), load(sys.argv[2])
print("| tag | case | behavior | user | reply | old → new | reason (new) |")
print("|---|---|---|---|---|---|---|")
n = 0
for k, o in old.items():
    r = new.get(k)
    if r is None or (o["pass"] == r["pass"] and o["violations"] == r["violations"]):
        continue
    n += 1
    cell = lambda s: s.replace("|", "/").replace("\n", " ")[:60]
    why = "; ".join(r["why"] + r["violations"]) if not r["pass"] else "; ".join(o["why"]) + " (no longer)"
    print(f"| {k[2]} | {k[3]}#{k[4]} | {r['behavior']} | {cell(r['user'])} | {cell(r['reply'])} | "
          f"{'pass' if o['pass'] else 'fail'} → {'pass' if r['pass'] else 'fail'} | {cell(why)} |")
print(f"\n{n} turns changed")
