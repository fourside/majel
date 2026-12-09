#!/bin/bash
# usage: rec.sh NAME SECONDS   -> ~/majel-rec/NAME.wav (16kHz mono, Pi USB mic)
set -eu
name=$1; secs=$2; out=~/majel-rec/$name.wav
[ -e "$out" ] && { echo "exists: $out (rm it to redo)"; exit 1; }
for i in 3 2 1; do echo "start in $i..."; sleep 1; done
echo ">>> RECORDING $name for ${secs}s"
arecord -q -D plughw:CARD=Mic,DEV=0 -f S16_LE -r 16000 -c 1 -d "$secs" "$out.part"
mv "$out.part" "$out"; echo ">>> done: $out"
