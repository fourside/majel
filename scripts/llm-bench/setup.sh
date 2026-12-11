#!/usr/bin/env bash
# Build llama.cpp (pinned) and download pinned P0 GGUFs on the Pi host.
# Idempotent: re-running skips finished steps. Runs outside k8s; touches only $WORK.
set -euo pipefail

WORK=${WORK:-$HOME/llm-bench}
LLAMA_REF=v1.1.1
LLAMA_SHA=1579b02545274244eb159d204218d8dfab37baf0 # commit the annotated tag points to (not the tag object)
HERE=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$WORK/models"

# cmake from a venv so the host's packages stay untouched
if [[ ! -x $WORK/.venv/bin/cmake ]]; then
  python3 -m venv "$WORK/.venv"
  "$WORK/.venv/bin/pip" install --quiet cmake ninja
fi
export PATH=$WORK/.venv/bin:$PATH

if [[ ! -d $WORK/llama.cpp ]]; then
  git clone --quiet --depth 1 --branch "$LLAMA_REF" https://github.com/ggml-org/llama.cpp "$WORK/llama.cpp"
fi
actual=$(git -C "$WORK/llama.cpp" rev-parse HEAD)
[[ $actual == "$LLAMA_SHA" ]] || { echo "llama.cpp HEAD $actual != $LLAMA_SHA" >&2; exit 1; }

build() { # $1=dir $2=KLEIDIAI ON|OFF
  [[ -x $WORK/llama.cpp/$1/bin/llama-bench ]] && return
  cmake -S "$WORK/llama.cpp" -B "$WORK/llama.cpp/$1" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DGGML_CPU_KLEIDIAI="$2" -DLLAMA_CURL=OFF -DGGML_NATIVE=ON
  cmake --build "$WORK/llama.cpp/$1" -j3 --target llama-bench llama-server llama-cli
}
build build-kleidi ON
build build-nokleidi OFF

grep -v '^#' "$HERE/models.tsv" | while IFS=$'\t' read -r id repo rev file sha; do
  out=$WORK/models/$file
  if [[ -f $out ]] && echo "$sha  $out" | sha256sum -c --status; then continue; fi
  curl -fsSL --retry 3 -o "$out.part" "https://huggingface.co/$repo/resolve/$rev/$file"
  echo "$sha  $out.part" | sha256sum -c --quiet
  mv "$out.part" "$out"
done
echo "setup done: $WORK"
