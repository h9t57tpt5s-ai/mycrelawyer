#!/usr/bin/env python3
"""Daily counterparty-surveillance pull from CourtListener.

Pulls every new Chapter 11 petition in a rolling window, then searches each
saved portfolio entity as a party in new federal filings, and hands the
results to the ingest-court-filings Edge Function, which stores, matches
and emails. Standard library only.

Nature-of-suit is blank on freshly filed dockets (verified 2026-09-18), so
there is no usable "all new CRE suits" query; civil coverage is driven by
entity names instead.

  python3 scripts/ingest_court_filings.py --dry-run --entities "Harbor Group Management;Simon Property Group"
"""

import argparse
import csv
import datetime as dt
import hashlib
import http.cookiejar
import io
import json
import os
import pathlib
import re
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

CL_SEARCH = "https://www.courtlistener.com/api/rest/v4/search/"
EDGAR_SEARCH = "https://efts.sec.gov/LATEST/search-index"
# The SEC asks automated callers to identify themselves with a contact
# address; admin@credocket.com is a monitored iCloud mailbox (2026-10-05).
SEC_USER_AGENT = os.environ.get("SEC_USER_AGENT", "CREdocket admin@credocket.com")
# Form 8-K items worth a counterparty's attention, under the SEC's own item
# titles. An item code names the TYPE of event, not its cause: 2.04 also
# covers a healthy company redeeming its own notes early, and 3.01 also
# covers a voluntary transfer between exchanges. Only 1.03 is unambiguous,
# so only 1.03 is ever shown publicly (see the 20260919b migration).
SEC_ITEMS = {
    "1.03": "Bankruptcy or Receivership",
    "2.04": "Triggering Events That Accelerate or Increase a Direct Financial Obligation",
    "3.01": "Notice of Delisting or Failure to Satisfy a Continued Listing Rule; Transfer of Listing",
}
MAX_EDGAR_PAGES = 5
CL_SITE = "https://www.courtlistener.com"
USER_AGENT = "CREdocket-surveillance/1.0 (+https://credocket.com)"
DEFAULT_FUNCTION_URL = "https://ribmcdyoydhmafnyfhpp.supabase.co/functions/v1/ingest-court-filings"
# CourtListener documents 5 requests/minute; 13s keeps us under it.
SECONDS_BETWEEN_REQUESTS = 13
RUNS = pathlib.Path("ops/alert-runs.json")
FRESH = pathlib.Path("ops/fresh-filings.json")
PETITIONS = pathlib.Path("ops/ch11-petitions.json")
SUITS = pathlib.Path("ops/federal-suits.json")
SCOTUS_CASES = pathlib.Path("ops/scotus-cases.json")
MAX_SUIT_PAGES = 12
PETITION_DAYS_KEPT = 365
# Which Chapter 11 debtors are shown PUBLICLY (Chapter 11 Watch, the
# chapter-11/ pages, ops/fresh-filings.json for the research routine).
# Jeff's rule: commercial real estate on its face, nothing else. Read from
# the debtor's name only: real estate words, or a name that opens with a
# street number ("701 Bay LLC", "110-09 101 AVE LLC"); a bare leading digit
# ("3pm Group") does not count. EXCLUDE wins: trade contractors, home
# builders, residential and condominium names, service firms, restaurants
# and energy companies stay out (2026-10-07: plumbing and electrical
# contractors had been listed). Private portfolio matching is unaffected:
# every business petition is still checked against users' own names.
CRE_INCLUDE = re.compile(
    r"^\d+(-\d+)?\s|\b(propert(y|ies)|realty|real estate|reits?|developments?|developers?|apartments?|plaza|towers?|land"
    r"|hotels?|motels?|lodging|resorts?|mall|shopping (center|centre)|office (park|building|center|plaza)|business park"
    r"|industrial park|self[- ]storage|mini[- ]storage"
    r"|(executive|office|business|medical|commerce|corporate|trade|outlet|retail|industrial|logistics|distribution) (center|centre|park|plaza|campus))\b", re.I)
CRE_EXCLUDE = re.compile(
    r"\b(construction|contractors?|contracting|builders?|homebuilders?|homes?|townhomes?|town ?houses?|residential"
    r"|condominiums?|condos?|units?|roofing|flooring|electric(al)?|plumbing|demolition|hvac|mechanical|excavating|paving"
    r"|landscaping|services?|solutions|systems|management|brokerage|mortgage|title|insurance|casualty|surety|indemnity"
    r"|assurance|underwriters|reinsurance|research|restaurants?|cafe|grill|bar"
    r"|pizza|eatery|kitchen|tavern|d/?b/?a|petroleum|oil|gas|energy|mining|resources|business development|software"
    r"|consulting)\b", re.I)
MAX_RUNS_KEPT = 90
MAX_CH11_PAGES = 10
DESIGNATORS = {"llc", "inc", "incorporated", "corp", "corporation", "co", "company",
               "lp", "llp", "lllp", "ltd", "limited", "pllc", "pc", "pa", "na", "plc"}

# --- State trial courts -----------------------------------------------------
# Only two official sources were found that publish new filings with party
# names and need no login, no CAPTCHA and carry no bar on automated use
# (researched 2026-09-19; most big-county portals fail at least one test).
#
# SCOPE AND PRIVACY for both: these files are dominated by residential evictions
# and consumer debt suits against individuals. Storing or alerting on those
# would risk making CREdocket a tenant-screening service under the Fair
# Credit Reporting Act. So a case is kept ONLY if a defendant is clearly a
# business, ONLY business names are stored, and the caption (which can name
# individuals) is never stored.
HILLSBOROUGH_DIR = "https://publicrec.hillsclerk.com/Civil/dailyfilings/"
HILLSBOROUGH_SEARCH = "https://hover.hillsclerk.com/html/home.html"
HARRIS_JP_FORM = "https://jpwebsite.harriscountytx.gov/PublicExtracts/search.jsp"
HARRIS_JP_DATA = "https://jpwebsite.harriscountytx.gov/PublicExtracts/GetExtractData"
# Evictions only, and only where the tenant is a business. Small Claims
# (mostly tenants suing apartment owners) and Debt Claim (consumer debt) are
# residential or debt-collection matters and are deliberately not pulled.
HARRIS_JP_CASE_TYPES = {"8464": "Eviction"}

# SCOPE (Jeff, 2026-09-19): "I want nothing residential and no debt
# collection matters. That is not what this site is about." So case types
# are an ALLOWLIST: a type that is not named here is dropped, including any
# new type a clerk adds later. The test for a type is simple: it must be a
# commercial real estate matter on its face. Deliberately excluded: general
# contract and business disputes, every residential
# landlord-tenant and homestead/non-homestead foreclosure type, every Debt
# Owed / Accounts / county-court and small-claims contract tier, negligence,
# insurance, PIP, windshield, replevin, condominium and family matters.
#   value False -> a business DEFENDANT is enough.
#   value True  -> a business PLAINTIFF is required too, which removes
#                  consumers and homeowners suing a business.
HILLSBOROUGH_CASE_TYPES = [
    (re.compile(r"^LT Non-Residential\b", re.I), False),
    (re.compile(r"^Mortgage Foreclosure - Commercial\b", re.I), False),
    (re.compile(r"^Premises Liability-Commercial$", re.I), False),
    (re.compile(r"^Eminent Domain$", re.I), False),
    (re.compile(r"^Construction Defect$", re.I), True),
    # General contract and business-tort suits are NOT included, even between
    # two businesses: nothing in the record ties them to real estate.
]
# Justice-court evictions are not labeled commercial or residential, so an
# eviction brought by what is plainly a housing operator is dropped.
RESIDENTIAL_NAME = re.compile(r"\b(apartments?|apts?|lofts?|villas?|townhomes?|town ?houses?|residences?|residential|"
                              r"mobile home|manufactured home|housing|homes|manor|senior living|student living)\b", re.I)

