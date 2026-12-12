#!/usr/bin/env bash
# For each model id given (default: the Q4_0 P0 set), start llama-server on 127.0.0.1,
# run probe.py against it, stop it. Server logs kept per model for template/parser checks.
# Usage: probe.sh [model_id ...]
set -euo pipefail

WORK=${WORK:-$HOME/llm-bench}
BUILD=${BUILD:-build-nokleidi} # KleidiAI was slower on A76 (no i8mm); see bench results
HERE=$(cd "$(dirname "$0")" && pwd)
PORT=8081
# extra llama-server flags, e.g. SERVER_ARGS="-ub 128 -cms 0 -cram 512"; RUN tags the results
SERVER_ARGS=${SERVER_ARGS:-}
RUN=${RUN:-default}
# prompt/cases variant: "" = baseline (prompt.json, cases.jsonl), "-v2" = prompt-v2.json, cases-v2.jsonl
VARIANT=${VARIANT:-}
mkdir -p "$WORK/results"
ids=("$@")
(( ${#ids[@]} )) || ids=(lfm25jp-q40 lfm3-qadq40 qwen35-08b-q40)

for id in "${ids[@]}"; do
  file=$(awk -F'\t' -v id="$id" '$1==id{print $4}' "$HERE/models.tsv")
  [[ -n $file ]] || { echo "FAILED unknown model $id"; continue; }
  log=$WORK/results/server-$id-$RUN.log
  "$WORK/llama.cpp/$BUILD/bin/llama-server" -m "$WORK/models/$file" --host 127.0.0.1 --port $PORT \
    -c 2048 -np 1 -t 4 -tb 4 --jinja --cache-prompt $SERVER_ARGS >"$log" 2>&1 &
  pid=$!
  trap 'kill $pid 2>/dev/null || true' EXIT
  for _ in $(seq 120); do
    curl -sf "http://127.0.0.1:$PORT/health" >/dev/null && break
    kill -0 $pid 2>/dev/null || break
    sleep 1
  done
  if ! curl -sf "http://127.0.0.1:$PORT/health" >/dev/null; then
    echo "FAILED $id server did not start"; tail -5 "$log"; kill $pid 2>/dev/null || true; continue
  fi
  python3 -I "$HERE/probe.py" --model-id "$id" --run "$RUN" --prompt "prompt$VARIANT.json" --cases "cases$VARIANT.jsonl" --out "$WORK/results/probe.jsonl" --url "http://127.0.0.1:$PORT" \
    || echo "FAILED $id probe exited $?"
  kill $pid; wait $pid 2>/dev/null || true
  trap - EXIT
done
