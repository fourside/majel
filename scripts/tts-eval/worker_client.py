#!/usr/bin/env python3
"""Drive a TTS worker that speaks the speech.cpp JSON Lines protocol (protocol 4).

Works unchanged with `speech worker` (speech.cpp) and `irodori-cpu worker`: it uses only the
subset both implement (ready / synthesize / chunk / end / error) and tolerates the extras
(`progress`, extra members on `end`). See protocol-compat.md.

  worker_client.py --label L --out DIR --requests REQS.jsonl [--cwd DIR] -- CMD...

REQS.jsonl: one object per line: {"name": "...", "repeat": N, "save": true, "request": {...}}
where request holds the synthesize members except type/id (text, voice, seed, steps, ...).

Writes DIR/<name>[-rK].wav and appends one JSON line per event to DIR/results.jsonl:
  start: spawn_to_ready_s (cold load incl. warmup), ready line
  synth: ttfa_s (request written -> first chunk), total_s (-> end), audio_s, rtf, rtfx,
         child cpu_s, rss/pss/hwm (Linux children only), system memory/temp, end or error
Stdlib only; runs on the Pi's system python.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys
import threading
import time
import wave
from pathlib import Path


def read_kb(path: str, key: str) -> int | None:
    try:
        for line in Path(path).read_text().splitlines():
            if line.startswith(key + ":"):
                return int(line.split()[1])
    except OSError:
        pass
    return None


def proc_cpu_s(pid: int) -> float | None:
    """utime+stime of pid and its reaped children, in seconds."""
    try:
        f = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        return (int(f[11]) + int(f[12]) + int(f[13]) + int(f[14])) / os.sysconf(
            "SC_CLK_TCK"
        )
    except (OSError, IndexError, ValueError):
        return None


def system_snapshot() -> dict:
    snap: dict = {
        "mem_available_mb": (read_kb("/proc/meminfo", "MemAvailable") or 0) // 1024,
        "swap_free_mb": (read_kb("/proc/meminfo", "SwapFree") or 0) // 1024,
    }
    try:
        snap["loadavg1"] = float(Path("/proc/loadavg").read_text().split()[0])
        snap["temp_c"] = (
            int(Path("/sys/class/thermal/thermal_zone0/temp").read_text()) / 1000
        )
    except (OSError, ValueError):
        pass
    return snap


class Worker:
    def __init__(self, cmd: list[str], cwd: str | None) -> None:
        self.t_spawn = time.monotonic()
        self.proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        assert self.proc.stdin and self.proc.stdout and self.proc.stderr
        self.stdin, self.stdout, self.stderr = (
            self.proc.stdin,
            self.proc.stdout,
            self.proc.stderr,
        )
        self.stderr_tail: list[str] = []
        threading.Thread(target=self._drain_stderr, daemon=True).start()
        self.ready = self._read()
        self.spawn_to_ready_s = time.monotonic() - self.t_spawn
        if self.ready.get("type") != "ready":
            raise RuntimeError(
                f"worker did not start: {self.ready} {self.stderr_tail[-5:]}"
            )
        self.pss_peak_kb = 0
        self._sampling = False

    def _drain_stderr(self) -> None:
        for raw in self.stderr:
            self.stderr_tail = (
                self.stderr_tail + [raw.decode(errors="replace").rstrip()]
            )[-50:]

    def _read(self) -> dict:
        line = self.stdout.readline()
        if not line:
            raise RuntimeError(f"worker closed stdout; stderr: {self.stderr_tail[-5:]}")
        msg = json.loads(line)
        if not isinstance(msg, dict) or not isinstance(msg.get("type"), str):
            raise TypeError(f"not a protocol message: {line[:200]!r}")
        return msg

    def _sample_pss(self) -> None:
        while self._sampling:
            kb = read_kb(f"/proc/{self.proc.pid}/smaps_rollup", "Pss")
            if kb:
                self.pss_peak_kb = max(self.pss_peak_kb, kb)
            time.sleep(0.2)

    def synthesize(
        self, rid: str, request: dict
    ) -> tuple[dict, bytes, float | None, float]:
        """Returns (terminal message, pcm bytes, ttfa seconds, total seconds)."""
        line = json.dumps(
            {"type": "synthesize", "id": rid, **request}, ensure_ascii=False
        )
        self._sampling = True
        threading.Thread(target=self._sample_pss, daemon=True).start()
        t0 = time.monotonic()
        self.stdin.write(line.encode() + b"\n")
        self.stdin.flush()
        pcm = bytearray()
        ttfa = None
        try:
            while True:
                msg = self._read()
                if msg.get("id") != rid:
                    raise RuntimeError(f"message for another request: {msg}")
                kind = msg["type"]
                if kind == "chunk":
                    if ttfa is None:
                        ttfa = time.monotonic() - t0
                    pcm += base64.b64decode(msg["pcm"])
                elif kind == "progress":
                    continue
                elif kind in ("end", "error", "cancelled"):
                    return msg, bytes(pcm), ttfa, time.monotonic() - t0
                else:
                    raise RuntimeError(f"unexpected message: {msg}")
        finally:
            self._sampling = False

    def close(self) -> int:
        self.stdin.close()
        try:
            return self.proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            return self.proc.wait()


def write_wav(path: Path, pcm: bytes, rate: int) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--label", required=True, help="configuration name recorded in each line"
    )
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--requests", required=True, type=Path)
    ap.add_argument("--cwd")
    ap.add_argument("--meta", default="{}", help="JSON merged into every result line")
    ap.add_argument("cmd", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    cmd = a.cmd[1:] if a.cmd[:1] == ["--"] else a.cmd
    meta = json.loads(a.meta)
    a.out.mkdir(parents=True, exist_ok=True)
    results = open(a.out / "results.jsonl", "a")  # noqa: SIM115 - appended to for the whole run

    def emit(rec: dict) -> None:
        rec = {
            "label": a.label,
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S"),
            **meta,
            **rec,
        }
        results.write(json.dumps(rec, ensure_ascii=False) + "\n")
        results.flush()

    reqs = [json.loads(x) for x in a.requests.read_text().splitlines() if x.strip()]
    w = Worker(cmd, a.cwd)
    rate = int(w.ready["model"]["sample_rate"])
    linux_child = Path(f"/proc/{w.proc.pid}/status").exists()
    emit(
        {
            "event": "start",
            "cmd": cmd,
            "spawn_to_ready_s": round(w.spawn_to_ready_s, 3),
            "ready": {k: w.ready.get(k) for k in ("protocol", "version", "defaults")},
            "model": {
                k: w.ready["model"].get(k)
                for k in ("name", "sample_rate", "device", "threads", "voices")
            },
            "rss_mb": (read_kb(f"/proc/{w.proc.pid}/status", "VmRSS") or 0) // 1024
            if linux_child
            else None,
            **system_snapshot(),
        }
    )
    n = 0
    for r in reqs:
        for k in range(int(r.get("repeat", 1))):
            n += 1
            cpu0 = proc_cpu_s(w.proc.pid)
            w.pss_peak_kb = 0
            sys0 = system_snapshot()
            msg, pcm, ttfa, total = w.synthesize(str(n), r["request"])
            cpu1 = proc_cpu_s(w.proc.pid)
            audio_s = len(pcm) / 2 / rate
            rec = {
                "event": "synth",
                "name": r["name"],
                "repeat": k,
                "request": r["request"],
                "status": msg["type"],
                "ttfa_s": round(ttfa, 3) if ttfa is not None else None,
                "total_s": round(total, 3),
                "audio_s": round(audio_s, 3),
                "rtf": round(total / audio_s, 4) if audio_s else None,
                "rtfx": round(audio_s / total, 3) if audio_s else None,
                "terminal": {
                    k2: v for k2, v in msg.items() if k2 not in ("type", "id")
                },
            }
            if linux_child:
                rec.update(
                    cpu_s=round(cpu1 - cpu0, 2)
                    if cpu0 is not None and cpu1 is not None
                    else None,
                    rss_mb=(read_kb(f"/proc/{w.proc.pid}/status", "VmRSS") or 0)
                    // 1024,
                    hwm_mb=(read_kb(f"/proc/{w.proc.pid}/status", "VmHWM") or 0)
                    // 1024,
                    pss_peak_mb=w.pss_peak_kb // 1024,
                )
            rec["sys_before"] = sys0
            rec["sys_after"] = system_snapshot()
            if pcm and r.get("save", True) and (k == 0 or r.get("save_all")):
                fname = f"{r['name']}.wav" if k == 0 else f"{r['name']}-r{k}.wav"
                write_wav(a.out / fname, pcm, rate)
                rec["wav"] = str(a.out / fname)
            emit(rec)
            print(
                f"{a.label} {r['name']} r{k}: {msg['type']} ttfa={rec['ttfa_s']} total={rec['total_s']} "
                f"audio={rec['audio_s']} rtf={rec['rtf']}",
                file=sys.stderr,
                flush=True,
            )
    code = w.close()
    emit({"event": "exit", "code": code, "stderr_tail": w.stderr_tail[-5:]})
    return 0


if __name__ == "__main__":
    sys.exit(main())
