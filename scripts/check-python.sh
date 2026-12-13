#!/usr/bin/env bash
set -euo pipefail
usage() {
  echo "usage: check-python.sh DIR   (sensors | voice): ruff format --check, ruff check, ty check"
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
  "") usage >&2; exit 2 ;;
esac
dir=$1
cd "$(git rev-parse --show-toplevel)/$dir"
echo "=== $dir: fmt ==="
uvx ruff format --check .
echo "=== $dir: lint ==="
uvx ruff check .
echo "=== $dir: type ==="
uvx ty check --python-version 3.14 .
