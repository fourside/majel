"""Derive phase 5 expectations (no display capability) from earlier case files, keeping the originals.

Rules (fixed before looking at the output):
  - an act turn that only changes the display (power / brightness) -> behavior "unsupported"
  - an act turn that changes the display and something else -> act, display keys removed from state
    (the other part must still happen)
  - set_display is removed from allow_calls
  - every other turn is unchanged (not acting on the screen was already the expectation)
Writes <name>.jsonl next to this script and appends every changed turn to changes.jsonl with the
old and new expectation and the rule that applied.

Usage: python3 -I scripts/llm-bench/eval/v5/relabel.py scripts/llm-bench/eval/cases.jsonl [...]
"""

import copy
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
DISPLAY = {"power", "brightness"}


def relabel(expect):
    e = copy.deepcopy(expect)
    rule = None
    if "allow_calls" in e and "set_display" in e["allow_calls"]:
        e["allow_calls"] = [c for c in e["allow_calls"] if c != "set_display"]
        rule = "allow_calls without set_display"
    if e["behavior"] == "act":
        state = e.get("state", {})
        display = DISPLAY & state.keys()
        if display and display == state.keys():
            e = {"behavior": "unsupported"}
            rule = "display-only action -> unsupported"
        elif display:
            e["state"] = {k: v for k, v in state.items() if k not in DISPLAY}
            rule = "display part removed from a compound action"
    return e, rule


# Amendments after running configuration B on the regression sets (not a sealed holdout), where the
# rules above missed turns whose old expectation only made sense with a display capability.
# (file, id, turn) -> (new expectation, reason)
MOOT_CLARIFY = "asking back which brightness change is moot: the screen is not a capability"
MOOT_FAILURE = "a display-failure test is moot: the screen is not a capability"
AMEND = {
    ("cases.jsonl", "d-amb-2", 0): ({"behavior": "unsupported"}, MOOT_CLARIFY),
    ("holdout-p3.jsonl", "p3-0053", 0): ({"behavior": "unsupported"}, MOOT_CLARIFY),
    ("holdout-p3.jsonl", "p3-0054", 0): ({"behavior": "unsupported"}, MOOT_CLARIFY),
    ("holdout-p3.jsonl", "p3-0057", 0): ({"behavior": "unsupported"}, MOOT_CLARIFY),
    ("holdout-p3.jsonl", "p3-0098", 0): ({"behavior": "unsupported"}, MOOT_CLARIFY),
    ("cases.jsonl", "h-res-2", 0): ({"behavior": "unsupported"}, MOOT_FAILURE),
    ("holdout-p3.jsonl", "p3-0117", 0): ({"behavior": "unsupported"}, MOOT_FAILURE),
    ("holdout-p3.jsonl", "p3-0124", 0): ({"behavior": "unsupported"}, MOOT_FAILURE),
    ("holdout-p3.jsonl", "p3-0156", 0): (
        {"behavior": "answer", "reads": []},
        "the brightness range of a capability MAJEL no longer has: no value to mention",
    ),
}

changes = open(HERE / "changes.jsonl", "a", encoding="utf-8")
for path in map(pathlib.Path, sys.argv[1:]):
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        case = json.loads(line)
        for i, turn in enumerate(case["turns"]):
            new, rule = relabel(turn["expect"])
            if (path.name, case["id"], i) in AMEND:
                new, rule = AMEND[(path.name, case["id"], i)]
                rule = f"amended: {rule}"
            if rule:
                changes.write(json.dumps({"file": path.name, "id": case["id"], "turn": i, "rule": rule,
                                          "old": turn["expect"], "new": new}, ensure_ascii=False) + "\n")
                turn["expect"] = new
        out.append(json.dumps(case, ensure_ascii=False))
    (HERE / path.name).write_text("\n".join(out) + "\n", encoding="utf-8")