STATE_UA = "CREdocket-surveillance/1.0 (+https://credocket.com)"
BUSINESS_NAME = re.compile(
    r"\b(llc|l\.l\.c|inc|incorporated|corp|corporation|company|co\.|l\.?p\.?|llp|ltd|limited|pllc|"
    r"partners|partnership|holdings|group|associates|enterprises|properties|ventures|fund|bank|n\.a\.|"
    r"association|hospital|insurance|stores?|markets?|restaurants?|university|church|authority)\b", re.I)
NOT_A_BUSINESS = re.compile(r"\b(estate of|unknown|john doe|jane doe|tenant|occupant|any and all|heirs)\b", re.I)


class BudgetExhausted(Exception):
    pass


class CourtListener:
    def __init__(self, token, budget):
        self.token = token
        self.remaining = budget
        self.last_request = 0.0

    def get(self, url):
        if self.remaining <= 0:
            raise BudgetExhausted()
        wait = SECONDS_BETWEEN_REQUESTS - (time.time() - self.last_request)
        if wait > 0:
            time.sleep(wait)
        headers = {"User-Agent": USER_AGENT}
        if self.token:
            headers["Authorization"] = f"Token {self.token}"
        # A single slow response killed the whole Sept 24 run (read timeout
        # -> uncaught -> no state, SEC or email work either). Retry
        # timeouts, dropped connections and 5xx twice with backoff.
        for attempt in range(3):
            self.remaining -= 1
            self.last_request = time.time()
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as resp:
                    return json.load(resp)
            except urllib.error.HTTPError as err:
                if err.code == 429:
                    print("CourtListener rate limit hit (429); stopping pulls for this run.", file=sys.stderr)
                    raise BudgetExhausted() from err
                if err.code < 500 or attempt == 2:
                    raise
            except (TimeoutError, socket.timeout, urllib.error.URLError, ConnectionError) as err:
                if attempt == 2:
                    raise
                print(f"CourtListener {type(err).__name__}; retry {attempt + 1}/2", file=sys.stderr)
            if self.remaining <= 0:
                raise BudgetExhausted()
            time.sleep(20 * (attempt + 1))

    def search(self, query):
        params = urllib.parse.urlencode({"type": "r", "order_by": "dateFiled desc", "q": query})
        return self.get(f"{CL_SEARCH}?{params}")


# CourtListener adds Supreme Court dockets to these search results on
# 2026-12-23, and state courts (Texas first) later. Everything taken from them
# is labeled a federal trial, bankruptcy or appeals court case, so courts are
# allowlisted: a new source is dropped until it is handled on purpose. The
# state high courts "md", "nd" and "ind" also end in "d".
FEDERAL_COURT = re.compile(r"(?!ind$)[a-z]{2,12}[db]|ca\d{1,2}|cadc|cafc|uscfc|cit|jpml|bap\d{1,2}")


def is_federal_court(court_id):
    return bool(FEDERAL_COURT.fullmatch(court_id or ""))


def to_filing(result, filing_type, date_from, date_to):
    date_filed = result.get("dateFiled") or ""
    docket_id = result.get("docket_id")
    path = result.get("docket_absolute_url") or ""
    case_name = (result.get("caseName") or "").strip()
    # The archive contains records with impossible dates (e.g. 2079); never
    # trust a row outside the window we asked for.
    if not (date_from <= date_filed <= date_to) or not isinstance(docket_id, int) or not path.startswith("/docket/") or not case_name:
        return None
    if not is_federal_court(result.get("court_id")):
        return None
    return {
        "source_docket_id": docket_id,
        "filing_type": filing_type,
        "court_id": result.get("court_id") or "",
        "court_name": result.get("court") or "",
        "docket_number": result.get("docketNumber") or "",
        "case_name": case_name,
        "date_filed": date_filed,
        "parties": [p for p in (result.get("party") or []) if isinstance(p, str) and p.strip()],
        "docket_url": CL_SITE + path,
    }


def pull_chapter_11(cl, date_from, date_to, max_pages=MAX_CH11_PAGES):
    filings, expected = [], None
    page = cl.search(f"chapter:11 AND dateFiled:[{date_from} TO {date_to}]")
    for _ in range(max_pages):
        if expected is None:
            expected = page.get("count")
        for r in page.get("results", []):
            if str(r.get("chapter")) != "11":
                continue
            f = to_filing(r, "bankruptcy_ch11", date_from, date_to)
            if f:
                filings.append(f)
        if not page.get("next"):
            break
        page = cl.get(page["next"])
    else:
        print(f"Chapter 11: stopped at {max_pages} pages; window may be incomplete.", file=sys.stderr)
    return filings, expected


# Caption words the Federal Lawsuit Watch and Supreme Court searches ask for.
# Narrower than the full name test (no bare "property", "land" or
# "development", which mostly match insurers and agencies) so a day's results
# stay at a few pages; is_cre_suit and is_cre_scotus_case still decide.
SUIT_NAME_WORDS = ("realty OR properties OR \"real estate\" OR reit OR apartments OR hotel OR hotels OR motel "
                   "OR plaza OR tower OR towers OR developers OR lodging OR mall OR \"shopping center\" "
                   "OR \"office park\" OR \"business park\" OR \"industrial park\" OR \"self storage\" OR \"executive center\"")


def pull_property_suits(cl, date_from, date_to, max_pages=MAX_SUIT_PAGES):
    """New federal civil cases naming a real estate business, or filed as a
    real property case. Only cases that pass is_cre_suit are kept."""
    query = (f"(caseName:({SUIT_NAME_WORDS}) OR suitNature:\"Real Property\" OR suitNature:\"Rent Lease\" OR suitNature:\"Torts to Land\") "
             f"AND dateFiled:[{date_from} TO {date_to}] AND NOT chapter:*")
    rows, seen, page = [], 0, cl.search(query)
    for _ in range(max_pages):
        for r in page.get("results", []):
            seen += 1
            name = re.sub(r"\s+", " ", (r.get("caseName") or "")).strip()
            date_filed, path = r.get("dateFiled") or "", r.get("docket_absolute_url") or ""
            if not (date_from <= date_filed <= date_to) or not path.startswith("/docket/") or not name:
                continue
            if not is_cre_suit(name, r.get("suitNature") or "", r.get("court_id") or ""):
                continue
            court_id, number = r.get("court_id") or "", r.get("docketNumber") or ""
            rows.append({"caseName": name, "court": r.get("court") or "", "courtId": court_id, "docketNumber": number,
                         "dateFiled": date_filed, "docketUrl": CL_SITE + path, "docketId": r.get("docket_id"),
                         "suitNature": r.get("suitNature") or "", "cause": r.get("cause") or "",
                         "slug": f"{slugify(name)[:70].strip('-')}-{court_id}-{slugify(number)}",
                         "type": "Federal civil case"})
        if not page.get("next"):
            break
        page = cl.get(page["next"])
    else:
        print(f"Federal suits: stopped at {max_pages} pages; window may be incomplete.", file=sys.stderr)
    return rows, seen


