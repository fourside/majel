#!/usr/bin/env python3
"""Write request lists for worker_client.py from fixtures.json.

make_requests.py candidates --seeds 42 7    (V1-V3 x A1,A2 for irodori-tts-v5, by voice caption)
make_requests.py corpus --voice majel [--seed 1] [--repeat 1] [--no-style]
make_requests.py warm --voice majel --ids T02 T03 T04 --repeat 10
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

FIX = json.loads((Path(__file__).parent / "fixtures.json").read_text())


def out(reqs: list[dict]) -> None:
    for r in reqs:
        print(json.dumps(r, ensure_ascii=False))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("kind", choices=["candidates", "corpus", "warm"])
    ap.add_argument("--seeds", type=int, nargs="+", default=[42])
    ap.add_argument("--seed", type=int)
    ap.add_argument("--voice", default="none")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--ids", nargs="+")
    ap.add_argument("--no-style", action="store_true")
    ap.add_argument(
        "--extra", default="{}", help="JSON merged into each request (e.g. steps)"
    )
    a = ap.parse_args()
    extra = json.loads(a.extra)
    style = FIX["style_caption"]
    reqs: list[dict] = []
    if a.kind == "candidates":
        for vid, cap in FIX["voice_captions"].items():
            for seed in a.seeds:
                for tid, text in FIX["audition_texts"].items():
                    req = {
                        "text": text,
                        "voice": "none",
                        "seed": seed,
                        "voice_caption": cap,
                        "instructions": style,
                    }
                    reqs.append(
                        {"name": f"{vid}-s{seed}-{tid}", "request": req | extra}
                    )
    else:
        texts = [t for t in FIX["texts"] if not a.ids or t["id"] in a.ids]
        for t in texts:
            req = {"text": t["text"], "voice": a.voice}
            if not a.no_style:
                req["instructions"] = style
            if a.seed is not None:
                req["seed"] = a.seed
            reqs.append(
                {
                    "name": t["id"],
                    "repeat": a.repeat if a.kind == "warm" else 1,
                    "save": True,
                    "request": req | extra,
                }
            )
    out(reqs)
    return 0


if __name__ == "__main__":
    sys.exit(main())
