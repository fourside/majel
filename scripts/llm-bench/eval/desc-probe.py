import copy
import json
import sys
import urllib.request

USAGE = """usage (from app/): python3 -I ../scripts/llm-bench/eval/desc-probe.py RAW_LOG OUT URL
Compare tool-description variants on single utterances (dev diagnosis, not an evaluation).
Takes one captured request (eval.ts --raw-log) as the template, replaces the last user message
and the descriptions given in VARIANTS, and records which tool the model calls."""
if sys.argv[1:2] in (["-h"], ["--help"]):
    print(USAGE)
    sys.exit(0)

UTTERANCES = ["一時停止", "ちょっと一時停止して", "音楽一時停止して", "再開して", "続きを流して",
              "音楽止めて", "止めて", "画面を明るくして", "画面暗くして", "明るさ50%にして"]
VARIANTS = {
    "current": {},
    "plain": {
        "pause_audio": "再生中のオーディオを一時停止する。",
        "resume_audio": "一時停止中のオーディオを再開する。",
    },
    "plain+pause-examples": {
        "pause_audio": "再生中のオーディオを一時停止する。「一時停止」「ポーズ」など。",
        "resume_audio": "一時停止中のオーディオを再開する。「再開して」「続き」など。",
    },
}


def send(url, body):
    req = urllib.request.Request(url + "/v1/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


raw_log, out, url = sys.argv[1], sys.argv[2], sys.argv[3]
template = next(json.loads(l)["request"] for l in open(raw_log)
                if json.loads(l)["request"].get("tool_choice") == "auto")
template["messages"] = [m for m in template["messages"] if m["role"] == "system"]
with open(out, "a") as f:
    for name, descs in VARIANTS.items():
        for u in UTTERANCES:
            body = copy.deepcopy(template)
            body["messages"].append({"role": "user", "content": u})
            for t in body["tools"]:
                if t["function"]["name"] in descs:
                    t["function"]["description"] = descs[t["function"]["name"]]
            m = send(url, body)["choices"][0]["message"]
            calls = [(c["function"]["name"], c["function"]["arguments"]) for c in m.get("tool_calls") or []]
            rec = {"variant": name, "user": u, "calls": calls, "content": (m.get("content") or "")[:80]}
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            print(name, u, calls, repr(rec["content"][:40]), flush=True)
