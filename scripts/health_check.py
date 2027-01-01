#!/usr/bin/env python3
"""Daily health check for credocket.com's automation.

A failure used to go unnoticed until someone saw the site: the Supabase
sync job failed on every run for two days (2026-09-27..29) and 21 matters
never reached the database or the watchlist alerts. This checks that
every scheduled job is working and the content is current, emails the
problems through the ingest-court-filings Edge Function (action
"ops-alert", recipient fixed in that function) and exits 1
so the GitHub run also shows red.

  python3 scripts/health_check.py [--no-email]

Env: GITHUB_TOKEN, GITHUB_REPOSITORY, SUPABASE_ANON_KEY, AUTOMATION_SECRET.
"""

import argparse
import datetime as dt
import json
import os
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from check_case_fields import load_cases  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
FUNCTION_URL = "https://ribmcdyoydhmafnyfhpp.supabase.co/functions/v1/ingest-court-filings"
SITE = "https://credocket.com"
# Scheduled or push-triggered jobs whose latest run must have succeeded.
# The backtest is manual and spends API credit, so it is not watched.
WORKFLOWS = {
    "court-filings-ingest.yml": "Counterparty surveillance (bankruptcy, federal, state, SEC)",
    "supabase-sync.yml": "Sync new matters to Supabase (watchlist alerts)",
    "prerender.yml": "Prerender counts and matter lists into the HTML",
    "tests.yml": "Tests",
    "docket-activity.yml": "Follow tracked federal dockets",
    "verify-signals.yml": "Verify and publish Market Signals",
    "weekly-newsletter.yml": "Weekly newsletter (New on CREdocket)",
    "engagement-report.yml": "Weekly engagement report",
    "lead-feeds.yml": "SEC litigation and class-action leads",
    "metrics-snapshot.yml": "Daily metrics snapshot and site audit",
    "opinion-leads.yml": "Court opinion leads",
    # Added 2026-11-20: these three feed the two CRE-distress-radar
    # flagship products (Jeff, 2026-11-11) and had never been added here,
    # so a silent failure in any of them would not have emailed an alert.
    "market-pulse.yml": "Bank CRE Stress credit indicators (FDIC Call Reports, FRED)",
    "nyc-distress.yml": "NYC commercial distress (ACRIS referee's deeds, feeds Distress Radar)",
    "radar-alerts.yml": "Distress Radar alert emails",
    # Added 2026-11-23: two more scheduled jobs that had never been added
    # here, found by diffing .github/workflows/ against this dict directly.
    "court-feeds.yml": "Court opinion feeds (CourtListener per-court feeds, 4x/day, feeds the news digest)",
    "welcome-email.yml": "Welcome email for new sign-ups",
}
# GitHub starts scheduled runs up to ~4 hours late, so allow for it.
MAX_AGE_HOURS = {"surveillance": 18, "fresh filings": 18, "docket activity": 32}
CENTRAL = ZoneInfo("America/Chicago")


def now():
    return dt.datetime.now(dt.timezone.utc)


def hours_since(iso):
    t = dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return (now() - t).total_seconds() / 3600


def gh(path):
    req = urllib.request.Request(
        f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}/{path}",
        headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json"},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def check_workflows(problems, notes):
    for wf, label in WORKFLOWS.items():
        try:
            runs = gh(f"actions/workflows/{wf}/runs?status=completed&per_page=1")["workflow_runs"]
        except urllib.error.HTTPError as err:
            problems.append(f"{label}: could not read its runs ({err.code})")
            continue
        if not runs:
            notes.append(f"{label}: no completed run yet")
            continue
        r = runs[0]
        when = r["updated_at"]
        if r["conclusion"] not in ("success", "skipped"):
            problems.append(f"{label}: latest run {r['conclusion']} at {when} -- {r['html_url']}")
        else:
            notes.append(f"{label}: OK ({when})")


