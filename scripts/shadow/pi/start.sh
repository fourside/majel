#!/bin/bash
set -euo pipefail
usage() {
  echo "usage: start.sh   (on the Pi host; needs ~/majel-shadow/{node,repo,venv} and ~/llm-bench/models)"
  echo "Start Shadow Mode (docs/local-llm/shadow-mode.md). Stop with stop.sh."
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
esac
D=/home/fourside/majel-shadow
umask 077
mkdir -p "$D/records"
[ -p "$D/in.fifo" ] || mkfifo -m 600 "$D/in.fifo"
touch "$D/RUN"

setsid -f bash -c '
  echo $$ > '"$D"'/sandbox.pgid
  nice -n 19 unshare -rn '"$D"'/repo/scripts/shadow/pi/sandbox.sh 2>&1 |
    while IFS= read -r line; do
      printf "%s %s\n" "$(date +%FT%T)" "$line" >> '"$D"'/out-$(date +%F).log
      find '"$D"' -maxdepth 1 -name "out-*.log" -mtime +6 -delete
    done' < /dev/null > /dev/null 2>&1

setsid -f bash -c '
  echo $$ > '"$D"'/feed.pgid
  while [ -f '"$D"'/RUN ]; do
    kubectl -n majel logs -f deploy/majel -c voice --since=1s --timestamps > '"$D"'/in.fifo 2>/dev/null
    sleep 10
  done' < /dev/null > /dev/null 2>&1
echo started
