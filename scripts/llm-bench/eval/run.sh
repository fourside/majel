#!/usr/bin/env bash
# Start llama-server on the Pi for one model, tunnel to it, run eval.ts for each variant, stop.
# Usage (from repo root): scripts/llm-bench/eval/run.sh <model_id> <split> <variant>...
#   RUN_CMD='python3 -I ../scripts/llm-bench/eval/empty-probe.py ...' run.sh <model_id> - -  runs a probe instead
# Server flags per model live here so every run of a model uses the same settings.
set -euo pipefail

MODEL_ID=$1
SPLIT=$2
shift 2
VARIANTS=("$@")
HOST=${PI_HOST:-majel}
PORT=18081
OUT=${OUT:-docs/local-llm/eval.jsonl}
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)

# One llama-server on the Pi at a time, across sessions and worktrees on this machine: wait for
# the lock (held until this script exits). Use the same lock for any other Pi measurement.
exec 9>"${MAJEL_PI_LOCK:-$HOME/.cache/majel-pi.lock}"
flock 9

file=$(awk -F'\t' -v id="$MODEL_ID" '$1==id{print $4}' "$ROOT/scripts/llm-bench/models.tsv")
[[ -n $file ]] || { echo "unknown model $MODEL_ID" >&2; exit 1; }
args="-c 4096 -np 1 -t 4 -tb 4 --jinja --cache-prompt -cram 512"
# LFM2.5 (hybrid conv) reuses the prompt cache only at checkpoints: make them fine-grained
[[ $MODEL_ID == lfm25* ]] && args="$args -ub 32 -cms 0"
# extra server flags for an experiment (e.g. SERVER_ARGS_EXTRA="-np 2" so a verifier request does not
# evict the main conversation's prompt cache); recorded in the run's log by the caller
args="$args ${SERVER_ARGS_EXTRA:-}"

ssh "$HOST" "cd ~/llm-bench && (nohup llama.cpp/build-nokleidi/bin/llama-server -m models/$file \
  --host 127.0.0.1 --port 8081 $args > results/server-eval-$MODEL_ID.log 2>&1 & echo \$! > eval-server.pid) && \
  for i in \$(seq 90); do curl -sf http://127.0.0.1:8081/health >/dev/null && exit 0; sleep 1; done; exit 1"
ssh -f -N -o ExitOnForwardFailure=yes -M -S /tmp/llm-eval-tunnel.sock -L $PORT:127.0.0.1:8081 "$HOST"
cleanup() {
  # peak resident memory of the server for this run (includes mmapped model pages)
  ssh "$HOST" 'grep -E "VmHWM|VmRSS" /proc/$(cat ~/llm-bench/eval-server.pid)/status' | sed "s/^/SERVER $MODEL_ID /" || true
  ssh -S /tmp/llm-eval-tunnel.sock -O exit "$HOST" 2>/dev/null || true
  ssh "$HOST" 'kill $(cat ~/llm-bench/eval-server.pid) && rm ~/llm-bench/eval-server.pid' || true
}
trap cleanup EXIT

[[ $OUT == /* ]] && OUT_PATH=$OUT || OUT_PATH=$ROOT/$OUT
cd "$ROOT/app"
# RUN_CMD: run this instead of eval.ts against the tunnelled server (diagnosis probes); URL is exported
if [[ -n ${RUN_CMD:-} ]]; then URL=http://127.0.0.1:$PORT bash -c "$RUN_CMD"; exit; fi
for v in "${VARIANTS[@]}"; do
  node ../scripts/llm-bench/eval/eval.ts --model-id "$MODEL_ID" --variant "$v" --split "$SPLIT" \
    --url "http://127.0.0.1:$PORT" --out "$OUT_PATH" ${EVAL_FLAGS:-}
done