def search_phrase(entity_name):
    tokens = re.sub(r"[^A-Za-z0-9&' -]", " ", entity_name.replace(".", "")).split()
    while tokens and tokens[-1].lower() in DESIGNATORS:
        tokens.pop()
    return " ".join(tokens)


def pull_entity(cl, entity_name, date_from, date_to):
    phrase = search_phrase(entity_name)
    # One-word phrases ("Summit") return mostly noise and cannot match anyway
    # unless identical; still searched, since an identical party is a real hit.
    if len(phrase) < 3:
        return []
    page = cl.search(f'party:"{phrase}" AND dateFiled:[{date_from} TO {date_to}]')
    out = []
    for r in page.get("results", []):
        if r.get("court_id") == SCOTUS:
            f = to_scotus_filing(r, date_from, date_to)
        else:
            kind = "bankruptcy_ch11" if str(r.get("chapter")) == "11" else "civil"
            f = to_filing(r, kind, date_from, date_to)
        if f:
            out.append(f)
    return out


def sec_company_name(display_name):
    # "Synergy CHC Corp.  (SNYR)  (CIK 0001562733)" -> "Synergy CHC Corp."
    return re.sub(r"\s*\([^()]*\)\s*", " ", display_name).strip()


def edgar_hits(url):
    # EDGAR full-text search intermittently answers 500; retry briefly.
    for attempt in range(4):
        time.sleep(1 + attempt * 3)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": SEC_USER_AGENT})
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.load(resp).get("hits", {}).get("hits", [])
        except urllib.error.HTTPError as err:
            if err.code < 500 or attempt == 3:
                raise
            print(f"EDGAR HTTP {err.code}, retry {attempt + 1}/3", file=sys.stderr)


def pull_sec_8k(date_from, date_to):
    """Public-company 8-K event disclosures from EDGAR full-text search.

    A phrase search for "Item 1.03" also returns documents that merely
    mention it (verified 2026-09-19: 6 real filings among 39 hits), so a hit
    counts only if the filing's own item codes include the item and the
    document is the 8-K itself rather than an exhibit.
    """
    by_adsh = {}
    for item in SEC_ITEMS:
        for page in range(MAX_EDGAR_PAGES):
            params = urllib.parse.urlencode({
                "q": f'"Item {item}"', "forms": "8-K", "dateRange": "custom",
                "startdt": date_from, "enddt": date_to, "from": page * 100,
            })
            hits = edgar_hits(f"{EDGAR_SEARCH}?{params}")
            for h in hits:
                src = h.get("_source", {})
                adsh, ciks, names = src.get("adsh") or "", src.get("ciks") or [], src.get("display_names") or []
                file_date = src.get("file_date") or ""
                if item not in (src.get("items") or []) or src.get("file_type") != "8-K":
                    continue
                if not re.fullmatch(r"\d{10}-\d{2}-\d{6}", adsh) or not ciks or not names or not (date_from <= file_date <= date_to):
                    continue
                codes = sorted(set(src.get("items") or []) & set(SEC_ITEMS))
                by_adsh[adsh] = {
                    "source": "sec_edgar",
                    "source_docket_id": int(adsh.replace("-", "")),
                    "filing_type": "sec_8k",
                    "court_id": "sec",
                    "court_name": "SEC Form 8-K",
                    "docket_number": "; ".join(f"Item {c}: {SEC_ITEMS[c]}" for c in codes),
                    "case_name": sec_company_name(names[0]),
                    "date_filed": file_date,
                    "parties": [sec_company_name(n) for n in names],
                    "docket_url": f"https://www.sec.gov/Archives/edgar/data/{int(ciks[0])}/{adsh.replace('-', '')}/{adsh}-index.htm",
                }
            if len(hits) < 100:
                break
        else:
            print(f"SEC Item {item}: stopped at {MAX_EDGAR_PAGES} pages; window may be incomplete.", file=sys.stderr)
    return list(by_adsh.values())


def is_business_name(name):
    return bool(name) and bool(BUSINESS_NAME.search(name)) and not NOT_A_BUSINESS.search(name)


def is_cre_debtor(name):
    return is_business_name(name) and bool(CRE_INCLUDE.search(name)) and not CRE_EXCLUDE.search(name)


# Federal lawsuits (added 2026-10-07): commercial real estate on its face
# means a business or government on BOTH sides of the caption (an
# individual on either side is almost always a residential, consumer or
# personal-injury case, and individuals are never published), and at least
# one side named like a real estate business, or a real property foreclosure
# or lease case between two businesses.
GOVERNMENT_NAME = re.compile(
    r"^(the )?(united states|usa\b|state of|commonwealth of|city of|county of|town of|township of|village of|borough of|"
    r"people of)|\b(county|department|authority|commission|board|district|agency|administration|"
    r"federal deposit insurance|fdic|fannie mae|freddie mac|small business administration)\b", re.I)
# 2026-11-05 (Jeff approved widening federal coverage): torts to land (240)
# and all other real property (290) join foreclosure (220) and rent, lease
# and ejectment (230). Land condemnation (210) is left out: those captions
# name parcels ("2.5 Acres of Land"), not businesses, and fail is_org anyway.
REAL_PROPERTY_NOS = re.compile(r"\b(220|230|240|290)\b|foreclosure|rent,? lease|torts to land|real property: other|"
                               r"other real property", re.I)
# Nature-of-suit categories that are never a real estate dispute, whatever the names.
NOT_CRE_NOS = re.compile(r"patent|trademark|copyright|labor|erisa|employ|civil rights|prisoner|habeas|social security|"
                         r"immigration|tax suits|forfeiture|drug|antitrust|securities|commodities|p\.i\.|personal inj|"
                         r"franchise", re.I)
# Parties whose presence means the case is not commercial real estate:
# employment enforcers, health care and pharma, residential mortgage
# servicers, homeowners' associations, and hotel brands suing franchisees for
# unpaid fees (commercial debt collection, which stays out).
NOT_CRE_PARTY = re.compile(
    r"equal employment|labor relations|secretary of labor|department of labor|pharmaceutical|therapeutics|biotech|"
    r"biosciences|pharmacy|clinic|dental|worldwide|franchis|travelodge hotels|choice hotels|hotels international|"
    r"owners association|homeowners|nationstar|rocket mortgage|newrez|shellpoint|carrington mortgage|pennymac|"
    r"freedom mortgage|ocwen|onity|loancare|lakeview loan|select portfolio|mr\.? cooper|specialized loan servicing"
    r"|g6 hospitality|greentree hospitality|inns international|engel ?& ?volkers|betmgm|hotel trades council", re.I)
