"""Split segmented real recordings into train/eval (every 3rd take -> eval), idempotent.
usage: python split_real.py SEG_DIR OUT_DIR
"""
import shutil, sys
from pathlib import Path
seg, out = Path(sys.argv[1]), Path(sys.argv[2])
for split in ("train", "eval"):
    shutil.rmtree(out / split, ignore_errors=True); (out / split).mkdir(parents=True)
for sess in sorted(p for p in seg.iterdir() if p.is_dir() and p.name.startswith("pos_")):
    for i, f in enumerate(sorted(sess.glob("*.wav"))):
        shutil.copy(f, out / ("eval" if i % 3 == 2 else "train") / f.name)
for split in ("train", "eval"):
    print(split, len(list((out / split).glob("*.wav"))))
