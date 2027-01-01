#!/usr/bin/env python3
"""Apply checked updates to matters already on the site (2026-12-31).

The only way an existing matter's timeline or write-up is brought up to
date. Input: a JSON list, one object per matter:

  {"id": "live-100",
   "resolve":  [{"when": "December 18, 2026", "label": "<what happened>"}],
       an existing timeline line whose outcome a source states: the label is
       replaced and the line stops showing as upcoming
   "notFound": [{"when": "November 23, 2026", "label": "A status conference was set for this date; the outcome has not been found."}],
       an existing line whose outcome no opened source gives: it stops
       showing as upcoming and is looked at again in 14 days
   "add":      [{"when": "January 15, 2027", "label": "...", "upcoming": true}],
       new events, placed in date order; `upcoming` only for a future date
   "remove":   ["<when of a line to drop>"],
   "text":     [{"field": "body[0]", "old": "<exact published sentence>", "new": "<replacement>"}],
       field is title, brief, summary, significance, amount, seoTitle,
       seoDescription or body[n]; an empty "old" on body[n] appends a paragraph
   "set":      {"status": "ruling", "date": "2026-12-04"},
       status, date, jurisdiction, parties, sourceUrl, amount, amountUsd, amountBasis, judge, docketUrl, docketLabel
   "followups": "done" | "retry", "followupNote": "<what was found>",
       closes this matter's open follow-ups in ops/matter-followups.json, or
       marks a try that found nothing
   "factCheck":   [{"claim": "...", "quote": "<exact source sentence>", "url": "..."}],
   "secondCheck": {"verdict": "pass", "checker": "...", "urlsOpened": [...], "problems": [], "confirmedQuotes": [...]}}

The gate, the same bar as a new matter (scripts/verify_matters.py):
  - Anything that states something new (resolve, add, remove, set, or text that
    uses a word or figure the published matter does not already contain)
    needs factCheck quotes found on their pages and a passing secondCheck
    from a fact-checker that did not write the update.
  - Every new figure must be in a verified quote.
  - A notFound label must say the outcome has not been found, and a
    notFound-only update may only reuse words already in the matter.
  - Nothing new may break the writing rules in check_case_fields.py.
An update that fails is refused with its reasons and nothing is written.

  python3 scripts/update_matters.py updates.json [--dry-run]
  python3 scripts/update_matters.py updates.json --preview
      writes .task-tmp/update-preview/<id>.json for the fact-checker: the
      published matter, the proposed update and the matter as it would read
"""

import copy
import datetime as dt
import json
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from add_matters import js_value  # noqa: E402
from check_case_fields import check as field_problems, load_cases, style_problems  # noqa: E402
from matters_due import FOLLOWUPS, NOT_FOUND, load_followups, parse_when  # noqa: E402
from verify_matters import figures, key, page_text  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "js" / "data.js"
LEDGER = ROOT / "ops" / "matter-updates.json"
LOCAL = ROOT / ".task-tmp" / "factcheck" / "updates"
TEXT_FIELDS = ("title", "brief", "summary", "significance", "amount", "seoTitle", "seoDescription")
REPORT_ONLY = re.compile(r"^(?:The )?[A-Z][\w&'. -]{1,70}? reports? the (?:suit|lawsuit|case|filing|ruling|decision|sale)\b")
SETTABLE = ("status", "date", "jurisdiction", "parties", "sourceUrl", "amount", "amountUsd", "amountBasis", "judge", "docketUrl", "docketLabel")
STATUSES = {"filed", "pending", "ruling", "settled", "appeal"}
SYNC_FIELDS = ("title", "status", "date", "jurisdiction", "parties", "summary", "significance", "judge", "amount")
# Words a no-source edit may add: tense and "not found" wording only.
PLAIN = set("""a an and are as at be been but by date for found from had has have in is it its no not of on or outcome
report reported record result scheduled set since that the this to was were what which with had been then there still
held happened known yet any source sources checked credocket""".split())


def words(text):
    return set(re.findall(r"[a-z]{3,}", (text or "").lower()))


