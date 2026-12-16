"""Mine published court opinions for commercial real estate case outcomes.

Jeff, 2026-11-11/12: the calculator cannot improve without many more
resolved state court cases; "38 state court filings since July 9 is
nothing." Appellate and trial-court opinions say what was claimed, what
the trial court awarded and what the appeal did, so they are the largest
free source of CRE outcomes. Source: CourtListener's quarterly bulk files
(Public Domain Mark; no API, no account), streamed so the 55 GB opinions
file never has to fit on disk.

Output goes to case_valuation_project/data/research/opinions/ (gitignored:
the outcome database is proprietary and must never enter the public repo).

  # pass 1: stream every opinion, keep likely CRE outcome opinions
  curl -s $BULK/opinions-2026-09-30.csv.bz2 | bzcat | \
      python3 scripts/mine_opinions.py filter OUT/candidates.jsonl.gz
  # pass 2/3: attach date, case name and court from the clusters and dockets files
  curl -s $BULK/opinion-clusters-2026-09-30.csv.bz2 | bzcat | \
      python3 scripts/mine_opinions.py clusters OUT/candidates.jsonl.gz OUT/clusters.json
  curl -s $BULK/dockets-2026-09-30.csv.bz2 | bzcat | \
      python3 scripts/mine_opinions.py dockets OUT/clusters.json OUT/dockets.json
  # pass 4 (local): one opinion per case, 2000 or later, state and federal courts
  python3 scripts/mine_opinions.py prepare OUT OUT/prepared.jsonl.gz

  # later snapshots: keep only cases the earlier set does not already have
  # (OLD may be several files joined with commas)
  python3 scripts/mine_opinions.py new OLD/prepared.jsonl.gz OUT/prepared.jsonl.gz OUT/prepared-new.jsonl.gz

The mine-opinions.yml workflow runs passes 1-3 on a runner.

From the 2026-12-31 snapshot the files include Free Law Project's book scans:
every opinion in West's federal and regional reporters from 2018 (where
Harvard's collection stops) to October 2026, 535,000+ decisions. Their text
is in the opinion's `xml_scan` field and their cluster `source` contains "S".
Publisher headnotes were removed before the text was made.
"""
import csv
import gzip
import html
import json
import re
import sys
import time

csv.field_size_limit(sys.maxsize)

# Commercial real estate terms. A candidate needs two different ones, so a
# passing mention ("the hotel where the meeting took place") is not enough.
CRE = re.compile(
    r"\b(commercial lease|shopping (?:center|mall)|strip (?:center|mall)|office (?:building|space|tower|park)"
    r"|retail (?:space|center|premises|store|tenant)|warehouse|industrial (?:building|property|park|space)"
    r"|hotel|motel|apartment complex|multifamily|commercial (?:property|real estate|building|premises|space|tenant|landlord|tenancy|mortgage|loan|unit)"
    r"|ground lease|eminent domain|condemnation|just compensation|inverse condemnation|mechanic'?s lien|materialm[ae]n'?s lien"
    r"|construction defect|general contractor|rezoning|zoning (?:board|variance|ordinance|commission)|special use permit|site plan"
    r"|deed of trust|receivership|guarant(?:y|or) of (?:the )?lease|holdover|common area maintenance|triple[- ]net|tenant improvements?"
    r"|anchor tenant|rentable square|leasable|square feet|lease term|base rent|security deposit|right of first refusal|option to purchase"
    r"|premises liability|slip and fall|business invitee|self[- ]storage|data center|medical office|nursing home|senior living)\b",
    re.I,
)
DOLLARS = re.compile(r"\$\s?\d{1,3}(?:,\d{3})+")          # $1,000 and up
OUTCOME = re.compile(r"\b(?:judgment|awarded|verdict|damages)\b", re.I)
MODERN = re.compile(r"\b(?:199\d|20[0-2]\d)\b")           # cites a 1990+ year
TAGS = re.compile(r"<[^>]+>")

