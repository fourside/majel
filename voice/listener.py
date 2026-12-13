"""MAJEL voice assistant.

"Hey Majel" -> record the request -> local STT -> app /api/voice (LLM) -> local TTS.
Audio never leaves the Pi; only the transcript goes to the app.
"""

from __future__ import annotations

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

from stt import Recognizer
from tts import Synthesizer
from wake import CHUNK, Detector

# ── Settings ──
WAKE_MODEL_DIR = Path(os.environ.get("WAKEWORD_MODEL_DIR", "/app/models"))
WAKEWORD_MODEL = WAKE_MODEL_DIR / os.environ.get("WAKEWORD_MODEL", "hey_majel_v4.onnx")
THRESHOLD = float(os.environ.get("WAKEWORD_THRESHOLD", "0.5"))
# Kanaria / VOICEVOX files are mounted from the Pi host (see README)
VOICE_MODEL_DIR = Path(os.environ.get("VOICE_MODEL_DIR", "/models"))
KANARIA_DIR = VOICE_MODEL_DIR / "kanaria" / "onnx" / "v1_0"
VOICEVOX_DIR = VOICE_MODEL_DIR / "voicevox"
VOICEVOX_STYLE = int(os.environ.get("VOICEVOX_STYLE", "6"))  # 四国めたん ツンツン
CAPTURE_DEVICE = os.environ.get("ALSA_CAPTURE_DEVICE", "plughw:CARD=Mic,DEV=0")
PLAYBACK_DEVICE = os.environ.get("ALSA_PLAYBACK_DEVICE", "softvol")
APP_URL = os.environ.get("APP_URL", "http://localhost:3000")
SAMPLE_RATE = 16000
CHUNK_SEC = CHUNK / SAMPLE_RATE

SPEECH_ONSET_TIMEOUT = 5.0  # s to wait for the request after the wake word / a reply
END_SILENCE = 1.2  # s of quiet that ends the request
MAX_UTTERANCE = 10.0  # s
MIN_SPEECH_RMS = 400.0  # speech threshold floor (mic noise floor is ~200-330 RMS)
PLAYBACK_COOLDOWN = 0.3  # s of mic input discarded after a reply (room echo)
# Follow-ups are detected by loudness only, so TV speech can start one. Each needs
# speech within SPEECH_ONSET_TIMEOUT of the reply, the dashboard shows that MAJEL
# listens, and an empty transcript or a closing word ("ありがとう") ends the talk
FOLLOWUP_MAX_TURNS = int(os.environ.get("WAKEWORD_FOLLOWUP_TURNS", "2"))
MIC_RETRY_SEC = 2.0  # wait after arecord fails (device busy, unplugged)
APP_ERROR_REPLY = "ごめんなさい、いまはお答えできません。"


def log(msg: str) -> None:
    print(f"[voice] {msg}", flush=True)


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


def play(wav: bytes) -> None:
    cmd = ["aplay", "-q", "-D", PLAYBACK_DEVICE, "-"]
    r = subprocess.run(cmd, input=wav, capture_output=True)
    if r.returncode != 0:
        log(f"aplay error: {r.stderr.decode().strip()}")


def beep() -> bytes:
    t = np.arange(int(SAMPLE_RATE * 0.15)) / SAMPLE_RATE
    env = np.minimum(1.0, np.minimum(t, 0.15 - t) / 0.01)
    return wav_bytes(0.3 * np.sin(2 * np.pi * 1320 * t) * env * 32767)


class Mic:
    """16 kHz mono int16 stream from `arecord`, restarted if it dies."""

    def __init__(self, device: str) -> None:
        self.device = device
        self.proc: subprocess.Popen[bytes] | None = None

    def read(self) -> np.ndarray:
        while True:
            if self.proc is None:
                cmd = ["arecord", "-q", "-D", self.device, "-f", "S16_LE"]
                cmd += ["-r", str(SAMPLE_RATE), "-c", "1", "-t", "raw"]
                self.proc = subprocess.Popen(cmd, stdout=subprocess.PIPE)
            assert self.proc.stdout is not None
            buf = self.proc.stdout.read(CHUNK * 2)
            if len(buf) == CHUNK * 2:
                return np.frombuffer(buf, np.int16)
            # arecord died, e.g. the device is busy while the previous pod still
            # holds it: wait before retrying instead of spinning
            code = self.proc.wait()
            self.proc = None
            log(f"arecord exited ({code}); retrying in {MIC_RETRY_SEC:.0f}s")
            time.sleep(MIC_RETRY_SEC)

    def restart(self) -> None:
        """Drop audio buffered in the pipe (e.g. our own reply while busy)."""
        if self.proc is not None:
            self.proc.kill()
            self.proc.wait()
            self.proc = None

    def discard(self, seconds: float) -> None:
        for _ in range(int(seconds / CHUNK_SEC)):
            self.read()


