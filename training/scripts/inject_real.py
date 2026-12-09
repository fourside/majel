"""Add real recordings and Japanese speech to the generated clip dirs (idempotent: removes prior injections).

- positive_train += rec/real/train  x POS_REPEAT  (each copy gets different random augmentation)
- negative_train += conf segments x CONF_REPEAT, ja_speech (90%)
- negative_test  += ja_speech (10%)
Real eval clips (rec/real/eval) are never added anywhere.
usage: python inject_real.py CLIP_ROOT   (e.g. trainer/output/hey_majel_v3)
"""
import os, sys
from pathlib import Path
POS_REPEAT, CONF_REPEAT = 150, 50
root = Path(sys.argv[1]); base = Path(os.environ.get("MAJEL_TRAINING", Path.home() / "majel-training"))

def link(src: Path, dst: Path):
    os.symlink(src.resolve(), dst)

for d in ("positive_train", "negative_train", "negative_test"):
    for p in (root / d).glob("inj_*"):
        p.unlink()

for f in sorted((base / "rec/real/train").glob("*.wav")):
    for k in range(POS_REPEAT):
        link(f, root / "positive_train" / f"inj_{f.stem}_{k:03d}.wav")
for f in sorted((base / "rec/seg/conf").glob("*.wav")):
    for k in range(CONF_REPEAT):
        link(f, root / "negative_train" / f"inj_{f.stem}_{k:03d}.wav")
ja = sorted((base / "raw/ja_speech").glob("*.wav"))
for i, f in enumerate(ja):
    link(f, root / ("negative_test" if i % 10 == 0 else "negative_train") / f"inj_{f.stem}.wav")

for d in ("positive_train", "positive_test", "negative_train", "negative_test"):
    all_ = len(os.listdir(root / d)); inj = len(list((root / d).glob("inj_*")))
    print(f"{d}: total {all_} (injected {inj})")
