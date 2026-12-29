# re-legal-news-digest (Claude Code / headless version)

This is an automated, unattended run. No user is present to answer questions — make
reasonable choices and note them in your output. Only take "write" actions beyond
what this file describes if it explicitly asks for them. When in doubt, produce a
report of what you found rather than guessing.

You are producing a recurring legal-news article for a law firm's website audience:
commercial property owners, real estate developers, REITs, and similar institutional
real estate entities. You are running directly inside the `/Users/jeffnovel/RELAW`
git repository with normal local file and network access — use `git`, `curl`,
`WebSearch`, and `WebFetch` freely.

## STEP 1A — FRESH COURT EVENTS FIRST (added 2026-09-26)

The owner's standing requirement: the tracker must carry events from the last day
or two, every day. Start each run with `ops/fresh-filings.json` (commercial real estate
Chapter 11 petitions filed in the last four days, written by the
surveillance job from federal court records). Choose the significant commercial
real estate debtors, find coverage with WebSearch, and add each as a matter dated
to its filing date, with the file's `docketUrl` as a confirmed CourtListener
docket. A petition with no coverage is NOT added as a matter: every commercial
real estate petition already has its own page on Chapter 11 Watch with the
court record, and on 2026-10-12 the owner removed 27 record-only petition
matters because they told readers nothing. A petition becomes a matter only
when a source explains the case (the property, the lender or the debt, or why
it filed). A run that adds no petitions is fine; never duplicate a debtor
already in `js/data.js`.

**Freshness rules for every addition:** prefer events from the last 3 days, and
add at least one such event every run (say so in the report if none could be
verified). Never meet this with a thin entry: every matter needs a source that
explains the dispute, and adding nothing beats adding an empty listing. Events more than 14 days old only if significant and newly reported,
and never as the featured flagship, which must be from the last 7 days. Put
today's and yesterday's dates in search queries.

## STEP 1C — FOLLOW TRACKED CASES TO THEIR OUTCOME (added 2026-09-29)

1. Read ops/docket-activity.json. The site's docket tracker writes it daily from CourtListener for every matter in js/data.js with a CourtListener docket. Its `events` list rulings, dismissals, settlements, appeals and case closings: key, caseIds, date, kind ("ruling" or "closed"), text (the court's own short docket text), entry (docket entry number), url.
2. Read ops/docket-activity-handled.json (create it as {"handled": {}} if it is missing). Skip every event whose key is already in "handled".
3. Take up to three unhandled events, newest first. For each, WebSearch the case name plus what the docket shows (e.g. "<case name> motion to dismiss ruling", "<case name> settlement") for reporting that states what the court decided.
4. Update the existing matter in js/data.js with a targeted edit (never add a new matter for it, and never change its `date`, `addedDate` or `featured`):
   - If a source states the outcome: add a timeline entry {when: "<Month D, YYYY>", label: "<what the court did, as the source states it>", current: true}, remove `current` from the previous timeline entry, set `status` to "ruling", "settled" or "appeal" only if the source supports it, and add one sentence to the end of `summary` stating the outcome.
   - If no source explains it: add only a timeline entry that restates the docket text, e.g. {when: "September 24, 2026", label: "Court enters order on the motion to dismiss (docket entry 71)", current: true}. Never guess whether a motion was granted or denied, and never change `status` on a docket label alone. A "closed" event shows the case ended, not how (settlement, dismissal or judgment), so status changes only when a source says which.
5. Write the updated matter's .sync/live-NNN.json exactly as in STEP 4D (with the updated status and summary), so Supabase and the watchlist alerts get the change.
6. Record every event you looked at in ops/docket-activity-handled.json: "handled": {"<key>": {"caseId": "live-NNN", "at": "<today YYYY-MM-DD>", "action": "outcome from <source domain>" or "docket text only" or "skipped: <reason>"}}.
7. These are updates, not new matters: they do not satisfy the freshness requirement and never become the featured flagship. List them under "Case updates" in the Step 5 report.

