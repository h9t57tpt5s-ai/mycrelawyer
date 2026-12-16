#!/usr/bin/env python3
"""Opinions per year by court group, to show where the case set thins out.

  python3 -I scripts/opinion_coverage.py OPINIONS_DIR/prepared.jsonl.gz [more.jsonl.gz ...]

Harvard's Caselaw Access Project covers published reporters only to about
2018; Free Law Project's scans (launched 2026-12-14) cover 2018 to October
2026. Run before and after adding a new bulk snapshot to see what it filled.
"""
import collections
import gzip
import json
import sys


def group(court: str, kind: str) -> str:
    c = court or ""
    if "Tex" in c and "Appeal" in c and "Criminal" not in c:
        return "Texas courts of appeals"
    if "Appellate Division of the Supreme Court" in c:
        return "New York Appellate Division"
    if "Florida" in c and "Appeal" in c:
        return "Florida courts of appeal"
    if "California Court of Appeal" in c:
        return "California courts of appeal"
    if kind == "state appellate":
        return "other state appellate"
    return kind


def main(paths: list) -> None:
    years = collections.defaultdict(collections.Counter)
    seen = set()
    for p in paths:
        with gzip.open(p, "rt") as f:
            for line in f:
                r = json.loads(line)
                if r["id"] in seen:
                    continue
                seen.add(r["id"])
                years[group(r["court"], r["jurisdiction"])][int(r["date_filed"][:4])] += 1
    span = range(2012, 2027)
    print(f"{'court group':30s}" + "".join(f"{y:>6d}" for y in span))
    for g in sorted(years):
        print(f"{g:30s}" + "".join(f"{years[g][y]:>6d}" for y in span))
    print(f"{len(seen):,} opinions")


if __name__ == "__main__":
    main(sys.argv[1:])
