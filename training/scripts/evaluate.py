"""Evaluate an openWakeWord model on real recordings.

usage: python evaluate.py MODEL(.onnx|builtin name) --pos DIR... --neg WAV... [--fp-features NPY]
  recall  : fraction of positive clips whose max score >= threshold (clip padded with 1 s silence each side)
  FP/hour : on long negative recordings, activations >= threshold with a 2 s refractory period
  FP/hour (features): on openWakeWord's validation_set_features.npy (~11.3 h of speech/noise/music)
"""
import argparse, glob, os
import numpy as np, soundfile as sf
from openwakeword.model import Model

TH = [0.1, 0.2, 0.3, 0.5, 0.7, 0.9]
ap = argparse.ArgumentParser()
ap.add_argument("model"); ap.add_argument("--pos", nargs="*", default=[]); ap.add_argument("--neg", nargs="*", default=[])
ap.add_argument("--fp-features")
a = ap.parse_args()
m = Model(wakeword_models=[a.model], inference_framework="onnx")
key = list(m.models.keys())[0]

def scores(x):
    m.reset()
    return np.array([m.predict(x[i:i + 1280])[key] for i in range(0, len(x) - 1280 + 1, 1280)])

def load(p):
    x, sr = sf.read(p, dtype="int16"); assert sr == 16000; return x if x.ndim == 1 else x[:, 0]

print(f"model: {a.model}")
if a.pos:
    clips = sorted(f for d in a.pos for f in glob.glob(os.path.join(d, "*.wav")))
    sil = np.zeros(16000, np.int16)
    mx = np.array([scores(np.concatenate([sil, load(c), sil])).max() for c in clips])
    print(f"positives: n={len(clips)} max-score median={np.median(mx):.3f}")
    print("  recall  " + "  ".join(f"@{t}={np.mean(mx >= t):.2f}" for t in TH))
for n in a.neg:
    s = scores(load(n)); hrs = len(s) * 0.08 / 3600
    def events(t):
        c, last = 0, -1e9
        for i in np.flatnonzero(s >= t):
            if i - last > 25: c += 1
            last = i
        return c
    print(f"negative {os.path.basename(n)} ({hrs*60:.1f} min): " + "  ".join(f"@{t}={events(t)/hrs:.1f}/h" for t in TH))
if a.fp_features:
    feats = np.load(a.fp_features, mmap_mode="r")  # (N, 96) embeddings stream
    sess = m.models[key]; inp = sess.get_inputs()[0]; win = inp.shape[1]
    w = np.lib.stride_tricks.sliding_window_view(feats, (win, 96))[:, 0].astype(np.float32)
    s = np.array([sess.run(None, {inp.name: w[i:i + 1]})[0].ravel()[0] for i in range(len(w))])
    hrs = 11.3
    def events(t):
        c, last = 0, -1e9
        for i in np.flatnonzero(s >= t):
            if i - last > 25: c += 1
            last = i
        return c
    print("val features (11.3 h): " + "  ".join(f"@{t}={events(t)/hrs:.2f}/h" for t in TH))