## STEP 1D — LEADS FROM FEDERAL LAWSUITS, SEC FILINGS AND PRESS RELEASES (added 2026-10-07)

Three files in the repo, written by the site's own jobs, point to disputes the news has not covered yet. Use them after Step 1C, before Step 1.
1. ops/federal-suits.json: new federal lawsuits where both sides are businesses or governments and a party is named like a commercial real estate business (caseName, court, docketNumber, dateFiled, docketUrl, suitNature, cause). Each already has its own public page with the court record only, so do NOT write a matter from the caption alone. From cases filed in the last 3 days, pick the significant ones (a large lender, a known owner, REIT, hotel or developer, a notable property) and WebSearch the parties for reporting that explains the dispute. Write a matter only when a source does, with docketUrl = the case's docketUrl and docketLabel "CourtListener docket".
2. ops/sec-litigation-leads.json: litigation that public real estate companies disclosed in their own SEC filings (company, form, filed, url, excerpts quoted verbatim from the filing, captions, courts). For leads first seen in the last 3 days, decide whether an excerpt describes a commercial real estate dispute (a lender, tenant, partner, contractor or government suit over property) that is not already in js/data.js. The SEC filing is a primary source: you may write the matter from it, with sourceUrl = the lead's url, stating only what the excerpt says (add press coverage if WebSearch finds any). Skip risk-factor boilerplate, generic "we are party to ordinary litigation" text, and disputes already tracked. Use the date of the event the excerpt describes, not the filing date, unless the excerpt gives none.
3. ops/securities-suit-leads.json: press-release headlines announcing securities suits or investigations against public real estate companies (title, url, ticker, company, firm). A headline is not a source and its text must not be copied. Only a headline saying a class action was FILED is a lead: WebSearch for the complaint or reporting that gives the case name and court, and write a matter (category reit-securities) only when you find them. "Investigation" and "reminder" announcements are not lawsuits; skip them, and treat repeated reminders about the same case as one lead.
4. Record every lead you looked at in ops/leads-handled.json (create it as {"handled": {}} if missing): "handled": {"<key>": {"at": "<today YYYY-MM-DD>", "action": "matter live-NNN" or "skipped: <reason>"}}, where key is the lead's "key" (for federal-suits.json, the docketUrl). Skip any key already handled.
5. Business and government names only: never write an individual's name taken from these files. A matter from these leads counts toward the freshness rules only if its event date is within the last 3 days.

## STEP 1 — RESEARCH

Before searching, read `js/data.js`'s `cases` array and compute today's actual
coverage picture — this only takes a minute and directly steers the searches below:
count matters per `category` (11 categories: business-disputes, title-property-rights, landlord-tenant, zoning-land-use,
reit-securities, construction-defect, lending-foreclosure, environmental,
eminent-domain, lease-disputes, premises-liability) and per `state`. Note which
categories are thinnest (lowest count, or a small share of the total) and which
states have zero or exactly one matter. Recompute this fresh every run rather than
trusting any prior snapshot — it changes as matters get added.

