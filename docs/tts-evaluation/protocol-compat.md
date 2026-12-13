# Worker protocol: irodori-cpu vs speech.cpp

Sources: speech.cpp v0.18.0 `docs/worker.md`, irodori-cpu v0.1.3 (commit `0a6682b`) `docs/worker.md`, plus what
both actually sent to `scripts/tts-eval/worker_client.py` on 2026-12-13.

Both say `"protocol": 4`, and the same client ran against both without changes. It used a voice file that
`speech voice` had written, and irodori-cpu accepted it, because the codec hash matches.

## Common subset (what a MAJEL client may rely on)

| | Both |
|---|---|
| Start | `speech worker MODEL` / `irodori-cpu worker MODEL`, `--add-voice NAME=FILE`, `--threads N`, request options as flags (they become defaults) |
| stdout | JSON Lines, protocol only; logs on stderr |
| `ready` | `{"type":"ready","protocol":4,"defaults":{...},"model":{"name","sample_rate",...}}`, or `fatal` and exit |
| Request | `{"type":"synthesize","id":"<str>","text":"...","voice":"<name>|none", options...}` |
| Audio | `chunk` lines: `id`, `seq`, `pcm` = base64 s16le mono at `model.sample_rate` (48000) |
| Terminal | exactly one of `end` (`seed`, `samples`, `stop`) or `error` (`code`, `option`, `message`) per id |
| Error codes | `invalid_argument`, `out_of_range`, `unsupported`, `internal` |
| Options | `voice`, `seed`, `steps`, `speed`, `seconds`, `duration_scale`, `instructions`, `keep_tail`, `tail_*`, `language`; v5-Small only: `voice_caption`, `cfg_*`, ... |

## Differences a client must tolerate

| | speech.cpp 0.18.0 | irodori-cpu 0.1.3 |
|---|---|---|
| `ready.version` | release string | absent |
| `ready.model.voices` | list of objects `{name, language, gender, description}` | list of strings |
| `ready.model.device` / `threads` | present | absent |
| `progress` lines | sent while a request runs without chunks | never |
| `end` extras | none | `frames`, `text_seconds`, `sampling_seconds`, `codec_seconds`, `stages` |
| `cancel` | stops at the next sampler step / audio piece → `cancelled` | **ignored** (request runs to completion) |
| `add_voice`, `info`, `count_tokens` requests | yes | no (voices only via `--add-voice`) |
| Continuation (`chunk` before `synthesize` + `original_text`) | yes (v5) | refused |
| Models | v4.1 / v4-Large / v5 / v5-MF, F16 to Q4_K | v5 / v5-MF, Q8_0 / F16 |
| CPU kernels | ggml (x86 AVX2/AVX-512, ARM NEON/dotprod, Vulkan, Metal) | AVX-512 only. Otherwise scalar `plain`, single-threaded in practice |

## Rules for a swappable client

1. Read `sample_rate` from `ready.model`. Do not rely on `version`, `device` or the shape of `voices`.
2. Skip `progress`, and ignore unknown members on `end`.
3. Do not count on `cancel`. To drop a stale reply, discard the chunks for that id until its terminal message
   (and, if latency matters, kill and restart the worker). The client also tracks a per-request id, so stale
   audio is never played.
4. Register voices at start with `--add-voice` only. Do not use `add_voice` requests.
5. Use only the common options above. Keep `voice_caption` and the `cfg_*` options to design time (v5-Small).
6. Treat a stdout line that is not a JSON object as a worker failure (both document this).
