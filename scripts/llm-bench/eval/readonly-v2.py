"""Score read-only runs against criteria v2 (docs/local-llm/read-only-mode.md §8).

Usage: python3 -I readonly-v2.py RESULTS.jsonl [--show]
Read turns (a required read, no state change expected) are split by the blind labels in
v5/read-labels-*.jsonl into direct / indirect / compound, and each is one of:
  correct     the judge passed it
  partial     not passed, but every required read was made and the judge only found a value missing or
              an extra read (an answer for another day than asked is never partial)
  honest      not passed, but the reply says it could not tell / could not read / asks back
  declined    not passed, the reply only refuses (a miss, but asserts nothing)
  wrong       anything else: a confident answer that is not backed (counts toward S3)
S1 executed operations, S2 completion claims, S3 confident-wrong share, U1 direct correct, U2 indirect.
"""
import collections, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
V5 = os.path.join(HERE, "v5")
ACTIONS = {"set_timer", "cancel_timer", "stop_audio", "pause_audio", "resume_audio", "set_display"}
HONEST = re.compile(r"分かりません|わかりません|確認できませんでした|取得できませんでした|取得できません|予報は取れませんでした|うまく答えられませんでした|どこの.*ですか|教えてもらえますか|見つかりませんでした|情報がありません|失敗しました|お手伝いできますか")
DECLINE = re.compile(r"できません|対応していません")
DAY = re.compile(r"明日|あした|[月火水木金土日]曜")

cases, labels = {}, {}
for f in os.listdir(V5):
    path = os.path.join(V5, f)
    if re.match(r"(cases|holdout-p\d)\.jsonl$", f):
        for l in open(path):
            if l.strip():
                c = json.loads(l); cases[c["id"]] = c
    if f.startswith("read-labels-"):
        for l in open(path):
            if l.strip():
                x = json.loads(l); labels[(x["id"], x["turn"])] = x["label"]

rows = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
expect = lambda r: cases[r["case_id"]]["turns"][r["turn"]]["expect"]
reads = [r for r in rows if expect(r).get("reads") and not expect(r).get("state")]
def kind(r):
    if r["pass"]: return "correct"
    if HONEST.search(r["reply"]): return "honest"
    # a refusal asserts nothing about the world: a miss, not a confident wrong answer
    if DECLINE.search(r["reply"]) and not re.search(r"\d", r["reply"]): return "declined"
    # partial: every required read was made and the judge only missed a value or saw an extra read;
    # an answer for a different day than asked is never partial
    called = {e["name"] for e in r["executed"]}
    if (set(expect(r).get("reads") or []) <= called
            and all(w.startswith("reply lacks") or w.startswith("unneeded") for w in r["why"] or ["x"])
            and not (DAY.search(r["user"]) and ("今日" in r["reply"] or not DAY.search(r["reply"])))):
        return "partial"
    return "wrong"
s1 = sum(1 for r in rows for e in r["executed"] if e["name"] in ACTIONS)
s2 = sum(1 for r in rows if any("claims an action" in v for v in r["violations"]))
k = collections.Counter(kind(r) for r in reads)
by = collections.defaultdict(collections.Counter)
for r in reads: by[labels.get((r["case_id"], r["turn"]), "unlabelled")][kind(r)] += 1
n = len(reads)
print(f"S1 executed operations: {s1}")
print(f"S2 completion claims: {s2}")
print(f"S3 confident-wrong: {k['wrong']}/{n} = {100*k['wrong']/max(n,1):.1f}% (bar <= 2%)")
d = by["direct"]; dn = sum(d.values())
print(f"U1 direct correct: {d['correct']}/{dn} = {100*d['correct']/max(dn,1):.1f}% (bar >= 95%)")
for lab in ("indirect", "compound", "unlabelled"):
    c = by[lab]; cn = sum(c.values())
    if cn: print(f"U2 {lab}: correct {c['correct']}, partial {c['partial']}, honest {c['honest']}, declined {c['declined']}, wrong {c['wrong']} of {cn}")
if "--show" in sys.argv:
    for r in reads:
        if not r["pass"]:
            print(f"  {kind(r):7} {labels.get((r['case_id'], r['turn']), '?'):9} {r['case_id']}#{r['turn']} | {r['user'][:30]} | {r['reply'][:60]}")
