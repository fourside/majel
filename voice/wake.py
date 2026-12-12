"""openWakeWord-compatible wake-word scoring with only numpy + onnxruntime.

Reproduces openwakeword 0.6.0's streaming features (melspectrogram -> /10+2 ->
76-frame embedding windows every 80 ms -> last N embeddings -> wake-word model).
Scores match openwakeword.Model exactly except the first few frames after reset
(openwakeword seeds its buffer with random noise). openwakeword itself doesn't
install on Python >= 3.13 (speexdsp-ns / tflite-runtime).
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import onnxruntime as ort

CHUNK = 1280  # 80 ms at 16 kHz


def _session(path: Path) -> ort.InferenceSession:
    so = ort.SessionOptions()
    so.intra_op_num_threads = 1
    so.inter_op_num_threads = 1
    return ort.InferenceSession(
        str(path), sess_options=so, providers=["CPUExecutionProvider"]
    )


class Detector:
    def __init__(self, feature_dir: Path, wake_model: Path) -> None:
        self._mel = _session(feature_dir / "melspectrogram.onnx")
        self._emb = _session(feature_dir / "embedding_model.onnx")
        self._ww = _session(wake_model)
        self._ww_in = self._ww.get_inputs()[0].name
        self._n_feat = int(self._ww.get_inputs()[0].shape[1])
        self.reset()

    def _melspec(self, x: np.ndarray) -> np.ndarray:
        name = self._mel.get_inputs()[0].name
        out = np.asarray(self._mel.run(None, {name: x.astype(np.float32)[None, :]})[0])
        return np.squeeze(out) / 10 + 2

    def _embed(self, mel76: np.ndarray) -> np.ndarray:
        name = self._emb.get_inputs()[0].name
        out = np.asarray(
            self._emb.run(None, {name: mel76.astype(np.float32)[None, :, :, None]})[0]
        )
        return out.reshape(1, 96)

    def reset(self) -> None:
        self._raw = np.zeros(0, np.int16)
        self._melbuf = np.ones((76, 32), np.float32)
        noise = (
            np.random.default_rng(0).integers(-1000, 1000, 16000 * 4).astype(np.int16)
        )
        m = self._melspec(noise)
        self._feat = np.vstack(
            [self._embed(m[i : i + 76]) for i in range(0, m.shape[0] - 76 + 1, 8)]
        )
        self._n = 0

    def process(self, chunk: np.ndarray) -> float:
        """Score one 80 ms chunk of 16 kHz int16 mono audio."""
        if chunk.dtype != np.int16 or len(chunk) != CHUNK:
            raise ValueError(
                f"expected {CHUNK} int16 samples, got {len(chunk)} {chunk.dtype}"
            )
        self._raw = np.concatenate([self._raw, chunk])[-16000 * 10 :]
        mel = self._melspec(self._raw[-(CHUNK + 160 * 3) :])
        self._melbuf = np.vstack([self._melbuf, mel])[-970:]
        self._feat = np.vstack([self._feat, self._embed(self._melbuf[-76:])])[-120:]
        self._n += 1
        x = self._feat[None, -self._n_feat :].astype(np.float32)
        score = float(np.asarray(self._ww.run(None, {self._ww_in: x})[0]).ravel()[0])
        return 0.0 if self._n < 5 else score
