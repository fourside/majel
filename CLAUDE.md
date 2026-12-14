# MAJEL

## Deploy Flow
1. Merge to main → Build and Push builds the images and pushes a `ci/update-image-tags-*` branch with the new k8s image tags
2. Only collaborators may open PRs, so the bot cannot: open it by hand with `gh pr create --head <branch>`, then `gh pr merge N --merge --admin` (bot commits don't trigger CI, so required checks never pass)
3. ArgoCD auto-syncs after merge

## Gotchas
- App runs on Node.js 26 with native TypeScript type stripping (no build step for the server): use only erasable TS syntax (no `enum`, no parameter properties) and keep `.ts` extensions in relative imports
- App tooling (in `app/`): `npm test` (node:test), `npm run typecheck` (tsc), `npm run lint` (oxlint), `npm run fmt` (oxfmt)
- Config `as const` makes literal types — service function params need explicit `number`/`string` annotations
- KSOPS: `kustomize.config.k8s.io/behavior: merge` annotation goes on the Secret resource, not the generator YAML
- No code comments: CI (`scripts/check-comments.ts`) fails on any comment in added lines. Say it with names, types and tests instead
- Server entry: `main.ts` → `parseConfig(process.env)` → `createApp(config, deps)`; tests build the app the same way with fake deps
- Fast path (`fastpath/`, hassil) runs in its own Python 3.13 venv: `scripts/fastpath-venv.sh DIR` builds it, `scripts/check-fastpath.sh` tests it; app tests find it via `FASTPATH_PYTHON`
- `scripts/setup-hooks.sh` installs `scripts/pre-push`, which runs the checks for the parts a push touches
- Voice assistant runs in `voice/` (Python): wake word, Kanaria STT, VOICEVOX TTS on the Pi; the app only does the language side via `/api/voice` `{text}` (Gemini, or a local llama-server sidecar when `LLM_PROVIDER=local`). Kanaria/VOICEVOX files live on the Pi host (`/opt/majel/voice-models`), not in images (VOICEVOX terms are accepted interactively)
- esbuild SIGILL on QEMU ARM64: use `--platform=$BUILDPLATFORM` for builder stage in Dockerfile
