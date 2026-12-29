#!/usr/bin/env python3
"""Record a correction to a published fact (2026-12-28).

The public corrections page was taken down at Jeff's direction. The full
record of what changed and why is kept OUTSIDE this repository, in
~/CREdocket-private/corrections-log.json (override the folder with
CREDOCKET_PRIVATE_DIR). The site shows a short note on the matter itself
only when a party, figure, date or outcome was wrong; those notes live in
js/correction-notes.json.

  python3 scripts/log_correction.py entry.json

entry.json holds one entry or a list of entries:
  {"date": "2026-12-28", "scope": "live-123", "caseId": "live-123",
   "subject": "...", "kind": "Corrected: figure", "was": "...",
   "now": "...", "basis": "..."}

A session with no private folder (a cloud routine) still gets the public
note written; it must put the was/now/basis in its commit message so a
local session can add it to the private record.
"""

import json
import os
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
NOTES = ROOT / "js" / "correction-notes.json"
PRIVATE = pathlib.Path(os.environ.get("CREDOCKET_PRIVATE_DIR") or pathlib.Path.home() / "CREdocket-private")
LOG = PRIVATE / "corrections-log.json"
REQUIRED = ["date", "scope", "subject", "kind", "was", "now", "basis"]
# Only these earn a note on the matter (Jeff, 2026-12-28).
MATERIAL = re.compile(r"\b(date|figures?|party|parties|party name|amount|status|outcome)\b", re.I)


def is_material(entry):
    return bool(entry.get("caseId")) and bool(MATERIAL.search(entry["kind"]))


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    entries = json.loads(pathlib.Path(sys.argv[1]).read_text())
    if isinstance(entries, dict):
        entries = [entries]
    for e in entries:
        missing = [k for k in REQUIRED if not e.get(k)]
        if missing:
            raise SystemExit(f"entry for {e.get('scope')} is missing {missing}")

    if LOG.exists():
        log = json.loads(LOG.read_text())
        log["entries"] = entries + log["entries"]
        LOG.write_text(json.dumps(log, indent=1, ensure_ascii=False) + "\n")
        print(f"private record: {len(entries)} added ({len(log['entries'])} total)")
    else:
        print(f"NOTE: {LOG} not found. Put was/now/basis in the commit message.")

    notes = json.loads(NOTES.read_text())
    public = [{"date": e["date"], "caseId": e["caseId"], "now": e["now"]} for e in entries if is_material(e)]
    if public:
        notes["entries"] = public + notes["entries"]
        NOTES.write_text(json.dumps(notes, indent=1, ensure_ascii=False) + "\n")
    print(f"notes on the matter: {len(public)} added (party, figure, date or outcome only)")


if __name__ == "__main__":
    main()
