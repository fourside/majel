#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
usage (on the Pi, from the repo root): scripts/llm-bench/eval/l0-run.sh <out.jsonl> [split...]
Run the production harness with the local LFM3 (the same llama.cpp build, model and flags as the
production llm container) over the given splits (default: every regression split and holdout-cf),
resuming cases already in <out>. Starts its own llama-server on 127.0.0.1:${L0_PORT:-8091} and stops it.
Writes next to <out>: <out>.server.log (llama-server timings), <out>.pi.tsv (temperature, throttling,
load every 30 s) and <out>.mem (the server's VmHWM / VmRSS at the end).
Environment:
  BENCH        llm-bench directory (default ~/llm-bench)
  NODE         node binary (default: node on PATH)
  FASTPATH_PY  python with hassil (default ~/majel-shadow/venv/bin/python)
  EVAL_FLAGS   extra eval.ts flags (e.g. --variant t6ro, --cases ../scripts/llm-bench/eval/cf-200.jsonl)
  HARNESS      harness flags (default: --router --gate --fast-path FASTPATH_PY; "--gate" for the gate-only arm)
  MODEL_ID     model_id recorded in each row (default lfm3-qadq40)
EOF
}
case ${1:-} in -h | --help) usage; exit 0 ;; esac
(( $# >= 1 )) || { usage >&2; exit 2; }

OUT=$(realpath -m "$1")
shift
SPLITS=("$@")
(( ${#SPLITS[@]} )) || SPLITS=(dev regression-p2 regression holdout-p3 holdout-p4 holdout-p5 holdout-p6 holdout-p7 massive-dev holdout-cf)
BENCH=${BENCH:-$HOME/llm-bench}
PORT=${L0_PORT:-8091}
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)

"$BENCH/llama.cpp/build-nokleidi/bin/llama-server" -m "$BENCH/models/LFM3-1.7B-QAD-Q4_0.gguf" \
  --host 127.0.0.1 --port "$PORT" -c 4096 -np 1 -t 4 -tb 4 --jinja --cache-prompt -cram 512 \
  >> "$OUT.server.log" 2>&1 &
server=$!
( while sleep 30; do
    printf '%s\t%s\t%s\t%s\n' "$(date -Is)" "$(vcgencmd measure_temp)" "$(vcgencmd get_throttled)" "$(cut -d' ' -f1-3 /proc/loadavg)"
  done >> "$OUT.pi.tsv" ) &
sampler=$!
cleanup() {
  grep -E 'VmHWM|VmRSS' "/proc/$server/status" > "$OUT.mem" 2>/dev/null || true
  kill "$sampler" "$server" 2>/dev/null || true
}
trap cleanup EXIT
for _ in $(seq 120); do curl -sf "http://127.0.0.1:$PORT/health" > /dev/null && break; sleep 1; done

cd "$ROOT/app"
for split in "${SPLITS[@]}"; do
  echo "== $split"
  "${NODE:-node}" ../scripts/llm-bench/eval/eval.ts --provider local --url "http://127.0.0.1:$PORT" --model-id "${MODEL_ID:-lfm3-qadq40}" \
    --case-set v5 --cases ../scripts/llm-bench/eval/massive/massive-dev.jsonl --split "$split" --holdout \
    ${HARNESS:---router --gate --fast-path ${FASTPATH_PY:-$HOME/majel-shadow/venv/bin/python}} \
    --resume --out "$OUT" ${EVAL_FLAGS:-}
done
