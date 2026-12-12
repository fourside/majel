#!/bin/bash
# Stop Shadow Mode: only the two process groups start.sh created. Records stay until pruned (7 days);
# removing everything: stop, then delete ~/majel-shadow.
D=/home/fourside/majel-shadow
rm -f /home/fourside/majel-shadow/RUN
for g in feed sandbox; do
  [ -f "$D/$g.pgid" ] && kill -- -"$(cat "$D/$g.pgid")" 2>/dev/null
done
echo stopped
