"""Fetch ReazonSpeech test split (Japanese TV speech, ungated mirror) and cut into 2 s, 16 kHz clips.
Used only as wake-word NEGATIVES for local training (information analysis); not redistributed.
usage: python fetch_ja_speech.py OUT_DIR
"""
import io, os, sys
from pathlib import Path
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
import numpy as np, pyarrow.parquet as pq, soundfile as sf, torch, torchaudio
from huggingface_hub import hf_hub_download

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
L = 32000
n = 0
for shard in ("test-00000-of-00002", "test-00001-of-00002"):
    f = hf_hub_download("japanese-asr/ja_asr.reazonspeech_test", f"data/{shard}.parquet", repo_type="dataset",
                        local_dir=out.parent / "_ja_parquet")
    pf = pq.ParquetFile(f)
    for rg in range(pf.num_row_groups):
        for row in pf.read_row_group(rg, columns=["audio"]).to_pylist():
            wav, sr = sf.read(io.BytesIO(row["audio"]["bytes"]), dtype="float32", always_2d=True)
            x = torch.from_numpy(wav.mean(axis=1))
            if sr != 16000:
                x = torchaudio.functional.resample(x, sr, 16000)
            x = x.numpy()
            for i in range(0, len(x) - 16000, L):  # keep chunks >= 1 s
                sf.write(out / f"ja_{n:06d}.wav", x[i:i + L], 16000, subtype="PCM_16"); n += 1
    os.remove(f)
    print(shard, "clips so far:", n, flush=True)
