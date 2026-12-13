#!/usr/bin/env bash
set -euo pipefail
usage() {
  echo "usage: cc-post-write.sh < hook-input.json"
  echo "Claude Code post-write hook: format and lint the saved file (.tool_input.file_path)."
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
esac

INPUT=$(cat)
FILE_PATH=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')

if [ -z "$FILE_PATH" ]; then
  exit 0
fi

root="$(git rev-parse --show-toplevel)"
rel="${FILE_PATH#"$root/"}"

case "$rel" in
  app/*)
    cd "$root/app"
    npx --no-install oxfmt "$FILE_PATH" 2>/dev/null
    npx --no-install oxlint "$FILE_PATH" 2>&1
    ;;
  sensors/*.py)
    cd "$root/sensors"
    uvx ruff format "$FILE_PATH" 2>/dev/null
    uvx ruff check "$FILE_PATH" 2>&1
    ;;
esac