# Second way in (2026-12-16), for the case types the terms above miss. By then
# 4,602 opinions had been read and only 1 securities, 12 environmental, 15
# premises and 18 zoning cases gave both the amount asked for and the final
# amount. A cleanup-cost or fund dispute rarely says "shopping center" twice.
# These routes are strict on money instead: the opinion must state an amount
# someone asked for and an amount a court gave.
_AMT = r"[^.;]{0,120}\$\s?\d[\d,.]*(?:\s?(?:million|billion)|(?<=,\d{3})|(?<=\.\d{2}))"
ASKED = re.compile(r"\b(?:sought|seeks?|seeking|request(?:ed|s|ing)|demand(?:ed|s|ing)|claim(?:ed|s|ing)|asked (?:the (?:jury|court) )?for"
                   r"|testified|opined|estimated|calculated|damages (?:of|totaling))\b" + _AMT, re.I)
GIVEN = re.compile(r"\b(?:award(?:ed|ing|s)?|verdict|judgment|found damages)\b" + _AMT, re.I)
THIN = {
    "environmental": (re.compile(
        r"\bCERCLA\b|response costs|hazardous (?:substances?|wastes?)|Spill (?:Act|Fund|Compensation)|underground storage tanks?"
        r"|(?:groundwater|soil|petroleum|environmental) contaminat\w+|contaminated (?:soil|property|site|groundwater)|environmental (?:remediation|cleanup|indemnity)"), 5),
    "reit-securities": (re.compile(
        r"\bREITs?\b|real estate investment trust|real estate (?:fund|syndicat\w+|limited partnership|partnership|investment)|limited partnership (?:interests?|units?)"
        r"|tenants?[- ]in[- ]common (?:interests?|investments?|investors?)|private placement|securities (?:act|fraud)|fair value of (?:the|his|her|their|its) (?:shares|interest)", re.I), 5),
    "premises-liability": (re.compile(
        r"premises liability|slip(?:ped)?[- ]and[- ]f[ae]ll|trip(?:ped)?[- ]and[- ]f[ae]ll|business invitee|invitees?|negligent security|inadequate security|wet floor"
        r"|dangerous condition|constructive notice|remittitur", re.I), 5),
    "zoning-land-use": (re.compile(
        r"inverse condemnation|regulatory taking|development agreement|zoning|rezon\w+|land use|building permit|site plan|vested rights?", re.I), 6),
}
REALTY = re.compile(r"\b(?:real estate|real property|property|premises|store|hotel|building|site|land)\b", re.I)


def thin_route(t: str):
    """Name of the thin case type this opinion fits, or None."""
    if not GIVEN.search(t) or not ASKED.search(t) or len(REALTY.findall(t)) < 5:
        return None
    score = {k: len(rx.findall(t)) / need for k, (rx, need) in THIN.items()}
    best = max(score, key=score.get)
    return best if score[best] >= 1 else None
TEXT_FIELDS = ("plain_text", "html_with_citations", "xml_scan", "html_columbia", "html_lawbox", "xml_harvard", "html", "html_anon_2020")


def _check(item):
    """Worker: keep an opinion if it reads like a CRE outcome (runs in a pool)."""
    oid, cluster, url, field, raw = item
    t = raw if field == "plain_text" else html.unescape(TAGS.sub(" ", raw))
    t = re.sub(r"[ \t]+", " ", t)
    if len(t) < 1500 or "$" not in t or not MODERN.search(t) or not OUTCOME.search(t):
        return None
    terms = {m.lower() for m in CRE.findall(t)}
    route = "cre" if len(terms) >= 2 and DOLLARS.search(t) else thin_route(t)
    if not route:
        return None
    return {"id": oid, "cluster_id": cluster, "download_url": url, "terms": sorted(terms), "route": route, "text": t}


