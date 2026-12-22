#!/usr/bin/env python3
"""Score Case Value Calculator backtest results (see the protocol in
case_valuation_project/backtest/README.md) and write the scored set to
js/backtest-results-data.js for the public calibration page.

  python3 scripts/score_backtest.py
"""

import glob
import json
import math
import re

RESULT_DIRS = {"v1": "case_valuation_project/backtest/results", "v2": "case_valuation_project/backtest/results-v2",
               "v3": "case_valuation_project/backtest/results-v3",
               "v4": "case_valuation_project/backtest/results-v4",
               "v4.3": "case_valuation_project/backtest/results-v4.3",
               # The live version on all 173 cases (98, then 75 added), 2026-12-22, run with no API
               # charges: the function ran locally with its own instructions,
               # quote checks and arithmetic, and the reading was done by Claude
               # models in a subscription session (scripts/local_model_bridge.ts).
               # Not the live API model, so it is published under its own label.
               "v4.4.2 (no-API run)": "case_valuation_project/backtest/results-v4.4.2-sub"}
# A second, independent run of the same version on the same 25 inputs.
# Consistency is the spread between the two runs, published beside
# accuracy (Jeff, 2026-09-25: "without consistency, this is nothing more
# than a toy making uneducated guesses").
REPEAT_DIRS = {"v3": "case_valuation_project/backtest/results-v3b",
               "v4": "case_valuation_project/backtest/results-v4b",
               "v4.4.2 (no-API run)": "case_valuation_project/backtest/results-v4.4.2-sub-b"}
# Chosen before the v2 revision was written; the revision was never tuned against them.
HOLDOUTS = {  # original six; later additions are flagged in cases.json
"island-girl-outfitters-v-allied-development-2025", "udot-boggess-draper-2025", "dover-mall-v-tang-2023", "nco-montgomery-park-2025", "edgemere-lawal-2025", "navient-v-bpg-office-partners-2023"}
OUT = "js/backtest-results-data.js"
# Only counsel-fee claims are set aside; "late fees" inside a rent claim stay.
FEE_LABEL = re.compile(r"attorney|counsel|legal fees", re.I)

# Business names only in anything published (Jeff, 2026-10-17). Each case's
# reviewed display name and the individuals' names to replace with role words
# live in display-names.json. A case without an entry is published under a
# neutral label with no outcome text, so a new case cannot leak a name.
try:
    DISPLAY = json.load(open("case_valuation_project/backtest/display-names.json"))["cases"]
except (OSError, ValueError, KeyError):
    DISPLAY = {}
MISSING_DISPLAY = set()


def scrub(text, cid):
    """Replace individuals' names in published text with role words."""
    if not text:
        return text
    entry = DISPLAY.get(cid)
    if entry is None:
        MISSING_DISPLAY.add(cid)
        return None
    for name, role in sorted((entry.get("individuals") or {}).items(), key=lambda kv: -len(kv[0])):
        def sub(m, role=role):
            # A role phrase that starts a sentence is capitalized.
            start = m.start() == 0 or re.search(r"[.!?]\s+$", m.string[:m.start()]) is not None
            r = role[0].upper() + role[1:] if start and role else role
            return r + (m.group(1) or "")
        text = re.sub(r"\b" + re.escape(name) + r"('s|’s)?(?![\w])", sub, text)
    return text


def display_name(record):
    entry = DISPLAY.get(record["id"])
    if entry and entry.get("name"):
        return entry["name"]
    MISSING_DISPLAY.add(record["id"])
    src = record.get("source") or {}
    return f"{(src.get('court') or 'Court').split(',')[0]} case, {(src.get('decided') or '')[:4]}".strip(", ")


