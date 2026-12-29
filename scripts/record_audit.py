#!/usr/bin/env python3
"""Record the monthly accuracy audit's results (2026-11-16).

Input: .task-tmp/audit-results.json, written by the credocket-monthly-audit
task: {"month": "YYYY-MM", "results": [{"id", "verdict", "problems": [...],
"urlsOpened": [...]}, ...]}.

The results are kept OUTSIDE this repository (Jeff, 2026-12-29), in
~/CREdocket-private/audits/YYYY-MM.json (override the folder with
CREDOCKET_PRIVATE_DIR). They are never committed and never served by the
site, and nothing in the repository or in a workflow log states a count.

  python3 scripts/record_audit.py            record this month's results
  python3 scripts/record_audit.py --status   print the latest month and what is still open
"""

import json
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PRIVATE = pathlib.Path(os.environ.get("CREDOCKET_PRIVATE_DIR") or pathlib.Path.home() / "CREdocket-private")
AUDITS = PRIVATE / "audits"


def status():
    files = sorted(AUDITS.glob("*.json"))
    if not files:
        print(f"No audit recorded in {AUDITS}.")
        return 0
    a = json.loads(files[-1].read_text())
    failed = [r for r in a.get("results", []) if r.get("verdict") != "pass"]
    open_ = [r["id"] for r in failed if not r.get("corrected")]
    if open_:
        print(f"Accuracy audit {a.get('month')}: {len(failed)} of {a.get('checked')} failed, "
              f"{len(open_)} not yet corrected: {', '.join(open_)} ({files[-1]})")
        return 1
    if failed:
        print(f"Accuracy audit {a.get('month')}: {len(failed)} of {a.get('checked')} failed; all corrected and re-checked")
    else:
        print(f"Accuracy audit {a.get('month')}: all {a.get('checked')} matters passed")
    return 0


def main():
    if "--status" in sys.argv[1:]:
        raise SystemExit(status())
    data = json.loads((ROOT / ".task-tmp" / "audit-results.json").read_text())
    results = data["results"]
    failed = [r for r in results if r.get("verdict") != "pass"]
    out = {
        "month": data["month"],
        "checked": len(results),
        "failed": len(failed),
        "results": [{"id": r["id"], "verdict": r.get("verdict"), "problems": r.get("problems", []),
                     "urlsOpened": r.get("urlsOpened", [])} for r in results],
    }
    AUDITS.mkdir(parents=True, exist_ok=True)
    path = AUDITS / f"{data['month']}.json"
    path.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    print(f"{data['month']}: {len(failed)} of {len(results)} matters failed the audit. Saved to {path} (not in the repository).")


if __name__ == "__main__":
    main()