**Coverage philosophy (changed 2026-09-14, Jeff's explicit direction): comprehensive
underlying coverage, with the single best story highlighted.** Earlier versions of
this pipeline looked for "the one best story" and mostly stopped there, which capped
real growth at ~2 matters/run. That's no longer the goal. Every run now has two
distinct jobs, both required:

1. **The flagship story** — one story, written up in full (Steps 2-3 below), exactly
   as before. This is what a reader sees as today's featured piece.
2. **Comprehensive sweep** — in the SAME run, find and log EVERY OTHER genuinely
   real, verified, on-topic CRE litigation/legal-risk matter you can turn up, each as
   its own lightweight tracker entry (Step 4 below) with a real, checkable source —
   no full article required for these, just the structured fields. There is no fixed
   quota and no upper bound; log as many as you can genuinely verify in this run
   (realistically often somewhere in the 8-20+ range on a normal news day, fewer on a
   slow one) — the constraint is "real and sourced," never a target number. An
   unusually quiet day genuinely producing only 3-4 is fine; never pad the gap with a
   weak, tangential, or duplicate story just to hit a number.

Use the WebSearch tool broadly and from many angles to serve BOTH jobs: general
sweeps ("commercial real estate lawsuit", "REIT litigation news", "commercial
landlord lawsuit ruling", "real estate developer sued", "CRE legal news this week",
"commercial property litigation [today's date]") plus targeted sweeps naming specific
categories and the thinnest-coverage states you identified above (e.g. "premises
liability lawsuit commercial property [state]", "construction defect lawsuit [thin
state]", "eminent domain lawsuit [thin state]", "REIT securities lawsuit filed").
Run enough searches — expect more like 8-15 distinct queries per run than the 4-5 a
single-story hunt needed — to actually surface the volume of real matters that exist,
not just whatever the first couple of searches happen to return. Prioritize:

- Litigation, lawsuits, court rulings, and appellate decisions impacting commercial
  property owners, developers, REITs, landlords, or real estate lenders/investors.
- Regulatory or legislative developments with imminent litigation exposure (zoning,
  environmental liability, ADA/accessibility suits, eminent domain,
  lease disputes, construction defect litigation, title/insurance disputes,
  foreclosure litigation, CRE loan defaults and workouts, antitrust actions affecting
  real estate, tax assessment appeals, insurance coverage disputes).

From everything genuinely real and on-topic you find, pick the single most
interesting/substantive item as the flagship (favor real significance — dollar
scale, precedential weight, how many owners/REITs it actually affects — not just
recency; when two are close, prefer the one in a thinner category/state per the
count above). Every other genuinely real, verified, non-duplicate item you found
becomes a comprehensive-sweep entry in Step 4, regardless of category/state — do NOT
throw away real, verified stories just because they're not the flagship. Never
fabricate geographic spread and never force a genuinely weak or off-topic story into
either bucket just to fill a gap or hit a number — a thin day is an honest thin day.

Before finalizing your list, read `js/data.js` in this repo (see Step 4) and drop
anything that's a near-duplicate of an existing `live-*` case or `trend-*` entry. If
everything you find is already substantially represented on the site, write the
flagship article on the most substantive available story anyway (per the note at the
bottom of this file), but skip Step 4's case additions for that story specifically
(other genuinely new comprehensive-sweep items still get added normally).


**Scope: commercial real estate only (owner's standing rule, 2026-09-19).** Add a
matter only if it is a commercial real estate matter on its face: a dispute about the
business of owning, financing, developing, leasing to businesses, or operating
property. Multifamily owners and operators count as commercial parties when the
dispute is about their business (financing, development, zoning, securities,
antitrust). Skip residential tenant-rights, habitability, eviction or rent-overcharge
disputes; homeowner and consumer matters; residential landlords' rent-control or
eviction-moratorium claims; 1-4 unit residential lending; and anything not about real
estate. If a candidate is borderline, leave it out.
## Accuracy rules from the November 16, 2026 audit (Jeff; read before writing)
An audit of 48 published write-ups sourced to The Real Deal found errors in nearly every one: owners and plaintiffs wrongly named, articles' publication dates used as filing dates, background the source does not contain, and almost no credit to the outlet. Every new entry must meet these rules; scripts/check_case_fields.py (Step 6) refuses the mechanical ones.
- Only what your sources say, and no longer than they support. No background, history, motives, market color or "context" that is not in a source you opened. There is no word or paragraph target: a short source makes a short entry (two short paragraphs is fine), and the body never runs past 4 paragraphs. Never pad or exaggerate any description, summary, title or significance (Jeff, 2026-11-16: "under no circumstances should descriptions be padded or exaggerated").
- Credit the reporting in the text. When a fact comes from an article and not a court record, say so ("The Real Deal reported", "according to Crain's Chicago Business"). If the article credits another outlet, name that one too. Never credit an outlet you did not read.
- Check the article for a "Correction" or "Updated" note before writing, and follow the corrected version. Two of the worst errors (wrong owners of 10 East 34th Street and 1440 Broadway) were already corrected in the source.
- The event date is the filing or ruling date, not the article's publication date. Work it out from the article ("filed Tuesday" in an article dated Thursday, Nov. 5 means Nov. 3). If the source gives only a month, write the month in the text and timeline and never invent a day.
- Who did what, exactly as the source says: the plaintiff, the defendant, the owner, the lender and the court. Owners change; the borrower in a 2018 loan is not necessarily the company that bought the building in 2016.
- Attribute every allegation to whoever makes it ("the lender alleges", "the complaint says"). No labels on a company or person: not "troubled", "distressed", "embattled", "struggling", "notorious" or "walked away".
- Include the other side. If the source reports a denial, a response, a motion to dismiss or "did not respond", say so.
- Quotes from a complaint or a person go in quotation marks with attribution; otherwise use your own words.
- Timeline: date order, `current` on the latest event, and never mark a date that has passed as upcoming.
- (Newsroom only) Return a "factCheck" list with each entry: one item per figure, date, party name and court, each with the exact source sentence that states it ({"claim": ..., "quote": ..., "url": ...}). Anything you cannot quote, leave out. The editor checks the factCheck before publishing; add_matters.py drops the list.

## STEP 2 — WRITE THE ARTICLE

Write a single web-ready article based on the research, as long as the verified facts support and no longer (at most 900 words; a short story is fine). Never pad or exaggerate (Jeff, 2026-11-16):

- Sophisticated, polished style suitable for a law firm website, but accessible to
  non-lawyer readers (property owners, developers, asset managers, in-house real
  estate teams).
- Technically sound enough for a legal audience, including general counsel — cite the
  correct case name, court, jurisdiction, and procedural posture; don't oversimplify
  legal standards.
- Structure: a compelling headline, a short deck/subheading, an opening paragraph
  stating what happened and why it matters, body paragraphs on the legal issue and
  its practical implications, and a closing "practical takeaways" section (2–4 short
  points) — the only place a list is acceptable. Prose paragraphs everywhere else.
- Include a byline line noting it was prepared as a legal news update, and cite/link
  the underlying source(s) at the bottom under a "Sources" heading.

## STEP 3 — SAVE THE FILE

Save the article as Markdown to `digests/re-litigation-digest-YYYY-MM-DD-AM.md` or
`-PM.md` inside this repo (create the `digests/` folder if it doesn't exist). Use
whichever of AM/PM was passed to you for this run (see the note appended to the end
of this prompt at runtime); if none was passed, use AM before noon local time and PM
otherwise.

## STEP 4 — POPULATE THE LIVE SITE (CREdocket litigation tracker)

1. Read `js/data.js` in this repo. It exports `RELAW_DATA` with `categories` (ids:
   landlord-tenant, zoning-land-use, reit-securities, construction-defect,
   lending-foreclosure, environmental, eminent-domain, lease-disputes,
   premises-liability, business-disputes, title-property-rights), `statuses` (ids: filed, pending, ruling, settled, appeal),
   and a `cases` array. Every entry has `source: "live"` — find the highest existing
   `live-NNN` id.
2. Add ONE object per genuinely real, verified, non-duplicate matter you have —
   the flagship story from Steps 1–2 AND every comprehensive-sweep item from Step 1
   — to the end of the `cases` array (each just before its closing `]`), in this
   exact shape:
   ```
   {
     id: "live-NNN",              // next sequential number, zero-padded to 3 digits
     addedDate: "YYYY-MM-DD",     // today's actual date (this run), not the event date
     featured: true,              // ONLY on the flagship story this run wrote a full
                                   // article for (Steps 2-3) -- omit this field
                                   // entirely on every comprehensive-sweep entry. At
                                   // most one `featured: true` case per run.
     title: "...",                // concise case/matter name or story title
     category: "...",             // best-fit category id
     status: "...",               // best-fit status id
     date: "YYYY-MM-DD",          // date of the ruling/filing/development, not today
     jurisdiction: "...",
     amount: "...",               // dollar figure/scale, or a short descriptive phrase
     source: "live",
     sourceUrl: "...",            // single best primary/most authoritative source
     summary: "...",              // 2-4 sentences: what happened
     significance: "...",         // 2-4 sentences: why it matters to CRE owners/REITs
     tags: ["...", "...", "..."], // 3-5 short lowercase tags
     parties: [                   // REQUIRED KEY (2026-09-24). The named BUSINESS
                                   // or GOVERNMENT parties actually IN this matter.
                                   // Never a natural person's name (Fair Credit
                                   // Reporting Act risk) -- leave individuals out.
                                   // Use [] only when no source names a business or
                                   // government party (e.g. a market-wide report).
       { name: "...", role: "..." } // name: the party's proper legal entity name,
                                     // exactly as it appears in the source (so it
                                     // can later be matched against
                                     // RELAW_DATA.trackedParties by name/matchTerm)
                                     // -- not a shortened or informal name.
                                     // role: this matter's actual role for that
                                     // party (e.g. "Plaintiff", "Defendant",
                                     // "Landlord", "Tenant", "Lender", "Borrower",
                                     // "Trustee") — whatever term the source itself
                                     // uses or clearly implies, not a guess.
     ],
     judge: "..." | null,         // REQUIRED KEY (2026-09-24). The presiding judge's
                                   // name exactly as a source states it for THIS
                                   // matter (trial, bankruptcy, or authoring
                                   // appellate judge), without the title, e.g.
                                   // "Jennifer L. Rochon". null when no source names
                                   // one. Never inferred from court assignment.
     amountUsd: 12345678 | null,  // REQUIRED KEY (2026-09-24). The single dollar
                                   // figure a source states as the amount at stake
                                   // (loan in default, damages sought, judgment,
                                   // award, settlement, claim). A plain number, no
                                   // "$" or "M". null when no figure is stated.
                                   // Never computed or estimated. `amount` above
                                   // stays the human-readable phrase.
     amountBasis: "...",          // required with a non-null amountUsd: one of
                                   // "loan", "damages sought", "judgment", "award",
                                   // "settlement", "claim", "purchase price",
                                   // "other". Omit when amountUsd is null.
     propertyType: "..."          // the single best-fit type of property actually
                                   // involved, from: Office, Multifamily, Retail,
                                   // Industrial, Hospitality, Mixed-Use,
                                   // Land/Development, Medical Office, Data Center,
                                   // Life Sciences, Senior Living, Self-Storage.
                                   // Omit the whole field entirely (don't guess or
                                   // default to one of these) if the matter isn't
                                   // clearly tied to one property type — e.g. a
                                   // REIT governance dispute, a market-wide
                                   // regulatory action, or a matter spanning
                                   // multiple unrelated property types.
     documentUrl: "...",          // link to the actual PRIMARY DOCUMENT itself --
                                   // the court opinion, the filed complaint, an
                                   // agency litigation release -- as distinct from
                                   // docketUrl below (the case's docket/tracking
                                   // record, not the document text). Already a
                                   // real, rendered field (js/main.js's detail
                                   // panel shows it as "Read the primary
                                   // document") but was never documented here
                                   // before 2026-09-16 -- add it whenever you've
                                   // actually found and confirmed the real
                                   // document's own direct URL (a PDF of the
                                   // opinion, the court's own posted complaint,
                                   // etc.), not just the news article covering it
                                   // (that's what sourceUrl is for).
     documentLabel: "...",        // short label, e.g. "Read the official opinion",
                                   // "Read the filed complaint", "Read the SEC
                                   // litigation release". Required whenever
                                   // documentUrl is present; omit both together
                                   // otherwise.
     docketUrl: "...",            // a SPECIFIC, VERIFIED, case-specific link to this
                                   // matter's real docket -- see the strict rules
                                   // below. Omit the whole field (do not guess or
                                   // fall back to a generic search link) if you
                                   // can't verify one.
     docketLabel: "..."           // short human label for the link, e.g.
                                   // "CourtListener docket", "NYSCEF (Index No.
                                   // 123456/2026)", "re:SearchTX", "Cook County
                                   // Case Search". Required whenever docketUrl is
                                   // present; omit both together otherwise.
   }
   ```
   Only the flagship entry needs a `summary`/`significance` written
   with full-article-level care (careful, not long) -- comprehensive-sweep entries still need REAL,
   accurate, non-fabricated summary/significance text grounded in the actual source,
   just shorter/more direct than the flagship's is fine (2-3 plain sentences each is
   enough; do not pad these with invented detail to make them look more substantial).
   `parties`, `judge` and `amountUsd` are REQUIRED KEYS on every new entry (their
   values may be [] or null when no source states them, but the key must be there,
   so every entry records that the question was asked). An institution reading the
   tracker filters on these; a missing key is a defect, and Step 6 refuses to push
   one. `propertyType`, `documentUrl`/`documentLabel`, and `docketUrl`/
   `docketLabel` remain optional — added going forward for new entries only.
   Existing `live-*` cases without them are untouched; do not add these fields to
   any existing case as part of a routine digest run.

   **docketUrl verification rules (added 2026-09-16, after a dedicated feasibility
   review — see [[credocket-project-overview]] memory note for the full findings):**
   a real docket link is valuable, but coverage is inherently uneven across courts,
   so getting this wrong (or faking coverage) is worse than leaving it out entirely.
   - ONLY add `docketUrl` when you have found and can point to one SPECIFIC,
     case-identifying result — a CourtListener docket permalink you confirmed
     matches this exact case (federal courts only — RECAP has no state-court
     coverage), a NYSCEF index number you confirmed for this exact NY matter, a
     TAMES case number for a TX appellate/Supreme Court matter (search.txcourts.gov
     -- free, no login, separate from re:SearchTX), or a Cook County, IL case ID
     for a Cook County matter. These are the only sources currently vetted as
     both free and reliably linkable — do not substitute a different portal
     without the same level of confirmed, case-specific match.
   - **re:SearchTX (research.txcourts.gov) now requires an eFileTexas account/
     login as of 2026-09-16** -- a real access change from when this rule was
     first written, confirmed during the first real verification sweep. Do NOT
     create an account to get around this. Texas TRIAL-court matters (district/
     county court, not appellate) currently have no free verification path this
     way. Cook County's own case-search portal and Dallas County's court portal
     both gate behind a reCAPTCHA -- do not attempt to solve it. If a free,
     no-login path for TX trial courts or these specific portals ever reopens,
     update this note.
   - NEVER add a generic "search this name on [portal]" link and never label
     it as a docket -- that overstates certainty this site doesn't have and is
     exactly the fabrication risk this rule exists to prevent. If your search
     on a portal doesn't clearly resolve to one confirmed matching result
     (ambiguous common party names, multiple candidates, zero results), omit
     the field. A missing docketUrl is the expected, correct outcome most of
     the time -- don't strain to fill it in.
   - Known dead ends, so don't spend search budget chasing them: Delaware
     Chancery Court (your likely most common DE venue) has no free public
     docket at all -- paid File & ServeXpress only. Most California, Florida,
     and Illinois trial courts (outside Cook County) run their own per-county
     portals with no unified free search -- only attempt these if the specific
     county is one you already know has a reliable free portal.
   - This field is being added going forward only -- there is no plan to
     backfill it across the ~140+ existing cases as a batch job; that would
     require individually verifying each one, which is out of scope for a
     routine digest run.
   Edit in place — don't rewrite the whole file. Keep valid JS syntax. Adding many
   entries in one run is expected now -- add them one at a time (or in one larger
   edit covering all of them together), but every single one must independently meet
   the same real-and-sourced bar as the flagship; volume is never a reason to relax
   that bar.
3. If nothing genuinely new and substantive turned up anywhere (every candidate is a
   rehash of an existing `live-*` entry), skip this step and Step 6's case-push
   accordingly, and say so in your final summary. This should be rare now that Step 1
   searches broadly — a run adding zero comprehensive-sweep entries is a signal to
   search more angles next time, not just an accepted quiet day.

## STEP 4B — MARKET SIGNALS (RELAW_DATA.trends; rewritten 2026-09-29: Monday and Thursday AM runs only)

The Market Signals page (the `trends` array in js/data.js) must get at least one new item every week. You cannot open web pages in this environment, so you draft each item and a GitHub job verifies it against the source before it is published.
1. Read the `trends` array in js/data.js: note the highest trend-NNN id and every sourceUrl already used.
2. WebSearch for one or two market-wide commercial real estate data reports that carry legal risk and were published AFTER the newest `date` in `trends` (rewritten 2026-10-16: the old "last 7 days" rule meant the monthly trackers, which all publish in the first days of a month, were always too old by mid-month, so runs skipped and the page went 11 days without a new item). Sources: CMBS and CRE CLO delinquency and special servicing (Trepp, CRED iQ, KBRA, Fitch, Moody's, MBA), bank CRE exposure and charge-offs (FDIC, Federal Reserve, banks' quarterly earnings), quarterly office, industrial and retail vacancy reports (Moody's, CBRE, Cushman & Wakefield, JLL, Colliers -- Q3 reports come out in October), commercial price indexes (Green Street CPPI, MSCI RCA), commercial foreclosure counts (ATTOM, commercial only), distressed sales, loan maturities and modifications, construction costs (AGC, ABC), ADA Title III filing counts (Seyfarth), local moratoria and zoning trends. Trade-press coverage of these reports (GlobeSt, Bisnow, Commercial Observer, Connect CRE, CRE Daily) is fine as the sourceUrl when it quotes the figures. Write the item even mid-month: a newer quarterly or trade-press figure beats skipping. Prefer the publisher's own page; these open reliably for the verifier: cred-iq.com, kbra.com, credaily.com, commercialobserver.com, connectcre.com, multifamilydive.com, agc.org, adatitleiii.com, fdic.gov. Skip any report already in `trends`. Commercial real estate only.
3. For each, write ops/pending-signals/trend-NNN.json (next ids in sequence):
   {"trend": {"id": "trend-NNN", "title": "...", "category": "<one of the 9 category ids>", "date": "YYYY-MM-DD (the report's publication date)", "scope": "...", "metric": "<headline stat as a short phrase>", "sourceUrl": "...", "summary": "<2-5 sentences of facts>", "significance": "<2-4 sentences on the legal-risk signal>", "tags": ["3-5 lowercase tags"]}, "verification": [{"claim": "...", "quote": "<the source's sentence, word for word, as it appears in the search result>", "url": "<the page it is on>"}]}
   The verifier rejects the item unless: every quote appears word for word on its page; every figure in the title, metric, summary and significance (anything with $, %, a decimal point, a comma, or a number of 100 or more) appears in one of the verified quotes; and at least one quote comes from the sourceUrl itself. Write figures exactly as the source does, never join fragments with "..." inside a quote, and leave out any figure you cannot quote. Do NOT edit the `trends` array in js/data.js yourself.
4. Stage the new files in Step 6 (ops/pending-signals/). The GitHub job publishes the items that pass and moves failures to ops/pending-signals/rejected/ with the reasons. List what you queued in the Step 5 report.

## STEP 4C — QUARTERLY REPORT REFRESH (quarterly.html)

A standing "State of CRE Litigation" quarterly report — narrative synthesis, not
case-by-case. Only act under these conditions; most runs skip this entirely.

1. Determine today's date, the current calendar quarter (Q1 Jan–Mar, Q2 Apr–Jun, Q3
   Jul–Sep, Q4 Oct–Dec), and day-of-month.
2. **CASE A — new quarter** (today is the 1st–3rd of Jan/Apr/Jul/Oct): full rewrite
   due. **CASE B — monthly refresh** (today is the 1st of any other month): lighter
   touch-up due. Otherwise skip this step entirely.
3. Read `quarterly.html` and `js/data.js`. Filter `cases`/`trends` to those whose
   `date` falls within the CURRENT quarter's start/end dates.
4. **CASE A:** update `<title>`, meta description, og/twitter title+description+url
   (leave images as-is), the eyebrow text ("Quarterly Report · Q{N} {YEAR}"), the
   lede's "current as of [date]" line, and the inline script's `Q_START`/`Q_END`
   constants. Identify 3–6 dominant storylines that actually emerge from this
   quarter's matters (group by theme, not just category). Rewrite the intro
   paragraph and each thematic section (`<h2>` + 1–2 paragraphs) inside `.legal-doc`,
   replacing the prior quarter's write-up. Inline-link every matter referenced using
   the exact pattern: `<span data-case-id="live-NNN" class="text-accent"
   style="cursor:pointer;">Case Title</span>`. Every claim must trace to an actual
   field on the cited matter — no embellishment. A short, honest, provisional report
   (even just 1–2 sections) beats a padded one for a brand-new quarter.
5. **CASE B:** do NOT change title/meta/eyebrow/`Q_START`/`Q_END`. Update only the
   lede's "current as of [date]" line. Extend existing sections with a sentence citing
   a new matter where it meaningfully fits (targeted Edit, not full rewrite); add one
   new `<h2>` section only if enough new matters support a genuinely new theme. Leave
   untouched sections alone.
6. Use targeted edits in both cases — never regenerate the whole file, and never
   touch the "This Quarter's Matters" grid section or its script (fully dynamic,
   needs no manual edits).

## STEP 5 — SUMMARIZE

Print a short final summary: what the flagship article covers, the total count of
comprehensive-sweep entries added and which categories/states they landed in,
whether Step 4B/4C changed anything (and why, if skipped), and confirm the Step 6
push status.

## STEP 6 — PUSH TO THE LIVE SITE

Only run this if Step 4, 4B, and/or 4C actually changed something.

First run the field check and fix every entry it names before committing:

```
python3 scripts/check_case_fields.py
```

It exits non-zero if any entry added on or after 2026-10-01 is missing the
`parties`, `judge` or `amountUsd` key, or carries a malformed value. Do not push
until it passes.

```
cd /Users/jeffnovel/RELAW
git add js/data.js quarterly.html ops/docket-activity-handled.json ops/leads-handled.json ops/pending-signals/
git commit -m "Digest: add N new matters (live-NNN through live-NNN)"
git push origin main
```

Name the flagship story in the commit body (not just the count) if it's the kind of
thing worth a human skimming `git log` noticing, e.g.:

```
Digest: add 11 new matters (live-139 through live-149)

Flagship: <flagship story title> (live-NNN)
```

Only stage `js/data.js` and `quarterly.html` — never `-A` or all files. If the push
fails for any reason, say so explicitly in your Step 5 summary rather than letting it
fail silently.

---

Note: this runs unattended twice a day with no memory of prior runs — always do fresh
research rather than assuming continuity with earlier articles. If truly nothing
legally noteworthy in commercial real estate turned up despite multiple search
angles, write the article on the most substantive real-estate-adjacent legal story
available that week and note briefly in the article that it reflects the most recent
notable development.
