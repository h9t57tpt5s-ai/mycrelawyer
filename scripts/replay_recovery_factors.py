#!/usr/bin/env python3
"""Free replay: apply recovery-by-damage-type factors to saved backtest runs (2026-12-02).

The live calculator assumes a winning claim recovers 100% of its verified figure.
The Opus-read opinions (scripts/analyze_recovery_by_claim_type.py ->
research/opinions/recovery-by-type.json) show how much of the amount claimed
courts actually award, by damage type. This maps each represented issue in a
saved backtest result to a damage type from its label and re-scores the cases
with that type's recovery applied. No API calls; nothing here changes the live
calculator (a formula change needs Jeff's approval).

Modes:
  base    the live math (scripts/replay_backtest.py)
  best    best guess uses each issue's median recovery; range unchanged
  range   best guess as in `best`, and the range's low end uses the 25th percentile
  even    `range` plus the Even band at 30-40% (the calibration-check proposal)

  python3 -I scripts/replay_recovery_factors.py results-v6 results-v4.5 ...
"""

import json
import math
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import replay_backtest as rb  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
REC = json.loads((ROOT / "case_valuation_project/data/research/opinions/recovery-by-type.json").read_text())["types"]

# Order matters: first match wins.
TYPES = [
    ("security_deposit", r"security deposit"),
    ("guaranty", r"guarant"),
    ("loan_balance", r"deficien|\bnote\b|loan|debt|cognovit|bond debt|forbearance|a-note"),
    ("severance_damages", r"severance|remainder|residue|before/after|diminution.*(taking|remainder)"),
    ("business_loss_condemnation", r"goodwill|business (loss|damage)"),
    ("inverse_condemnation_or_regulatory_taking", r"inverse|regulatory taking|blight|precondemnation"),
    ("just_compensation", r"just compensation|taking|taken|sign replacement|condemn|appropriat|fair market value at date|part (taken|condemned)|strip|easement|appraisal"),
    ("future_rent", r"future rent|accelerat|liquidated damages|post-surrender|remainder of (the )?term|present-value"),
    ("holdover", r"holdover|hold-over|use and occupancy"),
    ("additional_rent", r"additional rent|cam\b|common area|tax.adjust|taxes|utilit|electric|operating expense"),
    ("unpaid_rent", r"rent"),
    ("contract_balance", r"invoice|retainage|subcontract|progress payment|contract balance|unpaid (final|balance)|lien foreclos|mechanic"),
    ("cost_to_repair", r"repair|cost to (complete|repair)|cost-of-completion|completion|defect|replacement cost|remediat|response costs|cleanup|cost recovery|contribution"),
    ("delay_damages", r"delay"),
    ("lost_profits", r"lost profit|lost business|lost opportunity|lost .*purchase|consequential"),
    ("personal_injury", r"medical|wages|earning|pain|injur|life care|non-economic"),
    ("punitive", r"punitive|exemplary|treble|multiple damages|93a"),
    ("interest_or_penalty", r"interest|late fee|penalt"),
    ("commission", r"commission|brokerage"),
    ("restitution_or_rescission", r"restitution|rescission|unjust enrich|reliance|return of"),
    ("diminution_in_value", r"diminution|loss in value|loss of value"),
]


def claim_type(label):
    s = (label or "").lower()
    for t, rx in TYPES:
        if re.search(rx, s):
            return t
    return "other"


def factors(t):
    q = (REC.get(t) or {}).get("recovery_quartiles")
    if not q:
        return 1.0, 1.0
    return min(q[0], 1.0), min(q[1], 1.0)


def replay(pred, mode):
    lo = hi = best = 0.0
    used = False
    issues = rb.dedupe([i for i in (pred.get("issues") or []) if not rb.FEE.search(i.get("label") or "")])
    as_of = pred.get("valuationDate") or ""
    if as_of:
        issues = rb.drop_large_totals(issues)
    ao = as_of if as_of else None
    for i in issues:
        d, p = rb.issue_range(i, ao), i.get("probabilityRange")
        if not d or not p:
            continue
        if mode == "even" and i.get("strength") == "even":
            p = [0.30, 0.40]
        used = True
        pm = (p[0] + p[1]) / 2
        if i.get("claimant") == "opposing":
            lo += p[1] * d[0]
            best += pm * (d[0] + d[1]) / 2
        else:
            f25, f50 = factors(claim_type(i.get("label"))) if mode != "base" else (1.0, 1.0)
            lo += p[0] * d[0] * (f25 if mode in ("range", "even") else 1.0)
            hi += d[1]
            best += pm * d[1] * f50
    rep_priced = any(i.get("claimant") != "opposing" and rb.issue_range(i, ao) for i in issues)
    opp_priced = any(i.get("claimant") == "opposing" and rb.issue_range(i, ao) for i in issues)
    unpriced = any(i.get("claimant") != "opposing" and i.get("kind") == "claim" and not rb.issue_range(i, ao) for i in issues)
    if not used or (not rep_priced and opp_priced and unpriced):
        return None
    lo, hi = math.floor(lo), math.ceil(hi)
    top = pred.get("damagesRange")
    if top and top[1] is not None and top[1] < hi:
        hi, lo = math.ceil(top[1]), min(lo, math.ceil(top[1]))
    return {"range": [lo, hi], "best": min(max(best, lo), hi)}


def score(rows, mode):
    trial = final = n_err = within = 0
    nt = nf = 0
    errs = []
    for cid, t, f, pred in rows:
        a = replay(pred, mode)
        if not a:
            continue
        if t is not None:
            nt += 1
            trial += a["range"][0] <= t <= a["range"][1]
        if f is not None:
            nf += 1
            final += a["range"][0] <= f <= a["range"][1]
            if f:
                errs.append((a["best"] - f) / f)
    errs.sort()
    med = errs[len(errs) // 2] if errs else 0
    absmed = sorted(abs(e) for e in errs)[len(errs) // 2] if errs else 0
    return (f"trial hits {trial}/{nt}  final hits {final}/{nf}  best within 25% {sum(abs(e) <= .25 for e in errs)}/{len(errs)}"
            f"  within 50% {sum(abs(e) <= .5 for e in errs)}/{len(errs)}  median error {med:+.0%}  median |error| {absmed:.0%}")


def main():
    for d in sys.argv[1:]:
        res = rb.load(d)
        rows = [(cid, r["outcome"].get("amount"), r["outcome"].get("finalAmount"), r["prediction"] or {}) for cid, r in sorted(res.items())]
        print(f"== {d} ({len(rows)} cases)")
        for mode in ("base", "best", "range", "even"):
            for label, sel in (("all", rows), ("held out", [r for r in rows if r[0] in rb.HOLDOUTS])):
                print(f"  {mode:5s} {label:8s} {score(sel, mode)}")


if __name__ == "__main__":
    main()