# 2026-12-08 audit: the Chapter 11 name list above is too loose for a
# two-sided caption, where one word in either party's name used to be enough.
# "Tower" let in Tower Semiconductor and cell-tower zoning suits, "Land" a
# HUD land-trust suit and Jaguar Land Rover, "Development(s)"/"Developers" a
# water utility, a burrito chain and software firms. So a lawsuit side counts
# as a property company only on the narrower ALLOWLIST below; a single
# building named "X Tower, LLC" still counts.
LAWSUIT_CRE_NAME = re.compile(
    r"^\d+(-\d+)?\s|\b(propert(y|ies)|realty|real estate|reits?|apartments?|plaza"
    r"|hotels?|motels?|lodging|resorts?|mall|shopping (center|centre)|office (park|building|center|plaza)|business park"
    r"|industrial park|self[- ]storage|mini[- ]storage"
    r"|(executive|office|business|medical|commerce|corporate|trade|outlet|retail|industrial|logistics|distribution) (center|centre|park|plaza|campus))\b"
    r"|\btower,?\s+(llc|l\.l\.c|lp|l\.p|inc|owner)\b", re.I)
# Any party named like one of these takes the case out, on either path:
# residential and land-trust investors, agriculture, utilities and railroads,
# telecom, chips, property-service firms, union benefit funds and photo
# licensors (copyright).
LAWSUIT_NOT_CRE = re.compile(
    r"\b(land trust|housing development fund|homeowners?|homes?|residential|condominiums?|single[- ]family|house plans?"
    r"|ranch(es)?|(?<!state )farms?|vineyards?|winery|wines?|railway|railroad|energy|semiconductors?|wireless|cellular|spectrum"
    r"|telecom|maintenance|inspections?|design|pension|benefits? fund|welfare fund|annuity fund|photos?|photography)\b", re.I)
GENERIC_FIRST_WORD = {"the", "first", "united", "national", "federal", "american", "us", "u.s.", "usa", "city", "county", "state"}


def same_name_dispute(sides):
    """Both sides start with the same distinctive word ("Endeavor Real Estate
    Group v. Endeavor Group Real Estate"): a trademark or name dispute."""
    firsts = [(re.split(r"[\s,]+", s.strip().lower()) or [""])[0] for s in sides]
    return firsts[0] == firsts[1] and len(firsts[0]) >= 3 and firsts[0] not in GENERIC_FIRST_WORD


def caption_sides(case_name):
    parts = re.split(r"\s+v(?:s)?\.?\s+", case_name, maxsplit=1, flags=re.I)
    if len(parts) != 2:
        return None
    clean = lambda x: re.sub(r",?\s+et\.?\s*al\.?$", "", x.strip(" ,;"), flags=re.I).strip()
    return clean(parts[0]), clean(parts[1])


FOREIGN_BUSINESS = re.compile(r"\b(ltda|s\.a\.?|s\.a\.s|gmbh|b\.v\.|n\.v\.|s\.r\.l|s\.p\.a|pty|ag)\b", re.I)


def is_org(side):
    return bool(side) and (is_business_name(side) or bool(FOREIGN_BUSINESS.search(side)) or bool(GOVERNMENT_NAME.search(side)))


def is_cre_side(side):
    return bool(LAWSUIT_CRE_NAME.search(side)) and not CRE_EXCLUDE.search(side) and not GOVERNMENT_NAME.search(side)


def is_cre_suit(case_name, suit_nature="", court_id=""):
    """Federal civil case shown on Federal Lawsuit Watch: district courts and
    the Court of Federal Claims only (no bankruptcy adversary cases)."""
    if not is_federal_court(court_id) or not (court_id.endswith("d") or court_id == "uscfc") or court_id.endswith("bd"):
        return False
    if NOT_CRE_NOS.search(suit_nature or "") or re.match(r"\s*in (re|the matter)\b", case_name, re.I):
        return False
    return is_cre_caption(caption_sides(case_name), suit_nature)


def is_cre_caption(sides, suit_nature=""):
    """The commercial real estate test on a caption's two sides, shared by
    Federal Lawsuit Watch and the Supreme Court list."""
    if not sides or not all(is_org(x) for x in sides) or any(NOT_CRE_PARTY.search(x) for x in sides):
        return False
    if any(re.fullmatch(r"(?:[A-Z]\.){2,4}", x.replace(" ", "")) for x in sides):  # initials stand for a person
        return False
    if any(LAWSUIT_NOT_CRE.search(x) for x in sides) or same_name_dispute(sides):
        return False
    if any(is_cre_side(x) for x in sides):
        return True
    return bool(REAL_PROPERTY_NOS.search(suit_nature or "")) and all(is_business_name(x) for x in sides)


# --- Supreme Court of the United States --------------------------------------
# CourtListener's search returns Supreme Court dockets from 2026-12-23. They
# are added here on purpose, with their own handling; FEDERAL_COURT above
# still drops them from everything labeled a new federal lawsuit.
#
# Checked against real records on 2026-12-22 (CourtListener's public search,
# and No. 26-662, 26-359 and 26-53 on supremecourt.gov):
#  - dateFiled is the day the Court DOCKETED the matter, not the day a lawsuit
#    began. Every docket is a petition or application in a case that started
#    in a lower court, so nothing here is ever called a new lawsuit.
#  - "26-662" is a case on the Court's docket (a petition for certiorari, an
#    appeal); "26A756" is an application (more time to file, a stay). The same
#    dispute can have one of each. Other docket types are left out.
#  - Captions carry role words ("X, et al., Petitioners v. Y").
#  - The party list includes friend-of-the-court filers and individuals, so it
#    is never read. Only the two captioned sides are used, and only when both
#    are businesses or governments: individuals' names are never stored.
#  - Filings carry a null id (a "uid" instead); only docket fields are read.
SCOTUS = "scotus"
SCOTUS_SOURCE = "courtlistener_scotus"  # must match SOURCES in the ingest-court-filings function
SCOTUS_COURT_NAME = "Supreme Court of the United States"  # js/filing-matches.js labels by this name
SCOTUS_NUMBER = re.compile(r"\d{2}-\d{1,5}|\d{2}A\d{1,5}")
# About three such dockets a month match the caption words, so one request
# covers four months: a skipped run or a docket indexed late is still caught.
SCOTUS_LOOKBACK_DAYS = 120
MAX_SCOTUS_PAGES = 2
SCOTUS_ROLE = re.compile(r",?\s*\b(petitioners?|respondents?|applicants?|appellants?|appellees?|movants?|plaintiffs?|"
                         r"defendants?)\s*$", re.I)
SCOTUS_ALIAS = re.compile(r",?\s+(?:f/?k/?a|n/?k/?a|d/?b/?a|a/?k/?a|formerly known as|now known as|doing business as)\s+", re.I)
# A side that names an office holder ("Jane Roe, Commissioner, Department of
# Real Estate") passes the government test on the agency's name but is a
# person, so any such title takes the docket out.
SCOTUS_OFFICIAL = re.compile(r"\b(commissioner|secretary|director|attorney general|governor|mayor|warden|superintendent|"
                             r"administrator|judge|justice|clerk|sheriff|treasurer|comptroller|assessor|"
                             r"(official|individual) capacity)\b", re.I)
