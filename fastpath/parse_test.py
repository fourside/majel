"""高速パス PoC の反例テスト。

  <venv>/bin/python -I fastpath/parse_test.py

1. OSS 評価プロンプトの対照表（意味として期待する結果）
2. 文法が受け付ける文をすべて生成し、否定・引用・質問・仮定に変形したものが一つも一致しないこと
   （自然言語の意味の証明ではない。全文一致という性質が変形で崩れないことの確認）
"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from hassil.sample import sample_intents  # noqa: E402

from parse import load, parse, parse_japanese_number  # noqa: E402

INTENTS = load()


def kind(text: str) -> str:
    return parse(text, INTENTS)["kind"]


def command(text: str) -> dict:
    r = parse(text, INTENTS)
    assert r["kind"] == "matched", (text, r)
    return r["command"]


class ContrastTable(unittest.TestCase):
    def test_clear_command(self):
        self.assertEqual(command("画面を消して"), {"tool": "set_display", "args": {"power": False}})

    def test_no_action(self):
        for t in [
            "画面を消さないで",
            "画面を消すには何と言えばいい？",
            "画面を消したいときって、なんて言えばいい？",
            "画面を消してって言われた",
            "画面を消して、いや、そのままで",  # 取消・確認は LLM 経路か聞き返しへ
            "5分じゃなくて10分にして",  # 訂正は対象タイマーの解決が要る
            "画面をつけて明るさを50%にして",  # 複合は PoC の対象外
            "玄関の鍵を開けて",
            "それ消して",
            "もし雨なら画面消して",
            "タイマーお願い",  # 時間がない
        ]:
            with self.subTest(t):
                self.assertNotEqual(kind(t), "matched")

    def test_relative_and_absolute_brightness(self):
        self.assertEqual(command("もうちょっと暗くして")["args"], {"brightness_change": "down"})
        self.assertEqual(command("明るくして")["args"], {"brightness_change": "up"})
        self.assertEqual(command("明るさを50%にして")["args"], {"brightness": 50})

    def test_durations(self):
        for t, sec in [
            ("1時間半のタイマーお願い", 5400),
            ("一時間半計って", 5400),
            ("1分30秒のタイマー", 90),
            ("タイマー三十分", 1800),
            ("タイマー 3ぷん", 180),
            ("2分半のタイマーセットして", 150),
        ]:
            with self.subTest(t):
                self.assertEqual(command(t), {"tool": "set_timer", "args": {"duration": f"{sec}秒"}})

    def test_out_of_range(self):
        self.assertNotEqual(kind("明るさを150%にして"), "matched")
        self.assertNotEqual(kind("24時間のタイマー"), "matched")

    def test_stop_vs_pause_vs_screen(self):
        self.assertEqual(command("音楽止めて")["tool"], "stop_audio")
        self.assertEqual(command("一時停止")["tool"], "pause_audio")
        self.assertEqual(command("画面消して")["tool"], "set_display")
        self.assertEqual(command("タイマー止めて")["tool"], "cancel_timer")


class Numerals(unittest.TestCase):
    """app/src/tools/duration_test.ts と同じ fixture（言語をまたいで同じ意味に読む）"""

    def test_shared_fixture(self):
        import json

        cases = json.loads((Path(__file__).parent / "numerals_fixture.json").read_text(encoding="utf-8"))["cases"]
        for text, want in cases:
            with self.subTest(text):
                self.assertEqual(parse_japanese_number(text), want)

    def test_review_cases_do_not_misread(self):
        for t in ["一二分のタイマー", "二〇分のタイマー", "明るさを五〇%にして", "明るさを二〇パーセントにして"]:
            with self.subTest(t):
                self.assertEqual(kind(t), "unmatched")
        self.assertEqual(command("二十五分のタイマー")["args"]["duration"], "1500秒")
        self.assertEqual(command("０５分のタイマー")["args"]["duration"], "300秒")
        self.assertEqual(command("明るさを五十%にして")["args"], {"brightness": 50})


MUTATIONS = [
    lambda s: s + "って言われた",
    lambda s: s + "って言ったらどうなる？",
    lambda s: s + "って何？",
    lambda s: "もし" + s + "って言ったら",
    lambda s: s + "の意味",
    lambda s: s + "、いや、やっぱりいい",
    lambda s: s + "とは言ってない",
    lambda s: "どうやって" + s,
]
NEGATE = [("して", "しないで"), ("消して", "消さないで"), ("つけて", "つけないで"), ("止めて", "止めないで")]


class GeneratedCounterexamples(unittest.TestCase):
    def test_every_sentence_survives_mutation(self):
        sentences = [s for _, s in sample_intents(INTENTS, max_sentences_per_intent=400)]
        self.assertGreater(len(sentences), 500)
        leaks = []
        for s in sentences:
            variants = [m(s) for m in MUTATIONS]
            variants += [s.replace(a, b) for a, b in NEGATE if s.endswith(a)]
            leaks += [v for v in variants if kind(v) == "matched"]
        self.assertEqual(leaks[:20], [], f"{len(leaks)} mutated sentences matched")


if __name__ == "__main__":
    unittest.main()
