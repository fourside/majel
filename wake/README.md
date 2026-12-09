# wake: hey_majel field test on the Pi

`majel_wake.py` is a ~150-line openWakeWord-compatible detector that needs only `numpy` + `onnxruntime`
(openwakeword itself doesn't install on Python ≥ 3.13 because of `speexdsp-ns`/`tflite-runtime`).
It reproduces openwakeword 0.6.0's streaming features exactly: identical scores to `openwakeword.Model`
on the recordings except the first 4 frames after start (openwakeword seeds its buffer with random noise).
On the Pi 5 it takes 4.5 ms per 80 ms chunk.

It runs on the host as a systemd service, separate from the k8s app: on each detection it beeps on the
speaker and saves the last 4 s of audio; near misses (score 0.2–0.5) are saved without a beep.

```
~/majel-wake/
  majel_wake.py  beep.wav  venv/ (python3 -m venv; pip install numpy onnxruntime)
  models/  melspectrogram.onnx  embedding_model.onnx  (openwakeword.utils.download_models())  hey_majel_v4.onnx
  out/events.jsonl  out/clips/<time>_<detect|near>_<score>.wav
```

- `majel-wake.service` → `/etc/systemd/system/` (watch: `journalctl -fu majel-wake`)
- `majel-audio.conf` → `/etc/modprobe.d/`: pins ALSA card ids by USB vid/pid so the speaker is always
  `Device` (what the app's `asound.conf` plays to) and the mic is `Mic`. Without it the ids follow USB
  enumeration order and the mic can take `Device`. Takes effect on reboot or driver reload.