def check_content(problems, notes):
    cases = load_cases()
    today = now().astimezone(CENTRAL).date()
    newest_event = max(c.get("date") or "" for c in cases)
    newest_added = max(c.get("addedDate") or "" for c in cases)
    # Standing rule: the tracker carries events from the last day or two,
    # counted in weekdays (Jeff, 2026-10-19): courts do not rule on
    # weekends, so on a Monday morning Friday's ruling is the newest there
    # can be. Friday -> Monday is 1 weekday; Friday -> Wednesday is 3.
    newest = dt.date.fromisoformat(newest_event)
    lag = sum(1 for n in range(1, (today - newest).days + 1) if (newest + dt.timedelta(days=n)).weekday() < 5)
    if lag > 2:
        problems.append(f"Tracker is stale: newest event is dated {newest_event} ({lag} weekdays ago)")
    else:
        notes.append(f"Newest event {newest_event} ({lag} weekdays ago)")
    # Market Signals get new items at least weekly (drafted by the newsroom
    # task's lending beat; published only by verify-signals.yml).
    trends = load_trends()
    newest_trend = max((t.get("date") or "" for t in trends), default="")
    if not newest_trend or (today - dt.date.fromisoformat(newest_trend)).days > 10:
        problems.append(f"Market Signals: newest item is dated {newest_trend or 'never'}, more than 10 days ago")
    else:
        notes.append(f"Newest Market Signal {newest_trend}")
    # A rejected draft stays a problem until someone reviews it: fix and
    # re-queue it, or move it to rejected/reviewed/ with a "reviewed" note
    # saying why it was dropped (that folder is not counted here).
    rejected = sorted(p.name for p in (ROOT / "ops/pending-signals/rejected").glob("*.json"))
    if rejected:
        problems.append(f"{len(rejected)} Market Signal draft(s) failed source verification and need review: {', '.join(rejected)}")
    # The verification gate (2026-11-16): matters pulled off the site for
    # having no verification record wait in ops/held-matters/ for review.
    held = sorted(p.stem for p in (ROOT / "ops/held-matters").glob("*.json"))
    if held:
        problems.append(f"{len(held)} matter(s) held for failing the verification gate, not published: {', '.join(held)}")
    # The monthly accuracy audit is not checked here (Jeff, 2026-12-29): its
    # results are kept outside the repository, and this run's log is public.
    # `python3 scripts/record_audit.py --status` reports it on Jeff's Mac.
    # Existing matters (2026-12-31): the newsroom's first step each run is
    # scripts/matters_due.py + update_matters.py. A hearing, sale or vote
    # still shown as "Scheduled" two days after its date means that step
    # did not run or could not finish.
    try:
        import datetime as _dt
        sys.path.insert(0, str(ROOT / "scripts"))
        from check_case_fields import load_cases as _load
        from matters_due import due as _due, parse_when as _when
        _today = _dt.date.today()
        late = [p for p in _due(_load(), _today)[0] if (_today - _when(p["when"])).days >= 2]
        if late:
            problems.append(f"{len(late)} matter(s) still show a passed date as scheduled: " + ", ".join(f"{p['id']} ({p['when']})" for p in late[:12]))
        else:
            notes.append("No matter shows a passed date as scheduled")
    except Exception as err:  # never let this check break the report
        notes.append(f"Passed-date check could not run: {err}")
    # Matters are published only by the newsroom task on Jeff's Mac. Since
    # 2026-11-17 the cloud digest routine only queues leads for it, so a gap
    # here means the newsroom stopped, whatever the digest is doing. The
    # usual cause is a run waiting for an approval nobody is there to give
    # (2026-12-24 to 12-27), which also blocks every later run.
    if (today - dt.date.fromisoformat(newest_added)).days > 1:
        try:
            waiting = len(json.loads((ROOT / "ops/digest-leads.json").read_text()).get("leads", []))
        except (OSError, ValueError):
            waiting = None
        queue = f"; {waiting} lead(s) waiting in ops/digest-leads.json" if waiting is not None else ""
        problems.append(f"Newsroom (the scheduled task on Jeff's Mac) has not published a matter since {newest_added}{queue}. "
                        "Check the task's runs for one waiting for approval, or a Mac that was asleep")
    else:
        notes.append(f"Newest matter added {newest_added}")
    return cases


