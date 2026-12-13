#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "usage: scripts/check-fastpath.sh"
  echo "Run the hassil fast-path grammar tests in a hash-checked venv (FASTPATH_VENV, default ~/.cache/majel-fastpath-venv)."
  exit 0
fi
root="$(git rev-parse --show-toplevel)"
python="$("$root/scripts/fastpath-venv.sh" "${FASTPATH_VENV:-$HOME/.cache/majel-fastpath-venv}")"
echo "=== fastpath: test ==="
"$python" "$root/fastpath/parse_test.py"
