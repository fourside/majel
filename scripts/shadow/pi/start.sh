#!/bin/bash
# Start Shadow Mode on the Pi host (see docs/local-llm/shadow-mode.md). Run from anywhere; needs
# ~/majel-shadow/{node,repo,venv} and ~/llm-bench/models. Stop with stop.sh.
#
#   host:     kubectl logs (voice, --timestamps) ──> FIFO
#   sandbox:  unshare -rn (own network namespace: loopback only, no k8s API, no internet), nice 19
#               llama-server 127.0.0.1:8091  <──  node --permission shadow.ts  <──  FIFO
set -euo pipefail
D=/home/fourside/majel-shadow
umask 077
mkdir -p "$D/records"
[ -p "$D/in.fifo" ] || mkfifo -m 600 "$D/in.fifo"
touch "$D/RUN"

# sandbox: its stdout (counts and errors only) goes to out-YYYY-MM-DD.log, pruned after 7 days
setsid -f bash -c '
  echo $$ > '"$D"'/sandbox.pgid
  nice -n 19 unshare -rn '"$D"'/repo/scripts/shadow/pi/sandbox.sh 2>&1 |
    while IFS= read -r line; do
      printf "%s %s\n" "$(date +%FT%T)" "$line" >> '"$D"'/out-$(date +%F).log
      find '"$D"' -maxdepth 1 -name "out-*.log" -mtime +6 -delete
    done' < /dev/null > /dev/null 2>&1

# host side: transcripts into the FIFO, reconnecting when the pod changes
setsid -f bash -c '
  echo $$ > '"$D"'/feed.pgid
  while [ -f '"$D"'/RUN ]; do
    kubectl -n majel logs -f deploy/majel -c voice --since=1s --timestamps > '"$D"'/in.fifo 2>/dev/null
    sleep 10
  done' < /dev/null > /dev/null 2>&1
echo started