SCOTUS_RESIDENTIAL = re.compile(r"homeowners?|owners'? association|condominiums?|residential|tenants'? (association|union)|"
                                r"mobile home|manufactured home", re.I)


def scotus_kind(docket_number):
    return "Supreme Court application" if "A" in docket_number else "Supreme Court case"


def scotus_sides(case_name):
    """The two sides of a Supreme Court caption without role words or "et al."."""
    parts = re.split(r"\s+v(?:s)?\.?\s+", case_name or "", maxsplit=1, flags=re.I)
    if len(parts) != 2:
        return None
    sides = []
    for part in parts:
        side = SCOTUS_ROLE.sub("", part.strip(" ,;"))
        side = re.sub(r",?\s+et\.?\s*(al|ux|vir)\.?$", "", side.strip(" ,;"), flags=re.I)
        sides.append(side.strip(" ,;"))
    return tuple(sides)


def scotus_business_sides(case_name):
    """Both sides when each is a business or a government and neither names a
    person, an office holder or a residential body; otherwise None."""
    sides = scotus_sides(case_name)
    if not sides or not all(is_org(x) for x in sides):
        return None
    if any(SCOTUS_OFFICIAL.search(x) or SCOTUS_RESIDENTIAL.search(x) or NOT_A_BUSINESS.search(x) for x in sides):
        return None
    if any(re.fullmatch(r"(?:[A-Z]\.){2,4}", x.replace(" ", "")) for x in sides):  # initials stand for a person
        return None
    return sides


def is_cre_scotus_case(case_name):
    """Supreme Court docket shown publicly: the Federal Lawsuit Watch caption
    test (the Court's dockets carry no nature of suit)."""
    sides = scotus_business_sides(case_name)
    return bool(sides) and is_cre_caption(sides)


def scotus_record(result, date_from, date_to):
    """The docket fields of one Supreme Court search result, or None when it
    is not a well-formed Supreme Court case or application docket."""
    name = re.sub(r"\s+", " ", (result.get("caseName") or "")).strip()
    date_filed, path = result.get("dateFiled") or "", result.get("docket_absolute_url") or ""
    number, docket_id = (result.get("docketNumber") or "").strip(), result.get("docket_id")
    if result.get("court_id") != SCOTUS or not isinstance(docket_id, int) or isinstance(docket_id, bool):
        return None
    if not (date_from <= date_filed <= date_to) or not path.startswith("/docket/") or not name:
        return None
    if not SCOTUS_NUMBER.fullmatch(number):
        return None
    return {"caseName": name, "court": SCOTUS_COURT_NAME, "courtId": SCOTUS, "docketNumber": number,
            "dateFiled": date_filed, "docketUrl": CL_SITE + path, "docketId": docket_id, "type": scotus_kind(number)}


def to_scotus_filing(result, date_from, date_to):
    """A Supreme Court docket for private saved-party matching, or None. Kept
    only when both captioned sides are businesses or governments; the stored
    parties are those two sides (and a stated former or trade name), never
    the docket's party list."""
    rec = scotus_record(result, date_from, date_to)
    sides = scotus_business_sides(rec["caseName"]) if rec else None
    if not sides:
        return None
    parties = []
    for side in sides:
        for name in SCOTUS_ALIAS.split(side):
            name = name.strip(" ,;")
            if name and name not in parties and is_org(name):
                parties.append(name)
    return {
        "source": SCOTUS_SOURCE,
        "source_docket_id": rec["docketId"],
        "filing_type": "civil",  # the table's types are fixed; the source is what labels it
        "court_id": SCOTUS,
        "court_name": SCOTUS_COURT_NAME,
        "docket_number": rec["docketNumber"],
        "case_name": rec["caseName"],
        "date_filed": rec["dateFiled"],  # the day the Court docketed it
        "parties": parties,
        "docket_url": rec["docketUrl"],
    }


def pull_scotus_cases(cl, today, max_pages=MAX_SCOTUS_PAGES):
    """Commercial real estate dockets at the Supreme Court (public list on
    Federal Lawsuit Watch, under its own heading). Returns the rows and a
    count of what the search sent back, so a change in CourtListener's
    record format shows up as "returned many, well formed none"."""
    date_from, date_to = (today - dt.timedelta(days=SCOTUS_LOOKBACK_DAYS)).isoformat(), today.isoformat()
    query = f"court_id:{SCOTUS} AND caseName:({SUIT_NAME_WORDS}) AND dateFiled:[{date_from} TO {date_to}]"
    rows, pull = [], {"window": [date_from, date_to], "returned": 0, "wellFormed": 0, "kept": 0}
    page = cl.search(query)
    for _ in range(max_pages):
        for r in page.get("results", []):
            pull["returned"] += 1
            rec = scotus_record(r, date_from, date_to)
            if not rec:
                continue
            pull["wellFormed"] += 1
            if is_cre_scotus_case(rec["caseName"]):
                rows.append(rec)
        if not page.get("next"):
            break
        page = cl.get(page["next"])
    else:
        print(f"Supreme Court: stopped at {max_pages} pages; window may be incomplete.", file=sys.stderr)
    pull["kept"] = len(rows)
    return rows, pull


