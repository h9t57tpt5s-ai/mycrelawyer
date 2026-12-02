#!/usr/bin/env python3
"""Free replay: statutory prejudgment interest on saved v6 backtest runs (2026-12-02).

Jeff: "yes, start the statutory interest test". Simulates a proposed calculator step. In-session
agents (no API cost) read only each case's materials and the issues the v6 run priced, never the
outcome, and give each priced issue a claim type and the date the money became owed, with a
verbatim quote (research/offsets-sim/accrual-out/<id>.json). This script:
  - checks each date quote the way verifyInterest() checks one (quote found in the materials,
    naming the year and the month);
  - takes the rate from state-rules.json (the case's state, prejudgment ratePct for 2026), never
    from the model;
  - adds simple interest to liquidated contract claims from the accrual date (installment claims:
    the midpoint of the first and last installment; MI, AK, TX, MN and CA unliquidated claims: the
    filing date, per state-rules.json accrualStart) to the valuation date (the outcome date);
  - re-scores before vs. after, and compares the interest it computes with the prejudgment interest
    the courts actually stated, where the outcome text gives that figure.

  python3 -I scripts/replay_statutory_interest.py [--discretionary] [--unliquidated] [--ceiling-principal] [results-v6]

--discretionary also applies the rate in states where the award is discretionary (CT, MS, NJ, NM,
TN, VA, WV) when the table has a rate. --unliquidated also applies it to unliquidated contract
claims. --ceiling-principal applies the requested-relief ceiling to the principal and adds the
interest above it, as courts award "$X plus interest". Nothing here changes the live calculator.
"""

import ast
import copy
import datetime as dt
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import replay_backtest as rb  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
ACC = ROOT / "case_valuation_project/data/research/offsets-sim/accrual-out"
RULES = json.load(open(ROOT / "supabase/functions/case-valuation-analyze/state-rules.json"))["rules"]
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
          "november", "december"]
FILING_STATES = {"MI", "AK", "TX", "MN"}  # state-rules.json accrualStart: filing, service or notice, not breach

# What the courts' outcome text says about prejudgment interest, read from cases.json outcome
# descriptions (2026-12-02). included = the recorded amount already contains it; stated = the
# prejudgment interest figure the outcome gives (None if not stated).
OUTCOME_PJI = {
    "gsl-investments-v-bella-nails-2026": (True, 12416.92),
    "lbj-venture-v-kolaj-2025": (True, None),
    "1215-superior-v-berger-2025": (True, 419226.93),  # contract interest, not statutory
    "slyce-v-metropolitan-square-plaza-2025": (True, 19629.02),
    "south-pacific-lumber-v-imperial-pacific-2023": (True, 84433.33),  # contract 1%/month
    "preston-hollow-v-senior-care-living-vi-2024": (True, 7922040.06),
    "exxon-mobil-v-united-states-2020": (True, 3333855),
    "westdale-northwest-v-united-states-2021": (True, None),
    "lemartec-v-east-coast-metal-2024": (False, 6820.81),
    "waterwood-v-long-beach-2020": (False, 1987.06),
    "globe-contracting-v-hour-2025": (False, 108798.14),  # vacated on appeal and remanded
    "indian-river-county-v-ocean-concrete-2020": (False, 1302577),
    "wvdoh-v-pifer-2019": (False, 287149),  # $466,114 total less $178,965; reversed for recompute
    "navient-v-bpg-office-partners-2023": (False, None),
    "garmong-v-edgerock-development-2025": (False, None),
    "windsor-tower-v-speedy-maintenance-2024": (False, None),
    "state-v-speedway-grapevine-2017": (False, None),
    "cle-venture-fund-v-coventry-2025": (False, None),
    "nco-montgomery-park-2025": (False, None),
    "igcfco-iii-v-one-way-loans-2024": (False, None),
    "kotis-associates-v-united-states-2025": (False, None),
    "burns-concrete-v-teton-county-2020": (False, 0),  # denied
}

