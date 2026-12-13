#!/usr/bin/env bash
set -euo pipefail
usage() {
  echo "usage: setup-hooks.sh"
  echo "Install a pre-push hook that runs the pushing checkout's own scripts/pre-push,"
  echo "so a worktree on a branch is checked with that branch's version of the checks."
}
case "${1:-}" in
  -h | --help) usage; exit 0 ;;
esac
hooks="$(git rev-parse --git-common-dir)/hooks"
rm -f "$hooks/pre-push"
cat > "$hooks/pre-push" <<'HOOK'
#!/usr/bin/env bash
exec "$(git rev-parse --show-toplevel)/scripts/pre-push" "$@"
HOOK
chmod +x "$hooks/pre-push"
echo "✓ Installed pre-push hook"