def ex_fee_range(issues):
    """Per-issue range excluding counsel-fee issues, mirroring the live
    function: v1 issues (no claimant field) sum probability x damages; v2
    issues run from the weighted low to the supported ceiling, with
    opposing issues carried as negative exposure and netted."""
    lo = hi = 0.0
    used = 0
    for i in issues:
        if FEE_LABEL.search(i.get("label") or ""):
            continue
        p, d = i.get("probabilityRange"), i.get("damagesRange")
        if not p or not d:
            continue
        used += 1
        if i.get("claimant") == "opposing":
            lo += p[1] * d[0]
            # the supported upside is that the opposing claim fails: adds 0
        elif i.get("claimant") == "represented":
            lo += p[0] * d[0]
            hi += i["supportedCeiling"] if isinstance(i.get("supportedCeiling"), (int, float)) else d[1]
        else:
            lo += p[0] * d[0]
            hi += p[1] * d[1]
    # Floor/ceil, not round: a ceiling of $170,484.37 must contain an award of $170,484.37.
    return ([math.floor(lo), math.ceil(hi)] if used else None), used


def ex_fee_best(issues, version):
    """Best guess excluding counsel-fee issues, with each version's own
    formula: v1 p_mid x d_mid; v2 the midpoint of each issue's weighted
    range; v3 and v4 p_mid x d_high for the represented side, p_mid x d_mid
    for the opposing side."""
    total, used = 0.0, 0
    for i in issues:
        if FEE_LABEL.search(i.get("label") or ""):
            continue
        p, d = i.get("probabilityRange"), i.get("damagesRange")
        if not p or not d:
            continue
        used += 1
        pm, dm = (p[0] + p[1]) / 2, (d[0] + d[1]) / 2
        opp = i.get("claimant") == "opposing"
        if version == "v3" or version.startswith("v4"):
            total += pm * dm if opp else pm * d[1]
        elif version == "v2" and i.get("claimant"):
            total += ((p[1] * d[0] + p[0] * d[1]) if opp else (p[0] * d[0] + p[1] * d[1])) / 2
        else:
            total += pm * dm
    return total if used else None


