#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)/app"
echo "=== app: build ==="
npm run -s build
echo "=== app: fmt ==="
npm run -s fmt:check
echo "=== app: lint ==="
npm run -s lint
echo "=== app: typecheck ==="
npm run -s typecheck
echo "=== app: test ==="
npm test