def all_text(c):
    return " ".join([c.get(f) or "" for f in TEXT_FIELDS] + list(c.get("body") or []) +
                    [(e.get("when") or "") + " " + (e.get("label") or "") for e in c.get("timeline") or []])


def apply(c, u, today):
    """(updated matter, list of changed fields, new text added, problems)."""
    c = copy.deepcopy(c)
    problems, changed, new_text = [], [], []
    tl = c.get("timeline") or []
    by_when = lambda w: [e for e in tl if (e.get("when") or "").strip() == (w or "").strip()]  # noqa: E731
    touched = []
    for r in u.get("resolve") or []:
        hit = by_when(r.get("when"))
        if len(hit) != 1 or not r.get("label"):
            problems.append(f"resolve: need exactly one timeline line dated {r.get('when')!r} and a label")
            continue
        e = hit[0]
        e["label"] = r["label"].strip()
        if r.get("newWhen"):
            e["when"] = r["newWhen"].strip()
        e.pop("upcoming", None)
        e.pop("outcomeChecked", None)
        touched.append(e)
        new_text.append(e["label"])
    for r in u.get("notFound") or []:
        hit = by_when(r.get("when"))
        if len(hit) != 1 or not NOT_FOUND.search(r.get("label") or ""):
            problems.append(f"notFound: need exactly one line dated {r.get('when')!r} and a label saying the outcome has not been found")
            continue
        e = hit[0]
        d = parse_when(e.get("when"))
        if d is None or d >= today:
            problems.append(f"notFound: {e.get('when')!r} has not passed")
            continue
        e["label"] = r["label"].strip()
        e.pop("upcoming", None)
        e["outcomeChecked"] = today.isoformat()
        new_text.append(e["label"])
    for w in u.get("remove") or []:
        hit = by_when(w)
        if len(hit) != 1:
            problems.append(f"remove: need exactly one timeline line dated {w!r}")
            continue
        tl.remove(hit[0])
    for a in u.get("add") or []:
        d = parse_when(a.get("when"))
        if d is None or not a.get("label"):
            problems.append(f"add: {a.get('when')!r} needs a date the site can read (e.g. 'December 18, 2026') and a label")
            continue
        if by_when(a.get("when")) and any(e.get("label") == a["label"] for e in by_when(a["when"])):
            problems.append(f"add: the timeline already has this line on {a['when']}")
            continue
        e = {"when": a["when"].strip(), "label": a["label"].strip()}
        if a.get("upcoming"):
            if d < today:
                problems.append(f"add: {a['when']} has passed and cannot be marked upcoming")
                continue
            e["upcoming"] = True
        else:
            if d > today and re.fullmatch(r"[A-Z][a-z]+ \d{1,2}, \d{4}", e["when"]):
                problems.append(f"add: {a['when']} is ahead; mark it upcoming")
                continue
            touched.append(e)
        pos = max([i for i, x in enumerate(tl) if (parse_when(x.get("when")) or dt.date.min) <= d], default=len(tl) - 1) + 1
        tl.insert(pos, e)
        new_text.append(e["label"])
    if u.get("resolve") or u.get("notFound") or u.get("add") or u.get("remove"):
        changed.append("timeline")
        cands = [e for e in tl if e.get("current")] + [e for e in touched if (parse_when(e.get("when")) or today) <= today]
        if not cands:
            # The current line was removed: the latest event that has happened takes its place.
            cands = [e for e in tl if not e.get("upcoming") and (parse_when(e.get("when")) or dt.date.min) <= today]
        if cands:
            best = max(cands, key=lambda e: (parse_when(e.get("when")) or dt.date.min, tl.index(e)))
            for e in tl:
                e.pop("current", None)
            best["current"] = True
        # Key order as the site's files have it.
        order = ("when", "label", "current", "upcoming", "outcomeChecked")
        c["timeline"] = [{k: e[k] for k in order if k in e} for e in tl]
    for t in u.get("text") or []:
        field, old, new = t.get("field") or "", t.get("old") or "", (t.get("new") or "").strip()
        m = re.fullmatch(r"body\[(\d+)\]", field)
        if m:
            i, body = int(m.group(1)), c.get("body") or []
            if not old and i == len(body) and new:
                body.append(new)
            elif i < len(body) and old and body[i].count(old) == 1:
                body[i] = body[i].replace(old, new).strip()
                if not body[i]:
                    del body[i]
            else:
                problems.append(f"text: {field}: the old sentence is not there exactly once")
                continue
            c["body"] = body
            name = "body"
        elif field in TEXT_FIELDS and old and (c.get(field) or "").count(old) == 1 and new:
            c[field] = c[field].replace(old, new).strip()
            name = field
        else:
            problems.append(f"text: {field}: unknown field, empty replacement, or the old sentence is not there exactly once")
            continue
        new_text.append(new)
        if name not in changed:
            changed.append(name)
    for k, v in (u.get("set") or {}).items():
        if k not in SETTABLE:
            problems.append(f"set: {k} cannot be set here")
        elif k == "status" and v not in STATUSES:
            problems.append(f"set: status must be one of {sorted(STATUSES)}")
        elif k == "date" and not re.fullmatch(r"\d{4}-\d\d-\d\d", str(v)):
            problems.append("set: date must be YYYY-MM-DD")
        elif k in ("sourceUrl", "docketUrl") and not str(v).startswith("https://"):
            problems.append(f"set: {k} must be an https address")
        elif k == "parties" and not (isinstance(v, list) and v and all(
                isinstance(x, dict) and set(x) == {"name", "role"} and all(isinstance(t, str) and t.strip() for t in x.values()) for x in v)):
            problems.append('set: parties must be a list of {"name": ..., "role": ...}')
        elif c.get(k) != v:
            if k == "parties":
                had = {x.get("name") for x in c.get("parties") or []}
                new_text.extend(x["name"] for x in v if x["name"] not in had)
            c[k] = v
            changed.append(k)
            if isinstance(v, str) and k in ("amount", "jurisdiction"):
                new_text.append(v)
    return c, changed, new_text, problems


