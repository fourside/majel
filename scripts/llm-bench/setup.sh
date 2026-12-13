#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
usage: setup.sh
Build llama.cpp (pinned) and download the pinned GGUFs of models.tsv into $WORK
(default ~/llm-bench) on the Pi host. Re-running skips finished steps.
EOF
}
case ${1:-} in
  -h | --help) usage; exit 0 ;;
  "") ;;
  *) usage >&2; exit 2 ;;
esac

WORK=${WORK:-$HOME/llm-bench}
LLAMA_REF=v1.1.1
LLAMA_TAG_COMMIT=1579b02545274244eb159d204218d8dfab37baf0
HERE=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$WORK/models"

if [[ ! -x $WORK/.venv/bin/cmake ]]; then
  python3 -m venv "$WORK/.venv"
  "$WORK/.venv/bin/pip" install --quiet cmake ninja
fi
export PATH=$WORK/.venv/bin:$PATH

if [[ ! -d $WORK/llama.cpp ]]; then
  git clone --quiet --depth 1 --branch "$LLAMA_REF" https://github.com/ggml-org/llama.cpp "$WORK/llama.cpp"
fi
actual=$(git -C "$WORK/llama.cpp" rev-parse HEAD)
[[ $actual == "$LLAMA_TAG_COMMIT" ]] || { echo "llama.cpp HEAD $actual != $LLAMA_TAG_COMMIT" >&2; exit 1; }

build() {
  local dir=$1 kleidiai=$2
  [[ -x $WORK/llama.cpp/$dir/bin/llama-bench ]] && return
  cmake -S "$WORK/llama.cpp" -B "$WORK/llama.cpp/$dir" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DGGML_CPU_KLEIDIAI="$kleidiai" -DLLAMA_CURL=OFF -DGGML_NATIVE=ON
  cmake --build "$WORK/llama.cpp/$dir" -j3 --target llama-bench llama-server llama-cli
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
