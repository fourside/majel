# app notes

Facts about `app/` that the code cannot say on its own.

## Configuration (`app/src/config.ts`)

- `LLM_PROVIDER` and `ASSISTANT_MODE` refuse to start on an unknown value, so a typo never sends requests to the cloud or widens the capability set (`full` = every tool, `read-only` = time, room environment and weather).
- With `LLM_PROVIDER=gemini` and no `GEMINI_API_KEY`, `/api/voice` returns 503.
- With `LLM_PROVIDER=local` nothing goes to an external LLM. `LOCAL_LLM_URL` points at llama-server (OpenAI-compatible) on 127.0.0.1 in the same Pod.
- `llmModels` is a fallback list: when a model is busy (503/429) the next one is used.
- `FASTPATH_CMD` starts the hassil matcher (space-separated), e.g. `python3 -I /opt/majel/fastpath/parse.py --serve`. Empty means off. The matcher touches no devices and no credentials.
- `MEMORY_DB` empty means memory is off. Only `memory-cli.ts` writes memories (no HTTP admin API), and the voice path passes memories only to the local LLM (`memoryOptions`).
- `ALLOWED_HOSTS` adds host names; localhost, 127.0.0.1 and [::1] (the kiosk on the Pi and in-Pod traffic) are always allowed.

## Security (`app/src/security.ts`)

See also [docs/security.md](security.md) for the deployment side (NetworkPolicy, CI tokens, sandboxing).

- Host check: a Host outside the allow list gets 403 (DNS rebinding).
- Origin check: an unsafe method or a WebSocket upgrade with a foreign Origin gets 403 (CSRF, Cross-Site WebSocket Hijacking). `Origin: null` and other unparseable origins are refused.
- Requests without Origin (curl, the sensors container's httpx) pass. This is not authentication.
- A body on a state-changing request must be `application/json`: forms and `text/plain` can be sent cross-site without a preflight.

## Server and API

- HTML, JS and CSS are served with `Cache-Control: no-cache`. Leaving the lifetime to the browser once paired a new `index.html` with an old `main.js` after a deploy, and the kiosk went blank.
- `/api/weather` takes coordinates for the dashboard; the assistant path resolves a place name with `resolvePlace()` instead.
- `/api/voice/phase` returns `displayOn`; when the display is off (or the app is unreachable) the voice container beeps instead.
- `/api/voice` sets `skipFollowup` while music plays (it cannot be told apart from speech) or after a closing word.

## Timer durations (`app/src/tools/duration.ts`)

- Durations are converted in code, not by the LLM: small models turn 「1時間半」 into 450 seconds and the like. They also write English units ("1 hour and 30 minutes"), so those are parsed too.
- The numeral spec is `fastpath/numerals_fixture.json`, shared with the Python fast path.

## UI fonts

- The ◆ glyph sits high in its em box and never centred, so the reply marker is a CSS-drawn 5x5 pixel diamond (3 px per pixel).
- Transcript and reply use PixelMplus12: MOTHER PIXEL has kana only, so mixed text went uneven. PixelMplus12 is a 12 px bitmap design, so 24 px stays crisp.