def slugify(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def petition_row(f):
    """One public Chapter 11 Watch row: the debtor and the court record only."""
    docket_id = re.search(r"/docket/(\d+)/", f["docket_url"])
    name = re.sub(r"\s+", " ", f["case_name"]).strip()
    return {"caseName": name, "court": f["court_name"], "courtId": f.get("court_id") or "",
            "docketNumber": f["docket_number"], "dateFiled": f["date_filed"], "docketUrl": f["docket_url"],
            "docketId": int(docket_id.group(1)) if docket_id else None,
            "slug": f"{slugify(name)[:60].strip('-')}-{f.get('court_id') or 'court'}-{slugify(f['docket_number'] or str(f.get('source_docket_id', '')))}",
            "type": "Chapter 11 petition"}


def stable_id(source, case_number):
    # court_filings keys on an integer; 52 bits stays exact in JSON numbers.
    return int(hashlib.sha256(f"{source}:{case_number}".encode()).hexdigest()[:13], 16)


def us_date(value):
    try:
        return dt.datetime.strptime(value.strip()[:10], "%m/%d/%Y").date().isoformat()
    except ValueError:
        return ""


def state_filing(source, court_id, court_name, case_number, case_type, date_filed, defendants, plaintiffs, url,
                 need_business_plaintiff=False):
    biz_defendants = [n for n in defendants if is_business_name(n)]
    biz_plaintiffs = [n for n in plaintiffs if is_business_name(n)]
    if not biz_defendants or not case_number or not date_filed:
        return None
    if need_business_plaintiff and not biz_plaintiffs:
        return None
    return {
        "source": source,
        "source_docket_id": stable_id(source, case_number),
        "filing_type": "civil",
        "court_id": court_id,
        "court_name": court_name,
        "docket_number": case_number,
        "case_name": f"{case_type or 'Civil case'} -- defendant: {biz_defendants[0]}",
        "date_filed": date_filed,
        "parties": list(dict.fromkeys(biz_defendants + biz_plaintiffs)),
        "docket_url": url,
    }


def hillsborough_rule(case_type):
    """None if the case type is out of scope, else whether a business plaintiff is required."""
    for pattern, need_plaintiff in HILLSBOROUGH_CASE_TYPES:
        if pattern.search(case_type or ""):
            return need_plaintiff
    return None


def http_get(url, opener=None, referer=None, timeout=120, tries=3):
    # County servers go down for a minute or two (Harris County answered
    # Cloudflare 522 on 2026-12-08), so server errors, rate limits and
    # timeouts are retried after 30 s and 90 s. Client errors (4xx) are not.
    headers = {"User-Agent": STATE_UA}
    if referer:
        headers["Referer"] = referer
    for attempt in range(tries):
        req = urllib.request.Request(url, headers=headers)
        try:
            with (opener.open(req, timeout=timeout) if opener else urllib.request.urlopen(req, timeout=timeout)) as resp:
                return resp.read().decode("utf-8-sig", errors="replace")
        except urllib.error.HTTPError as err:
            if attempt == tries - 1 or not (err.code >= 500 or err.code == 429):
                raise
            print(f"  {urllib.parse.urlsplit(url).netloc}: HTTP {err.code}, retrying", file=sys.stderr)
        except (urllib.error.URLError, TimeoutError, OSError) as err:
            if attempt == tries - 1:
                raise
            print(f"  {urllib.parse.urlsplit(url).netloc}: {err}, retrying", file=sys.stderr)
        time.sleep((30, 90)[min(attempt, 1)])


def pull_hillsborough(date_from, date_to):
    listing = http_get(HILLSBOROUGH_DIR)
    wanted = sorted({f for f in re.findall(r"CivilFiling_(\d{8})\.csv", listing)
                     if date_from.replace("-", "") <= f <= date_to.replace("-", "")})
    out = {}
    for stamp in wanted:
        time.sleep(1)
        cases = {}
        for row in csv.DictReader(io.StringIO(http_get(f"{HILLSBOROUGH_DIR}CivilFiling_{stamp}.csv"))):
            if (row.get("CaseCategory") or "").strip() != "CV":
                continue
            case = cases.setdefault((row.get("CaseNumber") or "").strip(), {"type": "", "date": "", "def": [], "pl": []})
            case["type"] = (row.get("CaseTypeDescription") or "").strip()
            case["date"] = us_date(row.get("FilingDate") or "")
            # A first name marks an individual; never treat those as businesses.
            if (row.get("FirstName") or "").strip():
                continue
            name = (row.get("LastName/CompanyName") or "").strip()
            role = (row.get("PartyType") or "").strip()
            if role in ("Defendant", "Respondent"):
                case["def"].append(name)
            elif role in ("Plaintiff", "Petitioner"):
                case["pl"].append(name)
        for number, c in cases.items():
            need_plaintiff = hillsborough_rule(c["type"])
            if need_plaintiff is None:
                continue
            f = state_filing("hillsborough_fl", "fl-hillsborough", "Hillsborough County Circuit/County Civil Court, Florida",
                             number, c["type"], c["date"], c["def"], c["pl"], HILLSBOROUGH_SEARCH, need_plaintiff)
            if f:
                out[f["source_docket_id"]] = f
    return list(out.values()), len(wanted)


def pull_harris_jp(date_from, date_to):
    # The extract endpoint hangs without the session cookie the form page sets.
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    http_get(HARRIS_JP_FORM, opener=opener, timeout=60)
    fmt = lambda iso: dt.date.fromisoformat(iso).strftime("%m/%d/%Y")
    out, seen = {}, 0
    for code, label in HARRIS_JP_CASE_TYPES.items():
        time.sleep(2)
        params = urllib.parse.urlencode({"extractCaseType": "CV", "extract": "7", "court": "300", "casetype": code,
                                         "format": "csv", "fdate": fmt(date_from), "tdate": fmt(date_to)})
        text = http_get(f"{HARRIS_JP_DATA}?{params}", opener=opener, referer=HARRIS_JP_FORM, timeout=180)
        for raw in csv.DictReader(io.StringIO(text)):
            row = {(k or "").strip(): (v or "").strip() for k, v in raw.items()}
            seen += 1
            landlords = [row.get("Plaintiff Name", ""), row.get("Second Plaintiff Name", "")]
            if any(RESIDENTIAL_NAME.search(n) for n in landlords if n):
                continue
            f = state_filing("harris_jp_tx", "tx-harris-jp", "Harris County Justice Court, Texas",
                             row.get("Case Number", ""), row.get("Case Type", "") or label, us_date(row.get("Case File Date", "")),
                             [row.get("Defendant Name", ""), row.get("Second Defendant Name", "")],
                             [row.get("Plaintiff Name", ""), row.get("Second Plaintiff Name", "")], HARRIS_JP_FORM)
            if f:
                out[f["source_docket_id"]] = f
    return list(out.values()), seen


def call_function(url, anon_key, secret, payload):
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode(), method="POST",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {anon_key}",
                 "apikey": anon_key, "x-automation-secret": secret},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return resp.status, json.load(resp)
    except urllib.error.HTTPError as err:
        body = err.read().decode(errors="replace")
        try:
            return err.code, json.loads(body)
        except ValueError:
            return err.code, {"error": body[:500]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="pull and print; never call the Edge Function")
    ap.add_argument("--entities", default="", help="semicolon-separated names (dry-run only)")
    ap.add_argument("--window-days", type=int, default=int(os.environ.get("WINDOW_DAYS", "3")))
    ap.add_argument("--budget", type=int, default=None, help="max CourtListener requests this run")
    args = ap.parse_args()

    token = os.environ.get("COURTLISTENER_TOKEN", "").strip()
    # 125/day documented for a token; stay well under it. Anonymous limits
    # are undocumented, so keep anonymous runs small.
    budget = args.budget if args.budget is not None else (110 if token else 30)
    cl = CourtListener(token, budget)
    # ~25 petitions a day at 20 per page; a backfill window needs more pages.
    ch11_pages = max(MAX_CH11_PAGES, args.window_days * 2)

    today = dt.datetime.now(dt.timezone.utc).date()
    date_from, date_to = (today - dt.timedelta(days=args.window_days)).isoformat(), today.isoformat()
    function_url = os.environ.get("INGEST_FUNCTION_URL", DEFAULT_FUNCTION_URL)
    anon_key, secret = os.environ.get("SUPABASE_ANON_KEY", ""), os.environ.get("AUTOMATION_SECRET", "")

    if args.dry_run:
        entities = [e for e in (s.strip() for s in args.entities.split(";")) if e]
    else:
        if not anon_key or not secret:
            sys.exit("SUPABASE_ANON_KEY and AUTOMATION_SECRET are required (or use --dry-run).")
        status, body = call_function(function_url, anon_key, secret, {"action": "entities", "limit": max(budget - ch11_pages, 1)})
        if status != 200:
            sys.exit(f"Could not load entities (HTTP {status}): {body}")
        entities = body.get("entities", [])

    print(f"Window {date_from}..{date_to} | token={'yes' if token else 'no'} | budget={budget} | entities={len(entities)}")

    filings, searched = {}, []
    run.update({"window": [date_from, date_to]})
    try:
        ch11, expected = pull_chapter_11(cl, date_from, date_to, ch11_pages)
        for f in ch11:
            filings[f["source_docket_id"]] = f
        print(f"Chapter 11: kept {len(ch11)} of {expected} reported")
        for name in entities:
            hits = pull_entity(cl, name, date_from, date_to)
            for f in hits:
                filings.setdefault(f["source_docket_id"], f)
            searched.append(name)
            if hits:
                print(f"  {name!r}: {len(hits)} filing(s)")
    except BudgetExhausted:
        print(f"Request budget used up after {len(searched)} of {len(entities)} entities; the rest roll to the next run.")
    except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as err:
        # Keep whatever was pulled and carry on to the other sources.
        run["errors"].append(f"CourtListener pull failed: {type(err).__name__}: {err}")
        print(f"::warning::CourtListener pull failed, continuing without the rest of it: {err}")
    run["sources"]["courtlistener"] = len(filings)
    # Federal Lawsuit Watch: new federal civil cases between businesses that
    # name a real estate business (public pages; never sent to Supabase).
    try:
        suits, seen = pull_property_suits(cl, date_from, date_to)
        SUIT_ROWS.extend(suits)
        print(f"Federal suits: kept {len(suits)} of {seen} checked")
    except BudgetExhausted:
        print("Request budget used up before the federal suits pull; it runs again next time.")
    except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as err:
        run["errors"].append(f"Federal suits pull failed: {type(err).__name__}: {err}")
        print(f"::warning::Federal suits pull failed: {err}")
    # Supreme Court dockets in commercial real estate cases (public list; the
    # saved-party search above already handles them for private alerts).
    try:
        scotus, pull = pull_scotus_cases(cl, today)
        SCOTUS_ROWS.extend(scotus)
        SCOTUS_PULL.update(pull)
        print(f"Supreme Court: kept {pull['kept']} of {pull['wellFormed']} well-formed dockets ({pull['returned']} returned)")
        if pull["returned"] and not pull["wellFormed"]:
            run["errors"].append("Supreme Court pull returned dockets but none in the expected format")
            print("::warning::Supreme Court dockets came back but none in the expected format; check scotus_record.")
    except BudgetExhausted:
        print("Request budget used up before the Supreme Court pull; it runs again next time.")
    except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as err:
        run["errors"].append(f"Supreme Court pull failed: {type(err).__name__}: {err}")
        print(f"::warning::Supreme Court pull failed: {err}")
    # Fresh court events for the research routine (Jeff, 2026-09-26: "the
    # content needs to be fresh with information from daily events being
    # added daily"). The routine cannot reach court sites from its cloud
    # environment, so the day's real estate Chapter 11 petitions are handed
    # to it through the repository.
    FRESH_ROWS.extend(petition_row(f) for f in filings.values()
                      if f["filing_type"] == "bankruptcy_ch11" and is_cre_debtor(f["case_name"]))

    try:
        sec_rows = pull_sec_8k(date_from, date_to)
        print(f"SEC 8-K event disclosures: {len(sec_rows)}")
    except (urllib.error.URLError, ValueError) as err:
        sec_rows = []
        run["errors"].append(f"SEC pull failed: {err}")
        print(f"SEC pull failed, continuing without it: {err}", file=sys.stderr)
    run["sources"]["sec_edgar"] = len(sec_rows)

    state_rows, state_batches = [], []
    for label, pull in (("Hillsborough FL", pull_hillsborough), ("Harris County TX justice courts", pull_harris_jp)):
        try:
            got, scanned = pull(date_from, date_to)
            state_rows += got
            state_batches.append((label, got, scanned))
            run["sources"][label] = len(got)
            print(f"{label}: kept {len(got)} in-scope commercial cases ({scanned} {'daily files' if 'Hills' in label else 'cases'} scanned)")
        except (urllib.error.URLError, ValueError, OSError) as err:
            # No batch is recorded for a failed pull, so nothing is pruned.
            run["errors"].append(f"{label} pull failed: {err}")
            print(f"::warning::{label} pull failed, continuing without it: {err}")

    rows = list(filings.values())
    if args.dry_run:
        for f in state_rows[:12]:
            print(f"  {f['date_filed']} {f['court_id']:<16} {f['docket_number']:<14} {f['case_name'][:80]}")
        for f in sec_rows[:10]:
            print(f"  {f['date_filed']} sec_8k          {f['case_name'][:44]:<44} {f['docket_number'][:60]}")
        for f in rows[:15]:
            print(f"  {f['date_filed']} {f['filing_type']:<15} {f['court_id']:<6} {f['case_name'][:70]}")
        print(f"DRY RUN: {len(rows)} federal filings, {len(state_rows)} state-court cases and {len(sec_rows)} SEC disclosures pulled, {len(searched)} entities searched, {budget - cl.remaining} requests used. Nothing sent.")
        return

    def tally(body):
        for k in ("stored", "newMatches", "emailsSent", "emailsFailed", "slackSent", "slackFailed"):
            run[k] += body.get(k, 0) or 0

    for i in range(0, max(len(rows), 1), 400):
        payload = {"action": "ingest", "filings": rows[i:i + 400], "searchedEntities": searched if i == 0 else []}
        status, body = call_function(function_url, anon_key, secret, payload)
        if status != 200:
            run["errors"].append(f"Federal batch not stored (HTTP {status}): {str(body)[:300]}")
            print(f"::error::Ingest failed (HTTP {status}): {body}")
            continue
        tally(body)
        print(f"Ingested batch: {body}")
    # One call per state source carrying its COMPLETE in-scope set for the
    # window, so the function can remove anything else stored for it.
    for label, got, scanned in state_batches:
        if len(got) > 450:
            print(f"::warning::{label}: {len(got)} cases is more than one call can carry; not sent. Narrow the window.")
            continue
        source = {"Hillsborough FL": "hillsborough_fl", "Harris County TX justice courts": "harris_jp_tx"}[label]
        payload = {"action": "ingest", "filings": got, "searchedEntities": []}
        # Prune only when the source really returned data: an empty or error
        # page would otherwise read as "nothing in scope" and wipe good rows.
        if scanned > 0:
            payload["pruneState"] = {"source": source, "dateFrom": date_from, "dateTo": date_to}
        else:
            print(f"::warning::{label}: nothing scanned, so no cleanup was requested.")
        status, body = call_function(function_url, anon_key, secret, payload)
        if status == 200:
            tally(body)
            print(f"Ingested {label}: {body}")
        else:
            run["errors"].append(f"{label} batch not stored (HTTP {status})")
            print(f"::warning::{label} batch not stored (HTTP {status}): {body}")

    # Sent separately and allowed to fail: until the 20260919b migration is
    # run the database rejects sec_8k rows, and that must not block the
    # court filings above.
    if sec_rows:
        status, body = call_function(function_url, anon_key, secret, {"action": "ingest", "filings": sec_rows, "searchedEntities": []})
        if status == 200:
            tally(body)
            print(f"Ingested SEC batch: {body}")
        else:
            run["errors"].append(f"SEC batch not stored (HTTP {status})")
            print(f"::warning::SEC batch not stored (HTTP {status}): {body}")
    print(f"Done: {len(rows)} federal filings, {len(state_rows)} state-court cases and {len(sec_rows)} SEC disclosures sent, {run['newMatches']} new portfolio match(es).")


