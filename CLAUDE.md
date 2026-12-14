# MAJEL

## Deploy Flow
1. A merge to main that touches `app/`, `sensors/`, `voice/` or `fastpath/` runs Build and Push, which builds the images and opens a PR from `ci/update-image-tags-*` with the new k8s image tags (if repo settings stop the bot from opening PRs, only the branch is pushed: open it with `gh pr create --head <branch>`)
2. **Manual merge required**: `gh pr merge N --merge --admin` (bot PRs don't trigger CI, so required checks never pass)
3. ArgoCD auto-syncs after merge

## Gotchas
- App runs on Node.js 26 with native TypeScript type stripping (no build step for the server): use only erasable TS syntax (no `enum`, no parameter properties) and keep `.ts` extensions in relative imports
- App tooling (in `app/`): `npm test` (node:test), `npm run typecheck` (tsc), `npm run lint` (oxlint), `npm run fmt` (oxfmt)
- Config `as const` makes literal types — service function params need explicit `number`/`string` annotations
- KSOPS: `kustomize.config.k8s.io/behavior: merge` annotation goes on the Secret resource, not the generator YAML
- No code comments: CI (`scripts/check-comments.ts`) fails on comments in added lines of code, shell, YAML, CSS and Dockerfiles. Say it with names, types and tests instead. Lint/type directives (`noqa`, `@ts-expect-error`, `oxlint-disable`, ...) and shebangs are allowed
- Server entry: `main.ts` → `parseConfig(process.env)` → `createApp(config, deps)`; tests build the app the same way with fake deps
- Fast path (`fastpath/`, hassil) runs in its own Python 3.13 venv: `scripts/fastpath-venv.sh DIR` builds it, `scripts/check-fastpath.sh` tests it (needs `uv`). The app's real-parser test is skipped unless `FASTPATH_PYTHON` points at that venv's python (CI sets it; locally run `FASTPATH_PYTHON=$(scripts/fastpath-venv.sh DIR) npm test`). In production the app starts it via `FASTPATH_CMD`
- `scripts/setup-hooks.sh` installs `scripts/pre-push`, which runs the checks for the parts a push touches
- Voice assistant runs in `voice/` (Python): wake word, Kanaria STT, VOICEVOX TTS on the Pi; the app only does the language side via `/api/voice` `{text}` (production runs `LLM_PROVIDER=local`, a llama-server sidecar in the app Pod; Gemini is the code default). Kanaria/VOICEVOX files live on the Pi host (`/opt/majel/voice-models`), not in images (VOICEVOX terms are accepted interactively)
- esbuild SIGILL on QEMU ARM64: use `--platform=$BUILDPLATFORM` for builder stage in Dockerfile