def load_trends():
    loader = LOADER_TRENDS
    out = subprocess.run(["deno", "eval", "--no-config", loader, str(ROOT / "js/data.js")], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


LOADER_TRENDS = """
const src = await Deno.readTextFile(Deno.args[0]);
const w = {};
new Function("window", src.replace(/^\\s*const RELAW_DATA/m, "window.RELAW_DATA"))(w);
console.log(JSON.stringify(w.RELAW_DATA.trends || []));
"""


def check_sync_backlog(problems, notes):
    stuck = []
    for f in sorted((ROOT / ".sync").glob("*.json")):
        out = subprocess.run(["git", "log", "-1", "--format=%cI", "--", str(f)], cwd=ROOT, capture_output=True, text=True)
        if out.stdout.strip() and hours_since(out.stdout.strip()) > 3:
            stuck.append(f.name)
    if stuck:
        problems.append(f"{len(stuck)} matter(s) waiting over 3 hours to sync to Supabase: {', '.join(stuck[:10])}")
    else:
        notes.append("Supabase sync: nothing waiting")


def check_ops_files(problems, notes):
    runs = json.loads((ROOT / "ops/alert-runs.json").read_text())
    runs = runs if isinstance(runs, list) else runs.get("runs", [])
    if runs:
        last = max(runs, key=lambda r: r["at"])
        age = hours_since(last["at"])
        if age > MAX_AGE_HOURS["surveillance"]:
            problems.append(f"Counterparty surveillance last ran {age:.0f} hours ago ({last['at']})")
        elif not last.get("ok", True) or last.get("errors"):
            problems.append(f"Counterparty surveillance run at {last['at']} reported errors: {last.get('errors')}")
        else:
            notes.append(f"Surveillance last ran {age:.0f}h ago, no errors")
    for name, path in (("fresh filings", "ops/fresh-filings.json"), ("docket activity", "ops/docket-activity.json")):
        p = ROOT / path
        if not p.exists():
            problems.append(f"{path} is missing")
            continue
        data = json.loads(p.read_text())
        age = hours_since(data["updatedAt"])
        if age > MAX_AGE_HOURS[name]:
            problems.append(f"{path} last updated {age:.0f} hours ago")
        elif data.get("errors"):
            problems.append(f"{path} reported errors: {data['errors']}")
        else:
            notes.append(f"{path} updated {age:.0f}h ago")


# Per-source feed files behind the Distress Radar/alert-log freshness
# table and site_audit.py's own staleFeeds check. None of these had their
# own email alert before this: a step that fails without tripping the
# workflow's overall conclusion (continue-on-error, as happened to the
# Texas foreclosure-sale pull -- its "playwright install" step started
# failing on 2026-11-13 when the hosted runner moved to an OS version
# playwright==1.60.0 doesn't support, and kept failing silently every run
# since, 44 days straight, because court-filings-ingest.yml's ingest step
# is continue-on-error) stayed invisible to this script even though
# check_workflows() above saw the run as a plain "success". Docket activity
# already gets its own check in check_ops_files(); not repeated here. Same
# >2-day threshold alert-log.html's own per-feed table and site_audit.py's
# stale-feed check already use.
FEED_FILES = {
    "ops/ch11-petitions.json": "Chapter 11 petitions",
    "ops/federal-suits.json": "Federal civil suits",
    "ops/state-filings.json": "State court filings",
    "ops/cmbs-distress.json": "CMBS distress events",
    "ops/tx-foreclosures.json": "Texas foreclosure-sale notices",
    "ops/opinion-leads.json": "Court opinion leads",
    "ops/sec-litigation-leads.json": "SEC & wire litigation leads",
}


def check_feed_freshness(problems, notes):
    for relpath, label in FEED_FILES.items():
        path = ROOT / relpath
        if not path.exists():
            problems.append(f"{relpath} is missing")
            continue
        data = json.loads(path.read_text())
        ts = data.get("updatedAt") or data.get("generated")
        if not ts:
            notes.append(f"{label}: no timestamp field to check")
            continue
        age_days = (now().date() - dt.date.fromisoformat(str(ts)[:10])).days
        if age_days > 2:
            problems.append(f"{label} ({relpath}) has not updated in {age_days} days (last: {str(ts)[:10]})")
        else:
            notes.append(f"{label} updated {age_days}d ago")
        # A feed made of several sources records the ones that failed in its
        # last run (the Texas pull keeps going when one county fails, and its
        # workflow step is continue-on-error, so nothing else would show it).
        paused = data.get("paused")
        if isinstance(paused, dict) and paused:
            notes.append(f"{label}: paused source(s): " + "; ".join(f"{k} ({str(v)[:140]})" for k, v in sorted(paused.items())))
        failed = data.get("failed")
        if isinstance(failed, dict) and paused:
            failed = {k: v for k, v in failed.items() if k not in paused}
        if isinstance(failed, dict) and failed:
            problems.append(f"{label}: {len(failed)} source(s) failed in the last run: "
                            + "; ".join(f"{k} ({str(v)[:120]})" for k, v in sorted(failed.items())))


def check_live_site(cases, problems, notes):
    """The newest matter must be in the deployed data.js (Vercel deploys on
    every push). A bot challenge is reported as unchecked, not as down."""
    newest = max(cases, key=lambda c: (c.get("addedDate") or "", c["id"]))
    stamp = int(now().timestamp())
    # Pages load js/data-lite.js (rebuilt by prerender.yml from js/data.js).
    for path in ("/", f"/js/data-lite.js?hc={stamp}"):
        try:
            req = urllib.request.Request(SITE + path, headers={"User-Agent": "Mozilla/5.0 (CREdocket health check)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read().decode(errors="replace")
        except urllib.error.HTTPError as err:
            if err.code in (403, 429):
                notes.append(f"Live site {path}: blocked by Vercel's bot check ({err.code}); not checked")
                return
            problems.append(f"Live site {path} returned HTTP {err.code}")
            return
        except Exception as err:
            problems.append(f"Live site {path} unreachable: {err}")
            return
        if path.startswith("/js/data-lite.js") and f'"{newest["id"]}"' not in body:
            problems.append(f"Live site is behind the repo: deployed data-lite.js lacks {newest['id']} (added {newest.get('addedDate')}); check the prerender run")
            return
    notes.append(f"Live site up and serving the newest matter ({newest['id']})")


def send_alert(problems, notes, test=False):
    subject = f"CREdocket health check: {len(problems)} problem{'s' if len(problems) != 1 else ''}"
    if test:
        subject = "TEST -- " + subject + " (checking that alerts reach you)"
    text = "\n".join([
        f"Checked {now().astimezone(CENTRAL):%A %b %-d, %-I:%M %p} Central.", "",
        "PROBLEMS", *([f"- {p}" for p in problems] or ["- None"]), "",
        "OK", *[f"- {n}" for n in notes], "",
        f"Runs: https://github.com/{os.environ.get('GITHUB_REPOSITORY', '')}/actions",
    ])
    req = urllib.request.Request(
        FUNCTION_URL, method="POST",
        data=json.dumps({"action": "ops-alert", "subject": subject, "text": text}).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {os.environ['SUPABASE_ANON_KEY']}",
                 "apikey": os.environ["SUPABASE_ANON_KEY"], "x-automation-secret": os.environ["AUTOMATION_SECRET"]},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            print(f"Alert email: HTTP {r.status}")
    except urllib.error.HTTPError as err:
        print(f"Alert email FAILED: HTTP {err.code} {err.read().decode(errors='replace')[:300]}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-email", action="store_true")
    ap.add_argument("--test-email", action="store_true", help="send the report even with no problems, marked as a test")
    args = ap.parse_args()
    problems, notes = [], []
    for step in (check_workflows, check_sync_backlog, check_ops_files, check_feed_freshness):
        try:
            step(problems, notes)
        except Exception as err:
            problems.append(f"{step.__name__} could not run: {err}")
    try:
        cases = check_content(problems, notes)
        check_live_site(cases, problems, notes)
    except Exception as err:
        problems.append(f"content check could not run: {err}")

    print("PROBLEMS:" if problems else "No problems.")
    for p in problems:
        print(f"  - {p}")
    print("OK:")
    for n in notes:
        print(f"  - {n}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as fh:
            fh.write("## Problems\n" + ("".join(f"- {p}\n" for p in problems) or "None\n"))
            fh.write("## OK\n" + "".join(f"- {n}\n" for n in notes))
    if args.test_email and not problems:
        send_alert(problems, notes, test=True)
    if problems:
        if not args.no_email:
            send_alert(problems, notes)
        sys.exit(1)


if __name__ == "__main__":
    main()
