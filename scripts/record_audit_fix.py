#!/usr/bin/env python3
"""Mark a failed audit result as corrected (2026-12-07).

A matter that failed the monthly accuracy audit is fixed, recorded with
scripts/log_correction.py, and re-checked by an independent fact-checker that did
not write the fix. Once that re-check passes, run this to record it; the
health check then stops reporting the matter.

  python3 scripts/record_audit_fix.py 2026-12 live-413 --date 2026-12-07 --note "re-check passed"
"""

import argparse
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("month")
    ap.add_argument("ids", nargs="+")
    ap.add_argument("--date", required=True)
    ap.add_argument("--note", default="corrected; independent re-check passed")
    args = ap.parse_args()
    path = ROOT / "ops" / "audits" / f"{args.month}.json"
    data = json.loads(path.read_text())
    by_id = {r["id"]: r for r in data["results"]}
    for i in args.ids:
        r = by_id[i]
        if r.get("verdict") == "pass":
            raise SystemExit(f"{i} passed the audit; nothing to correct")
        r["corrected"] = {"date": args.date, "note": args.note}
    path.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    left = [r["id"] for r in data["results"] if r.get("verdict") != "pass" and not r.get("corrected")]
    print(f"{args.month}: marked {', '.join(args.ids)}; still open: {', '.join(left) or 'none'}")


if __name__ == "__main__":
    main()
