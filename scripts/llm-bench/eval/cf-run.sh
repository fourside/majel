#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
usage (on the Pi, from the repo root): scripts/llm-bench/eval/cf-run.sh <cf-model> <out.jsonl> <max-calls> [split...]
Run the production harness (router, gate, fast path, t5, v5 labels) with a Workers AI model over the
given splits (default: every regression split and holdout-cf), resuming cases already in <out>.
Stops at a 429 or an auth error (the free allocation is spent): run it again after 00:00 UTC.
Environment:
  CF_ENV         file with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (default ~/.config/majel/cloudflare.env)
  NODE           node binary (default: node on PATH)
  FASTPATH_PY    python with hassil (default ~/majel-shadow/venv/bin/python)
  EVAL_FLAGS     extra eval.ts flags (e.g. --variant t6ro, --cases ../scripts/llm-bench/eval/cf-200.jsonl)
  HARNESS        harness flags (default: --router --gate --fast-path FASTPATH_PY; "--gate" for the gate-only arm)
  MODEL_ID       model_id recorded in each row (a repeated run: NAME#2)
EOF
}
case ${1:-} in -h | --help) usage; exit 0 ;; esac
(( $# >= 3 )) || { usage >&2; exit 2; }

MODEL=$1
OUT=$(realpath -m "$2")
BUDGET=$3
shift 3
SPLITS=("$@")
(( ${#SPLITS[@]} )) || SPLITS=(dev regression-p2 regression holdout-p3 holdout-p4 holdout-p5 holdout-p6 holdout-p7 massive-dev holdout-cf)

set -a
. "${CF_ENV:-$HOME/.config/majel/cloudflare.env}"
set +a
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$ROOT/app"

for split in "${SPLITS[@]}"; do
  used=$( { grep -hF "\"model_id\":\"${MODEL_ID:-$MODEL}\"" "$OUT" 2>/dev/null || true; } | python3 -c '
import json, sys
print(sum(len(json.loads(l)["llm_calls_ms"]) for l in sys.stdin if l.strip()))')
  left=$((BUDGET - used))
  (( left > 0 )) || { echo "budget of $BUDGET calls spent"; exit 3; }
  echo "== $split ($left calls left)"
  "${NODE:-node}" ../scripts/llm-bench/eval/eval.ts --provider workers-ai --cf-model "$MODEL" --model-id "${MODEL_ID:-$MODEL}" \
    --case-set v5 --cases ../scripts/llm-bench/eval/massive/massive-dev.jsonl --split "$split" --holdout \
    ${HARNESS:---router --gate --fast-path ${FASTPATH_PY:-$HOME/majel-shadow/venv/bin/python}} \
    --max-calls "$left" --resume --out "$OUT" ${EVAL_FLAGS:-}
done
