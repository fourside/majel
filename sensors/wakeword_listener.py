"""MAJEL wake-word listener.

"Hey Majel" -> record the request -> app /api/voice -> play the reply.
"""

from __future__ import annotations

import base64
import io
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import wave
from collections import deque
from pathlib import Path

import numpy as np

from wake import CHUNK, Detector

# ── Settings ──
MODEL_DIR = Path(os.environ.get("WAKEWORD_MODEL_DIR", "/app/models"))
WAKEWORD_MODEL = MODEL_DIR / os.environ.get("WAKEWORD_MODEL", "hey_majel_v4.onnx")
THRESHOLD = float(os.environ.get("WAKEWORD_THRESHOLD", "0.5"))
CAPTURE_DEVICE = os.environ.get("ALSA_CAPTURE_DEVICE", "plughw:CARD=Mic,DEV=0")
PLAYBACK_DEVICE = os.environ.get("ALSA_PLAYBACK_DEVICE", "softvol")
APP_URL = os.environ.get("APP_URL", "http://localhost:3000")
SAMPLE_RATE = 16000
CHUNK_SEC = CHUNK / SAMPLE_RATE

SPEECH_ONSET_TIMEOUT = (
    5.0  # seconds to wait for the request to start after the wake word / a reply
)
END_SILENCE = 1.2  # seconds of silence that end the request
MAX_UTTERANCE = 10.0  # seconds
MIN_SPEECH_RMS = (
    400.0  # floor for the speech threshold (mic noise floor is ~200-330 RMS)
)
PLAYBACK_COOLDOWN = 0.3  # seconds of mic input discarded after a reply (room echo)
# Follow-ups are detected by loudness only, so TV speech can start one; keep it to 1
FOLLOWUP_MAX_TURNS = int(os.environ.get("WAKEWORD_FOLLOWUP_TURNS", "1"))
RESPONSE_WAV = Path("/tmp/majel/response.wav")
BEEP_WAV = Path("/tmp/majel/beep.wav")


def log(msg: str) -> None:
    print(f"[wakeword] {msg}", flush=True)


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(x.astype(np.float64) ** 2))) if len(x) else 0.0


def wav_bytes(audio: np.ndarray) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(audio.astype(np.int16).tobytes())
    return buf.getvalue()


class Mic:
    """16 kHz mono int16 stream from `arecord`, restarted if it dies."""

    def __init__(self, device: str) -> None:
        self.device = device
        self.proc: subprocess.Popen[bytes] | None = None

    def _start(self) -> None:
        cmd = [
            "arecord",
            "-q",
            "-D",
            self.device,
            "-f",
            "S16_LE",
            "-r",
            str(SAMPLE_RATE),
            "-c",
            "1",
            "-t",
            "raw",
        ]
        self.proc = subprocess.Popen(cmd, stdout=subprocess.PIPE)

    def read(self) -> np.ndarray:
        while True:
            if self.proc is None or self.proc.poll() is not None:
                if self.proc is not None:
                    log(f"arecord exited ({self.proc.returncode}); retrying in 2s")
                    time.sleep(2)
                self._start()
            assert self.proc is not None and self.proc.stdout is not None
            buf = self.proc.stdout.read(CHUNK * 2)
            if len(buf) == CHUNK * 2:
                return np.frombuffer(buf, np.int16)
            self.proc.kill()
            self.proc.wait()

    def restart(self) -> None:
        """Drop audio buffered in the pipe (e.g. our own reply while busy)."""
        if self.proc is not None:
            self.proc.kill()
            self.proc.wait()
            self.proc = None

    def discard(self, seconds: float) -> None:
        for _ in range(int(seconds / CHUNK_SEC)):
            self.read()


def play(path: Path) -> None:
    r = subprocess.run(
        ["aplay", "-q", "-D", PLAYBACK_DEVICE, str(path)], capture_output=True
    )
    if r.returncode != 0:
        log(f"aplay error: {r.stderr.decode().strip()}")


