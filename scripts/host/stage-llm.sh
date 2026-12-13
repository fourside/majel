#!/bin/bash
# Stage the local LLM for the pod's llm container (k8s/base/app-deployment.yaml) on the Pi host:
# the evaluated llama-server build, its libraries and the evaluated model, root-owned and
# read-only for everyone else. Re-running it converges to the same files.
#
#   sudo scripts/host/stage-llm.sh            # on the Pi, from the repo checkout
#
# Source: ~/llm-bench (Phase 1-6 evaluation workspace): llama.cpp 1579b02, build-nokleidi
# (GGML_CPU_KLEIDIAI=OFF, OpenMP), LFM3-1.7B QAD-Q4_0. Both the server binary and the model are
# pinned by sha256, so a rebuild in ~/llm-bench cannot silently stage a different build.
# New files are written next to the old ones and swapped in by rename: a running llama-server
# keeps its mapped files (overwriting a mapped library in place can crash it).
set -euo pipefail
SRC=${SRC:-/home/fourside/llm-bench}
BUILD=$SRC/llama.cpp/build-nokleidi/bin
DEST=/opt/majel/llm
MODEL=LFM3-1.7B-QAD-Q4_0.gguf
MODEL_SHA256=43a7d09a0e9cba91b63eb7052488b9564569bddfd65754d2e426465e572a7452
SERVER_SHA256=7866f564c05cdc456882052f3c5054d7fe0800665232bcac54d9839316e0b37d
# what llama-server links from the build (ldd), plus OpenMP, which the container lacks
LIBS=(libllama-server-impl.so libllama-common.so.1 libmtmd.so.1 libllama.so.1 libggml.so.1
  libggml-base.so.1 libggml-cpu.so.1)

echo "$SERVER_SHA256  $BUILD/llama-server" | sha256sum -c --quiet
echo "$MODEL_SHA256  $SRC/models/$MODEL" | sha256sum -c --quiet
install -d -o root -g root -m 0755 "$DEST" "$DEST/bin" "$DEST/models"

# binary: copy, then rename over the old one
install -o root -g root -m 0755 "$BUILD/llama-server" "$DEST/bin/.llama-server.new"
mv -f "$DEST/bin/.llama-server.new" "$DEST/bin/llama-server"

# libraries: build a fresh directory (only what is needed, symlinks resolved), then swap it in
new=$(mktemp -d "$DEST/.lib.XXXXXX")
for l in "${LIBS[@]}"; do install -o root -g root -m 0644 "$BUILD/$l" "$new/$l"; done
install -o root -g root -m 0644 /lib/aarch64-linux-gnu/libgomp.so.1 "$new/libgomp.so.1"
chmod 0755 "$new"
if [ -d "$DEST/lib" ]; then
  mv "$DEST/lib" "$DEST/.lib.old"
fi
mv "$new" "$DEST/lib"
rm -rf "$DEST/.lib.old"

# model: copy only when missing or different (1 GB), then rename
if ! echo "$MODEL_SHA256  $DEST/models/$MODEL" | sha256sum -c --quiet 2>/dev/null; then
  install -o root -g root -m 0644 "$SRC/models/$MODEL" "$DEST/models/.$MODEL.new"
  mv -f "$DEST/models/.$MODEL.new" "$DEST/models/$MODEL"
fi
echo "$MODEL_SHA256  $DEST/models/$MODEL" | sha256sum -c --quiet
echo "staged $DEST"
