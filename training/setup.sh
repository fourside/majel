#!/usr/bin/env bash
# Build the hey_majel training workspace (idempotent; rerun after any failure).
# Workspace: $MAJEL_TRAINING (default ~/majel-training) — keep it on a Linux filesystem (WSL ext4), not /mnt/*.
# Needs: uv, git, curl, an NVIDIA GPU visible to torch (WSL2 works without nvidia-container-toolkit). ~40 GB free.
set -euo pipefail
WORK=${MAJEL_TRAINING:-$HOME/majel-training}
HERE=$(cd "$(dirname "$0")" && pwd)
TRAINER_REV=34e5690
mkdir -p "$WORK" && cd "$WORK"

# 1. trainer (openwakeword-trainer: step runner + compat patches)
[ -d trainer ] || git clone -q https://github.com/lgpearson1771/openwakeword-trainer.git trainer
git -C trainer checkout -q "$TRAINER_REV"
cp "$HERE"/configs/*.yaml trainer/configs/

# 2. Python 3.10 venv (torch 2.1.2 cu121, numpy<2, onnxruntime 1.16.3 as in the original Docker image)
[ -d .venv ] || uv venv -q --python 3.10 .venv
. .venv/bin/activate
sed 's/^webrtcvad>=.*/webrtcvad-wheels/' trainer/requirements.txt > reqs.txt  # webrtcvad needs a C compiler
uv pip install -q -r reqs.txt "numpy<2" onnxruntime==1.16.3 onnx==1.17.0 piper-tts patchelf \
  torch==2.1.2+cu121 torchaudio==2.1.2+cu121 \
  --extra-index-url https://download.pytorch.org/whl/cu121 --index-strategy unsafe-best-match
SP=$(python -c 'import site; print(site.getsitepackages()[0])')
# onnxruntime 1.16 wheels request an executable stack, which glibc >= 2.41 refuses
patchelf --clear-execstack "$SP"/onnxruntime/capi/onnxruntime_pybind11_state*.so
python -c 'import openwakeword.utils as u; u.download_models()' >/dev/null

# 3. patches
# piper-sample-generator v2 requires model=; openwakeword 0.6.0 doesn't pass it
python - "$SP/openwakeword/train.py" <<'EOF'
import sys; p = sys.argv[1]; s = open(p).read()
old = '    from generate_samples import generate_samples\n'
if 'majel: piper-sample-generator' not in s:
    new = old + ('    import functools, glob as _g  # majel: piper-sample-generator v2 requires model=\n'
                 '    generate_samples = functools.partial(generate_samples, model=sorted(_g.glob(os.path.join('
                 'config["piper_sample_generator_path"], "models", "*.pt")))[0])\n')
    assert s.count(old) == 1; open(p, 'w').write(s.replace(old, new))
EOF
# OOV target words: give ARPABET directly so openwakeword never fetches the DeepPhonemizer
# checkpoint (its S3 origin is gone; the HF mirrors are unvetted pickles)
python - trainer/oww_wrapper.py <<'EOF'
import sys; p = sys.argv[1]; s = open(p).read()
old = 'import runpy  # noqa: E402\n'
if 'majel: supply ARPABET' not in s:
    new = ('# majel: supply ARPABET for OOV target words (see training/setup.sh)\n'
           'import pronouncing  # noqa: E402\npronouncing.init_cmu()\n'
           'for _w, _p in {"mayjell": "M EY1 JH EH0 L", "meijel": "M EY1 JH AH0 L"}.items():\n'
           '    pronouncing.lookup.setdefault(_w, [_p])\n    pronouncing.pronunciations.append((_w, _p))\n'
           'pronouncing.rhyme_lookup.clear()\n\n') + old
    assert s.count(old) == 1; open(p, 'w').write(s.replace(old, new))
EOF

# 4. data
D=trainer/data; mkdir -p "$D" raw
fetch() { [ -s "$2" ] && return 0; curl -fL --retry 3 -o "$2.part" "$1"; mv "$2.part" "$2"; }
HF=https://huggingface.co/datasets/davidscripka/openwakeword_features/resolve/main
fetch "$HF/openwakeword_features_ACAV100M_2000_hrs_16bit.npy" "$D/openwakeword_features_ACAV100M_2000_hrs_16bit.npy"
fetch "$HF/validation_set_features.npy" "$D/validation_set_features.npy"
[ -d "$D/piper-sample-generator" ] || git clone -q https://github.com/rhasspy/piper-sample-generator.git "$D/piper-sample-generator"
mkdir -p "$D/piper-sample-generator/models"
fetch https://github.com/rhasspy/piper-sample-generator/releases/download/v2.0.0/en_US-libritts_r-medium.pt \
  "$D/piper-sample-generator/models/en_US-libritts_r-medium.pt"
export HF_HUB_DISABLE_PROGRESS_BARS=1
python -c 'from huggingface_hub import snapshot_download as s; s("davidscripka/MIT_environmental_impulse_responses", repo_type="dataset", allow_patterns=["16khz/*"], local_dir="raw/mit_rirs")'
python "$HERE/scripts/fetch_audioset.py" raw/audioset_16k 16          # ~8000 clips / 22 h of real-world sound
[ -n "$(ls raw/ja_speech 2>/dev/null | head -1)" ] || python "$HERE/scripts/fetch_ja_speech.py" raw/ja_speech  # 8.2 h Japanese TV speech
ln -sfn ../../raw/mit_rirs/16khz "$D/mit_rirs"
ln -sfn ../../raw/audioset_16k "$D/audioset_16k"

# 5. sanity
python - <<'EOF'
import torch, numpy, onnxruntime, openwakeword, pronouncing
print("torch", torch.__version__, "cuda", torch.cuda.is_available(), "| numpy", numpy.__version__, "| ort", onnxruntime.__version__)
EOF
echo "workspace ready: $WORK"
