import json
import sys
from collections import defaultdict

USAGE = "usage: python3 summarize.py bench.jsonl\nbench.jsonl (from bench.sh) -> markdown table"
if sys.argv[1:2] in (["-h"], ["--help"]):
    print(USAGE)
    sys.exit(0)

rows = [json.loads(line) for line in open(sys.argv[1]) if line.strip()]

table: dict[tuple[str, str], dict] = defaultdict(dict)
for r in rows:
    b = r["bench"]
    key = (r["model_id"], r["build"])
    test = f"pp{b['n_prompt']}" if b["n_gen"] == 0 else f"tg{b['n_gen']}"
    table[key][test] = (b["avg_ts"], b["stddev_ts"])
    table[key]["rss"] = r["peak_rss_mib"]
    table[key]["size_mib"] = b["model_size"] / 2**20
    table[key]["after"] = r["host_after"]

cols = ["pp128", "pp512", "pp1024", "tg32", "tg64"]
print("| model | build | size MiB | " + " | ".join(f"{c} t/s" for c in cols) + " | peak RSS MiB | temp/throttled after |")
print("|---" * (len(cols) + 5) + "|")
for (model, build), t in sorted(table.items()):
    cells = [f"{t[c][0]:.1f} ±{t[c][1]:.1f}" if c in t else "N/A" for c in cols]
    a = t["after"]
    print(f"| {model} | {build} | {t['size_mib']:.0f} | " + " | ".join(cells) + f" | {t['rss']} | {a['temp_c']}℃ / {a['throttled']} |")
