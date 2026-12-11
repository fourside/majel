"""公式の日本語 intents（OHF-Voice/intents deb0cc8c）を hassil で読み、対照発話を当てる（O2 の確認）。

  python -I probe_official_ja.py <intents の clone> 画面を消して ...
"""
import sys, io, yaml
from pathlib import Path
from hassil import Intents, recognize_all
from hassil.intents import TextSlotList
root = Path(sys.argv[1])
merged = {"language": "ja", "intents": {}, "expansion_rules": {}, "lists": {}}
def merge(d):
    for k in ("intents", "expansion_rules", "lists"):
        for name, v in (d.get(k) or {}).items():
            if k == "intents":
                merged[k].setdefault(name, {"data": []})["data"] += v["data"]
            else:
                merged[k][name] = v
for f in sorted((root/"lists").glob("*.yaml")) + sorted((root/"rules/ja").glob("*.yaml")) + sorted((root/"lists/ja").glob("*.yaml")):
    merge(yaml.safe_load(f.read_text()))
for f in sorted((root/"sentences/ja").glob("*/*.yaml")):
    d = yaml.safe_load(f.read_text()); merged["intents"].setdefault(d.get("intent", f.parent.name), {"data": []})
    merged["intents"][f.parent.name]["data"] += d["data"]
intents = Intents.from_dict(merged)
names = TextSlotList.from_strings(["画面", "音楽", "タイマー"])
areas = TextSlotList.from_strings(["リビング"])
for t in sys.argv[2:]:
    rs = list(recognize_all(t, intents, slot_lists={"name": names, "area": areas, "floor": TextSlotList.from_strings([])}))
    print(t, "->", [(r.intent.name, {k: v.value for k, v in r.entities.items()}) for r in rs] or "NO MATCH")
