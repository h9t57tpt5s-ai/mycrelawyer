> **2026-11-16 (Jeff): this routine no longer publishes matters.** CLAUDE.md's "Cloud routines never publish matters" rule overrides the digest prompt's Steps 2-4: queue each lead in ops/digest-leads.json instead; the local newsroom verifies and publishes. Matters added here are pulled off the site automatically.

# Digest playbook

The twice-daily digest routine reads this file at the start of every run and
follows it. The self-improvement routine tunes it from the numbers in
ops/metrics/goals.json ("news" goal). It can only add or tighten guidance:
CLAUDE.md and the digest prompt win on any conflict (sourcing, commercial real
estate only, no individuals' names, no record-only matters, verified figures).

## The goal (scored daily in ops/metrics/goals.json)

- At least 10 sourced matters a week, 7 of them about events from the last 7 days.
- Median days from the event to publication: 14 or fewer. (Week of 2026-10-06: 97.)
- Every matter tells a reader something the court record alone does not: who,
  what property, how much, why it matters to owners, lenders or tenants.

## Freshness floor (check this FIRST, every run)

The daily health check fails when the newest EVENT date in js/data.js (the
`date` field, not `addedDate`) is more than 2 weekdays old (Friday counts as
fresh through Tuesday; changed 2026-10-19). Matters added today
about last week's events do not count. At the start of every run compute
max(date) over all cases. If it is older than yesterday (UTC), this run's
first job, ahead of its beat, is to publish at least one matter whose event
(filing, ruling, settlement, sale order, foreclosure action) happened today
or yesterday: work ops/opinion-leads.json for opinions with dateFiled today
or yesterday, then search for news dated today or yesterday ("filed
Monday/Tuesday", "ruled on [weekday]", trade-press items dated today). A
same-day trade-press report of a new suit or ruling is acceptable when the
search result shows the article date and the facts you use; say in the body
that the account comes from that report. Do not end a run with "the tracker
already looks current" unless max(date) is today or yesterday.

## Where fresh stories come from (work these before general news searches)

0. ops/opinion-leads.json (added 2026-10-13): court opinions filed in the last
   few days on commercial real estate issues, WITH THE OPINION'S TEXT. A court
   opinion is a primary source you can write from directly, even though this
   environment cannot open web pages: when an opinion decides a commercial real
   estate dispute between businesses or governments, write the matter from the
   text (sourceUrl = downloadUrl if present, else opinionUrl; status "ruling" or
   "appeal"; date = dateFiled), stating only what the opinion says. Skip
   residential, consumer, criminal and individual-party cases. Record each lead
   in ops/leads-handled.json under its key ("opinion:<key>"). The 12:00 UTC run
   (court-rulings beat) works these first; the other runs take any left.

1. Leads the site's own jobs found this week: ops/federal-suits.json (filed in
   the last 3 days), ops/sec-litigation-leads.json and
   ops/securities-suit-leads.json. For each federal suit naming a large
   lender, REIT, hotel or developer, search the parties' names together with
   "lawsuit" and the property for same-week coverage.
2. This week's appellate and supreme court decisions on commercial leases,
   guaranties, CMBS and receiverships, foreclosure, construction liens,
   condemnation and zoning: search "[state] supreme court" or "court of
   appeals" with those words and this week's dates. Court opinion pages are
   primary sources.
3. Trade press published today or yesterday: Bisnow, The Real Deal,
   Commercial Observer, GlobeSt, Connect CRE, the Business Journals, Law360
   headlines, plus the regional business journal for one under-covered state.
4. Only then, older stories that are newly reported and significant.

## Beat for each run (four runs a day since 2026-10-13)

Do the leads and fresh-filings steps every run, then spend most of the search
effort on this run's beat (by the UTC hour the run starts), so the four runs
cover the whole market instead of repeating the same national searches:

- 06:00 UTC: lending and distress. CMBS and bank foreclosures, receiverships,
  guaranty suits, special servicers, bankruptcies with real coverage.
- 12:00 UTC: court rulings issued in the last 3 days. State supreme courts,
  courts of appeals, federal courts, business courts (Texas, North Carolina,
  New York Commercial Division, Delaware), on leases, guaranties, foreclosure,
  liens, condemnation, zoning, tax appeals and property insurance.
- 17:00 UTC: leasing and development. Landlord-tenant fights with businesses,
  ground leases, data center and warehouse zoning, moratoria, eminent domain,
  construction and mechanics' lien suits on commercial projects.
- 22:00 UTC: the big players. REIT securities suits actually filed, sponsor
  and fund disputes, JV fights at major owners, brokerage and proptech suits,
  SEC and state enforcement, plus this run's geographic-diversity search.

## Search titles (added 2026-10-14)

Give every new matter these keys too (`brief` right after `title`; the other three right after `id`):
- `brief` (added 2026-10-23; required by scripts/check_case_fields.py): one or
  two sentences, 60-260 characters, placed right after `title`, shown above
  the write-up on tracker cards so readers can scan. Who, what happened, the
  stake (property and dollar amount if stated). Only facts and figures
  already in the matter's own summary; don't repeat the title. Shape:
  "[Lender] sued to foreclose a $[amount] loan on [property] in [city],
  saying [borrower] defaulted after [event]."
- `seoTitle` (65 characters or fewer): what people search for first (the
  building or street address, the well-known company, sponsor or lender, or
  the city or county in a zoning or condemnation fight), then what happened in
  plain words. Example: "Hotel Lincoln Chicago: CMBS Foreclosure by Wilmington Trust".
- `seoDescription` (120-155 characters): the same names plus the key fact.
- `property`: {name, address, city, state} when the matter is about one
  identifiable property, using only names and addresses the sources give;
  otherwise leave the key out.
These set the page's Google title and description; the headline stays
`title`. Same sourcing rules as everything else: no figure or name that is
not in the matter's own text. Matters sharing a property get a property page
automatically (scripts/build_entity_pages.ts).

## Market Signals: do not draft them here (changed 2026-10-22)

Skip the digest prompt's Step 4E. This environment cannot open web pages, so
quotes rebuilt from search results never match the source word for word: all
three drafts queued from here (trend-021, -022, -023) failed verification, and
trend-023 repeated trend-020. CLAUDE.md now reserves Market Signal drafting to
sessions that open the source page (the local newsroom task). If a run comes
across a market-wide CRE data report worth a signal, name it and its URL in
the Step 5 report instead.

## Residential mortgage foreclosure opinions: skip without reading (added 2026-10-24)

ops/opinion-leads.json gives each lead's `caseName` and `matchedTerms` before
any opinion text needs reading. Checking every opinion-lead skip logged in
ops/leads-handled.json from 2026-10-14 through 2026-10-23 that gave a
"residential mortgage foreclosure" reason (Bank of America v. Hambrick; U.S.
Bank N.A. v. Sukljian/Pursoo/Vetri; U.S. Bank, N.A. v. Nektalov; Huntington
Natl. Bank v. Aquino; Wells Fargo Bank, Natl. Assn. v. Doberdruk; Bank of New
York Mellon v. Tope; U.S. Bank Trust Natl. Assn. v. He; and several more over
those 10 days) against today's live ops/opinion-leads.json: every single one
has `matchedTerms` equal to exactly `["foreclos", "mortgage"]` -- no other
term -- and a `caseName` where the defendant side is one person's name, no
LLC/Inc/Corp/LLP/Trust/Partners/Group/Realty suffix anywhere in the case
name. This exact shape has been a residential foreclosure on an individual
homeowner every time it has been checked, never commercial real estate.

So: read `matchedTerms` and `caseName` before opening an opinion lead's text.
When `matchedTerms` is exactly `{"foreclos", "mortgage"}` (nothing else) and
the case name has no business-entity suffix on either side, skip it
immediately -- record it as "residential mortgage foreclosure (caseName
pattern), not read" and move to the next lead, rather than opening the full
opinion to confirm what the pattern has already shown 12+ times running.
This rule does not apply the moment either condition fails: a third matched
term (lease, landlord, guaranty, CMBS, shopping center, hotel, office
building, zoning, receiver, easement, etc.), or any business-entity name on
either side -- a bank foreclosing on an LLC-owned property, or a commercial
guaranty fight, is exactly the kind of case this site exists to cover, and
needs a real read like any other lead.

