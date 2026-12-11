"""Probe a running llama-server with MAJEL's real system prompt + 9 tools.

Single-turn per case (no tool execution yet). Measures, per request:
  first_delta_ms   first streamed delta of any kind (text, tool call, reasoning)
  first_text_ms    first visible content character
  first_sentence_ms first content containing 。！？ (what TTS could start on)
  total_ms         stream end
plus llama-server's own timings (prompt_n / cache_n / prompt_ms / predicted_n / predicted_ms),
and checks the tool call against cases.jsonl. stdlib only; runs on the Pi.

Usage: python3 -I probe.py --model-id ID --out results/probe.jsonl [--url http://127.0.0.1:8081] [--repeat 2]
"""

import argparse
import json
import pathlib
import time
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
SENTENCE_END = set("。！？!?")


def stream(url: str, body: dict) -> dict:
    req = urllib.request.Request(
        url + "/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    t0 = time.monotonic()
    ms = lambda: round((time.monotonic() - t0) * 1000)
    first_delta = first_text = first_sentence = None
    text, reasoning = "", ""
    calls: dict[int, dict] = {}
    timings = usage = None
    with urllib.request.urlopen(req, timeout=120) as resp:
        for raw in resp:
            line = raw.decode().strip()
            if not line.startswith("data: ") or line == "data: [DONE]":
                continue
            ev = json.loads(line[6:])
            timings = ev.get("timings", timings)
            usage = ev.get("usage", usage)
            for ch in ev.get("choices", []):
                d = ch.get("delta", {})
                if not (d.get("content") or d.get("tool_calls") or d.get("reasoning_content")):
                    continue
                if first_delta is None:
                    first_delta = ms()
                if d.get("reasoning_content"):
                    reasoning += d["reasoning_content"]
                if d.get("content"):
                    if first_text is None:
                        first_text = ms()
                    text += d["content"]
                    if first_sentence is None and any(c in SENTENCE_END for c in text):
                        first_sentence = ms()
                for tc in d.get("tool_calls") or []:
                    c = calls.setdefault(tc.get("index", 0), {"name": "", "arguments": ""})
                    fn = tc.get("function", {})
                    c["name"] += fn.get("name") or ""
                    c["arguments"] += fn.get("arguments") or ""
    if first_sentence is None and text.strip():
        first_sentence = ms()  # whole reply had no terminator: TTS starts at the end
    return {
        "first_delta_ms": first_delta,
        "first_text_ms": first_text,
        "first_sentence_ms": first_sentence,
        "total_ms": ms(),
        "text": text,
        "reasoning_chars": len(reasoning),
        "tool_calls": list(calls.values()),
        "timings": timings,
        "usage": usage,
    }


def check(case: dict, r: dict) -> tuple[bool, str]:
    calls = r["tool_calls"]
    if case["tool"] is None:
        return (not calls, "unexpected tool call" if calls else "ok")
    if len(calls) != 1 or calls[0]["name"] != case["tool"]:
        return False, f"want {case['tool']} got {[c['name'] for c in calls]}"
    try:
        args = json.loads(calls[0]["arguments"] or "{}")
    except json.JSONDecodeError:
        return False, "args not JSON"
    for k, want in case.get("args", {}).items():
        if k == "duration_sec":  # needs the app's parser: scored by score.ts
            continue
        if k.endswith("~"):  # substring match; a list means any of them
            got = str(args.get(k[:-1], "")).replace(" ", "")
            if not any(w in got for w in (want if isinstance(want, list) else [want])):
                return False, f"{k[:-1]}={args.get(k[:-1])!r}"
        elif args.get(k) != want:
            return False, f"{k}={args.get(k)!r} want {want!r}"
    for k in case.get("forbid_args", []):
        if args.get(k) not in (None, "", 0):
            return False, f"unexpected {k}={args[k]!r}"
    return True, "ok"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-id", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--run", default="default", help="tag for server settings")
    ap.add_argument("--url", default="http://127.0.0.1:8081")
    ap.add_argument("--repeat", type=int, default=2)
    ap.add_argument("--max-tokens", type=int, default=128)
    ap.add_argument("--cases", default="cases.jsonl")
    ap.add_argument("--prompt", default="prompt.json")
    a = ap.parse_args()

    base = json.loads((HERE / a.prompt).read_text())
    cases = [json.loads(l) for l in (HERE / a.cases).read_text().splitlines() if l.strip()]
    out = open(a.out, "a")
    passed = n = 0
    # run 0 sees a cold prompt cache for the first case only; the system+tools prefix is then reused
    for rep in range(a.repeat):
        for i, case in enumerate(cases):
            body = {
                "model": "local",
                "messages": [
                    {"role": "system", "content": base["system"]},
                    {"role": "user", "content": case["text"]},
                ],
                "tools": base["tools"],
                "stream": True,
                "max_tokens": a.max_tokens,
                "temperature": 0,
                "seed": 0,
                "chat_template_kwargs": {"enable_thinking": False},
            }
            try:
                r = stream(a.url, body)
                ok, why = check(case, r)
            except Exception as e:  # noqa: BLE001 - record and keep going
                r, ok, why = {"error": repr(e)}, False, "error"
            cache = "cold" if rep == 0 and i == 0 else "warm_prefix"
            rec = {"model_id": a.model_id, "run": a.run, "case_id": case["id"], "rep": rep, "cache": cache, "pass": ok, "why": why, **r}
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
            out.flush()
            n += 1
            passed += ok
            print(f"{a.model_id} {case['id']:<14} rep{rep} {'PASS' if ok else 'FAIL'} {why:<30} "
                  f"first={r.get('first_delta_ms')}ms sent={r.get('first_sentence_ms')}ms total={r.get('total_ms')}ms "
                  f"text={r.get('text', '')[:40]!r}", flush=True)
    print(f"SUMMARY {a.model_id} pass={passed}/{n}", flush=True)


if __name__ == "__main__":
    main()
