#!/usr/bin/env bash
# For each model id given (default: the Q4_0 P0 set), start llama-server on 127.0.0.1,
# run probe.py against it, stop it. Server logs kept per model for template/parser checks.
# Usage: probe.sh [model_id ...]
set -euo pipefail

WORK=${WORK:-$HOME/llm-bench}
BUILD=${BUILD:-build-kleidi}
HERE=$(cd "$(dirname "$0")" && pwd)
PORT=8081
mkdir -p "$WORK/results"
ids=("$@")
(( ${#ids[@]} )) || ids=(lfm25jp-q40 lfm3-qadq40 qwen35-08b-q40)

for id in "${ids[@]}"; do
  file=$(awk -F'\t' -v id="$id" '$1==id{print $4}' "$HERE/models.tsv")
  [[ -n $file ]] || { echo "FAILED unknown model $id"; continue; }
  log=$WORK/results/server-$id.log
  "$WORK/llama.cpp/$BUILD/bin/llama-server" -m "$WORK/models/$file" --host 127.0.0.1 --port $PORT \
    -c 2048 -np 1 -t 4 -tb 4 --jinja --cache-prompt >"$log" 2>&1 &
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
  python3 -I "$HERE/probe.py" --model-id "$id" --out "$WORK/results/probe.jsonl" --url "http://127.0.0.1:$PORT" \
    || echo "FAILED $id probe exited $?"
  kill $pid; wait $pid 2>/dev/null || true
  trap - EXIT
done
