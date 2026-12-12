#!/bin/bash
# Runs inside `unshare -rn` (started by start.sh): only loopback exists here.
set -uo pipefail
D=/home/fourside/majel-shadow
ip link set lo up
/home/fourside/llm-bench/llama.cpp/build-nokleidi/bin/llama-server \
  -m /home/fourside/llm-bench/models/LFM3-1.7B-QAD-Q4_0.gguf --host 127.0.0.1 --port 8091 \
  -c 4096 -np 1 -t 4 -tb 4 --jinja --cache-prompt -cram 512 > "$D/llama-server.log" 2>&1 &
until curl -sf http://127.0.0.1:8091/health > /dev/null; do sleep 2; done
echo "llama-server ready"
cd "$D/repo/app"
while [ -f "$D/RUN" ]; do
  # Node's permission model: read only the code, write only the records; no env from the host.
  # Network is allowed for the loopback llama-server; the namespace has nothing else.
  env -i PATH=/usr/bin:/bin HOME="$D/records" "$D/node/bin/node" \
    --permission --allow-fs-read="$D/repo" --allow-fs-read="$D/records" --allow-fs-write="$D/records" \
    --allow-child-process --allow-net \
    ../scripts/shadow/shadow.ts --url http://127.0.0.1:8091 --dir "$D/records" \
    --fast-path "$D/venv/bin/python" < "$D/in.fifo"
done