FRESH_ROWS = []
SUIT_ROWS = []
SCOTUS_ROWS = []
SCOTUS_PULL = {}


def write_fresh():
    """ops/fresh-filings.json: commercial real estate Chapter 11 petitions
    filed in the last four days (for the research routine), and
    ops/ch11-petitions.json: every one from the last year (Chapter 11 Watch
    and its chapter-11/ pages). Both merge with the previous file, so a run
    that pulls a narrow window does not drop earlier rows, and both re-apply
    the current name test, so tightening it removes rows too."""
    today = dt.datetime.now(dt.timezone.utc).date()
    stamp = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    for path, days, about in (
        (FRESH, 4, "Commercial real estate Chapter 11 petitions filed in the last four days, from federal court records via CourtListener. Same name test as Chapter 11 Watch (is_cre_debtor in scripts/ingest_court_filings.py). Business debtors only."),
        (PETITIONS, PETITION_DAYS_KEPT, "Commercial real estate Chapter 11 petitions filed in the last year, from federal court records via CourtListener; is_cre_debtor in scripts/ingest_court_filings.py decides which. Business debtors only. Builds bankruptcy-watch.html and chapter-11/<slug>.html (scripts/build_record_pages.ts)."),
    ):
        cutoff = (today - dt.timedelta(days=days)).isoformat()
        old = json.loads(path.read_text()).get("filings", []) if path.exists() else []
        merged = {r["docketUrl"]: r for r in old + FRESH_ROWS
                  if r.get("dateFiled", "") >= cutoff and is_cre_debtor(r.get("caseName", ""))}
        rows = sorted(merged.values(), key=lambda r: (r["dateFiled"], r["caseName"]), reverse=True)
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps({"updatedAt": stamp, "about": about, "filings": rows}, indent=1) + "\n")
        print(f"{path}: {len(rows)} petition(s) since {cutoff}")
    # Federal Lawsuit Watch: cases already published stay until they age out
    # (Jeff, 2026-12-08: the 2026-12-08 tightening of is_cre_suit applies to
    # new cases only, so no published case is removed by it). New cases
    # already passed is_cre_suit in pull_property_suits.
    cutoff = (today - dt.timedelta(days=PETITION_DAYS_KEPT)).isoformat()
    old = json.loads(SUITS.read_text()).get("filings", []) if SUITS.exists() else []
    merged = {r["docketUrl"]: r for r in old + SUIT_ROWS if r.get("dateFiled", "") >= cutoff}
    rows = sorted(merged.values(), key=lambda r: (r["dateFiled"], r["caseName"]), reverse=True)
    SUITS.write_text(json.dumps({"updatedAt": stamp, "about": "New federal civil cases between businesses or governments that name a commercial real estate business, or are real property foreclosure or lease cases between businesses, from federal court records via CourtListener; is_cre_suit in scripts/ingest_court_filings.py decides which. Builds lawsuit-watch.html and federal-cases/<slug>.html (scripts/build_record_pages.ts).", "filings": rows}, indent=1) + "\n")
    print(f"{SUITS}: {len(rows)} case(s) since {cutoff}")
    # Supreme Court dockets: their own file, so nothing that counts or lists
    # "new federal lawsuits" from ops/federal-suits.json ever includes them.
    # The current test is re-applied, so tightening it removes rows too.
    old = json.loads(SCOTUS_CASES.read_text()) if SCOTUS_CASES.exists() else {}
    merged = {r["docketUrl"]: r for r in old.get("filings", []) + SCOTUS_ROWS
              if r.get("dateFiled", "") >= cutoff and is_cre_scotus_case(r.get("caseName", ""))}
    rows = sorted(merged.values(), key=lambda r: (r["dateFiled"], r["caseName"]), reverse=True)
    SCOTUS_CASES.write_text(json.dumps({"updatedAt": stamp, "about": SCOTUS_ABOUT, "lastPull": SCOTUS_PULL or old.get("lastPull"),
                                        "filings": rows}, indent=1) + "\n")
    print(f"{SCOTUS_CASES}: {len(rows)} docket(s) since {cutoff}")


