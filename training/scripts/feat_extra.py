"""Augment extra clips and compute openWakeWord features (same pipeline/params as train.py, total_length 32000).
usage: python feat_extra.py OUT.npy DIR[:REPEAT] ...
"""
import os, sys, glob
WORK = os.environ.get("MAJEL_TRAINING", os.path.expanduser("~/majel-training"))
sys.path.insert(0, os.path.join(WORK, "trainer"))
import compat; compat.apply_all()  # torchaudio.load resamples Piper's 22.05 kHz to 16 kHz
import torch
from openwakeword.data import augment_clips
from openwakeword.utils import compute_features_from_generator

D = os.path.join(WORK, "trainer", "data")
out = sys.argv[1]; clips = []
for spec in sys.argv[2:]:
    d, _, rep = spec.partition(":")
    clips += sorted(glob.glob(os.path.join(d, "*.wav"))) * int(rep or 1)
bg = glob.glob(f"{D}/audioset_16k/*.wav"); rirs = glob.glob(f"{D}/mit_rirs/*.wav")
print(f"{len(clips)} clips -> {out}", flush=True)
gen = augment_clips(clips, total_length=32000, batch_size=16, background_clip_paths=bg, RIR_paths=rirs)
compute_features_from_generator(gen, n_total=len(clips), clip_duration=32000, output_file=out,
                                device="gpu" if torch.cuda.is_available() else "cpu", ncpu=1)
