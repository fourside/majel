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
| `host-majel-audio.conf` | Copy to the Pi's `/etc/modprobe.d/`: pins the USB speaker to ALSA id `Device` and the mic to `Mic` |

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
| `WAKEWORD_FOLLOWUP_TURNS` | `1` | Turns without the wake word after a reply (loudness-triggered, so TV speech can start one) |
| `ALSA_CAPTURE_DEVICE` / `ALSA_PLAYBACK_DEVICE` | `plughw:CARD=Mic,DEV=0` / `softvol` | |
| `APP_URL` | `http://localhost:3000` | |

Lock for the image's Python: `uv lock --python 3.14`.
