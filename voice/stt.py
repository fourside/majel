"""Local Japanese speech recognition with Kanaria v1.0 (RNN-T, ONNX, Apache-2.0).

Model: https://huggingface.co/Parakeet-Inc/kanaria (revision v1.0), files under
onnx/v1_0/: encoder.q8.onnx, decoder.onnx, joiner.onnx, tokens.txt.
On a Pi 5 the q8 encoder runs at RTF ~0.09 (a 4 s request takes ~0.35 s).
"""

from __future__ import annotations

from pathlib import Path

import kaldi_native_fbank as knf
import numpy as np
import onnxruntime as ort

SAMPLE_RATE = 16000


def _session(path: Path, threads: int) -> ort.InferenceSession:
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    return ort.InferenceSession(
        str(path), sess_options=so, providers=["CPUExecutionProvider"]
    )


def _fbank(audio: np.ndarray) -> np.ndarray:
    """80-bin Kaldi filterbank, as Kanaria's reference recognizer computes it."""
    opts = knf.FbankOptions()
    opts.frame_opts.samp_freq = SAMPLE_RATE
    opts.frame_opts.frame_length_ms = 25
    opts.frame_opts.frame_shift_ms = 10
    opts.frame_opts.dither = 0
    opts.frame_opts.snip_edges = False
    opts.frame_opts.window_type = "povey"
    opts.frame_opts.preemph_coeff = 0.97
    opts.mel_opts.num_bins = 80
    opts.mel_opts.low_freq = 20
    opts.mel_opts.high_freq = 7600
    fbank = knf.OnlineFbank(opts)
    fbank.accept_waveform(SAMPLE_RATE, (audio.astype(np.float32) / 32768).tolist())
    fbank.input_finished()
    frames = [fbank.get_frame(i) for i in range(fbank.num_frames_ready)]
    return np.asarray(frames, dtype=np.float32)


class Recognizer:
    def __init__(self, model_dir: Path, threads: int = 4) -> None:
        self._enc = _session(model_dir / "encoder.q8.onnx", threads)
        self._dec = _session(model_dir / "decoder.onnx", 1)
        self._joi = _session(model_dir / "joiner.onnx", 1)
        lines = (model_dir / "tokens.txt").read_text(encoding="utf-8").splitlines()
        self._tokens = {int(i): tok for tok, i in (ln.rsplit(" ", 1) for ln in lines)}

    def transcribe(self, audio: np.ndarray) -> str:
        """16 kHz mono int16 audio (0.09-60 s) -> text (greedy RNN-T decoding)."""
        feats = _fbank(audio)
        frames, lens = map(
            np.asarray,
            self._enc.run(
                ["encoder_out", "encoder_out_lens"],
                {"x": feats[None], "x_lens": np.array([len(feats)], dtype=np.int64)},
            ),
        )
        # two-token context: -1 = zero padding, 0 = blank
        ctx = np.array([[-1, 0]], dtype=np.int64)
        dec_out = np.asarray(self._dec.run(["decoder_out"], {"y": ctx})[0])
        out: list[str] = []
        for i in range(int(lens[0])):
            logits = np.asarray(
                self._joi.run(
                    ["logit"],
                    {"encoder_out": frames[0, i : i + 1], "decoder_out": dec_out},
                )[0]
            )
            tok = int(logits.argmax())
            if tok != 0:
                out.append(self._tokens[tok])
                ctx[0] = [ctx[0, 1], tok]
                dec_out = np.asarray(self._dec.run(["decoder_out"], {"y": ctx})[0])
        return "".join(out).replace("▁", " ").strip()