STATE_NAMES = {"Alabama": "AL", "Alaska": "AK", "Arizona": "AZ", "Arkansas": "AR", "California": "CA",
               "Colorado": "CO", "Connecticut": "CT", "Delaware": "DE", "District of Columbia": "DC",
               "Florida": "FL", "Georgia": "GA", "Hawaii": "HI", "Idaho": "ID", "Illinois": "IL", "Indiana": "IN",
               "Iowa": "IA", "Kansas": "KS", "Kentucky": "KY", "Louisiana": "LA", "Maine": "ME", "Maryland": "MD",
               "Massachusetts": "MA", "Michigan": "MI", "Minnesota": "MN", "Mississippi": "MS", "Missouri": "MO",
               "Montana": "MT", "Nebraska": "NE", "Nevada": "NV", "New Hampshire": "NH", "New Jersey": "NJ",
               "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", "Ohio": "OH",
               "Oklahoma": "OK", "Oregon": "OR", "Pennsylvania": "PA", "Rhode Island": "RI",
               "South Carolina": "SC", "South Dakota": "SD", "Tennessee": "TN", "Texas": "TX", "Utah": "UT",
               "Vermont": "VT", "Virginia": "VA", "Washington": "WA", "West Virginia": "WV", "Wisconsin": "WI",
               "Wyoming": "WY"}
STATE_RE = re.compile("|".join(sorted(map(re.escape, STATE_NAMES), key=len, reverse=True)))


def alnum(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def state_of(case):
    s = case["source"]
    court = s if isinstance(s, str) else json.dumps(s)
    try:
        court = ast.literal_eval(court).get("court", court)
    except (ValueError, SyntaxError, AttributeError):
        pass
    hits = STATE_RE.findall(court) or STATE_RE.findall(case["input"]["description"][:600])
    return STATE_NAMES[hits[0]] if hits else None


def rate_for(st, discretionary):
    e = (RULES.get(st) or {}).get("prejudgmentInterest") or {}
    av = e.get("available")
    if av is True or (discretionary and av == "discretionary"):
        r = e.get("ratePct")
        if r is None and discretionary:
            r = e.get("rate")
            r = r * 100 if r is not None and r < 1 else r
        return r
    return None


def date_ok(date, quote, key):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date or "") or len(alnum(quote)) < 8 or alnum(quote) not in key:
        return False
    y, m = int(date[:4]), int(date[5:7])
    q = quote.lower()
    return str(y) in q and (MONTHS[m - 1][:3] in q or re.search(rf"(^|\D)0?{m}[/.-]", q) is not None)


