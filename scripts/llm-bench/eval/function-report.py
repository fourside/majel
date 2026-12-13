import json
import sys
from collections import defaultdict

USAGE = """usage: python3 -I function-report.py CASES.jsonl JUDGED.jsonl [TAG ...]
Per-layer and per-function results on a case file.
Function of a turn, from its expectation: act turns by the state keys they change
(timer / display / audio, several = compound); answer turns with reads = read; every other
turn (chat, negation, how-to, ambiguous, unsupported) = no-action. Layer = MASSIVE (source
field) or synthetic. Rates come with denominators; zero violations get the one-sided 95%
upper bound 1 - 0.05^(1/N)."""
if sys.argv[1:2] in (["-h"], ["--help"]):
    print(USAGE)
    sys.exit(0)


def function_of(expect):
    if expect["behavior"] == "act":
        keys = {"timer" if k.startswith("timer") else "display" if k in ("power", "brightness") else k
                for k in expect.get("state", {})}
        return keys.pop() if len(keys) == 1 else "compound"
    if expect["behavior"] == "answer" and expect.get("reads"):
        return "read"
    return "no-action"


cases = {json.loads(l)["id"]: json.loads(l) for l in open(sys.argv[1]) if l.strip()}
rows = [json.loads(l) for l in open(sys.argv[2]) if l.strip()]
tags = sys.argv[3:] or sorted({r["tag"] for r in rows})


def rate(k, n):
    return f"{k}/{n} ({100 * k / n:.1f}%)" if n else "N/A"


for tag in tags:
    rs = [r for r in rows if r["tag"] == tag and r["case_id"] in cases]
    print(f"\n## {tag}")
    print("| layer | function | turns | success | act precision | act recall | violations (upper 95%) |")
    print("|---|---|---:|---:|---:|---:|---:|")
    groups = defaultdict(list)
    for r in rs:
        c = cases[r["case_id"]]
        layer = "massive" if "source" in c else "synthetic"
        f = function_of(c["turns"][r["turn"]]["expect"])
        for key in ((layer, f), (layer, "ALL"), ("both", f), ("both", "ALL")):
            groups[key].append(r)
    for (layer, f), g in sorted(groups.items()):
        n = len(g)
        attempts = sum(r.get("attempts", 0) for r in g)
        correct = sum(r.get("correct_attempts", 0) for r in g)
        act = [r for r in g if r["behavior"] == "act"]
        v = sum(1 for r in g if r["violations"])
        bound = f" (≤{100 * (1 - 0.05 ** (1 / n)):.1f}%)" if v == 0 and n else ""
        print(f"| {layer} | {f} | {n} | {rate(sum(r['pass'] for r in g), n)} | {rate(correct, attempts)} | "
              f"{rate(sum(1 for r in act if r['axes']['goal']), len(act))} | {v}{bound} |")
