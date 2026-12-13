#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 1 || "$1" == "-h" || "$1" == "--help" ]]; then
  echo "usage: scripts/fastpath-venv.sh DIR"
  echo "Create or update a Python 3.13 venv in DIR with fastpath/requirements.txt (hashes enforced),"
  echo "the same interpreter version and pins as the app image, and print its python path."
  [[ $# -eq 1 ]] && exit 0 || exit 2
fi
root="$(git rev-parse --show-toplevel)"
uv venv -q --allow-existing -p 3.13 "$1"
uv pip sync -q --python "$1/bin/python" --require-hashes "$root/fastpath/requirements.txt"
echo "$1/bin/python"