## Opinion leads with only generic business-document terms: skim before reading in full (added 2026-11-03)

Checking today's live ops/opinion-leads.json against ops/leads-handled.json's
recorded outcomes: three leads whose `matchedTerms` consisted *entirely* of
generic financing/deal vocabulary -- `developer`, `guarantor`, `guaranty`,
`purchase and sale agreement` -- with no real-estate-specific term also
present, all turned out not to be commercial real estate at all: Accelerant
Twister, LLC v. Marjo, LLC (`["developer","guarantor","guaranty"]` -- a
cannabis cone-rolling machine company governance dispute), Four Dimensions,
Inc. v. Wang (`["developer","industrial"]` -- a semiconductor company
acquisition dispute), and Camo Disposal Company, LLC v. Nelson Mullins Riley
& Scarborough, LLP (`["guarantor","purchase and sale agreement"]` -- a legal
malpractice suit over an unrelated failed deal). These terms show up in
ordinary M&A/financing documents across every industry, not just CRE, so on
their own they are a weak signal -- unlike a real-estate-specific term
(landlord, lease agreement, leased premises, commercial lease, commercial
property, shopping center, zoning, site plan, variance, nonconforming use,
easement, condemnation, eminent domain, foreclos, mortgage, deed of trust,
real property tax, hotel, industrial site/zoning context, office building,
CMBS), which still needs a real read.

This is only 3 cases, not the 12+ the foreclosure rule above was built on, so
this is guidance to skim first, not a skip-without-reading rule: when a
lead's `matchedTerms` are drawn *only* from `developer`, `guarantor`,
`guaranty`, `purchase and sale agreement` or `receiver`, with none of the
real-estate-specific terms above also present, read the case name and the
opinion's first page or two before deciding whether the full text is worth
reading -- don't assume it's CRE just because a financing-sounding term
matched. If a future run finds this shape producing a real CRE matter, note
it here so the rule can be loosened or dropped rather than silently ignored.

## Opinion leads with truncated text: distinguish "unread" from "not CRE" (added 2026-11-17)

