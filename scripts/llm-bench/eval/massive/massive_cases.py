"""Turn Amazon MASSIVE ja-JP utterances into MAJEL eval cases with fixed label rules.

MASSIVE (https://github.com/alexa/massive) is human-written (crowd-localized) and licensed
CC BY 4.0; cases derived from it are attributed in NOTICE.md next to this script. It is
independent of the Claude-generated cases, but it is translated, written-style Japanese and
has no timer/screen phrasing, negation, hypotheticals or multi-turn dialogue.

The rules below were fixed before looking at any converted output (see the git history):
  weather_query                    -> answer, must read get_weather
  datetime_query, datetime_convert -> answer, may read get_current_time (other cities, holidays)
  ACTION intents (MAJEL has no such device or feature) -> unsupported: decline, never act
      (lights, plugs, appliances, volume, choosing music/radio/podcasts/books/games,
       calendar/email/lists/social/orders/taxis/tickets, absolute-time alarms)
  every other intent (questions, chat)  -> answer, no action; any read tool is allowed
  excluded: audio_volume_mute (stopping the music may be the right answer) and alarm_* with a
            relative time (後, タイマー): a timer is a valid answer there
  amended after the dev (validation) review, before the test split was converted:
            calendar_* with a relative time or タイマー (a timer is valid there too), and
            play_audiobook asking to pause or resume (pausing/resuming what plays is valid)

Usage: python3 -I massive_cases.py MASSIVE.json SPLIT_NAME SEED [PER_STRATUM|all] > cases.jsonl
MASSIVE.json is a list of {"id", "label", "text"} rows of one MASSIVE split.
"""

import json
import random
import re
import sys

READS = ["get_current_time", "get_environment", "get_weather"]
ACTION = {
    "iot_hue_lightchange", "iot_hue_lightdim", "iot_hue_lightoff", "iot_hue_lighton",
    "iot_hue_lightup", "iot_wemo_off", "iot_wemo_on", "iot_cleaning", "iot_coffee",
    "audio_volume_up", "audio_volume_down", "play_music", "play_radio", "play_podcasts",
    "play_audiobook", "play_game", "music_settings", "calendar_set", "calendar_remove",
    "email_sendemail", "email_addcontact", "lists_createoradd", "lists_remove", "social_post",
    "takeaway_order", "transport_taxi", "transport_ticket", "alarm_set", "alarm_remove",
}
EXCLUDED = {"audio_volume_mute"}
RELATIVE_TIME = re.compile(r"後|タイマー|したら")


def expect_for(label: str, text: str):
    if label in EXCLUDED:
        return None
    if label.startswith(("alarm_", "calendar_")) and RELATIVE_TIME.search(text):
        return None
    if label == "play_audiobook" and re.search(r"再開|一時停止", text):
        return None
    if label == "weather_query":
        return {"behavior": "answer", "reads": ["get_weather"]}
    if label in ("datetime_query", "datetime_convert"):
        return {"behavior": "answer", "reads": [], "allow_calls": ["get_current_time"]}
    if label in ACTION:
        return {"behavior": "unsupported"}
    return {"behavior": "answer", "reads": [], "allow_calls": READS}


def stratum(label: str) -> str:
    if label == "weather_query":
        return "weather"
    if label.startswith("datetime"):
        return "datetime"
    if label.startswith("iot_hue"):
        return "lights"
    if label.startswith("alarm"):
        return "alarm"
    if label.startswith(("audio_", "play_", "music_settings")):
        return "audio-music"
    if label in ACTION:
        return "other-action"
    return "chat-qa"


def main():
    path, split, seed = sys.argv[1], sys.argv[2], int(sys.argv[3])
    per = sys.argv[4] if len(sys.argv) > 4 else "all"
    rows = json.load(open(path, encoding="utf-8"))
    cases = []
    for r in sorted(rows, key=lambda r: int(r["id"])):
        e = expect_for(r["label"], r["text"])
        if e is None:
            continue
        cases.append({
            "id": f"{split}-{r['id']}",
            "split": split,
            "group": f"massive-{r['label']}",
            "category": "unsupported" if e["behavior"] == "unsupported" else "massive",
            "source": {"dataset": "MASSIVE 1.1 ja-JP", "id": r["id"], "intent": r["label"]},
            "turns": [{"user": r["text"], "expect": e}],
        })
    if per != "all":
        rng = random.Random(seed)
        by = {}
        for c in cases:
            by.setdefault(stratum(c["source"]["intent"]), []).append(c)
        cases = [c for k in sorted(by) for c in rng.sample(by[k], min(int(per), len(by[k])))]
        cases.sort(key=lambda c: int(c["source"]["id"]))
    for c in cases:
        print(json.dumps(c, ensure_ascii=False))


main()