def same_amount(a, b):
    """'$35 million' in the text and '$35,000,000' in the source are one figure:
    the digits match once trailing zeros are dropped ('35' and '35000000',
    '423' for $42.3 million and '42300000')."""
    short, long_ = sorted((a, b), key=len)
    return long_.startswith(short) and set(long_[len(short):]) <= {"0"} and (len(long_) - len(short)) in (0, 2, 3, 5, 6, 8, 9)


def gate(before, after, u, new_text, cache):
    """Problems that hold the update, and the quotes that were verified."""
    problems, verified = [], []
    old_words, old_figs = words(all_text(before)), figures(all_text(before))
    added = " ".join(new_text)
    # Dropping a line that only says an outlet reported the case states
    # nothing new (the timeline lists events in the case, not coverage), so it
    # needs no source check. Dropping any other line still does.
    removed = [e.get("label") or "" for e in before.get("timeline") or [] if e.get("when") in (u.get("remove") or [])]
    report_only = bool(removed) and all(REPORT_ONLY.search(x) for x in removed)
    sourced = bool(u.get("resolve") or u.get("add") or u.get("set") or (u.get("remove") and not report_only))
    extra = sorted(words(added) - old_words - PLAIN)
    new_figs = figures(added) - old_figs
    if not sourced and (extra or new_figs):
        sourced = True
    if sourced:
        second = u.get("secondCheck") or {}
        if second.get("verdict") != "pass":
            problems.append("states something new, so it needs a passing independent check (secondCheck.verdict 'pass')"
                            + (f"; new words: {', '.join(extra[:12])}" if extra and not (u.get('resolve') or u.get('add') or u.get('set')) else ""))
        if second.get("problems"):
            problems.append("independent check listed problems: " + "; ".join(map(str, second["problems"]))[:400])
        if not second.get("urlsOpened"):
            problems.append("independent check opened no sources")
        confirmed = {key(q) for q in second.get("confirmedQuotes") or []}
        fc = u.get("factCheck") or []
        if not fc:
            problems.append("no factCheck quotes")
        for item in fc:
            url, quote = item.get("url") or "", item.get("quote") or ""
            k = key(quote)
            if not url or len(k) < 8 or (len(k) < 20 and k not in confirmed):
                # a short docket-entry title counts only when the checker confirmed it word for word
                problems.append(f"quote too short to check, or no url: {quote[:60]!r}")
                continue
            text = page_text(url, cache)
            if k in text:
                verified.append(item)
            elif k in confirmed:
                verified.append(dict(item, confirmedBy="secondCheck"))
            elif not text:
                problems.append(f"could not open {url} and the independent checker did not confirm the quote")
            else:
                problems.append(f"quote not found on {url}: {quote[:90]!r}")
        backed = figures(" ".join(v["quote"] for v in verified))
        for num in sorted(new_figs - backed):
            if not any(same_amount(num, b) for b in backed):
                problems.append(f"new figure {num} is not in any verified quote")
    had = set(field_problems([before]))
    for s in field_problems([after]):
        if s not in had:
            problems.append("field rule: " + s)
    before_style = set(style_problems(before))
    for s in style_problems(after):
        if s not in before_style:
            problems.append("writing rule: " + s)
    for e in after.get("timeline") or []:
        d = parse_when(e.get("when"))
        if e.get("upcoming") and d and d < dt.date.today():
            problems.append(f"timeline line '{e.get('when')}' is still marked upcoming and has passed")
    if sum(1 for e in after.get("timeline") or [] if e.get("current")) > 1:
        problems.append("more than one timeline line is marked current")
    return problems, verified


