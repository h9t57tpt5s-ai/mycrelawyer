#!/usr/bin/env python3
"""Find pending, fully briefed motions in tracked federal cases.

The prediction scoreboard (2026-12-18) predicts how a court will rule on a
motion only once BOTH sides have filed: the motion and the opposition (the
reply when there is one). That is the calculator's rule that a valuation
needs both sides' facts, applied to rulings. Motions are decided in weeks,
so a public, timestamped record of predictions builds quickly and can be
scored when the court rules.

Reads the CourtListener dockets already followed in ops/docket-activity.json
(tracker matters) and ops/suit-activity.json (Federal Lawsuit Watch), skips
closed cases, and searches their RECAP filings from the last 180 days for
dispositive motions (dismiss, summary judgment, judgment on the pleadings,
preliminary injunction or TRO, remand, compel arbitration, receiver). A
motion is a candidate when an opposition or response to it is on the docket
and no order on it is. Each candidate records whether the motion's and the
opposition's PDFs are in the free RECAP archive (storage.courtlistener.com),
which is what a prediction is made from.

Writes ops/briefed-motions.json. Only the court's own entry text and the
docket's case name are kept (no filer or attorney names); the scoreboard
shows the tracker matter's title, never an individual's name.

  python3 scripts/find_briefed_motions.py [--days 180] [--budget 20] [--dry-run]
"""

import argparse
import datetime as dt
import json
import os
import pathlib
import re
import sys
import urllib.parse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from track_dockets import API, BATCH, Client  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "ops" / "briefed-motions.json"
PREDICTIONS = ROOT / "js" / "motion-predictions.json"
SOURCES = [ROOT / "ops" / "docket-activity.json", ROOT / "ops" / "suit-activity.json"]
STORAGE = "https://storage.courtlistener.com/"
SITE = "https://www.courtlistener.com"

KIND = [
    ("summary-judgment", re.compile(r"summary judgment", re.I)),
    ("dismiss", re.compile(r"\bdismiss", re.I)),
    ("pleadings", re.compile(r"judgment on the pleadings", re.I)),
    ("injunction", re.compile(r"preliminary injunction|temporary restraining order|\bTRO\b", re.I)),
    ("remand", re.compile(r"\bremand", re.I)),
    ("arbitration", re.compile(r"compel arbitration", re.I)),
    ("receiver", re.compile(r"appoint(ment of)? (a )?receiver", re.I)),
]
OPP_QUERY = '(opposition OR "response in opposition" OR "response to motion" OR "memorandum in opposition" OR "brief in opposition")'
KEYWORDS = '("summary judgment" OR dismiss OR "judgment on the pleadings" OR "preliminary injunction" OR "restraining order" OR remand OR "compel arbitration" OR receiver)'
OPPOSITION = re.compile(r"\b(response|opposition|oppose|memorandum in opposition|brief in opposition)\b", re.I)
REPLY = re.compile(r"\breply\b", re.I)
ORDER = re.compile(r"\b(order|opinion|judgment entered|report and recommendation|withdrawn|withdrawal of motion|moot)\b", re.I)
NOT_MOTION = re.compile(r"\b(order|response|opposition|reply|notice|stipulat|extension|extend|consent|joinder|declaration|exhibit|proposed|withdraw)\b", re.I)
REF = re.compile(r"\bre:?\s*(?:\[)?(\d+)", re.I)


def text_of(d):
    return re.sub(r"\s+", " ", (d.get("description") or d.get("short_description") or "")).strip()


def kind_of(text):
    for k, rx in KIND:
        if rx.search(text):
            return k
    return None


def refs(text):
    return {int(n) for n in REF.findall(text)}


def pdf(d):
    fp = d.get("filepath_local") or ""
    return STORAGE + fp if d.get("is_available") and fp else None


def short(d):
    return {"entry": d.get("entry_number"), "date": (d.get("entry_date_filed") or "")[:10],
            "text": (d.get("short_description") or text_of(d))[:160], "pdf": pdf(d),
            "pages": d.get("page_count"), "url": SITE + (d.get("absolute_url") or "")}


def candidates(docs):
    """Pending motions with an opposition on file, from one docket's filings."""
    main = [d for d in docs if not d.get("attachment_number") and d.get("entry_number") is not None]
    main.sort(key=lambda d: (d["entry_number"], d.get("document_number") or 0))
    out = []
    for m in main:
        t = text_of(m)
        head = re.sub(r"^\s*notice of motion and\s+", "", t, flags=re.I)
        if not re.match(r"^\s*(\w+\s+){0,4}motion\b", head, re.I) or NOT_MOTION.search(head.split("filed by")[0][:90]):
            continue
        k = kind_of(t)
        if not k:
            continue
        n = m["entry_number"]
        later = [d for d in main if d["entry_number"] > n]
        about = lambda d: n in refs(text_of(d)) or (not refs(text_of(d)) and kind_of(text_of(d)) == k)
        opp = [d for d in later if OPPOSITION.search(text_of(d)) and not REPLY.search(text_of(d)[:60]) and not ORDER.search(text_of(d)[:40]) and about(d)]
        if not opp:
            continue
        orders = [d for d in later if ORDER.search(text_of(d)[:60]) and about(d)]
        if orders:
            continue
        rep = [d for d in later if REPLY.search(text_of(d)) and about(d)]
        out.append({"kind": k, "motion": short(m), "opposition": short(opp[0]),
                    "reply": short(rep[0]) if rep else None,
                    "bothPdfs": bool(pdf(m) and pdf(opp[0]))})
    return out