def midpoint(a, b):
    da, db = dt.date.fromisoformat(a), dt.date.fromisoformat(b)
    return (da + (db - da) / 2).isoformat() if db > da else a


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    disc, unliq = "--discretionary" in sys.argv, "--unliquidated" in sys.argv
    ceil_principal = "--ceiling-principal" in sys.argv
    d = args[0] if args else "results-v6"
    types = {"liquidated-contract"} | ({"unliquidated-contract"} if unliq else set())
    cases = {c["id"]: c for c in json.load(open(ROOT / "case_valuation_project/backtest/cases.json"))}
    res = rb.load(d)
    rows, touched, n_prop, n_ok, why_skip = [], [], 0, 0, {}
    for cid, r in sorted(res.items()):
        pred = r["prediction"] or {}
        new = copy.deepcopy(pred)
        f = ACC / f"{cid}.json"
        if f.exists() and cid in cases and pred.get("valuationDate"):
            inp = cases[cid]["input"]
            key = alnum((inp.get("description") or "") + " " + (inp.get("documentText") or ""))
            st = state_of(cases[cid])
            rate = rate_for(st, disc) if st else None
            try:
                a = json.loads(f.read_text())
            except ValueError:
                a = {}
            filed = a.get("filedDate") if date_ok(a.get("filedDate"), a.get("filedQuote"), key) else None
            for it in a.get("accruals") or []:
                if it.get("claimType") not in types:
                    continue
                n_prop += 1
                k = it.get("issueIndex")
                bad = (None if isinstance(k, int) and 0 <= k < len(new.get("issues") or []) else "bad index") \
                    or ("already includes interest" if it.get("includesInterest") else None) \
                    or (None if date_ok(it.get("fromDate"), it.get("dateQuote"), key) else "date quote not verified") \
                    or (None if rate else f"no fixed statutory rate ({st})") \
                    or ("issue already has interest" if new["issues"][k].get("interest") else None)
                if bad:
                    why_skip[bad] = why_skip.get(bad, 0) + 1
                    continue
                frm = it["fromDate"]
                thr = it.get("throughDate")
                if thr and re.fullmatch(r"\d{4}-\d{2}-\d{2}", thr):
                    frm = midpoint(frm, thr)
                if st in FILING_STATES or (st == "CA" and it["claimType"] == "unliquidated-contract"):
                    if not filed:
                        why_skip["filing-date state, no verified filing date"] = why_skip.get(
                            "filing-date state, no verified filing date", 0) + 1
                        continue
                    frm = max(frm, filed)
                n_ok += 1
                new["issues"][k]["interest"] = {"ratePercent": float(rate), "from": frm}
                touched.append((cid, k, st, rate, frm))
        top = pred.get("damagesRange")
        if ceil_principal and top and top[1] is not None and new != pred:
            # Courts award "$X plus interest": the requested-relief ceiling caps the principal, and the
            # interest is added above it.
            un = lambda p: rb.replay({**p, "damagesRange": None})
            a0, a1 = un(pred), un(new)
            if a0 and a1:
                new["damagesRange"] = [top[0], top[1] + max(0, a1["range"][1] - a0["range"][1])]
        o = r["outcome"]
        rows.append((cid, o.get("amount"), o.get("finalAmount"), rb.replay(pred), rb.replay(new)))
    print(f"{d}: accrual entries of the applied types {n_prop}, interest applied {n_ok}, "
          f"cases changed {len({t[0] for t in touched})}" + (" [discretionary states on]" if disc else "")
          + (" [unliquidated on]" if unliq else "") + (" [ceiling on principal]" if ceil_principal else ""))
    for k, v in sorted(why_skip.items(), key=lambda x: -x[1]):
        print(f"   skipped: {k}: {v}")

    def summ(sel, j):
        fin = [(x[2], x[j]) for x in sel if x[j] and x[2] is not None]
        tri = [(x[1], x[j]) for x in sel if x[j] and x[1] is not None]
        hits = lambda L: sum(a["range"][0] <= t <= a["range"][1] for t, a in L)
        errs = sorted((a["best"] - t) / t for t, a in fin if t)
        med = errs[len(errs) // 2] if errs else 0
        absm = sorted(abs(e) for e in errs)[len(errs) // 2] if errs else 0
        return (f"trial hits {hits(tri)}/{len(tri)}  final hits {hits(fin)}/{len(fin)}  best within 25% "
                f"{sum(abs(e) <= .25 for e in errs)}/{len(errs)}  median error {med:+.0%}  median |error| {absm:.0%}")
    changed = {t[0] for t in touched}
    for label, sel in (("all", rows), ("held out", [x for x in rows if x[0] in rb.HOLDOUTS]),
                       ("changed", [x for x in rows if x[0] in changed])):
        print(f"  before {label:8s} {summ(sel, 3)}")
        print(f"  after  {label:8s} {summ(sel, 4)}")
    fmt = lambda a: f"{a['best']:,.0f} [{a['range'][0]:,.0f}-{a['range'][1]:,.0f}]" if a else "none"
    print("\nchanged cases: final outcome | before -> after | outcome's own prejudgment interest")
    for cid in sorted(changed):
        x = next(r for r in rows if r[0] == cid)
        inc, stated = OUTCOME_PJI.get(cid, (False, None))
        add = (x[4]["best"] - x[3]["best"]) if x[3] and x[4] else None
        pji = ("award INCLUDES interest" if inc else "award excludes interest") + (
            f", court's figure {stated:,.0f}" if stated is not None else "")
        print(f"  {cid} [{next(t[2] for t in touched if t[0] == cid)}]: final {x[2]} | {fmt(x[3])} -> {fmt(x[4])}"
              f" (+{add:,.0f}) | {pji}" if add is not None else f"  {cid}: final {x[2]} | {fmt(x[3])} -> {fmt(x[4])}")
        for t in touched:
            if t[0] == cid:
                print(f"      issue {t[1]}: {t[3]}% from {t[4]}")


if __name__ == "__main__":
    main()
