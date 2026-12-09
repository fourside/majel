"""Cut a long recording of repeated wake-word utterances into one clip per utterance.

usage: python segment.py IN.wav OUT_DIR PREFIX
Energy detector relative to the noise floor (30 ms frames, frame RMS > 1.6 x median),
merges gaps < 300 ms, keeps 0.3–2.5 s segments, pads 250 ms. (webrtcvad missed far/quiet takes.)
"""
import sys
from pathlib import Path
import numpy as np, soundfile as sf

src, out, prefix = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
x, sr = sf.read(src, dtype="int16")
assert sr == 16000 and x.ndim == 1, (sr, x.shape)
F = 480  # 30 ms
rms = np.array([np.sqrt(np.mean(x[i:i + F].astype(np.float64) ** 2)) for i in range(0, len(x) - F, F)])
speech = rms > 1.6 * np.median(rms)

segs, start, gap = [], None, 0
for i, s in enumerate(speech):
    if s:
        start = i if start is None else start
        gap = 0
    elif start is not None:
        gap += 1
        if gap * 30 >= 300:
            segs.append((start, i - gap + 1)); start, gap = None, 0
if start is not None:
    segs.append((start, len(speech)))

out.mkdir(parents=True, exist_ok=True)
pad = int(0.25 * sr); kept = []
for a, b in segs:
    dur = (b - a) * 0.03
    if not 0.3 <= dur <= 2.5:
        continue
    lo, hi = max(0, a * F - pad), min(len(x), b * F + pad)
    p = out / f"{prefix}_{len(kept):03d}.wav"
    sf.write(p, x[lo:hi], sr, subtype="PCM_16"); kept.append(dur)
print(f"{src}: {len(segs)} voiced segments, kept {len(kept)} "
      f"(dur median {np.median(kept) if kept else 0:.2f}s, min {min(kept, default=0):.2f}, max {max(kept, default=0):.2f})")
