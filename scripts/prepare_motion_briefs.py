#!/usr/bin/env python3
"""Download both sides' briefs for the prediction scoreboard.

For each motion in ops/briefed-motions.json whose motion and opposition PDFs
are free in RECAP, and that js/motion-predictions.json has not predicted
yet, download the motion, the opposition and the reply (when filed) from
storage.courtlistener.com, extract their text, and write it to
.task-tmp/briefs/<id>/ (git-ignored) with an index the predictor reads.

Skipped, with the reason recorded in the index:
- a case where Jeff's firm appears in any brief (he never comments on a
  matter his firm is in): "Kane Russell", "KRCL", "krcl.com";
- a case with no business-only display title (the tracker matter's title,
  or the Federal Lawsuit Watch case name, which lists only businesses and
  governments); we never show a docket caption that may name a person;
- a brief whose PDF has no extractable text (a scan).

  python3 scripts/prepare_motion_briefs.py [--limit 10]
"""

import argparse
import io
import json
import pathlib
import re
import sys
import time
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from check_case_fields import load_cases  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
MOTIONS = ROOT / "ops" / "briefed-motions.json"
PREDICTIONS = ROOT / "js" / "motion-predictions.json"
SUITS = ROOT / "ops" / "federal-suits.json"
OUT = ROOT / ".task-tmp" / "briefs"
FIRM = re.compile(r"kane\s+russell|\bKRCL\b|krcl\.com", re.I)
UA = "CREdocket prediction scoreboard (credocket.com)"


def pdf_text(url):
    from pypdf import PdfReader
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=90) as r:
        data = r.read()
    reader = PdfReader(io.BytesIO(data))
    return "\n".join((p.extract_text() or "") for p in reader.pages)


def titles():
    """Business-only display titles by docket id."""
    out = {}
    for c in load_cases():
        m = re.search(r"courtlistener\.com/docket/(\d+)/", c.get("docketUrl") or "")
        if m:
            out[m.group(1)] = {"title": c["title"], "caseId": c["id"], "page": f"/matters/{c['id']}.html"}
    suits = json.loads(SUITS.read_text()) if SUITS.exists() else {}
    for s in suits.get("filings") or []:
        did = str(s.get("docketId") or "")
        if did and did not in out and s.get("caseName"):
            out[did] = {"title": s["caseName"], "caseId": None, "page": f"/federal-cases/{s['slug']}.html" if s.get("slug") else None}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=10)
    a = ap.parse_args()
    motions = json.loads(MOTIONS.read_text()).get("motions", []) if MOTIONS.exists() else []
    done = {p["id"] for p in (json.loads(PREDICTIONS.read_text()).get("predictions", []) if PREDICTIONS.exists() else [])}
    names = titles()
    OUT.mkdir(parents=True, exist_ok=True)
    index = []
    for m in motions:
        if len(index) >= a.limit:
            break
        if m["id"] in done or not m.get("bothPdfs"):
            continue
        entry = {"id": m["id"], "kind": m["kind"], "court": m.get("court"), "docketNumber": m.get("docketNumber"),
                 "docketId": m["docketId"], "motion": m["motion"], "opposition": m["opposition"], "reply": m.get("reply")}
        t = names.get(m["docketId"])
        if not t:
            entry["skipped"] = "no business-only title for this docket"
            index.append(entry)
            continue
        entry.update(t)
        folder = OUT / m["id"]
        folder.mkdir(exist_ok=True)
        try:
            for part in ("motion", "opposition", "reply"):
                doc = m.get(part)
                if not doc or not doc.get("pdf"):
                    continue
                text = pdf_text(doc["pdf"])
                time.sleep(2)
                if len(text.strip()) < 500:
                    raise ValueError(f"{part} PDF has no extractable text")
                if FIRM.search(text):
                    raise PermissionError("Jeff's firm appears in the briefs")
                (folder / f"{part}.txt").write_text(text)
                entry[part + "File"] = str((folder / f"{part}.txt").relative_to(ROOT))
        except PermissionError as e:
            for f in folder.glob("*.txt"):
                f.unlink()
            entry["skipped"] = str(e)
        except Exception as e:
            entry["skipped"] = f"download failed: {e}"[:200]
        index.append(entry)
    (OUT / "index.json").write_text(json.dumps(index, indent=1) + "\n")
    ready = [e for e in index if not e.get("skipped")]
    print(f"{len(ready)} motions ready to predict, {len(index) - len(ready)} skipped; index at .task-tmp/briefs/index.json")
    for e in index:
        if e.get("skipped"):
            print("  skipped", e["id"], "-", e["skipped"])


if __name__ == "__main__":
    main()
