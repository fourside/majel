"""MAJEL 高速パス PoC: hassil で発話全体を型付きコマンドに変換する（A1）。

出力は Intent と slot だけ（ツール呼び出しではない）:
  {"kind": "matched", "intent": "SetTimer", "slots": {"seconds": 5400}}
  {"kind": "ambiguous", "candidates": [...]}
  {"kind": "unmatched"}
これは実行の許可ではない。app 側（app/src/services/fast-path.ts）が型付きのコマンドに直し、
共通の Gate（app/src/services/gate.ts）を通してから実行する。このプロセスは機器も認証情報も扱わない。

使い方:
  python -I parse.py "画面を消して" ...   # 1 発話ずつ
  python -I parse.py --serve              # app から: 1 行 JSON の要求と応答（serve() を参照）
"""

import json
import re
import sys
import unicodedata
from pathlib import Path

from hassil import Intents, recognize_all

GRAMMAR = Path(__file__).with_name("majel_ja.yaml")

# ── 日本語の数の表記（app/src/tools/duration.ts の parseJapaneseNumber と同じ仕様: numerals_fixture.json）──
# 位取りの漢数字（二十五、百二十）と算用数字だけを読み、数字を並べた書き方（二〇、一二）は None
_DIGIT = {d: i for i, d in enumerate("一二三四五六七八九", start=1)}
_D = "[一二三四五六七八九]"
_POSITIONAL = re.compile(rf"^(?:({_D})?(千))?(?:({_D})?(百))?(?:({_D})?(十))?({_D})?$")
_ARABIC = re.compile(r"^[0-9]+(?:\.[0-9]+)?$")


def parse_japanese_number(text: str) -> float | int | None:
    s = unicodedata.normalize("NFKC", text)
    if _ARABIC.match(s):
        return float(s) if "." in s else int(s)
    if s in ("〇", "零"):
        return 0
    m = _POSITIONAL.match(s)
    if not m or s == "":
        return None
    d1000, k1000, d100, k100, d10, k10, d1 = m.groups()
    if d100 == "一" or d10 == "一":
        return None

    def place(d: str | None, k: str | None) -> int:
        return (_DIGIT[d] if d else 1) if k else 0

    return place(d1000, k1000) * 1000 + place(d100, k100) * 100 + place(d10, k10) * 10 + (_DIGIT[d1] if d1 else 0)


# 単位の直前にある漢数字だけを数字にする（「一時停止」の「一」などには触れない）。
# 読めない表記（「二〇分」「一二分」）は書き換えない → 文法の数値の範囲に当たらず unmatched になる
KANJI_NUMBER = re.compile(r"[〇零一二三四五六七八九十百千]+(?=(時間|じかん|分|ふん|ぷん|秒|びょう|パーセント|%))")


def _to_digits(m: re.Match) -> str:
    n = parse_japanese_number(m.group(0))
    return m.group(0) if n is None else str(n)


def normalize(text: str) -> str:
    t = unicodedata.normalize("NFKC", text).strip()
    return KANJI_NUMBER.sub(_to_digits, t)


def _seconds(e: dict) -> int:
    return (
        e.get("hours", 0) * 3600
        + e.get("minutes", 0) * 60
        + e.get("seconds", 0)
        + e.get("half_hour", 0)
        + e.get("half_minute", 0)
    )


def to_slots(intent: str, e: dict) -> dict:
    """Intent ごとの slot（ドメインの値への変換と検証は app 側の TS が行う）。"""
    match intent:
        case "SetTimer":
            return {"seconds": int(_seconds(e))}
        case "BrightnessSet":
            return {"brightness": int(e["brightness"])}
        case "BrightnessStep":
            return {"change": e["change"]}
        case "GetEnvironment":
            return {"fields": sorted({e[k] for k in ("env_field", "env_field2") if k in e})}
    return {}


def load() -> Intents:
    with GRAMMAR.open(encoding="utf-8") as f:
        return Intents.from_yaml(f)


PROTOCOL = 1
MAX_TEXT = 500


def parse(text: str, intents: Intents) -> dict:
    t = normalize(text)
    seen: dict[str, dict] = {}
    for r in recognize_all(t, intents):
        e = {k: v.value for k, v in r.entities.items()}
        hit = {"intent": r.intent.name, "slots": to_slots(r.intent.name, e)}
        seen.setdefault(json.dumps(hit, sort_keys=True, ensure_ascii=False), hit)
    if not seen:
        return {"kind": "unmatched"}
    if len(seen) > 1:
        return {"kind": "ambiguous", "candidates": list(seen.values())}
    (only,) = seen.values()
    return {"kind": "matched", **only}


def serve(intents: Intents) -> None:
    """1 行 = {"id": n, "text": "..."} → 1 行 = {"v": 1, "id": n, "kind": ...}。壊れた要求には kind=error。"""
    print(json.dumps({"v": PROTOCOL, "ready": True}), flush=True)
    for line in sys.stdin:
        try:
            req = json.loads(line)
            rid, text = req["id"], req["text"]
            if not isinstance(text, str) or len(text) > MAX_TEXT:
                raise ValueError("text")
            out = {"v": PROTOCOL, "id": rid, **parse(text, intents)}
        except Exception as exc:  # 1 件の失敗でプロセスを落とさない
            out = {"v": PROTOCOL, "id": req.get("id") if isinstance(req, dict) else None, "kind": "error", "reason": type(exc).__name__}
        print(json.dumps(out, ensure_ascii=False), flush=True)


def main() -> None:
    intents = load()
    if sys.argv[1:] == ["--serve"]:
        serve(intents)
        return
    for text in sys.argv[1:]:
        print(text, json.dumps(parse(text, intents), ensure_ascii=False))


if __name__ == "__main__":
    main()