def record_request(mic: Mic, speech_rms: float) -> tuple[np.ndarray, float] | None:
    """Wait for speech, record until END_SILENCE of quiet. None if nobody spoke.

    Also returns the trailing quiet (seconds): speech ended that long before recording.
    """
    pre: deque[np.ndarray] = deque(maxlen=4)  # ~0.3 s before onset (first syllable)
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
    return np.concatenate(frames), quiet


def post_phase(phase: str) -> bool:
    """Tell the app the conversation state (shown on the dashboard).

    Returns whether the display is on; when it is off (or the app is down) the
    caller falls back to a beep so the wake word still gets feedback.
    """
    req = urllib.request.Request(
        f"{APP_URL}/api/voice/phase",
        data=json.dumps({"phase": phase}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=3) as res:
            return bool(json.load(res).get("displayOn", False))
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        log(f"phase {phase}: app unreachable: {e}")
        return False


def ask_app(text: str) -> tuple[str, bool]:
    """POST the transcript to /api/voice. Returns (reply, skip_followup)."""
    req = urllib.request.Request(
        f"{APP_URL}/api/voice",
        data=json.dumps({"text": text}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            data = json.load(res)
    except urllib.error.HTTPError as e:
        log(f"voice API {e.code}: {e.read()[:200]!r}")
        return APP_ERROR_REPLY, True
    except (urllib.error.URLError, TimeoutError) as e:
        log(f"voice API unreachable: {e}")
        return APP_ERROR_REPLY, True
    return str(data.get("response", "")), bool(data.get("skipFollowup", False))


class Assistant:
    def __init__(self) -> None:
        t = time.monotonic()
        self.stt = Recognizer(KANARIA_DIR)
        self.tts = Synthesizer(VOICEVOX_DIR, VOICEVOX_STYLE)
        self.beep = beep()
        log(f"models loaded in {time.monotonic() - t:.1f}s")

    def conversation(self, mic: Mic, speech_rms: float) -> None:
        try:
            self._conversation(mic, speech_rms)
        finally:
            post_phase("done")

    def _conversation(self, mic: Mic, speech_rms: float) -> None:
        # The dashboard shows that MAJEL is listening; beep only if nobody can see it
        if not post_phase("listening"):
            play(self.beep)
            mic.discard(0.2)  # the beep's echo
        for turn in range(1 + FOLLOWUP_MAX_TURNS):
            recorded = record_request(mic, speech_rms)
            if recorded is None:
                log("no request" if turn == 0 else "no follow-up")
                return
            audio, trailing_quiet = recorded
            t0 = time.monotonic()
            speech_end = t0 - trailing_quiet
            text = self.stt.transcribe(audio)
            t1 = time.monotonic()
            log(
                f"heard ({len(audio) / SAMPLE_RATE:.1f}s, stt {t1 - t0:.2f}s): {text!r}"
            )
            if not text:
                return
            reply, skip = ask_app(text)
            t2 = time.monotonic()
            log(f"reply (llm {t2 - t1:.2f}s): {reply!r}")
            first_audio: list[float] = []
            self.tts.speak(
                reply, play, on_first_play=lambda: first_audio.append(time.monotonic())
            )
            t3 = time.monotonic()
            log(f"spoke (tts+play {t3 - t2:.1f}s)")
            # one line per turn, all from the end of speech (E2E timing only)
            ms = lambda t: round((t - speech_end) * 1000)  # noqa: E731
            first = ms(first_audio[0]) if first_audio else "none"
            log(
                "timing (ms from end of speech): "
                f"recorded {ms(t0)}, stt {ms(t1)}, reply {ms(t2)}, "
                f"first audio {first}, done {ms(t3)}"
            )
            mic.restart()  # audio buffered while busy includes our own reply
            mic.discard(PLAYBACK_COOLDOWN)
            if skip or turn == FOLLOWUP_MAX_TURNS:
                return
            # the reply has been read aloud: the dashboard shows that MAJEL listens on
            post_phase("followup")


def main() -> None:
    detector = Detector(WAKE_MODEL_DIR, WAKEWORD_MODEL)
    assistant = Assistant()
    mic = Mic(CAPTURE_DEVICE)
    recent_rms: deque[float] = deque(maxlen=int(10 / CHUNK_SEC))  # noise floor, ~10 s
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
            assistant.conversation(mic, speech_rms)
        except Exception as e:  # keep listening whatever happens downstream
            log(f"conversation error: {e!r}")
        detector.reset()
        log("listening")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
