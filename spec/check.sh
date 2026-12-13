#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
quint=(mise exec java@temurin-21 -- npx -y @informalsystems/quint@0.35.0)
status=0
for inv in answerIsForLatestRequest waitingIsVisible spokenReplyIsShown historyPairsReplies dashboardWillClose; do
  if out=$("${quint[@]}" verify voice.qnt --backend=tlc --invariant="$inv" 2>&1); then
    echo "ok    $inv"
  else
    status=1
    echo "FAIL  $inv:"
    grep -oE '^State [0-9]+: <[A-Za-z]+(\([0-9]+\))?' <<<"$out" | sed -E 's/^State [0-9]+: <//' | paste -sd' ' | sed 's/^/        /'
  fi
done
exit $status