def score(record):
    p = record.get("prediction") or {}
    o = record["outcome"]
    main_award = o.get("amount")
    final_amount = o.get("finalAmount")
    # v4.4 on, the calculator shows statutory prejudgment interest as its own
    # line beside the value. For those runs the value is scored against the
    # award without the court's stated interest, and the line against that
    # interest (2026-12-05, Jeff approved). Earlier runs are scored as before.
    court_interest = o.get("interest") or {}
    stated_pji = court_interest.get("prejudgment") if court_interest.get("status") == "stated" else None
    separate_line = "statutoryInterest" in p
    if separate_line and stated_pji is not None and court_interest.get("inAmount"):
        if main_award is not None:
            main_award = round(main_award - stated_pji, 2)
        if final_amount is not None and (o.get("appellateChange") == "affirmed" or final_amount == o.get("amount")):
            final_amount = round(final_amount - stated_pji, 2)
    fees = o.get("attorneysFeesAtTrial") or 0
    all_in_actual = (main_award or 0) + fees if main_award is not None else None
    top = p.get("damagesRange")
    best = p.get("bestGuessValue")
    exf, used = ex_fee_range(p.get("issues") or [])
    # The live function caps what the user sees at the requested-relief
    # ceiling; mirror it (the top-line high end shows it when it binds).
    if exf and top and top[1] is not None and top[1] < exf[1]:
        exf = [min(exf[0], math.ceil(top[1])), math.ceil(top[1])]
    # A voided result (e.g. run for the wrong side) is excluded like an error.
    void = record.get("void")
    declined = record.get("status") == 200 and not top and not void

    def inside(rng, x):
        return None if not rng or x is None else (rng[0] <= x <= rng[1])

    def err(pred, x):
        return None if pred is None or not x else round((pred - x) / x, 3)

    version = p.get("analysisVersion") or "v1"
    best_ex = ex_fee_best(p.get("issues") or [], version) if exf else None
    final_hit = inside(exf, final_amount)
    trial_hit = inside(exf, main_award)
    return {
        "id": record["id"],
        # Primary score: what the case was ultimately worth after appeal.
        # Null when the appellate court sent it back with no figure yet.
        "final": {"predictedRange": exf, "actual": final_amount, "hit": final_hit, "note": scrub(o.get("finalNote"), record["id"]),
                  "bestGuess": best_ex, "bestGuessError": err(best_ex, final_amount),
                  "correctedTowardPrediction": bool(final_hit) and trial_hit is False,
                  "pending": final_amount is None and not declined},
        "caseName": display_name(record),
        # Court strings can carry a later citation with a caption in it.
        "court": scrub((record.get("source") or {}).get("court"), record["id"]) or (record.get("source") or {}).get("court"),
        "decided": (record.get("source") or {}).get("decided"),
        "sourceUrl": (record.get("source") or {}).get("url"),
        "ranAt": record.get("ranAt"),
        "model": p.get("model") or ("claude-opus-5" if record.get("status") == 200 else None),
        "analysisVersion": p.get("analysisVersion") or "v1",
        "holdout": record["id"] in HOLDOUTS,
        "category": p.get("category"),
        "role": p.get("roleLabel"),
        "declined": declined,
        "error": record.get("error") or ({"void": void} if void else None),
        "void": void,
        "exFees": {"predictedRange": exf, "issuesUsed": used, "actual": main_award, "hit": inside(exf, main_award)},
        "allIn": {
            "predictedRange": top, "bestGuess": best, "actual": all_in_actual,
            "hit": inside(top, all_in_actual), "bestGuessError": err(best, all_in_actual),
        },
        # The statutory-interest line against the court's stated prejudgment
        # interest (runs from v4.4 on; None when either side has no figure).
        **({"interest": {"predictedRange": (p.get("statutoryInterest") or {}).get("range"),
                      "bestGuess": (p.get("statutoryInterest") or {}).get("best"),
                      "actual": stated_pji,
                      # The line is rounded to whole dollars; allow that rounding.
                      "hit": inside([x + d for x, d in zip((p.get("statutoryInterest") or {}).get("range"), (-1, 1))]
                                    if (p.get("statutoryInterest") or {}).get("range") else None, stated_pji),
                      "bestGuessError": err((p.get("statutoryInterest") or {}).get("best"), stated_pji),
                      "note": p.get("statutoryInterestNote")}} if separate_line else {}),
        "outcomeDescription": scrub(o.get("description"), record["id"]),
        "appellateChange": o.get("appellateChange"),
    }


