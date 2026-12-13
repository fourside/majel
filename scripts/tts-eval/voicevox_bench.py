"""VOICEVOX baseline with the production synthesizer (voice/tts.py), for the Irodori comparison.

Run inside the voice container, which has voicevox_core and the host's models, without touching the
running listener (this loads a second Synthesizer in its own process):

  kubectl -n majel exec -i POD -c voice -- /app/.venv/bin/python - --repeat 3 --out-dir /tmp/vv < voicevox_bench.py

stdin carries this script, so the fixtures come in --fixtures-json (a JSON string). Prints one JSON line per
synthesis; ttfa_s is the first sentence, which production plays while it synthesizes the next; WAVs go to --out-dir inside the container (copy them out with kubectl cp).
"""

from __future__ import annotations

import argparse
import io
import json
import os
import resource
import sys
import time
import wave
from pathlib import Path

sys.path.insert(0, "/app")
from tts import Synthesizer, split_sentences

ap = argparse.ArgumentParser()
ap.add_argument("--repeat", type=int, default=3)
ap.add_argument("--threads", type=int, default=4)
ap.add_argument("--out-dir", default="/tmp/vv")
ap.add_argument("--fixtures-json", required=True)
a = ap.parse_args()
texts = json.loads(a.fixtures_json)
style = int(os.environ.get("VOICEVOX_STYLE", "6"))
out = Path(a.out_dir)
out.mkdir(parents=True, exist_ok=True)

t0 = time.monotonic()
syn = Synthesizer(
    Path(os.environ.get("VOICE_MODEL_DIR", "/models")) / "voicevox",
    style,
    threads=a.threads,
)
print(
    json.dumps(
        {
            "event": "start",
            "label": f"voicevox-style{style}-t{a.threads}",
            "load_s": round(time.monotonic() - t0, 3),
            "maxrss_mb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024,
        }
    ),
    flush=True,
)
for t in texts:
    for k in range(a.repeat):
        sentences = split_sentences(t["text"])
        ts = time.monotonic()
        first = None
        wavs = []
        for s in sentences:
            wavs.append(syn.synthesize(s))
            if first is None:
                first = time.monotonic() - ts
        total = time.monotonic() - ts
        audio_s = 0.0
        frames = b""
        for w in wavs:
            with wave.open(io.BytesIO(w)) as r:
                audio_s += r.getnframes() / r.getframerate()
                rate = r.getframerate()
                frames += r.readframes(r.getnframes())
        if k == 0:
            with wave.open(str(out / f"{t['id']}.wav"), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(rate)
                w.writeframes(frames)
        print(
            json.dumps(
                {
                    "event": "synth",
                    "label": f"voicevox-style{style}-t{a.threads}",
                    "name": t["id"],
                    "repeat": k,
                    "sentences": len(sentences),
                    "ttfa_s": round(first or 0.0, 3),
                    "total_s": round(total, 3),
                    "audio_s": round(audio_s, 3),
                    "rtf": round(total / audio_s, 4),
                    "maxrss_mb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
                    // 1024,
                }
            ),
            flush=True,
        )
