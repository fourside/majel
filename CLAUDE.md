# MAJEL

## Deploy Flow
1. Push/merge to main → GitHub Actions builds Docker image → CI creates PR to update k8s image tag
2. **Manual merge required** — github-actions[bot] PRs don't trigger CI, so required checks never pass
3. ArgoCD auto-syncs after merge

## Gotchas
- App runs on Node.js 26 with native TypeScript type stripping (no build step for the server): use only erasable TS syntax (no `enum`, no parameter properties) and keep `.ts` extensions in relative imports
- App tooling (in `app/`): `npm test` (node:test), `npm run typecheck` (tsc), `npm run lint` (oxlint), `npm run fmt` (oxfmt)
- Config `as const` makes literal types — service function params need explicit `number`/`string` annotations
- KSOPS: `kustomize.config.k8s.io/behavior: merge` annotation goes on the Secret resource, not the generator YAML
- Voice assistant runs in `voice/` (Python): wake word, Kanaria STT, VOICEVOX TTS on the Pi; the app only does the LLM (Gemini) via `/api/voice` `{text}`. Kanaria/VOICEVOX files live on the Pi host (`/opt/majel/voice-models`), not in images (VOICEVOX terms are accepted interactively)
- esbuild SIGILL on QEMU ARM64: use `--platform=$BUILDPLATFORM` for builder stage in Dockerfile
