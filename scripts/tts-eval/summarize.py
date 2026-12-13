#!/usr/bin/env python3
"""Aggregate worker_client.py / voicevox_bench.py result lines into a Markdown table per label.

  summarize.py RESULTS.jsonl... [--ids T01 T02 T03]
Columns: n, failures, TTFA p50/p95/max, total p50, RTF p50 (time/audio; lower is better), cold start, peak PSS/HWM.
"""

from __future__ import annotations

import argparse
import json
import statistics
from collections import defaultdict
from pathlib import Path


def pct(xs: list[float], p: float) -> float:
    xs = sorted(xs)
    if not xs:
        return float("nan")
    k = (len(xs) - 1) * p
    lo, hi = int(k), min(int(k) + 1, len(xs) - 1)
    return xs[lo] + (xs[hi] - xs[lo]) * (k - lo)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--ids", nargs="+")
    a = ap.parse_args()
    synth: dict[str, list[dict]] = defaultdict(list)
    start: dict[str, dict] = {}
    for f in a.files:
        for line in Path(f).read_text().splitlines():
            r = json.loads(line)
            if r.get("event") == "start":
                start[r["label"]] = r
            elif r.get("event") == "synth" and (not a.ids or r["name"] in a.ids):
                synth[r["label"]].append(r)
    print(
        "| label | n | fail | TTFA p50 | TTFA p95 | TTFA max | total p50 | RTF p50 | cold start s | peak mem MB |"
    )
    print("|---|---|---|---|---|---|---|---|---|---|")
    for label, rs in synth.items():
        ok = [r for r in rs if r.get("status", "end") == "end"]
        tt = [r["ttfa_s"] for r in ok if r.get("ttfa_s") is not None]
        s = start.get(label, {})
        cold = s.get("spawn_to_ready_s", s.get("load_s"))
        mem = max(
            (
                r.get("pss_peak_mb") or r.get("hwm_mb") or r.get("maxrss_mb") or 0
                for r in ok
            ),
            default=0,
        )
        print(
            f"| {label} | {len(rs)} | {len(rs) - len(ok)} | {pct(tt, 0.5):.2f} | {pct(tt, 0.95):.2f} | {max(tt):.2f} | "
            f"{statistics.median(r['total_s'] for r in ok):.2f} | {statistics.median(r['rtf'] for r in ok):.2f} | "
            f"{cold if cold is not None else '-'} | {mem if mem >= 50 else '-'} |"
        )


if __name__ == "__main__":
    main()
