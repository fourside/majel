import json
import re
import sys
import time
import urllib.request

USAGE = """usage (from app/): python3 -I ../scripts/llm-bench/eval/empty-probe.py RAW_LOG OUT [URL]
Replay the turns where tool_choice "none" produced no text, under alternative request shapes.

Input: a --raw-log file written by eval.ts. Picks every request with tool_choice "none" whose
content was only tool-call markup, and re-sends it as:
  none        unchanged (control: should reproduce the empty reply)
  auto        tool_choice auto (which tool does the model want?)
  notools     tools and tool_choice removed
  none+hint   tool_choice none, user text + an instruction to answer in words
  notools+hint
Records content, tool calls, finish reason, tokens, cached tokens and wall time."""

HINT = "（ツールは使わず、言葉だけで短く答えてください）"
MARKUP = re.compile(r"<tool_call>[\s\S]*?(</tool_call>|$)|<\|[^|>]*\|>")


def visible(text):
    return MARKUP.sub("", text or "").strip()


def send(url, body):
    req = urllib.request.Request(url + "/v1/chat/completions", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    t0 = time.monotonic()
    with urllib.request.urlopen(req, timeout=120) as r:
        res = json.load(r)
    return res, round((time.monotonic() - t0) * 1000)


def variants(req):
    def hinted(r):
        msgs = [dict(m) for m in r["messages"]]
        last = max(i for i, m in enumerate(msgs) if m["role"] == "user")
        msgs[last]["content"] += HINT
        return {**r, "messages": msgs}

    notools = {k: v for k, v in req.items() if k not in ("tools", "tool_choice")}
    return {
        "none": req,
        "auto": {**req, "tool_choice": "auto"},
        "notools": notools,
        "none+hint": hinted(req),
        "notools+hint": hinted(notools),
    }


def main():
    if sys.argv[1:2] in (["-h"], ["--help"]):
        print(USAGE)
        sys.exit(0)
    raw_log, out = sys.argv[1], sys.argv[2]
    url = sys.argv[3] if len(sys.argv) > 3 else "http://127.0.0.1:18081"
    rows = [json.loads(l) for l in open(raw_log)]
    targets = [r for r in rows if r["request"].get("tool_choice") == "none"
               and not visible(r["response"]["choices"][0]["message"].get("content"))]
    with open(out, "a") as f:
        for r in targets:
            for name, body in variants(r["request"]).items():
                res, ms = send(url, body)
                ch = res["choices"][0]
                rec = {
                    "at": r["at"], "variant": name, "ms": ms,
                    "content": ch["message"].get("content"), "visible": visible(ch["message"].get("content")),
                    "tool_calls": [c["function"] for c in ch["message"].get("tool_calls") or []],
                    "finish": ch.get("finish_reason"),
                    "completion_tokens": res["usage"]["completion_tokens"],
                    "prompt_tokens": res["usage"]["prompt_tokens"],
                    "cached": res["usage"].get("prompt_tokens_details", {}).get("cached_tokens"),
                }
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                print(r["at"], name, ms, "ms", repr(rec["visible"][:40]), rec["tool_calls"][:1], flush=True)


main()
