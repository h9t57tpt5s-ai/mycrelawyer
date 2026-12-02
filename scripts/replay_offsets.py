#!/usr/bin/env python3
"""Free replay: add credits found by an offsets-and-credits pass to saved v6 backtest runs (2026-12-02).

Simulates a proposed second calculator step. In-session agents (no API cost) read only each
case's materials and the issues the v6 run priced, never the outcome, and list credits the run
missed (case_valuation_project/data/research/offsets-sim/out/<id>.json). Each credit is
checked the same way the live verifyFigure() checks a figure: its quote must appear in the case
materials and state the number. Verified credits are attached to their issue with role 'credit'
and the case is re-scored under the live v6 math (scripts/replay_backtest.py). Nothing here
changes the live calculator.

  python3 -I scripts/replay_offsets.py [results-v6]
"""

import copy
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import replay_backtest as rb  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
SIM = ROOT / "case_valuation_project/data/research/offsets-sim/out"
MONEY = re.compile(r"(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(million|billion|thousand|mm|m|bn|k)?\b", re.I)


def alnum(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def money_values(s):
    out = []
    for m in MONEY.finditer(s):
        v = float(m.group(1).replace(",", "") + (m.group(2) or ""))
        u = (m.group(3) or "").lower()
        v *= 1e6 if u in ("million", "mm", "m") else 1e9 if u in ("billion", "bn") else 1e3 if u in ("thousand", "k") else 1
        out.append(v)
    return out


def verified(c, key):
    q, v = c.get("quote") or "", c.get("value")
    if not isinstance(v, (int, float)) or v < 100 or len(alnum(q)) < 12 or alnum(q) not in key:
        return False
    return any(abs(x - v) <= max(0.5, v * 0.005) for x in money_values(q))


def main():
    d = sys.argv[1] if len(sys.argv) > 1 else "results-v6"
    cases = {c["id"]: c for c in json.load(open(ROOT / "case_valuation_project/backtest/cases.json"))}
    res = rb.load(d)
    rows, n_found, n_ok, touched = [], 0, 0, []
    for cid, r in sorted(res.items()):
        pred = r["prediction"] or {}
        new = copy.deepcopy(pred)
        f = SIM / f"{cid}.json"
        if f.exists() and cid in cases:
            inp = cases[cid]["input"]
            key = alnum((inp.get("description") or "") + " " + (inp.get("documentText") or ""))
            try:
                credits = json.loads(f.read_text()).get("credits") or []
            except ValueError:
                credits = []
            for c in credits:
                n_found += 1
                k = c.get("issueIndex")
                if not verified(c, key) or not isinstance(k, int) or not 0 <= k < len(new.get("issues") or []):
                    continue
                n_ok += 1
                new["issues"][k].setdefault("figures", []).append(
                    {"label": c.get("label", "credit"), "value": float(c["value"]), "role": "credit", "quote": c["quote"]})
                touched.append((cid, k, c["value"], c.get("label", ""), c.get("why", "")[:120]))
        o = r["outcome"]
        rows.append((cid, o.get("amount"), o.get("finalAmount"), rb.replay(pred), rb.replay(new)))
    print(f"{d}: credits proposed {n_found}, verified {n_ok}, cases changed {len({t[0] for t in touched})}")

    def summ(sel, j):
        fin = [(x[2], x[j]) for x in sel if x[j] and x[2] is not None]
        tri = [(x[1], x[j]) for x in sel if x[j] and x[1] is not None]
        hits = lambda L: sum(a["range"][0] <= t <= a["range"][1] for t, a in L)
        errs = sorted((a["best"] - t) / t for t, a in fin if t)
        med = errs[len(errs) // 2] if errs else 0
        absm = sorted(abs(e) for e in errs)[len(errs) // 2] if errs else 0
        return (f"trial hits {hits(tri)}/{len(tri)}  final hits {hits(fin)}/{len(fin)}  best within 25% "
                f"{sum(abs(e) <= .25 for e in errs)}/{len(errs)}  within 50% {sum(abs(e) <= .5 for e in errs)}/{len(errs)}  "
                f"median error {med:+.0%}  median |error| {absm:.0%}")
    for label, sel in (("all", rows), ("held out", [x for x in rows if x[0] in rb.HOLDOUTS])):
        print(f"  before {label:8s} {summ(sel, 3)}")
        print(f"  after  {label:8s} {summ(sel, 4)}")
    print("\nchanged cases (final outcome, best guess before -> after):")
    for cid in sorted({t[0] for t in touched}):
        x = next(r for r in rows if r[0] == cid)
        fmt = lambda a: f"{a['best']:,.0f} [{a['range'][0]:,.0f}-{a['range'][1]:,.0f}]" if a else "none"
        print(f"  {cid}: final {x[2]}  {fmt(x[3])} -> {fmt(x[4])}")
        for t in touched:
            if t[0] == cid:
                print(f"      issue {t[1]} credit {t[2]:,.2f} {t[3]} -- {t[4]}")


if __name__ == "__main__":
    main()
