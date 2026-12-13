#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "usage: scripts/check-fastpath.sh"
  echo "Run the hassil fast-path grammar tests with the pinned requirements (Python 3.14 via uv)."
  exit 0
fi
cd "$(git rev-parse --show-toplevel)"
echo "=== fastpath: test ==="
uv run -q -p 3.14 --with-requirements fastpath/requirements.txt python fastpath/parse_test.py