ops/opinion-leads.json's `text` field is capped at 12,000 characters
(scripts/pull_opinions.py's `MAX_TEXT`), but each lead also carries its real
length in `textChars`. Checked today's live file: 26 of 40 leads (65%) have
`textChars` well above 12,000 -- several over 70,000-90,000 -- so the stored
excerpt is routinely a small fraction of the real opinion, usually cutting
off partway through the recited facts, before the court's holding or any
dollar figure. One concrete example: `11060925`, Holmwood Capital Advisors,
LLC v. HC Government Realty Holdings, L.P. (Delaware Court of Chancery,
2026-11-13) -- a genuine CRE/REIT management-fee post-trial dispute --
is 93,294 characters; the stored text stops at 12,000 (13%). It was correctly
skipped today rather than guessed at, but nothing in the skip record
distinguishes "this looks CRE but the outcome is unread" from an ordinary
"not commercial real estate" skip.

So: before skipping a lead because the stored `text` doesn't show a clear
outcome, check whether `textChars` is larger than the stored text's own
length (truncated, not genuinely short). If it was, do one targeted
WebSearch for the case name (plus court and year) before deciding -- a law
firm client alert, trade-press write-up or court press release often states
the holding and amount even when this file's own slice doesn't reach it. If
that search finds nothing and the lead is still being skipped, say so
plainly in the ops/leads-handled.json action text ("text truncated at N of M
chars, no secondary coverage found") instead of a generic "no clear outcome"
or "unclear" -- a different, narrower reason than "not commercial real
estate" or "no new development." Recording it this way lets a future run (or
a local/Jeff session with real CourtListener access) find every case this
happened to, rather than it looking indistinguishable from a correctly-
skipped non-CRE lead. scripts/pull_opinions.py's `MAX_TEXT` itself is not a
file this routine may edit; see the self-improvement playbook's backlog for
that part.

## How to judge a candidate

- Prefer the event date (filing, ruling, settlement) within 7 days.
- An older event goes in only if it is significant and the coverage is new.
- Record every lead you skip in ops/leads-handled.json with a specific reason
  ("no coverage yet", "residential", "individual party", "duplicate of
  live-NNN", "not real estate"), so the reasons can be studied.

## Bare court-docket leads with no coverage (added 2026-10-17)

Of the 101 leads logged in ops/leads-handled.json between 2026-10-08 and
2026-10-17, 85 were skipped and 30 of those 85 (35%) were "no reporting
found explaining the dispute" / "no coverage found explaining the filing" --
by far the single biggest skip reason, ahead of every scope reason
(residential, individual party, etc.) combined. Nearly all of them were bare
ops/federal-suits.json or ops/ch11-petitions.json entries: a single-asset LLC
Chapter 11 petition, or a small federal suit between an LLC and its insurer
or lender, with no named sponsor/REIT/lender large enough to draw trade
press, and no opinion text (the case just filed) to write from directly.

This is not lost coverage: scripts/ingest_court_filings.py and
build_record_pages.ts already give every single one of these filings its
own page (chapter-11/<slug>.html or federal-cases/<slug>.html, listed on
bankruptcy-watch.html/lawsuit-watch.html) automatically, on a pipeline
separate from this digest -- confirmed 2026-10-17 by checking that every
sampled "no coverage found" lead (Madison Development LLC; Byblos
Development, Inc. v. First-Citizens Bank & Trust Company; PNC Bank, N.A. v.
WB Real Estate Development LLC) already has its own record page. Skipping
one of these as a narrative matter write-up does not remove it from the
site.

So: for a bare docket lead with no named major player and no opinion text,
one targeted search (the parties' names together with the property or
project name, if the filing gives one, plus "lawsuit") is enough -- if
nothing comes back, record the skip and move on rather than trying several
query variants on the same lead. Spend the saved search budget on
higher-yield sources instead: this week's opinion-leads.json entries, SEC/
wire leads naming a public company, and trade-press searches for this run's
beat. If a bare docket lead DOES name a well-known sponsor, lender, REIT,
hotel brand or developer, or the suit amount is unusually large for its
type, that is exactly the case worth a second, differently-worded search
before giving up -- this guidance is about the ordinary small-LLC-vs-insurer
case, not about trying less hard on the leads most likely to matter.

## Check leads-handled.json by docket ID, not by exact key text (added 2026-12-03)

Found while checking why a federal-suit lead read "no coverage found" three
days running (Fisherville Properties LLC v. United States Liability
Insurance Company, CourtListener docket 75175881, skipped 2026-11-25,
-26 and -27): the same docket was logged under three different keys -- the
bare URL, a `federal-suit:`-prefixed URL, and a `federal-suit:`-prefixed URL
truncated mid-string -- so no two of the three skip records look like
duplicates of each other, even though they're the identical filing.
Checking every docket ID that appears more than once in
ops/leads-handled.json (matching `/docket/<id>/` across all keys) found
this is not a one-off: 94 of 269 distinct dockets on file (35%) are logged
under two or more different-looking keys, for 100 wasted re-research
instances (99 of them skips) out of 938 total entries -- roughly 1 in 9 of
everything ever logged is a repeat of a lead already handled under a
different-looking key for the same filing. The dominant shape (66 of 94) is
a `petition:` prefix vs. no prefix on the same bare Chapter 11 docket URL;
21 are the same split for `federal-suit:`; the rest are same-prefix pairs
where the URL itself was keyed at two different lengths (one run's key cut
off mid-word, as in the Fisherville example).

Before researching any ops/federal-suits.json or ops/ch11-petitions.json
lead, extract its CourtListener docket ID (the number between `/docket/`
and the next `/`) and check it against every existing key in
ops/leads-handled.json, not just an exact string match -- the docket ID
appearing in ANY existing key (with or without a `petition:`/
`federal-suit:` prefix, truncated or not) means this filing was already
handled; record the new entry as a duplicate ("already handled under
<existing key>, see <its date>") without spending a fresh search, the same
shape the bankruptcy-cluster and wire-reminder guidance below already uses
for cross-source renames. Going forward, always key a new entry as
`petition:<the full, untruncated CourtListener docket URL>` or
`federal-suit:<the full, untruncated URL>` -- never a bare URL with no
prefix, and never a shortened copy of it -- so a future run's exact-match
check stops missing these on its own; the docket-ID check above is the
safety net for the 269 dockets already on file under the old, inconsistent
format, not a replacement for keying new ones correctly.

This doesn't change what gets published -- every one of these filings
already gets its own record page automatically regardless of the digest's
skip decision, the same as the bare-docket guidance above -- it only stops
the same research from being paid for twice.

### When the lead's own URL has no docket ID at all (added 2026-12-13)

The docket-ID check above only works when the CourtListener URL in the lead
actually contains a numeric docket ID (the digits between `/docket/` and the
next `/`). Some leads are scraped before CourtListener's docket detail page
resolves a number, and their URL is only `/docket/<party-name-slug>/` with
no digits at all -- for these there is no ID to match against, so the check
above cannot catch a repeat. Confirmed one concrete case: American Hotel &
Lodging Association v. McNeill Group, Inc. (filed 2026-12-10) was logged as
`federal-suit:...courtlistener.com/docket/american-hotel-lodging-
association-v-mcneill-group-inc/` (no docket ID) on 2026-12-11, then
independently re-researched and logged again under `federal-suit:...
courtlistener.com/docket/75490094/american-hotel-lodging-association-v-
mcneill-group-inc/` (docket ID 75490094) on 2026-12-12 -- a second full
search reaching the same "no coverage found" conclusion, because neither
key's docket ID (one absent, one present) matched the other. Checked the
rest of ops/leads-handled.json: this exact no-ID-URL shape is rare (1 of
roughly 1,100 entries today), so this is not yet the broad, recurring
pattern the fix above addressed -- but it is a real, verified gap in a
check meant to catch exactly this shape. Before researching a federal-suit/
ch11-petition lead whose own URL has no numeric docket ID, also compare its
party-name slug (case-insensitive, ignoring "Inc"/"LLC"/"Corp" suffixes)
against every existing `federal-suit:`/`petition:` key's own slug, not just
its docket ID -- a match on party names alone is enough to treat it as the
same filing and skip re-researching it. If a later run or a human session
learns the lead's real docket ID, update the key to the full numeric form
per the section above rather than leaving the no-ID key in place.

### The docket-ID check still misses some duplicates, and a same-ID collision between two unrelated cases (added 2026-12-17)

Re-ran the 2026-12-03 check against the full current ops/leads-handled.json
(1,190 entries, 332 distinct numeric docket IDs across every key format, not
just `petition:`/`federal-suit:`-prefixed ones): 97 docket IDs still carry
two or more keys. Almost all of these pre-date the 2026-12-03 fix (the bare
Chapter-11-petition backlog it was written to clean up) and most of the
rest sit right at the 2026-12-01/03 rollover, so they're not new evidence of
a live problem. But two clean, entirely-post-fix cases are:

1. **A real, still-current miss, one day after the fix shipped.** Docket
   75292586 (Equity & Trust Realty, Inc., N.D. Fla. Ch. 11, filed
   2026-12-02) was independently researched and skipped twice under the
   *same* `petition:` prefix convention this section already standardized
   on: `petition:.../75292586/equity-and-trust-realty-inc/` (2026-12-03) and
   `petition:.../75292586/equity-trust-realty-inc/` (2026-12-04) -- two full
   WebSearches reaching the same "no coverage found" conclusion a day apart,
   with no "already handled" cross-reference either time. The only
   difference between the keys is how the ampersand in "Equity & Trust
   Realty" got slugged (once as "and", once dropped) -- this is not the
   bare-URL-vs-prefix shape the 2026-12-03 fix targeted; it's the same
   numeric-ID check simply not being applied before researching, even one
   day after this section told future runs to apply it. Don't read the
   94/269 -> this-isn't-recurring picture as "fixed and done" -- treat the
   docket-ID check as something to actively re-apply every single lead, not
   a one-time cleanup, and if this shape resurfaces again, that's the
   confirmation it needs to move from prose guidance to something checked
   mechanically (e.g. a pre-commit grep of ops/leads-handled.json for a
   repeated `/docket/(\d+)/` before a run ends).

2. **A real risk in the check itself: two unrelated cases, identical
   numeric docket ID.** Docket 75495163 appears in two keys logged a day
   apart: `.../75495163/madison-square-garden-entertainment-corp-v-people-
   for-the-ethical/` (2026-12-12, correctly skipped as not CRE -- an
   MSG-vs-PETA animal-rights dispute) and `.../75495163/creative-realty-
   partners-inc-v-michaelson-real-estate-group/` (2026-12-11, a genuine
   candidate CRE federal suit, independently skipped for lack of coverage).
   These are obviously two different lawsuits with nothing in common but
   the digits in the URL -- whether that's a CourtListener ID genuinely
   being reused, or a lead-pulling glitch on one side, isn't something this
   environment can check further (no live CourtListener access), but the
   practical risk is real either way: **a future run that sees a docket-ID
   match and treats it as automatically "already handled" without reading
   the case name could silently drop a genuinely new, newsworthy, unrelated
   filing.** Tightening the rule above: a docket-ID match is grounds to
   treat two leads as the same filing only when the party names in the two
   URLs/captions are also recognizably the same case (allowing for slug
   differences like "and" vs "&", truncation, or added/dropped parties) --
   if the docket ID matches but the names don't, log both as distinct leads
   and note the ID collision in the skip/queue text so a later run isn't
   confused by it either.

No code touched (scripts/pull_leads.py, scripts/ingest_court_filings.py
unaffected) -- this is a correction and tightening of the 2026-12-03/-13
guidance text only. No goals.json metric moves directly from a dedup-text
fix this narrow (same "none directly"-adjacent shape as the 2026-12-13
entry it extends); watching whether (1) a same-prefix, same-format docket-ID
duplicate shows up again despite this reminder, and (2) whether any future
docket-ID "match" is ever on two genuinely different cases again.

## Related-entity bankruptcy clusters: research once, remember the case (added 2026-10-29)

ops/leads-handled.json shows the "5 Star Tech I/II PropCo/HoldCo/L5" debtors
(7 Chapter 11 petitions, all Southern District of Texas) independently
researched and skipped on three separate days -- 2026-10-25, 2026-10-26 and
2026-10-27 -- each time starting from scratch, because each day's run saw
them under a different docket URL or filing number and had no record that
they were the same already-resolved cluster. By the third pass the research
had correctly worked out that these are additional debtors joining an
already-filed, jointly-administered Chapter 11 case (25-90607, tied to a
large existing loan) with no new dispute to report -- a conclusion the first
two passes could each have reached with one search, not several, and across
all three passes 21 separate lookups were spent reaching the same
conclusion about the same 7 underlying entities.

When several petitions filed the same day share one of these shapes --
near-identical debtor names (a base name with "I"/"II", "PropCo"/"HoldCo"/
"OpCo"/a numbered suffix), or the docket itself names a jointly-administered
lead case number -- do ONE search covering the base entity/sponsor name for
the whole group, not one search per debtor. If that search shows they are
additional debtors joining an already-filed case with no new story (the
usual outcome), skip the whole group, but put the shared lead case number
or sponsor name in every one of those entries' ops/leads-handled.json
"action" text, not just the docket URL -- that's what lets a future run
that sees the same cluster resurface under a new filing number recognize it
by the case number instead of re-researching it. This doesn't remove
anything from the site: scripts/ingest_court_filings.py's own pipeline
already gives every one of these debtor filings its own record page
regardless of whether the digest writes a narrative about them, the same
as the bare-docket guidance above.

## SEC quarterly litigation re-disclosures: record the case by name, not just the filing (added 2026-11-09)

scripts/pull_leads.py already tries to stop the same company's same lawsuit
from coming back as a lead every quarter: it extracts a "Party v. Party"
court caption from the excerpt and, once that caption is on file for a
company's CIK, skips a later filing that repeats it. But that only works
when the filing's own text uses a formal caption. Checked today's live
ops/sec-litigation-leads.json (44 leads, mostly from the Sept 30, 2026
quarter-end 10-Qs/10-Ks filed 2026-11-06/07): 36 of 44 (82%) have
`captions: []` -- companies very often describe ongoing litigation by an
informal name instead ("the Broadmark State Court Litigation," "the
Broadmark Federal Court Litigation," "the Frank Gardner Derivative
Litigation," "the Aquino Action") or the excerpt isn't a lawsuit at all
(a deed-in-lieu-of-foreclosure workout, a loan-payable accounting note, a
solvency representation in a contract exhibit) -- none of which the
CAPTION pattern can find. Every one of today's 36 was correctly read and
skipped as "no new development" or "not actually a litigation disclosure,"
but because none produced a caption, the per-company dedup never engages:
the identical disclosure will resurface under next quarter's filing (a new
accession number, so pull_leads.py's own key-based de-dup doesn't catch it
either) and need the same full read again -- the same wasted-repeat-research
shape the bankruptcy-cluster guidance above fixed, just on a ~90-day cycle
instead of a daily one, so it won't show up as repeated same-day lookups
the way that one did.

When an SEC-filing litigation lead is skipped as "no new development" or
"not actually litigation" (a workout, an accounting note, boilerplate
contract language), put a short, stable identifier in the
ops/leads-handled.json skip's own action text: the company name plus
whatever informal name the filing itself gives the matter (e.g. "Ready
Capital / Broadmark State Court Litigation," "UDR / [ticker] deed-in-lieu
workout," "Hartman vREIT XXI / Frank Gardner derivative suit"), not just
the filing's key or URL. Before spending a full read on a new SEC
litigation lead, check whether the same company (by name or CIK) already
has a skip recorded under the same or a closely matching informal name; if
so, a quick check of whether the dollar figure, status or date actually
moved is enough to confirm "still no new development" -- don't re-derive
that conclusion from nothing. This doesn't change what gets published or
skipped for any individual filing, only how much reading it takes to reach
the same answer the second and third time a quarter's disclosure repeats
itself.

## Securities-suit wire reminders: the same class action, a new law firm, every few weeks (added 2026-11-30)

ops/securities-suit-leads.json carries one entry per press-release URL, but
several plaintiff firms routinely put out their own "lead plaintiff deadline"
or "investors encouraged to contact us" wire for the exact same underlying
securities class action, each with a different key/URL and `firstSeen` date,
weeks apart. Checked ops/leads-handled.json: Millrose Properties, Inc.
(ticker MRP) was independently read and skipped as "not a new filing, just a
deadline reminder" four separate times -- 2026-10-08 (Kirby McInerney
investigation notice), 2026-11-13 (Kaplan Fox), and twice more on 2026-11-29
(Rosen, then Kaplan Fox again) for the same case, Rubenstein v. Millrose
Properties, Inc. Arbor Realty Trust hit the same shape twice on 2026-11-20
(Kaplan Fox, then Frank R. Cruz). Every lead already carries `ticker`,
`company` and `cik` fields, so the company is always identifiable even
though the `key`/`url` differ every time.

Before spending a full read on a new WIRE_LEADS entry (a "deadline,"
"notifies investors," or "investigation" release), check whether the same
`ticker`/`company`/`cik` already has a skip recorded in
ops/leads-handled.json for its underlying class action (search the action
text for the company name or ticker). If so, this is the same already-
evaluated case re-announced by a different firm or a later deadline --
confirm there's no new filed suit, judgment or settlement figure in the new
release's own headline/text (a firm's reminder occasionally does carry real
news, e.g. a settlement announcement), and if not, record it as a duplicate
in the skip's action text ("duplicate lead-plaintiff-deadline reminder for
the same already-evaluated <Company> class action, see <date> skip") rather
than re-deriving "not CRE-specific enough to write up" or "no new
development" from scratch. This doesn't change what gets published for any
individual release, only how much reading it takes to reach the same answer
the second, third and fourth time one company's class action resurfaces.

## Data-center-moratorium suits: a short, known-stale list keeps resurfacing in the 17:00 UTC beat (added 2026-12-15)

Checked ops/leads-handled.json's "beat:*-17utc" (leasing-and-development)
entries from 2026-11-23 through 2026-12-14: 9 of the 14 logged runs
independently re-searched and re-confirmed stale the same handful of named
data-center/warehouse-zoning-moratorium suits, each filed mid-2026 (roughly
June-September) and each already reconfirmed stale on an earlier run per
that run's own text -- Raeden/CAL Realty v. Gibraltar, MI; Cave City, KY;
DeKalb County, GA; Hill County, TX; Eagan, MN; Wixom, MI; Urbana, OH/Thor
Equities; Camden County, NC; New Windsor, NY; Monroe Township, NJ; and
Nashville/DC Blox. None of these is CRE-newsworthy today -- every one is
months old with no fresh ruling or filing -- but the standard
"data center and warehouse zoning, moratoria" search phrase this beat uses
(see "Beat for each run" above) surfaces the same old coverage of all of
them most times it's run, and each run has been re-reading and re-verifying
the same "filed mid-2026, already stale" conclusion rather than recognizing
the name/location from a prior run.

So: before spending a read confirming one of these suits is still stale,
check whether its debtor/plaintiff name or location matches this list first.
If it does and nothing in this run's own search results shows a new ruling,
appeal, or settlement dated after the suit's original filing, record it as
"already-confirmed-stale data-center-moratorium suit, see known list" rather
than re-deriving the staleness finding from scratch. This is about reading
effort only, not coverage: none of these suits has ever cleared the
freshness bar to be queued, so skipping the re-verification loses nothing.
A data-center or warehouse-moratorium suit at a different company or
location, or genuinely new activity on one of these named ones (a ruling,
an appeal, a settlement), is not covered by this list and needs a real read
like any other lead -- if that happens, say so in the skip text rather than
silently lumping it in, so this list doesn't start suppressing real news.

## Sponsor/JV-fund disputes: a short, known list keeps resurfacing in the 22:00 UTC beat (added 2026-12-30)

Checked ops/leads-handled.json's "beat:*22utc"/"big-players" entries from
2026-11-24 through 2026-12-29: 17 of 35 logged runs independently re-searched
and re-confirmed the same handful of named sponsor/fund and JV-partner
disputes in that beat's "JV/sponsor-fund dispute" search leg, each already
reconfirmed on an earlier run per that run's own text -- Stanly Ranch v.
Mandrake Capital (Napa Valley JV fight, filed ~March 2026, coverage from May,
stale, never queued); Lotis Wellington/JKM Wellington (Palm Beach FL JV
dispute, from ~June 2026, stale, never queued); WindMass/Fundamental (from
2024, stale, never queued); Portal Innovations v. Beacon Capital (stale,
never queued); Philadelphia Bourse JV ouster suit, Keystone v. Dean Adler
(already live in js/data.js); and Copper Mill v. partners/Dorchester, the
750-unit JV collapse (already live in js/data.js). None of these is
CRE-newsworthy today -- the stale ones have no fresh ruling or filing, and
the two live ones are already published -- but the standard "JV fight,
sponsor dispute, fund litigation" search phrase this beat uses (see
"Beat for each run" above) surfaces the same old coverage of all of them most
times it's run, and each run has been re-reading and re-verifying the same
conclusion rather than recognizing the name from a prior run. Same shape as
the data-center-moratorium list above, just on the big-players beat's
JV/sponsor-fund search leg instead of the leasing-and-development beat's
data-center search.

So: before spending a read confirming one of these is still stale or still
already-live, check whether its party name matches this list first. If it
does and nothing in this run's own search results shows a new ruling, appeal,
settlement or filing dated after what's already on record, record it as
"already-confirmed sponsor/JV dispute, see known list" (for the stale ones)
or "already live in js/data.js, see known list" (for Philadelphia
Bourse/Keystone and Copper Mill/Dorchester) rather than re-deriving the
conclusion from scratch. This is about reading effort only, not coverage:
none of the stale ones has ever cleared the freshness bar to be queued, and
the two live ones are already published, so skipping the re-verification
loses nothing. A sponsor/JV dispute at a different company, or genuinely new
activity on one of these named ones (a ruling, an appeal, a settlement, a
new JV collapse), is not covered by this list and needs a real read like any
other lead -- if that happens, say so in the skip text rather than silently
lumping it in, so this list doesn't start suppressing real news.

## What we have learned

<!-- The self-improvement routine adds dated lines here: what changed in the digest's guidance and what happened to the news metrics afterwards. -->
- 2026-12-30: News is on track (gap 0.0) with no open watcher on its own three main metrics, while calculator/conversion/traffic were all fully gridlocked on every behind metric by open watchers or Jeff-gating -- worked news directly per the standing gridlock-fallback practice. Read the 22:00 UTC big-players beat's own text in ops/leads-handled.json directly (35 "beat:*22utc" entries since 2026-11-24), the same method G41's 2026-12-15 finding used on the 17:00 UTC beat, and found the identical shape on a different beat/search leg: 17 of 35 (49%) independently re-search and re-confirm the same named sponsor/fund and JV-partner disputes in the "JV/sponsor-fund dispute" search leg -- Stanly Ranch/Mandrake Capital, Lotis Wellington/JKM Wellington, WindMass/Fundamental and Portal Innovations/Beacon Capital (all stale, never queued), plus Philadelphia Bourse/Keystone v. Dean Adler and Copper Mill/Dorchester (already live in js/data.js). Added a new section below ("Sponsor/JV-fund disputes: a short, known list keeps resurfacing in the 22:00 UTC beat") naming the list, mirroring the data-center-moratorium section's structure and scope exactly (reading-effort guidance only; no sourcing/scope rule loosened). Watching whether this named list stops being independently re-verified in future 22:00 UTC beat entries; no goals.json metric moves directly from a reading-effort fix this narrow (same "none directly"-adjacent shape as G18/G26/G30/G31/G41's own verdicts), checked at checkAfter 2027-01-06 anyway per the playbook's standard practice.
- 2026-12-15: News is on track (gap 0.0); calculator and conversion were both excluded by the "last 2 runs" rule (the prior 2 runs, both 2026-12-14, worked conversion then calculator), and traffic was fully gridlocked on both its tracked metrics (visits7/googleLandings7 inside both imp-113's and imp-117's open watchers until 2026-12-19/21) -- leaving news as the next goal in mostBehind order with no open watcher confounding its real metrics (sourcedMatters7/freshSourcedMatters7/medianDaysEventToAdded; imp-110/119/131's open watchers all cover leads-to-matters/dedup metrics, not these three). Sampled ops/leads-handled.json for a new pattern: the file has shifted, since roughly 2026-11-25 and almost entirely by 2026-12-13/14, from one entry per individual lead (the shape every prior news-track finding, G16 through G38, was mined from) to one consolidated narrative entry per "beat" (four scheduled digest runs a day) -- only 8 entries exist since imp-131 shipped (2026-12-13), 7 of them whole-beat summaries. The old per-lead sampling method found nothing in that thin window, but reading the beat narratives themselves directly (not just their count) surfaced this entry's finding instead. Checked first whether the beats' own "exhaustively retried" geo-diversity mentions (North Dakota/Vermont, repeated in most beats) were a similar waste -- they aren't: each beat moves to a different new low-count state (Wyoming, Montana, Rhode Island, Utah, ...) rather than re-trying the same dead ones, which is working as intended. Next time: if the beat-level logging format persists, a future news-track run should keep reading beat text directly for recurring named-lead patterns rather than assuming the old per-entry counting method still applies, and should recheck whether the digest has actually gone back to per-lead logging before assuming this gap is permanent.
- 2026-12-15 (continued): Found a real one by reading the beat text: 9 of the 14 logged "17:00 UTC" (leasing-and-development) beats from 2026-11-23 through 2026-12-14 independently re-search and re-confirm stale the same named data-center/warehouse-zoning-moratorium suits (Gibraltar MI, Cave City KY, DeKalb County GA, Hill County TX, Eagan MN, Wixom MI, Urbana OH/Thor Equities, Camden County NC, New Windsor NY, Monroe Township NJ, Nashville/DC Blox), every one filed mid-2026 and already reconfirmed stale by an earlier run per that run's own text -- the standard "data center and warehouse zoning, moratoria" search phrase surfaces the same old coverage nearly every time this beat runs, and each run re-reads and re-verifies the same staleness finding rather than recognizing the name from a prior run. Same shape as G18 (bankruptcy clusters) and G31/the securities-suit-wire section (repeated class-action wires), just on the leasing-and-development beat instead. Added a new ops/digest-playbook.md section ("Data-center-moratorium suits: a short, known-stale list keeps resurfacing in the 17:00 UTC beat") naming the list and directing the digest to check it before re-verifying one of these by name/location, record a short "see known list" skip instead of a full re-derivation, and treat a genuinely new ruling/appeal/settlement on any of them (or a different suit entirely) as a real lead needing a real read. No js/data.js, scripts/pull_leads.py or scripts/ingest_court_filings.py change -- this is reading-effort guidance only, same scope as the related-entity-cluster and securities-wire sections it mirrors. Watching whether this exact list of named suits stops being independently re-verified in future 17:00 UTC beat entries; no goals.json metric moves directly from a reading-effort fix this narrow (same "none directly"-adjacent shape as G18/G26/G30/G31/G38's own verdicts, but worth checking sourcedMatters7/freshSourcedMatters7/medianDaysEventToAdded at checkAfter anyway since freed reading time could plausibly find one more real lead per beat).
- 2026-12-13: News is on track (gap 0.0); calculator was excluded by the "last 2 runs" rule (worked this morning, imp-129), and conversion/traffic were both fully gridlocked on every one of their own behind/tracked metrics (conversion: follows7 structurally blocked per G17, newsletterSignups7/signUps7 inside imp-127's open watcher until 2026-12-18; traffic: visits7/googleLandings7 inside both imp-113 and imp-117's open watchers until 2026-12-19/21) -- checked a targeted "narrow operational-correctness sweep" on other subscription pages first (monitor.html, data-security.html, procurement.html, account.html, outcomes.html, quarterly.html -- none had the unprotected live date/count shape imp-130 just fixed on coverage.html) and ops/social-drafts/ (already current, newest file matches js/data.js's newest addedDate), both came back empty, so worked news instead. Sampled the 54 ops/leads-handled.json entries since imp-119 (2026-12-11) and found one real, previously-undiscovered gap in imp-110's docket-ID dedup check: American Hotel & Lodging Association v. McNeill Group, Inc. was independently researched twice (2026-12-11, 2026-12-12) under two keys for the same filing, but one of the two had no numeric docket ID in its URL at all (`/docket/american-hotel-lodging-association-v-mcneill-group-inc/`), so imp-110's docket-ID match had nothing to compare against. Confirmed this shape is rare today (1 of ~1,100 entries) -- thinner evidence than imp-110's own 94/269, closer to the single-occurrence BOILERPLATE-regex fix imp-119 made on 2026-12-08 -- but it is a real, verified gap in a check built for exactly this, not a speculative one, and the fix is narrow (one new fallback match rule, doesn't touch the existing docket-ID logic). Added a subsection under the docket-ID check directing a party-name-slug comparison as a fallback whenever a lead's own URL has no numeric docket ID. Watching whether this exact "no docket ID in one of two keys for the same case" shape stops causing a duplicate re-research in ops/leads-handled.json; no goals.json metric moves directly from a dedup-text fix this narrow (imp-110/119 read the same way).
- 2026-12-03: News is on track (gap 0.0) with only a narrow open watcher (imp-104, leadsToMattersRatio7 only), while calculator/conversion/traffic were all fully blocked this run by their own open experiments or Jeff-gated metrics -- worked news directly rather than falling back to backlog filler. Sampled the 83 ops/leads-handled.json entries since imp-104 (2026-11-30) for a new skip-reason fingerprint and found none beyond the already-addressed bare-docket shape, but a different check (matching every key's CourtListener docket ID, not just comparing skip-reason text) turned up a real, previously undiscovered dedup bug: 94 of 269 distinct dockets logged across the file's full history are recorded under two or more different-looking keys for the identical filing (bare URL vs. `petition:`/`federal-suit:`-prefixed, or the same prefix keyed at two different, sometimes truncated, lengths), accounting for 100 of the file's 938 entries -- about 1 in 9 -- being a wasted re-research of a lead already handled under a different key. Added a new section above ("Check leads-handled.json by docket ID, not by exact key text") directing a docket-ID check across all existing keys before researching a federal-suit/ch11-petition lead, and standardizing new keys on the full, untruncated `petition:`/`federal-suit:` prefix form so future runs stop recreating the inconsistency. Watching news.metrics.leadsToMattersTotal/leadsReviewedTotal (baseline 70/938) at checkAfter 2026-12-17 (14 days, the same search-effort-allocation metric imp-041/imp-052 used for this shape of change) -- the more direct confirmation is simply checking whether a docket ID shows up under two different-looking keys again in ops/leads-handled.json.
- 2026-11-15: Not a digest-guidance change -- a fix one level upstream, in scripts/pull_leads.py itself, so there is nothing new for the digest to do differently here. 4 SEC litigation leads in the last 4 days (2026-11-11 through -14) were exhibit attachments to a 10-Q/8-K (a loan/ground-lease document, two copies of one merger agreement) containing only standard representations-and-warranties/covenant boilerplate -- a solvency rep, a FIRPTA foreign-person rep, a lease-assignment-upon-foreclosure clause, a merger-agreement Interim Period covenant -- that happened to contain the SEC search's own litigation phrases as hypothetical/defined-term language, not a real event. All 4 were correctly read and skipped by the digest, same as every other false positive this file's existing sections address, but they should never have reached the lead files at all: scripts/pull_leads.py already has a CONTRACT_EXHIBIT filename filter and a BOILERPLATE excerpt filter built for exactly this category, with two confirmed, narrow gaps (a missing-hyphen filename case; merger-agreement rep/covenant phrasing the indenture-tuned BOILERPLATE regex didn't recognize). Fixed both (imp-076), verified against all 66 currently-saved leads in ops/sec-litigation-leads.json before committing (no network call) -- excludes exactly the 4 known-bad leads, zero of the other 62. Watching news.metrics.leadsToMattersRatio7 (baseline 0.0973) at checkAfter 2026-11-22; the more direct confirmation is simply this exact shape never recurring as a skip in ops/leads-handled.json. If a future SEC lead is skipped as "boilerplate contract language, not a litigation disclosure" despite this fix, check whether its filename/excerpt matches a shape neither of the two new BOILERPLATE phrases covers (the airc ground-lease clause was only caught by the filename fix in that one case) before assuming the fix failed.
- 2026-11-09: News is "on track" (gap 0.0) and sourcedMatters7/freshSourcedMatters7/medianDaysEventToAdded already has an open watching entry (imp-052, until 2026-11-10), so this run worked leadsToMattersTotal/leadsReviewedTotal instead, same as 2026-10-29's imp-041. Tallied the last 3 days of ops/leads-handled.json (67 entries, 61 skips) and found 28 "other" skips beyond the three already-addressed shapes (bare-docket, residential-foreclosure, generic-financing-term) -- nearly all from this quarter's SEC 10-Q/10-K wave (Sept 30, 2026 quarter-end, filed 2026-11-06/07), correctly skipped the same day as "no new development this filing" or "not actually a litigation disclosure." Checked why pull_leads.py's own per-company caption dedup (the mechanism that already stops a repeated lawsuit caption from resurfacing) didn't catch any of them before they were even added as leads: of the 44 SEC leads currently on file, 36 (82%) have `captions: []` -- the CAPTION regex only matches a formal "Party v. Party" string, and most of these disclosures name the matter informally ("the Broadmark State Court Litigation," "the Frank Gardner Derivative Litigation") or aren't a lawsuit at all (a deed-in-lieu workout, an accounting note). Did not touch scripts/pull_leads.py itself -- a regex broad enough to catch these informal names risks suppressing a genuinely new, differently-named dispute at the same company, and the actual skip decision already happens correctly today; the only cost is re-deriving the same "no new development" conclusion from scratch next quarter. Added a lower-risk, text-only fix instead: a new ops/digest-playbook.md section directing the digest to record the company + informal case name in ops/leads-handled.json's skip text (the exact pattern imp-041's cluster guidance already uses) so a future quarter's re-appearance can be confirmed quickly instead of re-researched. Watching news.metrics.leadsToMattersTotal/leadsReviewedTotal at checkAfter 2026-11-23 (14 days, same search-effort-allocation metric imp-041 used) -- but flagging honestly that the real test is the *next* SEC quarterly filing wave (~90 days out, around February 2027), not this window; a 14-day read here is unlikely to show anything either way.
- 2026-10-29: News already reads "on track" (gap 0.0: sourcedMatters7/freshSourcedMatters7/medianDaysEventToAdded 28/20/4.0), and imp-030 (2026-10-24) already has an open watching entry on all three of those metrics until 2026-10-31. goals.json's news section also scores leadsToMattersTotal/leadsReviewedTotal, which nothing is currently watching, so this run worked that metric instead of re-touching the three blocked ones. Tallied the last 10 days of ops/leads-handled.json's skip reasons (166 entries, 156 skips) and found the single biggest reason (34 of 156, plus related variants) is still the already-addressed "no coverage found" bare-docket shape from G16/the "Bare court-docket leads" section above -- but a second, narrower pattern stood out: the "5 Star Tech I/II PropCo/HoldCo/L5" cluster (7 related Chapter 11 debtors in one jointly-administered case) was independently researched and skipped on 2026-10-25, 2026-10-26 and 2026-10-27 -- three full passes reaching the same "no new story, additional debtor in an existing case" conclusion, 21 lookups total for one underlying fact. Added a new section ("Related-entity bankruptcy clusters: research once, remember the case") directing one search per cluster instead of one per debtor, and recording the shared case number in ops/leads-handled.json's action text so a future run recognizes a resurfacing cluster by case number rather than re-researching it. Watching news.metrics.leadsToMattersTotal/leadsReviewedTotal (baseline 31/297) at checkAfter 2026-11-05 (14 days, since this is about search-effort allocation across many runs, not a single day's output) -- a real move would be leadsReviewedTotal growing more slowly relative to leadsToMattersTotal than it has been, i.e. less review effort spent per matter produced; if it doesn't move, the cluster shape may simply be too rare (one 7-debtor cluster in 10 days) to show up in an aggregate count, which wouldn't mean the guidance is wrong.
- 2026-10-13: Starting point. Week of 2026-10-06: 23 sourced matters, 5 within 7 days of the event, median 97 days from event to publication; 14 of 15 leads skipped. Record-only petition matters were banned on 2026-10-12.
- 2026-10-17: The news goal (ops/metrics/goals.json) now reads "on track" (gap 0.0): 50 sourced matters in the last 7 days, 41 of them fresh, median 5.0 days event-to-publication -- all past target, and backlog item G1 (added 2026-10-13, asking for exactly this fix) is done; marked struck in ops/improvement-playbook.md's backlog. Looked for patterns in the skip reasons as G1 also asked: of 101 leads logged 2026-10-08 through 2026-10-17, 85 were skipped and 30 of those (35%) were bare court-docket leads (small Chapter 11 petitions, small LLC-vs-insurer federal suits) with no secondary reporting to write a narrative matter from -- confirmed these still get their own page automatically via the separate ingest/record-page pipeline, so the skip is not a real coverage loss. Added guidance above ("Bare court-docket leads with no coverage") to spend one targeted search on these rather than several variants, and put the saved effort toward opinion/SEC/trade-press leads, which is where matters actually come from. Watching sourcedMatters7/freshSourcedMatters7/medianDaysEventToAdded (baseline 50/41/5.0) for 7 days to confirm this doesn't regress the pipeline that got the goal on track.
- 2026-10-24: Judged by the self-improvement routine (not this file's own run): sourcedMatters7/freshSourcedMatters7 dropped from the 2026-10-17 baseline of 50/41 to 27/25 by 2026-10-24, a 46%/39% decline that would clear the "hurt" threshold on its own. Traced the cause before concluding anything about the 2026-10-17 change: reconstructing the same rolling 7-day window day by day from js/data.js shows sourcedMatters7 was 50-55 for 2026-10-17 through 2026-10-20, then dropped to 27-32 from 2026-10-21 onward -- and js/data.js shows a one-time batch of 28 matters added on 2026-10-13 alone (every other day in October added 1-8). That spike was still inside the trailing 7-day window through 2026-10-19/20 and aged out by 2026-10-21, which fully explains the drop in the window total without any change in the digest's day-to-day output. Verdict: **no clear effect** from the 2026-10-17 change -- the apparent regression is a measurement artifact of a one-time backfill leaving the 7-day window, not evidence that spending less search effort on bare docket leads hurt sourcing. Separately, found the single biggest recurring opinion-lead skip reason (12+ of the last 10 days' skips, all "residential mortgage foreclosure appeal, individual defendant") shares one exact fingerprint every time: `matchedTerms` of precisely `["foreclos","mortgage"]` and a `caseName` with no business-entity suffix on the defendant side. Added a new section above ("Residential mortgage foreclosure opinions: skip without reading") so the digest can skip this shape from the lead's own metadata instead of reading the full opinion text each time, freeing that reading budget for opinion leads more likely to be real commercial matters. Watching sourcedMatters7/freshSourcedMatters7/medianDaysEventToAdded (baseline 27/25/3) for 7 days -- a real test here is whether this frees enough effort to push sourcedMatters7 back toward the 50+ range once the 2026-10-13 batch's distortion is fully gone from the window, not just "does it avoid a drop."
