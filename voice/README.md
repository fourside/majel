# voice

Voice assistant container: "Hey Majel" → record the request → transcribe locally → the app's
`/api/voice` (Gemini + tools) → read the reply aloud locally. Audio never leaves the Pi; only the
transcript goes to the app.

| File | Role |
|---|---|
| `listener.py` | Main loop: wake word → dashboard shows it is listening (beep only if the display is off) → record (noise-floor VAD) → STT → app → TTS → play |
| `wake.py` | Wake-word scoring, openwakeword-compatible, numpy + onnxruntime only |
| `stt.py` | Kanaria v1.0 Japanese ASR (RNN-T, ONNX). Pi 5: RTF ~0.09 (4 s request ≈ 0.35 s) |
| `tts.py` | VOICEVOX CORE. Pi 5: RTF ~0.9, so replies are synthesized per sentence and played while the next one is synthesized |
| `models/hey_majel_v4.onnx` | Wake-word model (training: `training/`). The two openWakeWord feature models are fetched in the Dockerfile |
| `host-majel-audio.conf` | Copy to the Pi's `/etc/modprobe.d/`: pins the USB speaker (Jieli, the app plays here too) to ALSA id `Device` and the USB mic (JMTek, wake-word listener) to `Mic` |

## Implementation notes

- **Wake word** (`wake.py`): reproduces openwakeword 0.6.0's streaming features (melspectrogram → `/10 + 2` →
  76-frame embedding windows every 80 ms → last N embeddings → wake-word model). `CHUNK` = 1280 samples =
  80 ms at 16 kHz. Scores match `openwakeword.Model` exactly except the first few frames after a reset
  (openwakeword seeds its buffer with random noise). openwakeword itself doesn't install on Python ≥ 3.13
  (speexdsp-ns / tflite-runtime), hence the reimplementation. The two feature models
  (`melspectrogram.onnx`, `embedding_model.onnx`, openWakeWord v0.5.1 release, Apache-2.0) are pinned by
  sha256 in the Dockerfile.
- **STT** (`stt.py`): 80-bin Kaldi filterbank computed exactly like Kanaria's reference recognizer; greedy
  RNN-T decoding with a two-token decoder context (`-1` = zero padding, `0` = blank). Input: 16 kHz mono
  int16, 0.09–60 s.
- **TTS** (`tts.py`): uses VOICEVOX's asyncio API on a private event loop. The blocking API holds the GIL
  while it synthesizes, which stalls playback of the previous sentence; the asyncio API synthesizes on
  VOICEVOX's own threads. Output: WAV, 24 kHz mono 16-bit. A synthesis error only stops the reply early;
  the listener keeps running.
- **Listener** (`listener.py`): the speech threshold is `max(MIN_SPEECH_RMS, 2 × 20th percentile of the
  last NOISE_FLOOR_WINDOW_SEC)`; the mic noise floor is ~200–330 RMS, so `MIN_SPEECH_RMS` = 400.
  `PRE_ONSET_CHUNKS` (4 × 80 ms) keeps the first syllable before the onset. `ECHO_COOLDOWN_SEC` of mic
  input is discarded after a reply (room echo). arecord exits while the previous pod still holds the
  device (see [docs/ops/pi-host.md](../docs/ops/pi-host.md)); the listener retries after `MIC_RETRY_SEC`.
- **Dependencies** (`pyproject.toml`): `onnxruntime` runs the wake word and Kanaria; `kaldi-native-fbank`
  computes Kanaria's features; `voicevox-core` ships its own ONNX Runtime build, loaded at runtime from the
  host files. uv resolves only linux aarch64 (the Pi) and x86_64 (local runs) because VOICEVOX wheels exist
  only for these. `ty` ignores `import-not-found` because kaldi_native_fbank / voicevox_core ship no type
  stubs and aren't installed in CI.

## Models on the Pi host (not in the image)

Mounted read-only at `/models` (`VOICE_MODEL_DIR`):

```
/models/kanaria/onnx/v1_0/{encoder.q8.onnx,decoder.onnx,joiner.onnx,tokens.txt}
/models/voicevox/{onnxruntime/lib/libvoicevox_onnxruntime.so.*,dict/open_jtalk_dic_utf_8-*,models/vvms/*.vvm}
```

- Kanaria (Apache-2.0): `hf download Parakeet-Inc/kanaria --revision v1.0 --include "onnx/v1_0/*" --exclude "onnx/v1_0/encoder.onnx"`
- VOICEVOX: the `download-linux-arm64` downloader from the
  [voicevox_core releases](https://github.com/VOICEVOX/voicevox_core/releases)
  (`--exclude c-api additional-libraries --models-pattern "0.vvm"`). It asks you to accept the
  VOICEVOX model and ONNX Runtime terms, which is why these files stay on the host.
  Each voice must be credited (e.g. "VOICEVOX:四国めたん").

## Environment

| Variable | Default | |
|---|---|---|
| `VOICEVOX_STYLE` | `6` | Voice style id (6 = 四国めたん ツンツン; 2 ノーマル, 0 あまあま, 4 セクシー; see the VVM list in voicevox_vvm) |
| `WAKEWORD_THRESHOLD` | `0.5` | |
| `WAKEWORD_FOLLOWUP_TURNS` | `5` | Turns without the wake word after a reply (loudness-triggered, so TV speech can start one) |
| `ALSA_CAPTURE_DEVICE` / `ALSA_PLAYBACK_DEVICE` | `plughw:CARD=Mic,DEV=0` / `softvol` | |
| `APP_URL` | `http://localhost:3000` | |

Lock for the image's Python: `uv lock --python 3.14`.