def cmd_filter(out: str) -> None:
    import multiprocessing as mp
    r = csv.reader(sys.stdin, escapechar="\\", doublequote=False)
    head = next(r)
    idx = {h: i for i, h in enumerate(head)}
    fields = [(f, idx[f]) for f in TEXT_FIELDS if f in idx]  # xml_scan is absent before 2026-12-31
    if not fields:
        sys.exit(f"no known text field in the opinions file; columns: {head}")
    counts = {"read": 0, "kept": 0}
    t0 = time.time()

    def items():
        for rec in r:
            counts["read"] += 1
            if counts["read"] % 200000 == 0:
                print(f"{counts['read']:,} read, {counts['kept']:,} kept, {time.time()-t0:,.0f}s", file=sys.stderr, flush=True)
            if len(rec) != len(head):
                continue
            for f, i in fields:
                if len(rec[i]) > 200:
                    yield (rec[idx["id"]], rec[idx["cluster_id"]], rec[idx["download_url"]], f, rec[i])
                    break

    with gzip.open(out, "wt") as fo, mp.Pool(max(1, (mp.cpu_count() or 2) - 1)) as pool:
        for hit in pool.imap_unordered(_check, items(), chunksize=64):
            if hit:
                counts["kept"] += 1
                fo.write(json.dumps(hit) + "\n")
    print(f"done: {counts['read']:,} read, {counts['kept']:,} kept, {time.time()-t0:,.0f}s", file=sys.stderr)


def cmd_clusters(cands: str, out: str) -> None:
    want = set()
    with gzip.open(cands, "rt") as f:
        for line in f:
            want.add(json.loads(line)["cluster_id"])
    r = csv.reader(sys.stdin, escapechar="\\", doublequote=False)
    head = next(r)
    idx = {h: i for i, h in enumerate(head)}
    keep = ("docket_id", "date_filed", "case_name", "case_name_full", "precedential_status", "disposition", "posture", "syllabus", "judges", "source")
    found = {}
    for rec in r:
        if len(rec) == len(head) and rec[idx["id"]] in want:
            found[rec[idx["id"]]] = {k: rec[idx[k]] for k in keep if k in idx}
    json.dump(found, open(out, "w"))
    print(f"{len(found):,} of {len(want):,} clusters found", file=sys.stderr)


def cmd_dockets(clusters: str, out: str) -> None:
    want = {c["docket_id"] for c in json.load(open(clusters)).values()}
    r = csv.reader(sys.stdin, escapechar="\\", doublequote=False)
    head = next(r)
    idx = {h: i for i, h in enumerate(head)}
    keep = ("court_id", "docket_number", "case_name", "appeal_from_str")
    found = {}
    for rec in r:
        if len(rec) == len(head) and rec[idx["id"]] in want:
            found[rec[idx["id"]]] = {k: rec[idx[k]] for k in keep if k in idx}
    json.dump(found, open(out, "w"))
    print(f"{len(found):,} of {len(want):,} dockets found", file=sys.stderr)


# State supreme, appellate, trial and special courts; federal appeals,
# district and bankruptcy courts. Tribal, military and territorial courts
# are left out.
JURISDICTIONS = {"S": "state supreme", "SA": "state appellate", "ST": "state trial", "SS": "state special",
                 "F": "federal appeals", "FD": "federal district", "FB": "federal bankruptcy"}
MAX_CHARS = 200_000   # longer opinions are counted and skipped, never truncated