SCOTUS_ABOUT = ("Cases and applications docketed at the Supreme Court of the United States in the last year where both captioned "
                "sides are businesses or governments and a party's name indicates a commercial real estate business, from the "
                "Court's docket via CourtListener; is_cre_scotus_case in scripts/ingest_court_filings.py decides which. "
                "dateFiled is the day the Court docketed the matter. None is a new lawsuit: each is a petition or application "
                "in a case that began in a lower court. Kept apart from ops/federal-suits.json on purpose. Builds the Supreme "
                "Court list on lawsuit-watch.html (scripts/build_record_pages.ts).")


def write_audit(function_url, anon_key, secret):
    """Append this run to ops/alert-runs.json and re-render alert-log.html.

    Both files are committed by the workflow, so the git history is an
    append-only record of every run, including the failed ones."""
    RUNS.parent.mkdir(exist_ok=True)
    runs = json.loads(RUNS.read_text()) if RUNS.exists() else []
    runs = ([run] + runs)[:MAX_RUNS_KEPT]
    RUNS.write_text(json.dumps(runs, indent=1) + "\n")
    status, audit = call_function(function_url, anon_key, secret, {"action": "audit"})
    if status != 200:
        print(f"::warning::Audit figures unavailable (HTTP {status}): {audit}")
        audit = None
    if audit:
        (RUNS.parent / "alert-audit.json").write_text(json.dumps(audit, indent=1) + "\n")
    else:
        prev = RUNS.parent / "alert-audit.json"
        audit = json.loads(prev.read_text()) if prev.exists() else None
    import alert_log_render  # noqa: E402  (sibling module)
    alert_log_render.render(pathlib.Path("alert-log.html"), runs, audit)


if __name__ == "__main__":
    run = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "window": None,
           "sources": {}, "stored": 0, "newMatches": 0, "emailsSent": 0, "emailsFailed": 0,
           "slackSent": 0, "slackFailed": 0, "errors": []}
    failed = False
    try:
        main()
    except SystemExit as exc:
        if exc.code not in (0, None):
            failed = True
            run["errors"].append(str(exc.code)[:300])
    except Exception as exc:  # recorded, then re-raised below
        failed = True
        run["errors"].append(f"{type(exc).__name__}: {exc}"[:300])
        import traceback
        traceback.print_exc()
    if os.environ.get("WRITE_ALERT_LOG") == "1":
        write_fresh()
        run["ok"] = not failed and not run["errors"]
        write_audit(os.environ.get("INGEST_FUNCTION_URL", DEFAULT_FUNCTION_URL),
                    os.environ.get("SUPABASE_ANON_KEY", ""), os.environ.get("AUTOMATION_SECRET", ""))
    if failed:
        sys.exit(1)
