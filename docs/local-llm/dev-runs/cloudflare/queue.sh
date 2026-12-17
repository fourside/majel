#!/usr/bin/env bash
set -uo pipefail
export PATH=$HOME/majel-shadow/node/bin:$PATH
R=$HOME/cf-runs
E=scripts/llm-bench/eval
S200="--cases ../scripts/llm-bench/eval/cf-200.jsonl"
while kill -0 1100576 2>/dev/null; do sleep 30; done
cd ~/majel-cloudflare && git pull -q && git log --oneline -1
echo "== $(date -Is) L0 read-only p6/p7"
EVAL_FLAGS="--variant t6ro" $E/l0-run.sh $R/l0-ro.jsonl holdout-p6 holdout-p7
echo "== $(date -Is) L0 gate-only cf-200"
HARNESS="--gate" EVAL_FLAGS="$S200" $E/l0-run.sh $R/l0-gate.jsonl cf-200
echo "== $(date -Is) GLM read-only p6/p7"
EVAL_FLAGS="--variant t6ro" $E/cf-run.sh glm-4.7-flash $R/glm-ro.jsonl 600 holdout-p6 holdout-p7
echo "== $(date -Is) waiting for the free allocation to reset (00:05 UTC)"
while [ "$(date -u +%H%M)" != "0005" ]; do sleep 20; done
echo "== $(date -Is) GLM read-only p6/p7 (resume)"
EVAL_FLAGS="--variant t6ro" $E/cf-run.sh glm-4.7-flash $R/glm-ro.jsonl 600 holdout-p6 holdout-p7
echo "== $(date -Is) GLM rerun cf-200"
MODEL_ID="glm-4.7-flash#2" EVAL_FLAGS="$S200" $E/cf-run.sh glm-4.7-flash $R/glm-rerun.jsonl 400 cf-200
echo "== $(date -Is) GLM gate-only cf-200"
HARNESS="--gate" EVAL_FLAGS="$S200" $E/cf-run.sh glm-4.7-flash $R/glm-gate.jsonl 600 cf-200
echo "== $(date -Is) GLM max_tokens 256 cf-200"
MODEL_ID="glm-4.7-flash@256" EVAL_FLAGS="$S200 --max-tokens 256" $E/cf-run.sh glm-4.7-flash $R/glm-256.jsonl 400 cf-200
echo "== $(date -Is) done"
