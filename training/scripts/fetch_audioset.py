"""Fetch AudioSet balanced-train shards from HF and write 16 kHz mono wav clips.

Idempotent: shards whose clips already exist are skipped; parquet is deleted after conversion.
usage: python fetch_audioset.py OUT_DIR N_SHARDS
"""
import io, os, sys
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
import numpy as np
import pyarrow.parquet as pq
import soundfile as sf
import torch, torchaudio
from huggingface_hub import hf_hub_download

out = Path(sys.argv[1]); n = int(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
tmp = out.parent / "_parquet"
for i in range(n):
    done = out / f".shard{i:02d}.done"
    if done.exists():
        continue
    f = hf_hub_download("agkphysics/AudioSet", f"data/bal_train/{i:02d}.parquet", repo_type="dataset", local_dir=tmp)
    ok = bad = 0
    pf = pq.ParquetFile(f)
    for rg in range(pf.num_row_groups):
        for row in pf.read_row_group(rg, columns=["video_id", "audio"]).to_pylist():
            try:
                wav, sr = sf.read(io.BytesIO(row["audio"]["bytes"]), dtype="float32", always_2d=True)
                x = torch.from_numpy(wav.mean(axis=1))
                if sr != 16000:
                    x = torchaudio.functional.resample(x, sr, 16000)
                sf.write(out / f"{row['video_id']}.wav", x.numpy(), 16000, subtype="PCM_16")
                ok += 1
            except Exception:
                bad += 1
    os.remove(f)
    done.touch()
    print(f"shard {i:02d}: ok={ok} bad={bad}", flush=True)
print("total wav:", len(list(out.glob("*.wav"))))
