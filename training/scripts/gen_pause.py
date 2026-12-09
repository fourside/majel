"""Generate positives with a pause between "hey" and "majel" (v3 missed real takes with a >100 ms pause).
usage: python gen_pause.py OUT_DIR N_PER_STYLE PREFIX
"""
import glob, os, sys
PSG = os.path.join(os.environ.get("MAJEL_TRAINING", os.path.expanduser("~/majel-training")), "trainer", "data", "piper-sample-generator")
sys.path.insert(0, PSG)
from generate_samples import generate_samples
out, n, prefix = sys.argv[1], int(sys.argv[2]), sys.argv[3]
model = sorted(glob.glob(os.path.join(PSG, "models", "*.pt")))[0]
words = ["mayjell", "may jell", "meijel"]
for style, sep in (("comma", ", "), ("dots", "... ")):
    if len(glob.glob(f"{out}/{prefix}_{style}_*.wav")) >= n:
        continue
    generate_samples(text=[f"hey{sep}{w}" for w in words], output_dir=out, model=model, max_samples=n,
                     file_names=[f"{prefix}_{style}_{i:06d}.wav" for i in range(n)], batch_size=20,
                     length_scales=(0.75, 1.0, 1.25), noise_scales=(0.98,), noise_scale_ws=(0.98,),
                     auto_reduce_batch_size=True)
print(out, len(glob.glob(f"{out}/*.wav")))
