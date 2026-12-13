#!/bin/bash
set -euo pipefail
usage() {
  cat <<'EOF'
usage: sudo scripts/host/stage-llm.sh   (on the Pi, from the repo checkout; SRC=~/llm-bench)
Stage the evaluated llama-server build, its libraries and model into /opt/majel/llm for the
pod's llm container, root-owned and read-only for everyone else. Re-running converges to the
same files. See docs/ops/pi-host.md.
EOF
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
esac
SRC=${SRC:-/home/fourside/llm-bench}
BUILD=$SRC/llama.cpp/build-nokleidi/bin
DEST=/opt/majel/llm
MODEL=LFM3-1.7B-QAD-Q4_0.gguf
MODEL_SHA256=43a7d09a0e9cba91b63eb7052488b9564569bddfd65754d2e426465e572a7452
SERVER_SHA256=7866f564c05cdc456882052f3c5054d7fe0800665232bcac54d9839316e0b37d
LIBS=(libllama-server-impl.so libllama-common.so.1 libmtmd.so.1 libllama.so.1 libggml.so.1
  libggml-base.so.1 libggml-cpu.so.1)

echo "$SERVER_SHA256  $BUILD/llama-server" | sha256sum -c --quiet
echo "$MODEL_SHA256  $SRC/models/$MODEL" | sha256sum -c --quiet
install -d -o root -g root -m 0755 "$DEST" "$DEST/bin" "$DEST/models"

install -o root -g root -m 0755 "$BUILD/llama-server" "$DEST/bin/.llama-server.new"
mv -f "$DEST/bin/.llama-server.new" "$DEST/bin/llama-server"

new=$(mktemp -d "$DEST/.lib.XXXXXX")
for l in "${LIBS[@]}"; do install -o root -g root -m 0644 "$BUILD/$l" "$new/$l"; done
install -o root -g root -m 0644 /lib/aarch64-linux-gnu/libgomp.so.1 "$new/libgomp.so.1"
chmod 0755 "$new"
if [ -d "$DEST/lib" ]; then
  mv "$DEST/lib" "$DEST/.lib.old"
fi
mv "$new" "$DEST/lib"
rm -rf "$DEST/.lib.old"

if ! echo "$MODEL_SHA256  $DEST/models/$MODEL" | sha256sum -c --quiet 2>/dev/null; then
  install -o root -g root -m 0644 "$SRC/models/$MODEL" "$DEST/models/.$MODEL.new"
  mv -f "$DEST/models/.$MODEL.new" "$DEST/models/$MODEL"
fi
echo "$MODEL_SHA256  $DEST/models/$MODEL" | sha256sum -c --quiet
echo "staged $DEST"