def load_dockets():
    dockets = {}
    for f in SOURCES:
        if not f.exists():
            continue
        for key, d in (json.loads(f.read_text()).get("dockets") or {}).items():
            if not re.match(r"^\d+$", str(key)) or d.get("dateTerminated"):
                continue
            dockets[str(key)] = {"court": d.get("court"), "docketNumber": d.get("docketNumber"),
                                 "caseIds": d.get("caseIds") or [], "slug": d.get("slug"), "url": d.get("url")}
    return dockets


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=180)
    ap.add_argument("--budget", type=int, default=20)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--dump", type=int, default=0, help="print the court text of the first N filings found (for checking the matching)")
    a = ap.parse_args()
    token = os.environ.get("COURTLISTENER_TOKEN", "")
    cl = Client(token, a.budget)
    dockets = load_dockets()
    since = (dt.date.today() - dt.timedelta(days=a.days)).isoformat()
    by_docket, errors = {}, []
    ids = sorted(dockets)
    # Stage 0 (first, so scoring never waits): for every open prediction, any
    # order, opinion, withdrawal or recommendation filed since the motion.
    orders = {}
    preds = json.loads(PREDICTIONS.read_text()).get("predictions", []) if PREDICTIONS.exists() else []
    for p in [p for p in preds if not p.get("resolved")]:
        n = p["motion"]["entry"]
        q = (f"docket_id:{p['docketId']} AND entry_date_filed:[{p['motion']['date']} TO *] AND "
             "(order OR opinion OR judgment OR withdraw OR withdrawn OR moot OR recommendation OR dismissed OR granted OR denied)")
        try:
            res = cl.get(API + "?" + urllib.parse.urlencode({"type": "rd", "q": q, "order_by": "entry_date_filed asc"}))
            hits = [d for d in res.get("results", []) if (d.get("entry_number") or 0) > n and not d.get("attachment_number")
                    and ORDER.search(text_of(d)[:80]) and (n in refs(text_of(d)) or kind_of(text_of(d)) == p["kind"])]
            orders[p["id"]] = [short(d) for d in hits]
        except Exception as e:
            errors.append(f"orders {p['id']}: {e}"[:200])
            if "budget" in str(e):
                break
    # Stage 1: oppositions and responses filed in the window (few per docket,
    # so one page per chunk of 20 dockets covers them).
    opps = []
    for i in range(0, len(ids), BATCH):
        chunk = ids[i:i + BATCH]
        q = f"docket_id:({' OR '.join(chunk)}) AND entry_date_filed:[{since} TO *] AND {OPP_QUERY}"
        try:
            res = cl.get(API + "?" + urllib.parse.urlencode({"type": "rd", "q": q, "order_by": "entry_date_filed desc"}))
            for d in res.get("results", []):
                by_docket.setdefault(str(d.get("docket_id")), []).append(d)
                t = text_of(d)
                if OPPOSITION.search(t) and not REPLY.search(t[:60]) and kind_of(t) and refs(t):
                    opps.append(d)
        except Exception as e:  # keep what we have
            errors.append(f"stage1 {chunk[0]}..: {e}"[:200])
            if "budget" in str(e):
                break
    # Stage 2: for each opposition, the motion it answers (by entry number)
    # plus any later order, reply or withdrawal on the docket.
    seen = set()
    for o in opps:
        did, n = str(o.get("docket_id")), min(refs(text_of(o)))
        if (did, n) in seen or did not in dockets:
            continue
        seen.add((did, n))
        q = (f"docket_id:{did} AND (entry_number:{n} OR ((order OR opinion OR reply OR withdraw OR moot OR recommendation)"
             f" AND entry_date_filed:[{(o.get('entry_date_filed') or since)[:10]} TO *]))")
        try:
            res = cl.get(API + "?" + urllib.parse.urlencode({"type": "rd", "q": q, "order_by": "entry_date_filed desc"}))
            by_docket.setdefault(did, []).extend(res.get("results", []))
        except Exception as e:
            errors.append(f"stage2 {did}: {e}"[:200])
            if "budget" in str(e):
                break
    for did in by_docket:  # the same filing can come back from both stages
        uniq = {}
        for d in by_docket[did]:
            uniq[(d.get("entry_number"), d.get("document_number"), d.get("attachment_number"))] = d
        by_docket[did] = list(uniq.values())
    if a.dump:
        for docs in by_docket.values():
            for d in docs[:a.dump]:
                print("  DUMP", d.get("docket_id"), d.get("entry_number"), d.get("attachment_number"), d.get("is_available"), bool(d.get("filepath_local")), "|", text_of(d)[:150])
    found = []
    for did, docs in by_docket.items():
        if did not in dockets:
            continue
        for c in candidates(docs):
            c.update({"docketId": did, "caseName": (docs[0].get("caseName") or "")[:160], **dockets[did]})
            c["id"] = f"{did}-{c['motion']['entry']}"
            found.append(c)
    found.sort(key=lambda c: c["motion"]["date"], reverse=True)
    out = {"updatedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "note": "Pending motions with an opposition filed and no order yet, in tracked federal cases (CourtListener RECAP). bothPdfs: the motion and opposition are free to read.",
           "docketsChecked": len(ids), "orders": orders, "requestsUsed": a.budget - cl.remaining, "errors": errors, "motions": found}
    print(f"{len(found)} briefed motions ({sum(c['bothPdfs'] for c in found)} with both PDFs) in {len(ids)} dockets; {out['requestsUsed']} requests; {len(errors)} errors")
    if not a.dry_run:
        OUT.write_text(json.dumps(out, indent=1) + "\n")


if __name__ == "__main__":
    main()