def summarize(rows):
    scored = [r for r in rows if not r["declined"] and not r["error"]]
    summary = {
        "cases": len(rows), "scored": len(scored),
        "declined": sum(1 for r in rows if r["declined"]), "errors": sum(1 for r in rows if r["error"]),
        "exFeesHits": sum(1 for r in scored if r["exFees"]["hit"]),
        "exFeesScorable": sum(1 for r in scored if r["exFees"]["hit"] is not None),
        "allInHits": sum(1 for r in scored if r["allIn"]["hit"]),
        "allInScorable": sum(1 for r in scored if r["allIn"]["hit"] is not None),
        "medianBestGuessError": None,
        "finalHits": sum(1 for r in scored if r["final"]["hit"]),
        "finalScorable": sum(1 for r in scored if r["final"]["hit"] is not None),
        "finalPending": sum(1 for r in scored if r["final"]["pending"]),
        "correctedOnAppeal": sum(1 for r in scored if r["final"]["correctedTowardPrediction"]),
        "holdoutHits": sum(1 for r in scored if r["holdout"] and r["final"]["hit"]),
        "holdoutScorable": sum(1 for r in scored if r["holdout"] and r["final"]["hit"] is not None),
    }
    ferrs = sorted(r["final"]["bestGuessError"] for r in scored if r["final"]["bestGuessError"] is not None)
    summary["finalBestGuessMedianError"] = ferrs[len(ferrs) // 2] if ferrs else None
    summary["finalBestGuessWithin25"] = sum(1 for e in ferrs if abs(e) <= 0.25)
    summary["finalBestGuessScorable"] = len(ferrs)
    errs = sorted(r["allIn"]["bestGuessError"] for r in scored if r["allIn"]["bestGuessError"] is not None)
    if errs:
        summary["medianBestGuessError"] = errs[len(errs) // 2]
    pairs = [((r["exFees"]["predictedRange"][0] + r["exFees"]["predictedRange"][1]) / 2, r["exFees"]["actual"])
             for r in scored if r["exFees"]["predictedRange"] and r["exFees"]["actual"]]
    ratios = sorted(a / b for a, b in pairs if b)
    summary["medianCaseRatio"] = round(ratios[len(ratios) // 2], 3) if ratios else None
    summary["aggregatePredicted"] = round(sum(a for a, _ in pairs))
    summary["aggregateActual"] = round(sum(b for _, b in pairs))
    summary["aggregateRatio"] = round(summary["aggregatePredicted"] / summary["aggregateActual"], 3) if summary["aggregateActual"] else None
    return summary


def rel_diff(a, b):
    if a is None or b is None:
        return None
    scale = max(abs(a), abs(b))
    return 0.0 if scale == 0 else abs(a - b) / scale


def consistency(first_rows, repeat_dir):
    """Compare each case's result with its repeat run of the same version."""
    repeats = {}
    for f in glob.glob(repeat_dir + "/*.json"):
        rec = json.load(open(f))
        if rec.get("status") == 200 and not rec.get("void"):
            repeats[rec["id"]] = score(rec)
    pairs = []
    for r in first_rows:
        b = repeats.get(r["id"])
        if not b or r["error"]:
            continue
        # A declined case shows no figure to the user, so only cases priced
        # on both runs are compared.
        a_rng = None if r["declined"] else r["exFees"]["predictedRange"]
        b_rng = None if b["declined"] else b["exFees"]["predictedRange"]
        pairs.append({
            "id": r["id"],
            "bothPriced": bool(a_rng and b_rng),
            "sameDecline": r["declined"] == b["declined"],
            "bestGuessDiff": rel_diff(r["final"].get("bestGuess"), b["final"].get("bestGuess")) if a_rng and b_rng else None,
            "lowDiff": rel_diff(a_rng[0], b_rng[0]) if a_rng and b_rng else None,
            "highDiff": rel_diff(a_rng[1], b_rng[1]) if a_rng and b_rng else None,
            "sameVerdict": (r["exFees"]["hit"] == b["exFees"]["hit"]) if a_rng and b_rng else None,
            "first": {"range": a_rng, "bestGuess": r["final"].get("bestGuess")},
            "repeat": {"range": b_rng, "bestGuess": b["final"].get("bestGuess")},
        })
    if not pairs:
        return None
    bg = sorted(p["bestGuessDiff"] for p in pairs if p["bestGuessDiff"] is not None)
    bounds = sorted(x for p in pairs for x in (p["lowDiff"], p["highDiff"]) if x is not None)
    verdicts = [p["sameVerdict"] for p in pairs if p["sameVerdict"] is not None]
    return {
        "pairs": len(pairs),
        "sameDecline": sum(1 for p in pairs if p["sameDecline"]),
        "medianBestGuessDiff": bg[len(bg) // 2] if bg else None,
        "bestGuessWithin5": sum(1 for x in bg if x <= 0.05),
        "bestGuessWithin10": sum(1 for x in bg if x <= 0.10),
        "bestGuessCompared": len(bg),
        "medianBoundDiff": bounds[len(bounds) // 2] if bounds else None,
        "sameHitVerdict": sum(1 for v in verdicts if v),
        "verdictsCompared": len(verdicts),
        "cases": pairs,
    }


CASE_META = {}


def load_case_meta():
    """Held-out flags and categories come from cases.json: the first six
    held-out cases are listed above; v5's additions carry holdout: true,
    fixed at intake before any run."""
    for c in json.load(open("case_valuation_project/backtest/cases.json")):
        CASE_META[c["id"]] = c
        if c.get("holdout"):
            HOLDOUTS.add(c["id"])


def by_category(rows):
    out = {}
    for r in rows:
        if r["declined"] or r["error"]:
            continue
        cat = (CASE_META.get(r["id"]) or {}).get("category") or r.get("category") or "unknown"
        b = out.setdefault(cat, {"cases": 0, "exFeesHits": 0, "exFeesScorable": 0, "finalHits": 0, "finalScorable": 0})
        b["cases"] += 1
        if r["exFees"]["hit"] is not None:
            b["exFeesScorable"] += 1
            b["exFeesHits"] += int(bool(r["exFees"]["hit"]))
        if r["final"]["hit"] is not None:
            b["finalScorable"] += 1
            b["finalHits"] += int(bool(r["final"]["hit"]))
    return out


US_STATES = ["Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "District of Columbia", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming"]


def state_of(court):
    """State whose courts decided the case, read from the court's name.
    Federal courts are grouped together; the name is matched longest first
    so West Virginia is not read as Virginia."""
    c = court or ""
    if re.search(r"United States|U\.S\.|\bFederal\b|Bankruptcy", c):
        return "Federal courts"
    for name in sorted(US_STATES, key=len, reverse=True):
        if name in c:
            return name
    return "Other"


def by_state(rows):
    out = {}
    for r in rows:
        if r["declined"] or r["error"]:
            continue
        meta = CASE_META.get(r["id"]) or {}
        st = state_of((meta.get("source") or {}).get("court"))
        b = out.setdefault(st, {"cases": 0, "exFeesHits": 0, "exFeesScorable": 0, "finalHits": 0, "finalScorable": 0})
        b["cases"] += 1
        if r["exFees"]["hit"] is not None:
            b["exFeesScorable"] += 1
            b["exFeesHits"] += int(bool(r["exFees"]["hit"]))
        if r["final"]["hit"] is not None:
            b["finalScorable"] += 1
            b["finalHits"] += int(bool(r["final"]["hit"]))
    return out


def main():
    load_case_meta()
    versions = {}
    for v, d in RESULT_DIRS.items():
        rows = [score(json.load(open(f))) for f in sorted(glob.glob(d + "/*.json"))]
        if rows:
            versions[v] = {"summary": summarize(rows), "cases": rows, "byCategory": by_category(rows), "byState": by_state(rows)}
            if v in REPEAT_DIRS:
                c = consistency(rows, REPEAT_DIRS[v])
                if c:
                    versions[v]["consistency"] = c
    payload = {
        "generatedAt": max((r["ranAt"] or "") for v in versions.values() for r in v["cases"]) if versions else None,
        "versions": versions,
        # Kept for the page's original fields: the newest version with results.
        "summary": versions[max(versions)]["summary"] if versions else {},
        "cases": versions[max(versions)]["cases"] if versions else [],
    }
    with open(OUT, "w") as f:
        f.write("/* Generated by scripts/score_backtest.py from the case_valuation_project/backtest results directories. Do not edit. */\n")
        f.write("window.BACKTEST_RESULTS = " + json.dumps(payload, indent=1) + ";\n")
    if MISSING_DISPLAY:
        print(f"WARNING: {len(MISSING_DISPLAY)} case(s) have no entry in display-names.json; published under a neutral label "
              f"with no outcome text: {', '.join(sorted(MISSING_DISPLAY))}")
    for v, data in versions.items():
        print(v, json.dumps(data["summary"]))
        for r in data["cases"]:
            print(f"  {'H ' if r['holdout'] else '  '}{r['id']}: range {r['exFees']['predictedRange']} | final {r['final']['actual']} -> {r['final']['hit']}{' (corrected on appeal)' if r['final']['correctedTowardPrediction'] else ''} | trial {r['exFees']['actual']} -> {r['exFees']['hit']}")


if __name__ == "__main__":
    main()
