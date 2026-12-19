#!/usr/bin/env python3
"""Record ruling predictions on fully briefed motions (prediction scoreboard).

Input: a JSON list written by the predictor, one object per motion prepared
by scripts/prepare_motion_briefs.py:

  {"id": "<docketId>-<motion entry>",
   "call": "granted" | "granted-in-part" | "denied",
   "band": one of STRENGTH_BANDS (how likely the motion is granted at least in part),
   "summary": "one sentence, why",
   "reasons": [{"point": "...", "quote": "verbatim from the brief", "source": "motion" | "opposition" | "reply"}]}

The same rules as the calculator: the model picks a band, never a number;
code sets the probability (the band's midpoint, valuation-math.ts
STRENGTH_BANDS) and the timestamp. A prediction is refused unless:
- the motion was prepared (both briefs read) and not predicted before;
- it has at least 3 reasons, with at least one from the motion and one from
  the opposition, and every quote (40+ characters) is found in that brief's
  text;
- the call agrees with the band (granted/in part needs a band of 60%+;
  denied needs a band below 50%).

Only the points are published (js/motion-predictions.json); the quotes stay
in .task-tmp (court filings name individuals, and CREdocket never publishes
an individual's name from a court file).

  python3 scripts/add_motion_predictions.py .task-tmp/predictions-<date>.json [--dry-run]
"""

import datetime as dt
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX = ROOT / ".task-tmp" / "briefs" / "index.json"
OUT = ROOT / "js" / "motion-predictions.json"
EVIDENCE = ROOT / ".task-tmp" / "briefs" / "evidence.json"
BANDS_TS = ROOT / "supabase" / "functions" / "case-valuation-analyze" / "valuation-math.ts"
CALLS = {"granted", "granted-in-part", "denied"}
KIND_LABEL = {"summary-judgment": "Motion for summary judgment", "dismiss": "Motion to dismiss",
              "pleadings": "Motion for judgment on the pleadings", "injunction": "Motion for a preliminary injunction or TRO",
              "remand": "Motion to remand", "arbitration": "Motion to compel arbitration", "receiver": "Motion to appoint a receiver"}


def bands():
    """STRENGTH_BANDS from the calculator's own code, so the two never drift."""
    src = BANDS_TS.read_text()
    block = src[src.index("export const STRENGTH_BANDS"):src.index("} as const")]
    return {k: (float(a), float(b)) for k, a, b in re.findall(r"(\w+):\s*\[([\d.]+),\s*([\d.]+)\]", block)}


def norm(s):
    s = s.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"').replace("­", "")
    s = re.sub(r"-\s*\n\s*", "", s)  # words hyphenated across lines
    return re.sub(r"\s+", " ", s).strip().lower()


def check(p, prepared, done, band_map):
    errs = []
    e = prepared.get(p.get("id"))
    if not e:
        return ["not a prepared motion (run scripts/prepare_motion_briefs.py)"]
    if e.get("skipped"):
        return [f"motion was skipped: {e['skipped']}"]
    if p["id"] in done:
        return ["already predicted"]
    if p.get("call") not in CALLS:
        errs.append(f"call must be one of {sorted(CALLS)}")
    if p.get("band") not in band_map:
        errs.append(f"band must be one of {sorted(band_map)}")
    else:
        lo, hi = band_map[p["band"]]
        mid = (lo + hi) / 2
        if p.get("call") in ("granted", "granted-in-part") and mid < 0.6:
            errs.append(f"call {p['call']} needs a band of 60%+, got {p['band']}")
        if p.get("call") == "denied" and mid >= 0.5:
            errs.append(f"call denied needs a band below 50%, got {p['band']}")
    if not (p.get("summary") or "").strip():
        errs.append("summary missing")
    reasons = p.get("reasons") or []
    if len(reasons) < 3:
        errs.append("needs at least 3 reasons")
    sides = {r.get("source") for r in reasons}
    if not {"motion", "opposition"} <= sides:
        errs.append("needs at least one reason from the motion and one from the opposition")
    texts = {}
    for part in ("motion", "opposition", "reply"):
        f = e.get(part + "File")
        if f:
            texts[part] = norm((ROOT / f).read_text())
    for r in reasons:
        q = norm(r.get("quote") or "")
        if len(q) < 40:
            errs.append(f"quote too short: {r.get('quote')!r:.60}")
        elif q not in texts.get(r.get("source"), ""):
            errs.append(f"quote not found in the {r.get('source')}: {r.get('quote')!r:.80}")
        if not (r.get("point") or "").strip():
            errs.append("a reason has no point")
    return errs


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    dry = "--dry-run" in sys.argv
    preds = json.loads(pathlib.Path(sys.argv[1]).read_text())
    prepared = {e["id"]: e for e in json.loads(INDEX.read_text())}
    store = json.loads(OUT.read_text()) if OUT.exists() else {"predictions": []}
    done = {x["id"] for x in store["predictions"]}
    band_map = bands()
    evidence = json.loads(EVIDENCE.read_text()) if EVIDENCE.exists() else {}
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    added = 0
    for p in preds:
        if p.get("skip"):
            print(f"SKIPPED {p.get('id')}: {p['skip']}")
            continue
        errs = check(p, prepared, done, band_map)
        if errs:
            print(f"REFUSED {p.get('id')}:")
            for x in errs:
                print("  -", x)
            continue
        e = prepared[p["id"]]
        lo, hi = band_map[p["band"]]
        store["predictions"].append({
            "id": p["id"], "docketId": e["docketId"], "title": e["title"], "caseId": e.get("caseId"), "page": e.get("page"),
            "court": e.get("court"), "docketNumber": e.get("docketNumber"), "kind": e["kind"], "motionLabel": KIND_LABEL.get(e["kind"], "Motion"),
            "motion": {k: e["motion"].get(k) for k in ("entry", "date", "url")},
            "opposition": {k: e["opposition"].get(k) for k in ("entry", "date", "url")},
            "reply": {k: e["reply"].get(k) for k in ("entry", "date", "url")} if e.get("reply") else None,
            "predictedAt": now, "call": p["call"], "band": p["band"], "pGranted": round((lo + hi) / 2, 3),
            "summary": p["summary"].strip(), "points": [{"side": r["source"], "point": r["point"].strip()} for r in p["reasons"]],
            "resolved": None})
        evidence[p["id"]] = p["reasons"]
        done.add(p["id"])
        added += 1
        print(f"ADD {p['id']} {p['call']} ({p['band']}) {e['title'][:70]}")
    if not dry and added:
        store.update({"updatedAt": now, "note": "Predictions made after both sides filed, before the court ruled; scored when the order is entered. Probabilities come from fixed strength bands, set in code."})
        OUT.write_text(json.dumps(store, indent=1) + "\n")
        EVIDENCE.write_text(json.dumps(evidence, indent=1) + "\n")
    print(f"{added} prediction(s) added")


if __name__ == "__main__":
    main()
