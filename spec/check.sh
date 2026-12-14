#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
quint=(mise exec java@temurin-21 -- npx -y @informalsystems/quint@0.35.0)
checks=(
  "voice.qnt answerIsForLatestRequest waitingIsVisible spokenReplyIsShown historyPairsReplies dashboardWillClose"
  "audio.qnt atMostOneMpv stateMatchesMpv alarmOnlyWhileRinging"
)
status=0
for check in "${checks[@]}"; do
  read -r spec invariants <<<"$check"
  for inv in $invariants; do
    if out=$("${quint[@]}" verify "$spec" --backend=tlc --invariant="$inv" 2>&1); then
      echo "ok    $spec $inv"
    else
      status=1
      echo "FAIL  $spec $inv:"
      grep -oE '^State [0-9]+: <[A-Za-z]+(\([^)]*\))?' <<<"$out" | sed -E 's/^State [0-9]+: <//' | paste -sd' ' | sed 's/^/        /'
    fi
  done
done
exit $status
