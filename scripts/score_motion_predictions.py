#!/usr/bin/env python3
"""Score the prediction scoreboard against the court's orders.

For each open prediction in js/motion-predictions.json, read the orders the
finder recorded (ops/briefed-motions.json "orders", from
scripts/find_briefed_motions.py) and decide the outcome from the court's own
entry text:

  granted in part (or "granted in part and denied in part") -> granted-in-part
  granted / grants / dismissed (no "denied")               -> granted
  denied / denies (no "granted")                           -> denied
  moot / withdrawn                                          -> void (not scored)
  a report and recommendation is not a ruling               -> still open

Anything else stays open and is listed for a person to read. A prediction
is a hit when it called the motion granted (in whole or part) and it was
granted in whole or part, or called it denied and it was denied. The Brier
score is (pGranted - outcome)^2, outcome 1 when granted in whole or part.

  python3 scripts/score_motion_predictions.py [--dry-run]
"""

import datetime as dt
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PRED = ROOT / "js" / "motion-predictions.json"
FOUND = ROOT / "ops" / "briefed-motions.json"


def outcome(text):
    t = text.lower()
    if re.search(r"report and recommendation|recommend", t) and not re.search(r"adopt", t):
        return None
    if re.search(r"\bmoot\b|withdr[ae]wn?|withdrawal", t):
        return "void"
    g = re.search(r"\bgrant(s|ed|ing)?\b|\bdismiss(ed|ing)\b", t)
    d = re.search(r"\bden(y|ies|ied|ying)\b", t)
    if re.search(r"granted in part|granting in part|grants in part|in part and den", t):
        return "granted-in-part"
    if g and not d:
        return "granted"
    if d and not g:
        return "denied"
    return None


def main():
    dry = "--dry-run" in sys.argv
    store = json.loads(PRED.read_text()) if PRED.exists() else {"predictions": []}
    orders = (json.loads(FOUND.read_text()).get("orders") or {}) if FOUND.exists() else {}
    changed, unclear = 0, []
    for p in store["predictions"]:
        if p.get("resolved"):
            continue
        for o in orders.get(p["id"], []):
            res = outcome(o.get("text") or "")
            if res is None:
                unclear.append((p["id"], o.get("text")))
                continue
            granted = res in ("granted", "granted-in-part")
            p["resolved"] = {"date": o.get("date"), "outcome": res, "order": {"entry": o.get("entry"), "url": o.get("url"), "text": (o.get("text") or "")[:160]},
                             "hit": None if res == "void" else (granted == (p["call"] != "denied")),
                             "brier": None if res == "void" else round((p["pGranted"] - (1 if granted else 0)) ** 2, 4)}
            changed += 1
            print(f"SCORED {p['id']} called {p['call']} -> {res}")
            break
    scored = [p for p in store["predictions"] if p.get("resolved") and p["resolved"]["hit"] is not None]
    store["summary"] = {"predictions": len(store["predictions"]), "open": sum(1 for p in store["predictions"] if not p.get("resolved")),
                        "scored": len(scored), "hits": sum(p["resolved"]["hit"] for p in scored),
                        "brier": round(sum(p["resolved"]["brier"] for p in scored) / len(scored), 4) if scored else None}
    for i, t in unclear:
        print(f"UNCLEAR {i}: {t}")
    if not dry and (changed or "summary" in store):
        store["updatedAt"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        PRED.write_text(json.dumps(store, indent=1) + "\n")
    print(f"{changed} newly scored; {store['summary']}")


if __name__ == "__main__":
    main()
