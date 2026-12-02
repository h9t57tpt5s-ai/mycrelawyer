#!/usr/bin/env python3
"""Recovery by damage type, from the Opus-read court opinions (2026-12-02).

Joins the claim tags (research/opinions/tagging/out/*.jsonl, {key: "<opinion id>#<claim index>",
type}) to the extractions in research/opinions/opus-set*.jsonl and reports, per damage type:
  - decided claims and the share won (fully or partly);
  - for wins with a verified amount claimed and awarded: award / claimed, median and middle half,
    and the share recovering >=95% and <50%.
Also by state where a type has >= MIN_STATE wins with both figures. Writes
research/opinions/recovery-by-type.json (private; totals only).

  python3 -I scripts/analyze_recovery_by_claim_type.py
"""

import collections
import glob
import json
import pathlib
import statistics

ROOT = pathlib.Path(__file__).resolve().parent.parent
O = ROOT / "case_valuation_project" / "data" / "research" / "opinions"
MIN_N, MIN_STATE = 8, 10


def quart(v):
    q = statistics.quantiles(v, n=4)
    return [round(q[0], 3), round(statistics.median(v), 3), round(q[2], 3)]


def main():
    tags = {}
    for p in glob.glob(str(O / "tagging" / "out" / "*.jsonl")):
        for line in open(p):
            line = line.strip()
            if line:
                try:
                    t = json.loads(line)
                    tags[t["key"]] = t["type"]
                except (ValueError, KeyError):
                    pass
    rows = {}
    for p in sorted(glob.glob(str(O / "opus-set*.jsonl"))):
        for line in open(p):
            r = json.loads(line)
            if r.get("extraction") and not r.get("duplicateOf"):
                rows[r["id"]] = r["extraction"]
    decided = collections.defaultdict(collections.Counter)
    ratios = collections.defaultdict(list)
    by_state = collections.defaultdict(list)
    untagged = 0
    for cid, x in rows.items():
        if not x["is_commercial_real_estate"] or x["residential_or_consumer"] or x["debt_collection"]:
            continue
        for i, c in enumerate(x["claims"]):
            t = tags.get(f"{cid}#{i}")
            if not t:
                untagged += 1
                continue
            tr = c["trial_result"]
            if tr in ("won", "partly-won", "lost"):
                decided[t][tr] += 1
            if tr in ("won", "partly-won") and c.get("amount_claimed") and c.get("amount_awarded") and c["amount_claimed"] > 0:
                r_ = min(c["amount_awarded"] / c["amount_claimed"], 3.0)
                ratios[t].append(r_)
                st = (x.get("state") or "").upper()
                if len(st) == 2:
                    by_state[(t, st)].append(r_)
    out = {"tagged_claims": len(tags), "untagged_in_scope": untagged, "types": {}}
    for t in sorted(decided, key=lambda k: -sum(decided[k].values())):
        k = decided[t]
        d = sum(k.values())
        e = {"decided": d, "won_any_pct": round(100 * (k["won"] + k["partly-won"]) / d) if d else None}
        v = ratios[t]
        if len(v) >= MIN_N:
            e.update({"wins_with_figures": len(v), "recovery_quartiles": quart(v),
                      "full_recovery_pct": round(100 * sum(x >= 0.95 for x in v) / len(v)),
                      "under_half_pct": round(100 * sum(x < 0.5 for x in v) / len(v))})
            st = {s: round(statistics.median(vv), 3) for (tt, s), vv in by_state.items() if tt == t and len(vv) >= MIN_STATE}
            if st:
                e["median_recovery_by_state"] = st
        else:
            e["wins_with_figures"] = len(v)
        out["types"][t] = e
    (O / "recovery-by-type.json").write_text(json.dumps(out, indent=1))
    print(f"tags {len(tags)}, untagged in-scope claims {untagged}")
    print(f"{'type':32} {'decided':>7} {'won%':>5} {'n':>4} {'p25':>5} {'med':>5} {'p75':>5} {'full%':>5} {'<50%':>5}")
    for t, e in out["types"].items():
        q = e.get("recovery_quartiles")
        qs = f"{q[0]:5.0%} {q[1]:5.0%} {q[2]:5.0%} {e['full_recovery_pct']:4}% {e['under_half_pct']:4}%" if q else ""
        print(f"{t:32} {e['decided']:7} {e['won_any_pct']:4}% {e['wins_with_figures']:4} {qs}")


if __name__ == "__main__":
    main()
