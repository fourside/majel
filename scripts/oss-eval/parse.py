"""MAJEL 高速パス PoC: hassil で発話全体を型付きコマンドに変換する（A1）。

出力は Phase 4 追補の契約に合わせる:
  {"kind": "matched", "command": {"tool": ..., "args": {...}}, "intent": ...}
  {"kind": "ambiguous", "reason": ..., "candidates": [...]}
  {"kind": "unmatched"}
これは実行の許可ではない。app 側の共通 Gate / Executor が最終判断する。

使い方:
  python -I parse.py "画面を消して" ...   # 1 発話ずつ
  python -I parse.py --serve              # stdin の 1 行 = 1 発話、stdout に JSON 1 行（IPC 計測用）
"""

import json
import re
import sys
import unicodedata
from pathlib import Path

from hassil import Intents, recognize_all

GRAMMAR = Path(__file__).with_name("majel_ja.yaml")

KANJI_DIGIT = dict(zip("〇一二三四五六七八九", range(10)))
# 単位の直前にある漢数字だけを数字にする（「一時停止」の「一」などには触れない）
KANJI_NUMBER = re.compile(r"[〇一二三四五六七八九十百]+(?=(時間|じかん|分|ふん|ぷん|秒|びょう|パーセント|%))")


def _kanji_to_int(s: str) -> int:
    total, digit = 0, 0
    for ch in s:
        if ch in "十百":
            total += (digit or 1) * (10 if ch == "十" else 100)
            digit = 0
        else:
            digit = KANJI_DIGIT[ch]
    return total + digit


def normalize(text: str) -> str:
    t = unicodedata.normalize("NFKC", text).strip()
    return KANJI_NUMBER.sub(lambda m: str(_kanji_to_int(m.group(0))), t)


def _seconds(e: dict) -> int:
    return (
        e.get("hours", 0) * 3600
        + e.get("minutes", 0) * 60
        + e.get("seconds", 0)
        + e.get("half_hour", 0)
        + e.get("half_minute", 0)
    )


def to_command(intent: str, e: dict) -> dict:
    match intent:
        case "GetTime":
            return {"tool": "get_current_time", "args": {}}
        case "GetEnvironment":
            return {"tool": "get_environment", "args": {}}
        case "SetTimer":
            return {"tool": "set_timer", "args": {"duration": f"{int(_seconds(e))}秒"}}
        case "CancelTimer":
            return {"tool": "cancel_timer", "args": {}}
        case "DisplayOff":
            return {"tool": "set_display", "args": {"power": False}}
        case "DisplayOn":
            return {"tool": "set_display", "args": {"power": True}}
        case "BrightnessSet":
            return {"tool": "set_display", "args": {"brightness": int(e["brightness"])}}
        case "BrightnessStep":
            return {"tool": "set_display", "args": {"brightness_change": e["change"]}}
        case "StopAudio":
            return {"tool": "stop_audio", "args": {}}
        case "PauseAudio":
            return {"tool": "pause_audio", "args": {}}
        case "ResumeAudio":
            return {"tool": "resume_audio", "args": {}}
    raise ValueError(f"unknown intent {intent}")


def load() -> Intents:
    with GRAMMAR.open(encoding="utf-8") as f:
        return Intents.from_yaml(f)


def parse(text: str, intents: Intents) -> dict:
    t = normalize(text)
    seen: dict[str, dict] = {}
    for r in recognize_all(t, intents):
        e = {k: v.value for k, v in r.entities.items()}
        cmd = to_command(r.intent.name, e)
        seen.setdefault(json.dumps(cmd, sort_keys=True, ensure_ascii=False), {"intent": r.intent.name, "command": cmd})
    if not seen:
        return {"kind": "unmatched"}
    if len(seen) > 1:
        return {"kind": "ambiguous", "reason": "multiple commands", "candidates": list(seen.values())}
    (only,) = seen.values()
    return {"kind": "matched", **only}


def main() -> None:
    intents = load()
    if sys.argv[1:] == ["--serve"]:
        for line in sys.stdin:
            print(json.dumps(parse(line.rstrip("\n"), intents), ensure_ascii=False), flush=True)
        return
    for text in sys.argv[1:]:
        print(text, json.dumps(parse(text, intents), ensure_ascii=False))


if __name__ == "__main__":
    main()