def find_block(s, cid):
    """(start, end) of the matter's object text in js/data.js."""
    at = s.index(f'\n      id: "{cid}",')
    start = s.rindex("{", 0, at)
    depth, i, in_str, esc = 0, start, False, False
    while i < len(s):
        ch = s[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
        elif ch in "{[":
            depth += 1
        elif ch in "}]":
            depth -= 1
            if depth == 0:
                return start, i + 1
        i += 1
    raise ValueError(f"unbalanced object for {cid}")


def replace_field(block, field, value):
    """Replace one field's value inside a matter's object text."""
    m = re.search(rf"\n      {field}: ", block)
    text = js_value(value, 6)
    if not m:
        # A field the matter did not have: add it before the closing brace.
        end = block.rstrip().rstrip("}").rstrip()
        return end + f",\n      {field}: {text}\n    }}"
    i = m.end()
    depth, in_str, esc, j = 0, False, False, i
    while j < len(block):
        ch = block[j]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
        elif ch in "{[":
            depth += 1
        elif ch in "}]":
            if depth == 0:
                break
            depth -= 1
        elif ch in ",\n" and depth == 0:
            break
        j += 1
    return block[:i] + text + block[j:]


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    dry = "--dry-run" in sys.argv
    updates = json.loads(pathlib.Path(sys.argv[1]).read_text())
    if isinstance(updates, dict):
        updates = [updates]
    today = dt.date.today()
    cases = load_cases()
    by_id = {c["id"]: c for c in cases}
    cache, accepted, closing = {}, [], []
    if "--preview" in sys.argv:
        out = ROOT / ".task-tmp" / "update-preview"
        out.mkdir(parents=True, exist_ok=True)
        for u in updates:
            if u.get("id") not in by_id:
                print(f"SKIP {u.get('id')}: no such matter")
                continue
            after, changed, _new, problems = apply(by_id[u["id"]], u, today)
            (out / f"{u['id']}.json").write_text(json.dumps(
                {"publishedMatter": by_id[u["id"]], "proposedUpdate": {k: v for k, v in u.items() if k != "secondCheck"},
                 "matterAfterUpdate": after}, indent=1, ensure_ascii=False))
            print(f"{out.relative_to(ROOT)}/{u['id']}.json  changes: {', '.join(changed) or 'none'}" + "".join(f"\n  - {x}" for x in problems))
        return
    for u in updates:
        cid = u.get("id")
        if cid not in by_id:
            print(f"SKIP {cid}: no such matter")
            continue
        after, changed, new_text, problems = apply(by_id[cid], u, today)
        verified = []
        if not problems and changed:
            more, verified = gate(by_id[cid], after, u, new_text, cache)
            problems += more
        if problems:
            print(f"HOLD {cid}:")
            for p in problems:
                print(f"  - {p}")
            continue
        if u.get("followups") in ("done", "retry"):
            closing.append((cid, u["followups"], u.get("followupNote") or ""))
        if changed:
            accepted.append((cid, after, changed, u, verified))
            print(f"UPDATE {cid}: {', '.join(changed)}  ({len(verified)} quotes verified)")
        elif u.get("followups"):
            print(f"FOLLOW-UP {cid}: {u['followups']}")
        else:
            print(f"SKIP {cid}: nothing to change")
    if dry or not (accepted or closing):
        return
    if accepted:
        s = DATA.read_text()
        for cid, after, changed, _u, _v in accepted:
            a, b = find_block(s, cid)
            block = s[a:b]
            for f in changed:
                block = replace_field(block, f, after.get(f))
            s = s[:a] + block + s[b:]
        s = re.sub(r'lastUpdatedDate: "\d{4}-\d\d-\d\d"', f'lastUpdatedDate: "{dt.datetime.now(dt.timezone.utc).date().isoformat()}"', s, count=1)
        original = DATA.read_text()
        DATA.write_text(s)
        # Read the file back: only the updated matters may differ, and each
        # must be exactly what was checked.
        want = dict(by_id, **{cid: after for cid, after, *_ in accepted})
        try:
            got = {c["id"]: c for c in load_cases()}
        except SystemExit:
            got = None
        if got != want:
            DATA.write_text(original)
            sys.exit("js/data.js did not read back as expected; nothing was changed.")
        ledger = json.loads(LEDGER.read_text()) if LEDGER.exists() else {
            "note": "Updates to published matters that passed scripts/update_matters.py. Quotes are kept locally, not here.", "updates": []}
        LOCAL.mkdir(parents=True, exist_ok=True)
        sync = ROOT / ".sync"
        sync.mkdir(exist_ok=True)
        for cid, after, changed, u, verified in accepted:
            ledger["updates"].append({
                "id": cid, "date": today.isoformat(), "changed": changed,
                "outcomeNotFound": len(u.get("notFound") or []),
                "urls": sorted({v.get("url") for v in verified}),
                "secondCheck": (u.get("secondCheck") or {}).get("verdict"),
            })
            (LOCAL / f"{cid}-{today.isoformat()}.json").write_text(json.dumps(
                {"update": {k: v for k, v in u.items() if k not in ("factCheck", "secondCheck")},
                 "factCheck": u.get("factCheck"), "secondCheck": u.get("secondCheck")}, indent=1, ensure_ascii=False))
            if any(f in SYNC_FIELDS for f in changed):
                (sync / f"{cid}.json").write_text(json.dumps({
                    "id": cid, "title": after["title"], "category": after.get("category"), "status": after["status"], "date": after["date"],
                    "jurisdiction": after["jurisdiction"], "state": after.get("state", ""), "amount": after.get("amount", ""), "source": "live",
                    "source_url": after["sourceUrl"], "summary": after["summary"], "significance": after["significance"],
                    "judge": after.get("judge"), "tags": after.get("tags", [])}, ensure_ascii=False, indent=1) + "\n")
        LEDGER.write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + "\n")
    if closing:
        doc = load_followups()
        for cid, how, note in closing:
            for f in doc["followups"]:
                if f["id"] != cid or f.get("done"):
                    continue
                if how == "done":
                    f["done"], f["result"] = today.isoformat(), note
                else:
                    f["tries"], f["lastTried"] = f.get("tries", 0) + 1, today.isoformat()
                    if f["tries"] >= 3:
                        f["done"], f["result"] = today.isoformat(), "no source found in three tries" + (f": {note}" if note else "")
        FOLLOWUPS.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
    print(f"{len(accepted)} matter(s) updated; {len(closing)} follow-up(s) marked.")


if __name__ == "__main__":
    main()
