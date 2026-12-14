# app notes

Facts about `app/` that the code cannot say on its own.

## Configuration (`app/src/config.ts`)

- `main.ts` parses the environment once with `parseConfig(env)`; `createApp(config, deps)` builds the app, so tests build apps without environment variables.
- `LLM_PROVIDER` and `ASSISTANT_MODE` refuse to start on an unknown value, so a typo never sends requests to the cloud or widens the capability set (`full` = every tool, `read-only` = time, room environment and weather).
- With `LLM_PROVIDER=gemini` (the default) the app refuses to start without `GEMINI_API_KEY`.
- With `LLM_PROVIDER=local` nothing goes to an external LLM. `LOCAL_LLM_URL` points at llama-server (OpenAI-compatible) and must be 127.0.0.1, localhost or [::1]; any other host refuses to start. A `GEMINI_API_KEY` that is set anyway is ignored.
- The Gemini model list in `gemini.ts` is a fallback list: when a model is busy (503/429) the next one is used.
- `FASTPATH_CMD` starts the hassil matcher (space-separated), e.g. `python3 -I /opt/majel/fastpath/parse.py --serve`. Empty means off. The matcher touches no devices and no credentials.
- `MEMORY_DB` empty means memory is off. It is accepted only with `LLM_PROVIDER=local` (with Gemini the app refuses to start). Only `memory-cli.ts` writes memories (no HTTP admin API), and the voice path passes memories only to the local LLM.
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
- `/api/voice` and `/api/voice/phase` answer only requests from loopback (the voice container in the same Pod); any other peer gets 403. The app itself is reachable only from the Pi (the kiosk), not from the LAN (see `docs/security.md`).
- On start the app warms the local model's prompt cache: it sends the system prompt and tools once (`max_tokens: 1`), retrying while llama-server loads.
- `/api/voice/phase` returns `displayOn`; when the display is off (or the app is unreachable) the voice container beeps instead.
- The display is one state, off or on with a brightness that is automatic or set by hand until a time. The night schedule, the light sensor and `/api/display/*` are events into one reducer, and every event writes the result to the backlight. A brightness request turns the screen on; power on keeps a brightness set by hand within its 5 minutes. The assistant has no tool that reaches the display.
- A sensor reading keeps each sensor's value or null (that sensor failed this time) and the time it was taken. The light sensor drives the backlight only while its reading is at most 2 minutes old.
- `/api/voice` sets `skipFollowup` while music plays (it cannot be told apart from speech) or after a closing word.

## Timer durations (`app/src/tools/duration.ts`)

- Durations are converted in code, not by the LLM: small models turn 「1時間半」 into 450 seconds and the like. They also write English units ("1 hour and 30 minutes"), so those are parsed too.
- The numeral spec is `fastpath/numerals_fixture.json`, shared with the Python fast path.

## UI fonts

- The ◆ glyph sits high in its em box and never centred, so the reply marker is a CSS-drawn 5x5 pixel diamond (3 px per pixel).
- Transcript and reply use PixelMplus12: MOTHER PIXEL has kana only, so mixed text went uneven. PixelMplus12 is a 12 px bitmap design, so 24 px stays crisp.
