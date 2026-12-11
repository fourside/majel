#!/usr/bin/env bash
# Phase 1 screening: llama-bench for every model in models.tsv on one build.
# Usage: bench.sh <build-dir-name> [threads]   e.g. bench.sh build-kleidi 4
# Appends one JSON object per llama-bench result to $WORK/results/bench.jsonl,
# tagged with host state (temp, throttling, MemAvailable, peak RSS).
set -euo pipefail

WORK=${WORK:-$HOME/llm-bench}
BUILD=${1:?build dir}
THREADS=${2:-4}
HERE=$(cd "$(dirname "$0")" && pwd)
BIN=$WORK/llama.cpp/$BUILD/bin/llama-bench
OUT=$WORK/results/bench.jsonl
mkdir -p "$WORK/results"

host_state() {
  printf '{"temp_c":%s,"throttled":"%s","mem_available_mib":%s,"arm_mhz":%s}' \
    "$(vcgencmd measure_temp | grep -o '[0-9.]*')" \
    "$(vcgencmd get_throttled | cut -d= -f2)" \
    "$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)" \
    "$(vcgencmd measure_clock arm | awk -F= '{print int($2/1e6)}')"
}

grep -v '^#' "$HERE/models.tsv" | while IFS=$'\t' read -r id repo rev file sha; do
  # cool down between models so throttling from the previous run doesn't leak in
  while (( $(vcgencmd measure_temp | grep -o '[0-9]*' | head -1) > 60 )); do sleep 10; done
  before=$(host_state)
  tmp=$(mktemp)
  # peak RSS (KiB, includes mmapped model pages) via getrusage; /usr/bin/time isn't on the Pi
  python3 -c 'import resource,subprocess,sys
rc=subprocess.call(sys.argv[2:],stdout=open(sys.argv[1]+".stdout","w"),stderr=open(sys.argv[1]+".err","w"))
open(sys.argv[1]+".rss","w").write(str(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss))
sys.exit(rc)' "$tmp" \
    "$BIN" -m "$WORK/models/$file" -t "$THREADS" -p 128,512,1024 -n 32,64 -r 5 -o jsonl \
    || { echo "FAILED $id ($BUILD)"; tail -5 "$tmp.err"; continue; }
  after=$(host_state)
  rss=$(cat "$tmp.rss")
  while read -r line; do
    printf '{"model_id":"%s","repo":"%s","revision":"%s","sha256":"%s","build":"%s","peak_rss_mib":%d,"host_before":%s,"host_after":%s,"bench":%s}\n' \
      "$id" "$repo" "$rev" "$sha" "$BUILD" $((rss / 1024)) "$before" "$after" "$line"
  done <"$tmp.stdout" >>"$OUT"
  echo "done $id ($BUILD) rss=$((rss / 1024))MiB after=$after"
  rm -f "$tmp" "$tmp.stdout" "$tmp.rss" "$tmp.err"
done
