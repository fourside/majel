"""Transcribe evaluation WAVs with MAJEL's own STT (Kanaria, voice/stt.py) and report CER against the fixture text.

CER here only flags gross misreadings or garbling. Kanaria writes kanji, so it cannot tell せいぶつ from なまもの,
and it says nothing about accent or voice quality: listening decides those.

  cd voice && uv run --with numpy python ../scripts/tts-eval/asr_check.py KANARIA_DIR OUT_DIR... > asr.jsonl
OUT_DIR holds T01.wav ... T13.wav (any rate; resampled to 16 kHz).
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "voice"))
from stt import SAMPLE_RATE, Recognizer

FIX = json.loads((Path(__file__).parent / "fixtures.json").read_text())


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).lower()
    return re.sub(r"[\s、。，．,.!?！？「」]", "", s)


def cer(ref: str, hyp: str) -> float:
    r, h = norm(ref), norm(hyp)
    d = list(range(len(h) + 1))
    for i, rc in enumerate(r, 1):
        prev, d[0] = d[0], i
        for j, hc in enumerate(h, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (rc != hc))
    return d[len(h)] / max(1, len(r))


def load16k(path: Path) -> np.ndarray:
    with wave.open(str(path)) as w:
        rate, x = (
            w.getframerate(),
            np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(
                np.float32
            ),
        )
    n = int(len(x) * SAMPLE_RATE / rate)
    return np.interp(np.arange(n) * rate / SAMPLE_RATE, np.arange(len(x)), x).astype(
        np.int16
    )


def main() -> int:
    rec = Recognizer(Path(sys.argv[1]) / "onnx" / "v1_0")
    for d in map(Path, sys.argv[2:]):
        for t in FIX["texts"]:
            wav = d / f"{t['id']}.wav"
            if not wav.exists():
                continue
            hyp = rec.transcribe(load16k(wav))
            print(
                json.dumps(
                    {
                        "dir": d.name,
                        "id": t["id"],
                        "ref": t["text"],
                        "hyp": hyp,
                        "cer": round(cer(t["text"], hyp), 3),
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())
