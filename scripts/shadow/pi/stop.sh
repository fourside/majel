#!/bin/bash
usage() {
  echo "usage: stop.sh"
  echo "Stop Shadow Mode: only the two process groups start.sh created. Records stay until pruned"
  echo "(7 days); to remove everything, stop, then delete ~/majel-shadow."
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
esac
D=/home/fourside/majel-shadow
rm -f /home/fourside/majel-shadow/RUN
for g in feed sandbox; do
  [ -f "$D/$g.pgid" ] && kill -- -"$(cat "$D/$g.pgid")" 2>/dev/null
done
echo stopped
