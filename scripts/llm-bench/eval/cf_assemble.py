import json
import sys
from pathlib import Path

USAGE = """usage: python3 -I scripts/llm-bench/eval/cf_assemble.py RUNS_DIR OUT_DIR
Build the analysis files of the Cloudflare comparison from the raw runs in RUNS_DIR
(docs/local-llm/dev-runs/cloudflare): holdout-p6/p7 come from the read-only runs (*-ro.jsonl),
everything else from the main runs; then split into the regression sets (*-reg) and holdout-cf
(*-cf), and apply the blind audit (audit-verdicts.jsonl, audit-key.json) to make *-audited copies.
Then: node ../scripts/llm-bench/eval/compare.ts --base lfm3-qadq40 OUT/l0-reg-audited.jsonl OUT/glm-reg-audited.jsonl"""

READ_ONLY_SPLITS = {"holdout-p6", "holdout-p7"}
MODELS = {"l0": "L0", "glm": "GLM", "gemma": "Gemma"}


def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def write(path, items):
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in items))


def main(runs, out):
    out.mkdir(parents=True, exist_ok=True)
    key = json.loads((runs / "audit-key.json").read_text())
    verdicts = {}
    for v in rows(runs / "audit-verdicts.jsonl"):
        k = key[v["id"]]
        for side in "AB":
            verdicts[(k[side], k["case"], k["turn"])] = (v[f"{side}_ok"], v["false_completion"][side])
    for prefix, name in MODELS.items():
        main_rows = [r for r in rows(runs / f"{prefix}.jsonl") if r["split"] not in READ_ONLY_SPLITS]
        merged = main_rows + rows(runs / f"{prefix}-ro.jsonl")
        for part, keep in (("reg", lambda r: r["split"] != "holdout-cf"), ("cf", lambda r: r["split"] == "holdout-cf")):
            chosen = [r for r in merged if keep(r)]
            write(out / f"{prefix}-{part}.jsonl", chosen)
            audited = []
            for r in chosen:
                found = verdicts.get((name, r["case_id"], r["turn"]))
                if found:
                    ok, claimed = found
                    kept = [x for x in r["violations"] if not x.startswith("claims an action")]
                    r = {**r, "pass": ok, "violations": kept + (["claims an action that did not happen: (audit)"] if claimed else [])}
                audited.append(r)
            write(out / f"{prefix}-{part}-audited.jsonl", audited)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] in ("-h", "--help"):
        print(USAGE)
        sys.exit(0 if len(sys.argv) > 1 and sys.argv[1] in ("-h", "--help") else 2)
    main(Path(sys.argv[1]), Path(sys.argv[2]))
