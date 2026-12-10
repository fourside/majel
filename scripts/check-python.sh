#!/usr/bin/env bash
# usage: check-python.sh DIR   (sensors | voice)
set -euo pipefail
dir=$1
cd "$(git rev-parse --show-toplevel)/$dir"
echo "=== $dir: fmt ==="
uvx ruff format --check .
echo "=== $dir: lint ==="
uvx ruff check .
echo "=== $dir: type ==="
uvx ty check --python-version 3.14 .
