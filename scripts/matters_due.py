#!/usr/bin/env python3
"""List the published matters that are due for an update (2026-12-31).

The newsroom added matters but had no step for keeping them current, so
hearings, sales and votes stayed on the site as "Scheduled" after their
dates had passed. This script is the first thing the newsroom run does.
It prints three lists:

  A. Timeline lines marked `upcoming: true` whose date has passed. Every
     one is fixed in the same run: the outcome from a source that was
     opened, or a line saying the outcome has not been found.
  B. Follow-ups that earlier runs noted for a tracked matter
     (ops/matter-followups.json), three per run.
  C. Past dates to review: a timeline line that sits after the `current`
     line, or a `current` line that reads as still ahead ("scheduled",
     "set for", "due"), with a date that has passed. Also lines whose
     outcome was not found on an earlier check, once 14 days have gone by
     (until the date is 90 days old).

Updates are applied only by scripts/update_matters.py.

  python3 scripts/matters_due.py                 today's list
  python3 scripts/matters_due.py --passed-only   list A only (a second run the same day)
  python3 scripts/matters_due.py --all           no per-run limit on B and C
  python3 scripts/matters_due.py --json          the same list as JSON
  python3 scripts/matters_due.py --show live-100 that matter's full JSON, with its open follow-ups
"""

import calendar
import datetime as dt
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from check_case_fields import load_cases  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
FOLLOWUPS = ROOT / "ops" / "matter-followups.json"
MONTHS = {m: i for i, m in enumerate(["January", "February", "March", "April", "May", "June", "July", "August",
                                       "September", "October", "November", "December"], 1)}
MONTHS.update({m[:3]: i for m, i in list(MONTHS.items())})
MONTHS["Sept"] = 9
WHEN = re.compile(r"^(?:(?:By|Week of|Early|Mid|Late|Mid-|End of)\s*)?(?:([A-Z][a-z]+)\.? ?)?(?:(\d{1,2})(?:\s*[-\u2013]\s*(\d{1,2}))?,? )?((?:19|20)\d\d)\b", re.I)
# A line that reads as still ahead.
AHEAD = re.compile(r"\b(scheduled|set for|is set|hearing set|sale set|auction set|trial set|due|slated|to be held)\b", re.I)
AHEAD_LATER = re.compile(AHEAD.pattern[:-3] + r"|deadline|expected)\b", re.I)
# ...unless the line is plainly about the past.
NOT_AHEAD = re.compile(r"past-due|\b(was|were|had been|no hearing) scheduled|deadline extension", re.I)
AHEAD_TEXT = re.compile(r"\b(is|are) (scheduled|set|slated|due|expected)\b|\bwill\b|\bupcoming\b|\bset for\b|\bscheduled for\b|\bheads? to\b|\bheaded (to|for)\b", re.I)
NOT_FOUND = re.compile(r"not (been )?found|no (report|record) ", re.I)
RECHECK_DAYS, GIVE_UP_DAYS = 14, 90
FOLLOWUP_RETRY_DAYS, FOLLOWUP_MAX_TRIES = 7, 3
TEXT_FIELDS = ("title", "brief", "summary", "significance", "seoTitle", "seoDescription")


def parse_when(when):
    """The last day a timeline `when` covers, or None when it has no usable date."""
    w = (when or "").strip()
    m = WHEN.match(w)
    if not m:
        return None
    month, day, day2, year = m.group(1), m.group(2), m.group(3), int(m.group(4))
    if month and month not in MONTHS:
        month = None if not day else month
        if month:
            return None
    if not month:
        return dt.date(year, 12, 31)
    mon = MONTHS[month]
    if not day:
        return dt.date(year, mon, calendar.monthrange(year, mon)[1])
    try:
        d = dt.date(year, mon, int(day2 or day))
    except ValueError:
        return None
    return d + dt.timedelta(days=6) if w.lower().startswith("week of") else d


def load_followups():
    if not FOLLOWUPS.exists():
        return {"note": "Follow-ups the newsroom noted for matters already on the site. Unverified leads; scripts/matters_due.py lists them and scripts/update_matters.py closes them.", "followups": []}
    return json.loads(FOLLOWUPS.read_text())


def open_followups(doc, today):
    out = []
    for f in doc["followups"]:
        if f.get("done"):
            continue
        last = f.get("lastTried")
        if last and (today - dt.date.fromisoformat(last)).days < FOLLOWUP_RETRY_DAYS:
            continue
        out.append(f)
    return sorted(out, key=lambda f: (f.get("tries", 0), -dt.date.fromisoformat(f.get("noted") or "2026-01-01").toordinal()))


