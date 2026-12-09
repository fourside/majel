"""Minimal openWakeWord-compatible wake-word detector using only onnxruntime + numpy.

Reproduces openwakeword 0.6.0 streaming features (melspectrogram -> /10+2 -> 76-frame
embedding windows every 80 ms -> last 16 embeddings -> wake-word model) without the
openwakeword package (whose deps don't install on Python >= 3.13).

Library: Detector(model_dir, wake_model).process(chunk_int16_1280) -> score
CLI (Pi): python majel_wake.py --models DIR --wake hey_majel_v4.onnx --out DIR [--threshold 0.5]
  reads 16 kHz mono S16_LE from `arecord`, beeps on detection, logs JSONL and saves clips.
"""
import argparse, collections, datetime as dt, json, os, subprocess, sys, time, wave
import numpy as np
import onnxruntime as ort

CHUNK = 1280  # 80 ms


class Detector:
    def __init__(self, model_dir: str, wake_model: str):
        so = ort.SessionOptions(); so.intra_op_num_threads = 1; so.inter_op_num_threads = 1
        mk = lambda p: ort.InferenceSession(p, sess_options=so, providers=["CPUExecutionProvider"])
        self.mel = mk(os.path.join(model_dir, "melspectrogram.onnx"))
        self.emb = mk(os.path.join(model_dir, "embedding_model.onnx"))
        self.ww = mk(wake_model)
        self.ww_in = self.ww.get_inputs()[0].name
        self.n_feat = self.ww.get_inputs()[0].shape[1]
        self.reset()

    def _melspec(self, x: np.ndarray) -> np.ndarray:
        out = self.mel.run(None, {self.mel.get_inputs()[0].name: x.astype(np.float32)[None, :]})[0]
        return np.squeeze(out) / 10 + 2

    def _embed(self, mel76: np.ndarray) -> np.ndarray:
        return self.emb.run(None, {self.emb.get_inputs()[0].name: mel76.astype(np.float32)[None, :, :, None]})[0].reshape(1, 96)

    def reset(self):
        self.raw = np.zeros(0, np.int16)
        self.melbuf = np.ones((76, 32), np.float32)
        # openwakeword seeds the feature buffer with embeddings of random noise
        noise = np.random.default_rng(0).integers(-1000, 1000, 16000 * 4).astype(np.int16)
        m = self._melspec(noise)
        self.feat = np.vstack([self._embed(m[i:i + 76]) for i in range(0, m.shape[0] - 76 + 1, 8)])
        self.n = 0

    def process(self, chunk: np.ndarray) -> float:
        assert chunk.dtype == np.int16 and len(chunk) == CHUNK
        self.raw = np.concatenate([self.raw, chunk])[-(16000 * 10):]
        if len(self.raw) < 400:
            return 0.0
        self.melbuf = np.vstack([self.melbuf, self._melspec(self.raw[-(CHUNK + 160 * 3):])])[-970:]
        self.feat = np.vstack([self.feat, self._embed(self.melbuf[-76:])])[-120:]
        self.n += 1
        score = float(self.ww.run(None, {self.ww_in: self.feat[None, -self.n_feat:].astype(np.float32)})[0].ravel()[0])
        return 0.0 if self.n < 5 else score  # openwakeword zeroes the first 5 frames


def _save(path, audio):
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(audio.tobytes())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True); ap.add_argument("--wake", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--threshold", type=float, default=0.5); ap.add_argument("--near", type=float, default=0.2)
    ap.add_argument("--mic", default="plughw:CARD=Device,DEV=0"); ap.add_argument("--beep", default="")
    ap.add_argument("--speaker", default="default")
    a = ap.parse_args()
    os.makedirs(os.path.join(a.out, "clips"), exist_ok=True)
    det = Detector(a.models, a.wake)
    log = open(os.path.join(a.out, "events.jsonl"), "a", buffering=1)
    hist = collections.deque(maxlen=int(4 * 16000 / CHUNK))  # last 4 s of audio
    rec = subprocess.Popen(["arecord", "-q", "-D", a.mic, "-f", "S16_LE", "-r", "16000", "-c", "1", "-t", "raw"],
                           stdout=subprocess.PIPE)
    print(f"listening: threshold={a.threshold} near={a.near}", flush=True)
    peak, peak_t, last_fire, frames = 0.0, 0.0, -1e9, 0
    t_stat = time.time()
    while True:
        buf = rec.stdout.read(CHUNK * 2)
        if len(buf) < CHUNK * 2:
            sys.exit("arecord ended")
        chunk = np.frombuffer(buf, np.int16)
        hist.append(chunk)
        s = det.process(chunk); now = time.time(); frames += 1
        if s >= a.near and s > peak:
            peak, peak_t = s, now
        # emit one event per burst, 0.8 s after the burst's peak
        if peak and now - peak_t > 0.8:
            kind = "detect" if peak >= a.threshold and peak_t - last_fire > 2 else ("near" if peak < a.threshold else None)
            if kind:
                ts = dt.datetime.fromtimestamp(peak_t).strftime("%Y%m%d-%H%M%S")
                clip = os.path.join(a.out, "clips", f"{ts}_{kind}_{peak:.2f}.wav")
                _save(clip, np.concatenate(hist))
                log.write(json.dumps({"t": ts, "kind": kind, "score": round(peak, 3), "clip": clip}) + "\n")
                print(f"{ts} {kind} {peak:.2f}", flush=True)
                if kind == "detect":
                    last_fire = peak_t
                    if a.beep:
                        subprocess.Popen(["aplay", "-q", "-D", a.speaker, a.beep])
            peak = 0.0
        if now - t_stat > 600:
            log.write(json.dumps({"t": dt.datetime.now().strftime("%Y%m%d-%H%M%S"), "kind": "alive", "frames": frames}) + "\n")
            t_stat, frames = now, 0


if __name__ == "__main__":
    main()
