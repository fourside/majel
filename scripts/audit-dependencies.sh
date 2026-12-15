#!/usr/bin/env bash
set -euo pipefail
usage() {
  echo "usage: audit-dependencies.sh   known vulnerabilities in the locked dependencies of app, sensors, voice and fastpath (npm audit, pip-audit)"
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
  "") ;;
  *) usage >&2; exit 2 ;;
esac
root=$(git rev-parse --show-toplevel)
pip_audit=(uvx pip-audit@2.10.1 --progress-spinner off --disable-pip --no-deps)
requirements=$(mktemp -d)
trap 'rm -rf "$requirements"' EXIT
status=0

echo "=== app: npm audit ==="
(cd "$root/app" && npm audit --audit-level=high) || status=1

for project in sensors voice; do
  echo "=== $project: pip-audit ==="
  (cd "$root/$project" && uv export --frozen --no-dev --no-hashes --no-emit-project --quiet) >"$requirements/$project.txt"
  "${pip_audit[@]}" -r "$requirements/$project.txt" || status=1
done

echo "=== fastpath: pip-audit ==="
"${pip_audit[@]}" -r "$root/fastpath/requirements.txt" || status=1

exit "$status"
