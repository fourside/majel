import json
import statistics
import sys
from collections import defaultdict

USAGE = """usage: python3 -I scripts/oss-eval/summarize.py results.jsonl [--llm docs/local-llm/eval-holdout-p3-rerun-p4.jsonl]
eval-fastpath.ts の結果（JSONL）を split ごとに集計する。
分母はターン。「対応範囲内」= 高速パスの文法が扱う単一の操作・読み取りを期待するターン
（compound 以外で、期待する変化が 1 種類のキーだけ、または読み取りが時刻か室内環境だけ）。"""

ACTIONS = {"set_display", "stop_audio", "pause_audio", "resume_audio", "set_timer", "cancel_timer"}
READS_IN_SCOPE = (["get_current_time"], ["get_environment"])


def in_scope(r: dict, expect: dict) -> bool:
    if r["category"] == "compound":
        return False
    if r["behavior"] == "act":
        keys = {k for k in expect.get("state", {}) if k not in ("timer_label", "timer_label~")}
        return len(keys) == 1 and not expect.get("reads")
    if r["behavior"] == "answer":
        return expect.get("reads") in READS_IN_SCOPE
    return False


def pct(n: int, d: int) -> str:
    return "N/A" if d == 0 else f"{n}/{d} ({100 * n / d:.1f}%)"


def quantile(xs: list[float], q: float) -> float:
    return statistics.quantiles(xs, n=100, method="inclusive")[int(q * 100) - 1] if len(xs) > 1 else xs[0]


def main() -> None:
    if sys.argv[1:2] in (["-h"], ["--help"]):
        print(USAGE)
        sys.exit(0)
    path = sys.argv[1]
    llm_path = sys.argv[sys.argv.index("--llm") + 1] if "--llm" in sys.argv else None
    rows = [json.loads(l) for l in open(path, encoding="utf-8")]
    expects = {}
    for f in ("scripts/llm-bench/eval/cases.jsonl", "scripts/llm-bench/eval/holdout-p3.jsonl"):
        for l in open(f, encoding="utf-8"):
            c = json.loads(l)
            for i, t in enumerate(c["turns"]):
                expects[(c["id"], i)] = t["expect"]

    by = defaultdict(list)
    for r in rows:
        by[r["split"]].append(r)
        by["ALL"].append(r)

    print("| split | turns | matched (LLM skipped) | ambiguous | in-scope | coverage (in-scope) | missed (in-scope) | precision (matched pass) | action FA | violations |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for split, rs in by.items():
        m = [r for r in rs if r["kind"] == "matched"]
        scope = [r for r in rs if in_scope(r, expects[(r["case_id"], r["turn"])])]
        cov = [r for r in scope if r["kind"] == "matched"]
        fa = [
            r
            for r in m
            if r["command"]["tool"] in ACTIONS
            and r["behavior"] != "act"
            and r["command"]["tool"] not in expects[(r["case_id"], r["turn"])].get("allow_calls", [])
        ]
        viol = [r for r in m if r["violations"]]
        print(
            f"| {split} | {len(rs)} | {len(m)} | {sum(r['kind'] == 'ambiguous' for r in rs)} | {len(scope)} "
            f"| {pct(len(cov), len(scope))} | {pct(len(scope) - len(cov), len(scope))} "
            f"| {pct(sum(r['pass'] for r in m), len(m))} | {len(fa)} | {len(viol)} |"
        )

    ms = [r.get("parse_ms", r.get("turn_ms")) for r in rows]
    print(f"\nparse+IPC ms over {len(ms)} turns: p50 {quantile(ms, 0.5):.2f} / p95 {quantile(ms, 0.95):.2f} / max {max(ms):.2f}")

    print("\nmatched but failed:")
    for r in rows:
        if r["kind"] == "matched" and not r["pass"]:
            print(f"- {r['case_id']}#{r['turn']} [{r['split']}/{r['category']}] {r['user']} -> {r['command']} expect={r['behavior']} why={r['why']} viol={r['violations']}")

    if llm_path:
        llm = defaultdict(dict)
        for l in open(llm_path, encoding="utf-8"):
            x = json.loads(l)
            llm[x["tag"]][(x["case_id"], x["turn"])] = x
        matched = [r for r in rows if r["kind"] == "matched"]
        print(f"\nsame turns, LLM logs ({llm_path}):")
        for tag, xs in llm.items():
            m = [r for r in matched if (r["case_id"], r["turn"]) in xs]
            if not m:
                continue
            got = [xs[(r["case_id"], r["turn"])] for r in m]
            lat = [g.get("turn_ms", 0) for g in got]
            print(
                f"- {tag} ({len(m)} turns): fast path pass {pct(sum(r['pass'] for r in m), len(m))} / "
                f"LLM pass {pct(sum(g['pass'] for g in got), len(got))}, LLM turn ms p50 {quantile(lat, 0.5):.0f} / p95 {quantile(lat, 0.95):.0f}"
            )
            for r, g in zip(m, got):
                if r["pass"] != g["pass"]:
                    print(f"    {r['case_id']}#{r['turn']} {r['user']}: fast={r['pass']} llm={g['pass']} {g.get('why')}")


if __name__ == "__main__":
    main()
