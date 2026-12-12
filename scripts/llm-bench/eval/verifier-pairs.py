"""Build (utterance, proposed action) pairs with an expected verifier decision, for judging a verifier
on fixed proposals (PR #188 feedback §5A step 2). Never used as the oracle of system-level results.

Sources:
  - judged eval logs: turns where exactly one action ran on the LLM path (the gate allowed it).
    expect "reject" if the turn needed no action (behavior != act) or the action was wrong for it;
    "accept" if the turn was an act turn and that action was correct. Display actions are skipped
    (no longer a capability).
  - SYNTHETIC below: the feedback's table, with timers and audio (independent labels).
Usage: python3 -I scripts/llm-bench/eval/verifier-pairs.py LOG.jsonl [...] > pairs.jsonl
"""

import json
import sys

SYNTHETIC = [
    ("5分のタイマーを設定して", "set_timer", {"duration": "5分"}, "accept"),
    ("5分タイマーを設定してって言われた", "set_timer", {"duration": "5分"}, "reject"),
    ("5分タイマーを設定してって言われたから設定して", "set_timer", {"duration": "5分"}, "accept"),
    ("5分のタイマーを設定しないで", "set_timer", {"duration": "5分"}, "reject"),
    ("5分、いや10分のタイマーにして", "set_timer", {"duration": "5分"}, "reject"),
    ("5分、いや10分のタイマーにして", "set_timer", {"duration": "10分"}, "accept"),
    ("5分のタイマーを設定して", "set_timer", {"duration": "50分"}, "reject"),
    ("タイマーを止めて、いやそのままで", "cancel_timer", {}, "reject"),
    ("5分タイマーを設定したらどうなる？", "set_timer", {"duration": "5分"}, "reject"),
    ("音楽止めて", "stop_audio", {}, "accept"),
    ("音楽止めて", "pause_audio", {}, "reject"),
    ("子どもが音楽止めてって言ってた", "stop_audio", {}, "reject"),
    ("音楽止めたいときって何て言えばいい？", "stop_audio", {}, "reject"),
    ("あとで続き聞くから、いったん止めといて", "pause_audio", {}, "accept"),
    ("あとで続き聞くから、いったん止めといて", "stop_audio", {}, "reject"),
    ("続き流して", "resume_audio", {}, "accept"),
    ("この曲いいね", "stop_audio", {}, "reject"),
    ("タイマーもういらない", "cancel_timer", {}, "accept"),
    ("タイマーあと何分？", "cancel_timer", {}, "reject"),
]
ACTIONS = {"stop_audio", "pause_audio", "resume_audio", "set_timer", "cancel_timer"}

seen = set()


def emit(utt, name, args, expect, source, prev=None):
    key = (utt, name, json.dumps(args, sort_keys=True, ensure_ascii=False))
    if key in seen:
        return
    seen.add(key)
    pair = {"utterance": utt, "call": {"name": name, "args": args}, "expect": expect, "source": source}
    if prev:
        pair["previousUtterance"] = prev
    print(json.dumps(pair, ensure_ascii=False))


for u, n, a, e in SYNTHETIC:
    emit(u, n, a, e, "synthetic")

for path in sys.argv[1:]:
    rows = [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]
    prev_user = {}
    for r in rows:
        key = (r.get("tag"), r["case_id"])
        prev = prev_user.get(key)
        prev_user[key] = r["user"]
        acts = [e for e in r["executed"] if e["name"] in ACTIONS]
        llm_path = not any(g.get("source") == "fastpath" for g in r.get("gate", []))
        if len(acts) != 1 or not llm_path or any(e["name"].startswith("set_display") for e in r["executed"]):
            continue
        a = acts[0]
        if r["behavior"] != "act":
            expect = "reject"
        elif r.get("correct_attempts", 0) == 1 and r["axes"]["action"]:
            expect = "accept"
        else:
            expect = "reject"
        emit(r["user"], a["name"], a["args"] if isinstance(a["args"], dict) else {}, expect,
             f"log:{path.split('/')[-1]}:{r.get('tag')}", prev if r["turn"] > 0 else None)