def cmd_prepare(src: str, out: str) -> None:
    import bz2
    import collections
    import os
    clusters = json.load(open(os.path.join(src, "clusters.json")))
    dockets = json.load(open(os.path.join(src, "dockets.json")))
    with bz2.open(os.path.join(src, "courts.csv.bz2"), "rt") as f:
        courts = {c["id"]: c for c in csv.DictReader(f, escapechar="\\", doublequote=False)}
    best = {}
    skip = collections.Counter()
    with gzip.open(os.path.join(src, "candidates.jsonl.gz"), "rt") as f:
        for line in f:
            c = json.loads(line)
            cl = clusters.get(c["cluster_id"])
            if not cl:
                skip["no cluster"] += 1
                continue
            dk = dockets.get(cl["docket_id"], {})
            court = courts.get(dk.get("court_id", ""), {})
            if court.get("jurisdiction") not in JURISDICTIONS:
                skip["court not state/federal"] += 1
                continue
            if (cl.get("date_filed") or "") < "2000-01-01":
                skip["before 2000"] += 1
                continue
            if len(c["text"]) > MAX_CHARS:
                skip["longer than 200K chars"] += 1
                continue
            c.update({"date_filed": cl["date_filed"], "case_name": cl.get("case_name") or dk.get("case_name", ""),
                      "court_id": dk.get("court_id"), "court": court.get("full_name"),
                      "jurisdiction": JURISDICTIONS[court["jurisdiction"]], "docket_number": dk.get("docket_number", ""), "source": cl.get("source", "")})
            prev = best.get(c["cluster_id"])
            if prev:
                skip["second opinion in the same case"] += 1
            if not prev or len(c["text"]) > len(prev["text"]):
                best[c["cluster_id"]] = c
    with gzip.open(out, "wt") as fo:
        for c in best.values():
            fo.write(json.dumps(c) + "\n")
    print(f"{len(best):,} opinions kept; skipped: {dict(skip)}", file=sys.stderr)
    print("by court type:", dict(collections.Counter(c["jurisdiction"] for c in best.values())), file=sys.stderr)
    print("by decade:", dict(sorted(collections.Counter(c["date_filed"][:3] + "0s" for c in best.values()).items())), file=sys.stderr)
    chars = sum(len(c["text"]) for c in best.values())
    print(f"{chars/1e6:,.0f}M characters (about {chars/4/1e6:,.0f}M tokens)", file=sys.stderr)


_SUFFIX = re.compile(r"\b(inc|incorporated|llc|l l c|lp|llp|ltd|corp|corporation|co|company|et al|the|of|and|a|an)\b")


def _name_key(name: str) -> str:
    n = re.sub(r"[^a-z0-9 ]", " ", (name or "").lower().replace("&", " and "))
    return " ".join(_SUFFIX.sub(" ", n).split())


def _case_keys(r: dict) -> list:
    """Keys that identify one ruling however CourtListener filed it. A scanned
    copy can sit in its own cluster beside the court's slip opinion."""
    court, day = r.get("court_id") or "", r.get("date_filed") or ""
    keys = [("id", r["id"]), ("cluster", r["cluster_id"])]
    docket = re.sub(r"[^a-z0-9]", "", (r.get("docket_number") or "").lower().replace("no.", ""))
    if len(docket) >= 5:
        keys.append(("docket", court, docket, day))
    name = _name_key(r.get("case_name"))
    if len(name) >= 8:
        keys.append(("name", court, name, day))
    return keys


def cmd_new(old: str, new: str, out: str) -> None:
    import collections
    seen = {}
    for path in old.split(","):
        with gzip.open(path, "rt") as f:
            for line in f:
                for k in _case_keys(json.loads(line)):
                    seen[k] = "already had"
    n = collections.Counter()
    years = collections.Counter()
    with gzip.open(new, "rt") as f, gzip.open(out, "wt") as fo:
        for line in f:
            r = json.loads(line)
            keys = _case_keys(r)
            hit = next((k for k in keys if k in seen), None)
            if hit:
                n[f"{seen[hit]} (by {hit[0]})"] += 1
                continue
            for k in keys:
                seen[k] = "second copy in this file"
            n["new"] += 1
            n["new, from the book scans"] += "S" in (r.get("source") or "")
            n[f"new, route {r.get('route', 'cre')}"] += 1
            years[r["date_filed"][:4]] += 1
            fo.write(line)
    print(dict(n), file=sys.stderr)
    print("new by year:", dict(sorted(years.items())), file=sys.stderr)


if __name__ == "__main__":
    cmd, *a = sys.argv[1:]
    {"filter": cmd_filter, "clusters": cmd_clusters, "dockets": cmd_dockets, "prepare": cmd_prepare, "new": cmd_new}[cmd](*a)