def write_beep(path: Path) -> None:
    t = np.arange(int(SAMPLE_RATE * 0.15)) / SAMPLE_RATE
    env = np.minimum(1.0, np.minimum(t, 0.15 - t) / 0.01)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(wav_bytes(0.3 * np.sin(2 * np.pi * 1320 * t) * env * 32767))


def record_request(mic: Mic, speech_rms: float) -> np.ndarray | None:
    """Wait for speech, record until END_SILENCE of quiet. None if nobody spoke."""
    pre: deque[np.ndarray] = deque(
        maxlen=4
    )  # keep ~0.3 s before onset so the first syllable isn't clipped
    deadline = time.monotonic() + SPEECH_ONSET_TIMEOUT
    while True:
        chunk = mic.read()
        if rms(chunk) >= speech_rms:
            break
        pre.append(chunk)
        if time.monotonic() > deadline:
            return None
    frames = [*pre, chunk]
    quiet = 0.0
    while len(frames) * CHUNK_SEC < MAX_UTTERANCE and quiet < END_SILENCE:
        chunk = mic.read()
        frames.append(chunk)
        quiet = quiet + CHUNK_SEC if rms(chunk) < speech_rms else 0.0
    return np.concatenate(frames)


def ask_app(audio: np.ndarray) -> bool:
    """POST the request to /api/voice and play the reply. True = skip follow-ups."""
    req = urllib.request.Request(
        f"{APP_URL}/api/voice",
        data=wav_bytes(audio),
        headers={"Content-Type": "audio/wav"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            data = json.load(res)
    except urllib.error.HTTPError as e:
        log(f"voice API {e.code}: {e.read()[:200]!r}")
        return True
    except (urllib.error.URLError, TimeoutError) as e:
        log(f"voice API unreachable: {e}")
        return True
    log(
        f"heard: {data.get('transcription', '')!r} -> {data.get('response', '')[:80]!r}"
    )
    if data.get("audio"):
        RESPONSE_WAV.write_bytes(base64.b64decode(data["audio"]))
        play(RESPONSE_WAV)
    return bool(data.get("skipFollowup", False))


def conversation(mic: Mic, speech_rms: float) -> None:
    play(BEEP_WAV)
    mic.discard(0.2)  # the beep's echo
    for turn in range(1 + FOLLOWUP_MAX_TURNS):
        audio = record_request(mic, speech_rms)
        if audio is None:
            log("no request" if turn == 0 else "no follow-up")
            return
        log(f"request {len(audio) / SAMPLE_RATE:.1f}s (turn {turn + 1})")
        skip = ask_app(audio)
        mic.restart()  # audio buffered while waiting/playing includes our own reply
        mic.discard(PLAYBACK_COOLDOWN)
        if skip:
            return


def main() -> None:
    detector = Detector(MODEL_DIR, WAKEWORD_MODEL)
    write_beep(BEEP_WAV)
    RESPONSE_WAV.parent.mkdir(parents=True, exist_ok=True)
    mic = Mic(CAPTURE_DEVICE)
    recent_rms: deque[float] = deque(
        maxlen=int(10 / CHUNK_SEC)
    )  # ~10 s for the noise floor
    log(f"listening on {CAPTURE_DEVICE}: {WAKEWORD_MODEL.name} threshold={THRESHOLD}")
    while True:
        chunk = mic.read()
        recent_rms.append(rms(chunk))
        score = detector.process(chunk)
        if score < THRESHOLD:
            continue
        floor = float(np.percentile(recent_rms, 20))
        speech_rms = max(MIN_SPEECH_RMS, 2.0 * floor)
        log(f"detected score={score:.3f} floor={floor:.0f} speech_rms={speech_rms:.0f}")
        try:
            conversation(mic, speech_rms)
        except Exception as e:  # keep listening whatever happens downstream
            log(f"conversation error: {e!r}")
        detector.reset()
        log("listening")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
