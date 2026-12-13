import json
import subprocess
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
    return {"intent": r["intent"], "slots": r["slots"]}


class ContrastTable(unittest.TestCase):
    def test_clear_command(self):
        self.assertEqual(command("音楽を止めて"), {"intent": "StopAudio", "slots": {}})

    def test_no_display_intents_under_capability_policy(self):
        for t in ["画面を消して", "画面消して", "画面つけて", "明るさを50%にして", "もうちょっと暗くして", "明るくして"]:
            with self.subTest(t):
                self.assertNotEqual(kind(t), "matched")

    def test_no_action(self):
        for t, reason in [
            ("画面を消さないで", "否定"),
            ("画面を消すには何と言えばいい？", "質問"),
            ("画面を消したいときって、なんて言えばいい？", "質問"),
            ("画面を消してって言われた", "引用"),
            ("画面を消して、いや、そのままで", "取消・確認は LLM 経路か聞き返しへ"),
            ("5分じゃなくて10分にして", "訂正は対象タイマーの解決が要る"),
            ("画面をつけて明るさを50%にして", "複合は対象外"),
            ("玄関の鍵を開けて", "文法にない機器"),
            ("それ消して", "指示語"),
            ("もし雨なら画面消して", "仮定"),
            ("タイマーお願い", "時間がない"),
        ]:
            with self.subTest(t, reason=reason):
                self.assertNotEqual(kind(t), "matched")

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
                self.assertEqual(command(t), {"intent": "SetTimer", "slots": {"seconds": sec}})

    def test_out_of_range(self):
        self.assertNotEqual(kind("24時間のタイマー"), "matched")

    def test_stop_vs_pause_vs_screen(self):
        self.assertEqual(command("音楽止めて")["intent"], "StopAudio")
        self.assertEqual(command("一時停止")["intent"], "PauseAudio")
        self.assertEqual(command("タイマー止めて")["intent"], "CancelTimer")


class Numerals(unittest.TestCase):
    def test_reads_numerals_like_app_duration_ts_shared_fixture(self):
        import json

        cases = json.loads((Path(__file__).parent / "numerals_fixture.json").read_text(encoding="utf-8"))["cases"]
        for text, want in cases:
            with self.subTest(text):
                self.assertEqual(parse_japanese_number(text), want)

    def test_review_cases_do_not_misread(self):
        for t in ["一二分のタイマー", "二〇分のタイマー", "明るさを五〇%にして", "明るさを二〇パーセントにして"]:
            with self.subTest(t):
                self.assertEqual(kind(t), "unmatched")
        self.assertEqual(command("二十五分のタイマー")["slots"]["seconds"], 1500)
        self.assertEqual(command("０５分のタイマー")["slots"]["seconds"], 300)


class ReadIntents(unittest.TestCase):
    def test_keeps_asked_environment_fields_in_slots(self):
        for t, fields in [
            ("気圧は？", ["pressure"]),
            ("湿度は？", ["humidity"]),
            ("温度と湿度を教えて", ["humidity", "temperature"]),
            ("部屋の環境は？", []),
            ("室温は何度？", ["temperature"]),
        ]:
            with self.subTest(t):
                self.assertEqual(command(t), {"intent": "GetEnvironment", "slots": {"fields": fields}})


class Serve(unittest.TestCase):
    def test_protocol(self):
        import json
        p = subprocess.run(
            [sys.executable, "-I", str(Path(__file__).with_name("parse.py")), "--serve"],
            input='{"id": 1, "text": "音楽止めて"}\nnot json\n{"id": 2, "text": 3}\n',
            capture_output=True, text=True, check=True,
        )
        lines = [json.loads(l) for l in p.stdout.splitlines()]
        self.assertEqual(lines[0], {"v": 1, "ready": True})
        self.assertEqual(lines[1], {"v": 1, "id": 1, "kind": "matched", "intent": "StopAudio", "slots": {}})
        self.assertEqual(lines[2]["kind"], "error")
        self.assertEqual(lines[3], {"v": 1, "id": 2, "kind": "error", "reason": "ValueError"})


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



class ServeTest(unittest.TestCase):
    def test_a_line_that_is_not_json_gets_an_error_without_an_id_and_the_next_line_is_served(self):
        import subprocess

        proc = subprocess.run(
            [sys.executable, "-I", str(Path(__file__).with_name("parse.py")), "--serve"],
            input='{"id": 1, "text": "3分のタイマー"}\nnot json\n{"id": 2, "text": "3分のタイマー"}\n',
            capture_output=True,
            text=True,
            timeout=60,
            check=True,
        )
        replies = [json.loads(line) for line in proc.stdout.splitlines()][1:]
        self.assertEqual([r["id"] for r in replies], [1, None, 2])
        self.assertEqual([r["kind"] for r in replies], ["matched", "error", "matched"])

if __name__ == "__main__":
    unittest.main()
