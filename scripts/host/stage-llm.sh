#!/bin/bash
# Stage the local LLM for the pod's llm container (k8s/base/app-deployment.yaml) on the Pi host:
# the evaluated llama-server build, its libraries and the evaluated model, root-owned and
# read-only for everyone else. Re-running it converges to the same files.
#
#   sudo scripts/host/stage-llm.sh            # on the Pi, from the repo checkout
#
# Source: ~/llm-bench (Phase 1-6 evaluation workspace): llama.cpp 1579b02, build-nokleidi
# (GGML_CPU_KLEIDIAI=OFF, OpenMP), LFM3-1.7B QAD-Q4_0.
set -euo pipefail
SRC=${SRC:-/home/fourside/llm-bench}
DEST=/opt/majel/llm
MODEL=LFM3-1.7B-QAD-Q4_0.gguf
MODEL_SHA256=43a7d09a0e9cba91b63eb7052488b9564569bddfd65754d2e426465e572a7452

echo "$MODEL_SHA256  $SRC/models/$MODEL" | sha256sum -c --quiet
install -d -o root -g root -m 0755 "$DEST" "$DEST/bin" "$DEST/lib" "$DEST/models"
install -o root -g root -m 0755 "$SRC/llama.cpp/build-nokleidi/bin/llama-server" "$DEST/bin/"
# the build's shared libraries (keep the soname symlinks) and OpenMP, which the container lacks
cp -a "$SRC"/llama.cpp/build-nokleidi/bin/lib*.so* "$DEST/lib/"
cp -aL /lib/aarch64-linux-gnu/libgomp.so.1 "$DEST/lib/"
chown -R root:root "$DEST/lib"
chmod 0644 "$DEST"/lib/*.so*
[ -f "$DEST/models/$MODEL" ] && echo "$MODEL_SHA256  $DEST/models/$MODEL" | sha256sum -c --quiet 2>/dev/null ||
  install -o root -g root -m 0644 "$SRC/models/$MODEL" "$DEST/models/"
echo "$MODEL_SHA256  $DEST/models/$MODEL" | sha256sum -c --quiet
echo "staged $DEST"
