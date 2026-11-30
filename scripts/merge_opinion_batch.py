#!/usr/bin/env python3
"""Merge one in-session Opus batch of court-opinion extractions (2026-11-30).

Input: research/opinions/subagent/<ingest>.jsonl, written by
`deno run -A scripts/extract_opinion_outcomes.ts ingest DIR prepared.jsonl.gz OUT`
(which already ran the verbatim-quote check). This step:
  - drops claim amounts that are only a jurisdictional floor
    ("in excess of $75,000");
  - marks copies of a ruling already in the batch (reported vs. slip opinion,
    same court/state/category/figures) with `duplicateOf`, which
    scripts/aggregate_opinion_outcomes.py skips;
  - writes research/opinions/<set>.jsonl and prints Opus-only win rates.
Private research data (gitignored); nothing here is published directly.

  python3 -I scripts/merge_opinion_batch.py OPINIONS_DIR ingest9.jsonl opus-set10.jsonl
"""

import collections
import glob
import json
import re
import sys

O, IN, SET = sys.argv[1], sys.argv[2], sys.argv[3]
rows = [json.loads(l) for l in open(f"{O}/subagent/{IN}")]
ok = [r for r in rows if r.get("extraction")]
print(f"{len(rows)} ingested, {len(rows) - len(ok)} errors")
floor = 0
for r in ok:
    for c in r["extraction"]["claims"]:
        q = (c.get("amount_claimed_quote") or "").lower()
        if c.get("amount_claimed") and re.search(r"(in excess of|exceed(s|ing)?|more than) \$?75,000", q):
            c["amount_claimed"], c["amount_claimed_quote"] = None, ""
            floor += 1
print(f"{floor} jurisdictional-floor claim amounts dropped")


def sig(r):
    x = r["extraction"]
    figs = sorted({round(v) for c in x["claims"] for v in (c.get("amount_claimed"), c.get("amount_awarded"), c.get("final_amount")) if v})
    return (r.get("court_id"), x["state"], x["category"], tuple(figs)) if figs else None


groups = collections.defaultdict(list)
for r in ok:
    s = sig(r)
    groups[s if s else ("id", r["id"])].append(r)
keep, dropped = [], []
for g in groups.values():
    g.sort(key=lambda r: (r.get("date_filed") or "", r["id"]))
    keep.append(g[-1])  # the latest copy (a later stage supersedes)
    for r in g[:-1]:
        dropped.append(r["id"])
        keep.append({**r, "duplicateOf": g[-1]["id"]})
print(f"{len(dropped)} duplicate copies marked: {dropped}")
with open(f"{O}/{SET}", "w") as f:
    for r in keep:
        f.write(json.dumps(r) + "\n")
nonzero = sum(1 for r in keep for s in r.get("unverified") or [] if not s.endswith("=0") and "=0 (" not in s)
print(f"wrote {SET}: {len(keep)}; non-zero figures dropped by the quote check: {nonzero}")

allr = {}
for p in sorted(glob.glob(f"{O}/opus-set*.jsonl")):
    for l in open(p):
        r = json.loads(l)
        if r.get("extraction") and not r.get("duplicateOf"):
            allr[r["id"]] = r["extraction"]
by = collections.defaultdict(collections.Counter)
cases = collections.Counter()
for x in allr.values():
    if not x["is_commercial_real_estate"] or x["residential_or_consumer"] or x["debt_collection"] or x["category"] == "other":
        continue
    cases[x["category"]] += 1
    for c in x["claims"]:
        if c["trial_result"] in ("won", "partly-won", "lost"):
            by[x["category"]][c["trial_result"]] += 1
print(f"Opus reads (all sets): {len(allr)}")
for cat, n in cases.most_common():
    b = by[cat]
    d = sum(b.values())
    print(f"{cat:20} cases={n:4} decided claims={d:4} won-any={round(100*(b['won']+b['partly-won'])/d) if d else '-'}%")
