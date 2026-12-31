#!/usr/bin/env python3
"""Checks for the update step: date parsing, the due lists and the gate's
figure matching (scripts/matters_due.py, scripts/update_matters.py)."""
import datetime as dt
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from matters_due import due, parse_when  # noqa: E402
from update_matters import apply, same_amount  # noqa: E402

D = dt.date
assert parse_when("December 18, 2026") == D(2026, 12, 18)
assert parse_when("Dec. 8, 2026") == D(2026, 12, 8)
assert parse_when("February 2027") == D(2027, 2, 28)      # a month counts as passed only when it has ended
assert parse_when("Week of January 4, 2027") == D(2027, 1, 10)  # the whole week
assert parse_when("December 14-15, 2026") == D(2026, 12, 15)
assert parse_when("2027") == D(2027, 12, 31)
assert parse_when("sometime soon") is None

m = {"id": "live-900", "title": "T", "timeline": [
    {"when": "August 25, 2026", "label": "A judge rules for the lender", "current": True},
    {"when": "December 18, 2026", "label": "Foreclosure sale scheduled", "upcoming": True},
    {"when": "March 3, 2027", "label": "Redemption period ends", "upcoming": True}]}
passed, _review = due([m], D(2026, 12, 31))
assert [p["when"] for p in passed] == ["December 18, 2026"], passed
assert due([m], D(2026, 12, 18))[0] == [], "the day itself has not passed"

# No source: the line stops showing as upcoming and says so; nothing else changes.
after, changed, new_text, problems = apply(m, {"id": "live-900", "notFound": [
    {"when": "December 18, 2026", "label": "A foreclosure sale was scheduled for this date; the outcome has not been found."}]}, D(2026, 12, 31))
assert not problems, problems
line = next(e for e in after["timeline"] if e["when"] == "December 18, 2026")
assert "upcoming" not in line and line["outcomeChecked"] == "2026-12-31"
assert due([after], D(2026, 12, 31))[0] == []
# A "not found" line has to say so.
assert apply(m, {"id": "live-900", "notFound": [{"when": "December 18, 2026", "label": "The sale was held."}]}, D(2026, 12, 31))[3]
# An outcome moves `current` to the newest event that has happened.
after, *_ = apply(m, {"id": "live-900", "resolve": [{"when": "December 18, 2026", "label": "The lender prevails at the sale"}]}, D(2026, 12, 31))
assert [e["when"] for e in after["timeline"] if e.get("current")] == ["December 18, 2026"]
# A new date may be marked upcoming only while it is ahead.
assert apply(m, {"id": "live-900", "add": [{"when": "December 1, 2026", "label": "Hearing", "upcoming": True}]}, D(2026, 12, 31))[3]

assert same_amount("35", "35000000") and same_amount("423", "42300000") and same_amount("48", "48")
assert not same_amount("35", "350") and not same_amount("35", "3500000001") and not same_amount("51", "35000000")
print("matter update checks passed")
