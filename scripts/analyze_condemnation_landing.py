#!/usr/bin/env python3
"""Where do condemnation awards land between the two sides' valuations? (2026-12-02)

Calculator calibration (Jeff: "start with the condemnation analysis"). Uses the
Opus-read court opinions (research/opinions/opus-set*.jsonl, verified quotes
only). For each eminent-domain case with a condemnor-side value C, an
owner-side value O (O > C) and a verified award A to the owner:

    landing point p = (A - C) / (O - C)     0 = the condemnor's number, 1 = the owner's

Only whole-property figures are compared: labels mentioning before/after values,
per-acre or per-square-foot rates, deposits, statements of compensation and
neutral bodies (commissioners, viewers, juries) are left out of C and O (the
commissioners are reported separately). Private research output; prints totals
only and writes research/opinions/condemnation-landing.json.

  python3 -I scripts/analyze_condemnation_landing.py
"""

import glob
import json
import pathlib
import re
import statistics

ROOT = pathlib.Path(__file__).resolve().parent.parent
O_DIR = ROOT / "case_valuation_project" / "data" / "research" / "opinions"
SKIP = re.compile(r"before|after|per (acre|square|sq)|/acre|deposit|statement of|estimated compensation|offer|"
                  r"commission|viewer|jury|verdict|court|referee|master|board|arbitrat|tax|assess", re.I)
CONDEMNOR = re.compile(r"condemn|city|county|state|department|dot\b|transport|authority|district|government|"
                       r"united states|commonwealth|village|town|township|borough|agency|utility|pipeline|railroad|"
                       r"power|electric|gas|water|sewer|school|port|redevelopment|highway|turnpike", re.I)
OWNER = re.compile(r"owner|landowner|property owner|tenant|lessee|appellant|condemnee|claimant|business", re.I)
NEUTRAL = re.compile(r"commission|viewer|board", re.I)
OWNER_ROLES = {"property owner", "owner", "landowner", "condemnee", "tenant", "lessee"}


def load():
    rows = {}
    for p in sorted(glob.glob(str(O_DIR / "opus-set*.jsonl"))):
        for line in open(p):
            r = json.loads(line)
            x = r.get("extraction")
            if x and not r.get("duplicateOf"):
                rows[r["id"]] = x
    return rows


def side(label):
    if SKIP.search(label):
        return None
    if OWNER.search(label):
        return "owner"
    if CONDEMNOR.search(label):
        return "condemnor"
    return None


def main():
    cases = []
    commish = []
    for cid, x in load().items():
        if x["category"] != "eminent-domain" or not x["is_commercial_real_estate"] or x["residential_or_consumer"]:
            continue
        cv = x.get("competing_values") or []
        c_vals = [v["value"] for v in cv if side(v["offered_by"]) == "condemnor" and v["value"] > 0]
        o_vals = [v["value"] for v in cv if side(v["offered_by"]) == "owner" and v["value"] > 0]
        awards = [cl["amount_awarded"] for cl in x["claims"]
                  if cl.get("amount_awarded") and (cl.get("claimant_role") or "").strip().lower() in OWNER_ROLES]
        if not c_vals or not o_vals or not awards:
            continue
        C, O, A = statistics.median(c_vals), statistics.median(o_vals), max(awards)
        if O <= C * 1.05:
            continue
        p = (A - C) / (O - C)
        if abs(p) > 5:  # a figure on a different scale (part vs whole); not comparable
            continue
        cases.append({"id": cid, "state": x.get("state"), "C": C, "O": O, "A": A, "p": round(p, 3),
                      "gap": round(O / C, 2), "year": x.get("decision_year")})
        n_vals = [v["value"] for v in cv if NEUTRAL.search(v["offered_by"]) and not re.search(r"before|after|per ", v["offered_by"], re.I)]
        if n_vals:
            commish.append({"id": cid, "commissioners": statistics.median(n_vals), "C": C, "O": O, "A": A})

    ps = sorted(c["p"] for c in cases)
    q = statistics.quantiles(ps, n=4)
    out = {
        "cases": len(cases),
        "landing_point_quartiles": [round(q[0], 3), round(statistics.median(ps), 3), round(q[2], 3)],
        "mean": round(statistics.mean(ps), 3),
        "share_at_or_below_condemnor": round(sum(p <= 0.02 for p in ps) / len(ps), 3),
        "share_at_or_above_owner": round(sum(p >= 0.98 for p in ps) / len(ps), 3),
        "share_between": round(sum(0.02 < p < 0.98 for p in ps) / len(ps), 3),
        "award_to_condemnor_median": round(statistics.median(c["A"] / c["C"] for c in cases), 3),
        "award_to_owner_median": round(statistics.median(c["A"] / c["O"] for c in cases), 3),
        "by_gap": {},
    }
    for lo, hi, name in ((1.05, 1.5, "owner asks up to 1.5x"), (1.5, 2.5, "1.5x-2.5x"), (2.5, 1e9, "over 2.5x")):
        sub = sorted(c["p"] for c in cases if lo <= c["gap"] < hi)
        if len(sub) >= 8:
            out["by_gap"][name] = {"n": len(sub), "median_p": round(statistics.median(sub), 3)}
    if len(commish) >= 8:
        out["commissioners_vs_final"] = {
            "n": len(commish),
            "final_over_commissioners_median": round(statistics.median(c["A"] / c["commissioners"] for c in commish), 3),
            "commissioners_landing_median": round(statistics.median((c["commissioners"] - c["C"]) / (c["O"] - c["C"]) for c in commish), 3),
        }
    (O_DIR / "condemnation-landing.json").write_text(json.dumps({"summary": out, "cases": cases}, indent=1))
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