def stale_sentences(c):
    """Sentences in the write-up that read as if something is still ahead."""
    out = []
    fields = [(f, c.get(f) or "") for f in TEXT_FIELDS] + [(f"body[{i}]", p) for i, p in enumerate(c.get("body") or [])]
    for name, text in fields:
        for s in re.split(r"(?<=[.!?])\s+(?=[A-Z\"\u201c])", text):
            if AHEAD_TEXT.search(s):
                out.append({"field": name, "sentence": s.strip()})
    return out


def due(cases, today):
    passed, review = [], []
    for c in cases:
        tl = c.get("timeline") or []
        cur = max([i for i, e in enumerate(tl) if e.get("current")], default=None)
        for i, e in enumerate(tl):
            d = parse_when(e.get("when"))
            if d is None or d >= today:
                continue
            item = {"id": c["id"], "title": c.get("title"), "when": e.get("when"), "label": e.get("label"),
                    "sourceUrl": c.get("sourceUrl"), "docketUrl": c.get("docketUrl")}
            if e.get("upcoming"):
                passed.append(item)
                continue
            checked = e.get("outcomeChecked")
            if checked:
                age = (today - dt.date.fromisoformat(checked)).days
                if age >= RECHECK_DAYS and (today - d).days <= GIVE_UP_DAYS:
                    review.append(dict(item, why=f"outcome not found on {checked}; look again"))
                continue
            if cur is None:
                continue
            label = e.get("label") or ""
            if NOT_AHEAD.search(label) or NOT_FOUND.search(label):
                continue
            if i > cur and AHEAD_LATER.search(label):
                review.append(dict(item, why="dated after the line marked current, and the date has passed"))
            elif i == cur and AHEAD.search(label):
                review.append(dict(item, why="the current line reads as still ahead"))
    return passed, review


def main():
    args = sys.argv[1:]
    today = dt.date.today()
    cases = load_cases()
    by_id = {c["id"]: c for c in cases}
    doc = load_followups()
    if "--show" in args:
        cid = args[args.index("--show") + 1]
        if cid not in by_id:
            sys.exit(f"no such matter: {cid}")
        print(json.dumps({"matter": by_id[cid], "today": today.isoformat(),
                          "followupsUnverified": [f for f in doc["followups"] if f["id"] == cid and not f.get("done")],
                          "sentencesToRecheck": stale_sentences(by_id[cid])}, indent=1, ensure_ascii=False))
        return
    passed, review = due(cases, today)
    follow = [f for f in open_followups(doc, today) if f["id"] in by_id]
    lim_b, lim_c = (10**6, 10**6) if "--all" in args else (0, 0) if "--passed-only" in args else (3, 2)
    seen = {p["id"] for p in passed}
    follow_show = [f for f in follow if f["id"] not in seen][:lim_b]
    seen |= {f["id"] for f in follow_show}
    review_show = [r for r in review if r["id"] not in seen][:lim_c]
    if "--json" in args:
        print(json.dumps({"today": today.isoformat(), "passedUpcoming": passed, "followups": follow_show, "review": review_show,
                          "followupsOpen": len(follow), "reviewOpen": len(review)}, indent=1, ensure_ascii=False))
        return
    print(f"MATTERS DUE FOR AN UPDATE ({today.isoformat()})")
    print(f"\nA. Scheduled dates that have passed and still show as ahead: {len(passed)} (fix every one this run)")
    for p in passed:
        print(f"  {p['id']}  {p['when']}: {p['label']}")
    print(f"\nB. Follow-ups noted by earlier runs: showing {len(follow_show)} of {len(follow)} open")
    for f in follow_show:
        print(f"  {f['id']}  {by_id[f['id']].get('title', '')[:70]}")
        for n in f.get("notes") or []:
            print(f"      - {n}")
    print(f"\nC. Past dates to review: showing {len(review_show)} of {len(review)}")
    for r in review_show:
        print(f"  {r['id']}  {r['when']}: {r['label']}  ({r['why']})")
    ids = [p["id"] for p in passed] + [f["id"] for f in follow_show] + [r["id"] for r in review_show]
    print("\nThis run: " + (" ".join(dict.fromkeys(ids)) or "nothing due"))
    print("Each matter's JSON: python3 scripts/matters_due.py --show <id>")


if __name__ == "__main__":
    main()
