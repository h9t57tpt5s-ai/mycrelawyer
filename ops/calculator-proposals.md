# Case Value Calculator — proposed changes (NEEDS JEFF)

This file is written by the self-improvement routine per
ops/improvement-playbook.md: the valuation method itself (prompt, math,
rules in `supabase/functions/case-valuation-analyze/`) changes only with
Jeff's approval and can't be deployed from a cloud session. Everything
below is evidence and a proposal, not a change. Nothing here has been
applied to any code.

## NEEDS JEFF — decision summary (added 2026-11-19, imp-083)

Nine open decisions have piled up in the dated entries below since
2026-10-21, none yet reviewed. This section is an index, not new
evidence — every claim here already has its own full trace in the dated
entry it names. Grouped and ranked by expected effect, since they aren't
independent (fixing D first changes what a backtest run under A would
even be measuring):

**D. A priced issue with no dollar figure contributes nothing to the sum,
instead of discounting the issue it would zero out if it won (decisions
8–9, 2026-10-31 second run and 2026-11-16/17 entries).** `issue_range()`
(in `scripts/replay_backtest.py`, mirroring the live `index.ts` math)
returns `None` for any issue with a probability band but no figures, so
`replay()`/the live sum drops it entirely — whichever side it's on.
Confirmed on 5 cases across construction-defect, eminent-domain and
lending-foreclosure: 2 overshoots (`architectural-stainless-v-tm-partridge-creek-mall-2021`,
`franciscan-cvs-i69-2023` — a same-side dispositive defense that should
have discounted the claim it would zero out) and 3 undershoots
(`usbank-br-penn-realty-2025`, `cajun-contractors-v-laguerre-2021`,
`walmart-v-howell-2024` — a real, winning issue worth $244K–$5.1M that
contributed $0). A fourth undershoot (`nco-montgomery-park-2025`) was
closed 2026-11-17 as the same mechanic, not a new shape. **Decide:**
either (a) reject a figure-less issue from being listed at all, the way
`verifyFigure()` already rejects an unverifiable one, or (b) let it
through but surface it as an explicit "priced, no figure" warning
instead of a silent $0. This is the single most-evidenced, most
generalized gap found so far — one mechanical cause, confirmed on both
sides, in three of the calculator's eight categories.

**Sized (2026-12-21 entry, below): smaller and more specific than it
looked.** A free replay of the proposed discount, done honestly (not
applied case-wide — see the entry for why that overclaims), only
recovers 1 of ~28 affected v4.3 cases as currently framed, and doesn't
even recover the two cases that first motivated it. The real fix needs
an explicit defense→claim link (most affected cases have 2+ claims, so
"discount the claim" is ambiguous about which one) and may need to let a
strong-enough defense zero the floor out entirely, not just scale it.

**B. `v6IssueRange()`'s handling of `credit`-role figures has three
separate, confirmed bugs — all specific to the backtest-only v6
generation, which has never been served to a real visitor (decisions 3, 6,
7, 2026-10-25/30 entries).** (3) Competing credit-role figures are always
summed instead of range-selected — confirmed on `cle-venture-fund-v-coventry-2025`
(floors `damagesRange` to `[0, 0]` against a correct narrative). (6) A
deduction specific to one appraiser's own methodology gets netted against
*both* competing appraisers' figures — confirmed on
`tank-car-v-springfield-township-2023`. (7) An opposing recoupment claim
can get entirely mistagged as credit-role (the roles instruction is
written from the represented side's perspective), so `v6IssueRange()`
returns `null` and the claim silently vanishes — confirmed on
`westdale-northwest-v-united-states-2021`. **Decide:** these only matter
if v6 becomes a live candidate (see A) — if Jeff stays on v4.4/v4.3, group
B can simply wait.

**C. Shared figures aren't deduped across issues the way they already are
within one side (decisions 4–5, 2026-10-21 second run and 2026-10-26/29
entries).** (4) One disputed amount pled under 2–3 alternative legal
theories gets its exposure summed once per theory instead of once —
confirmed on `windsor-tower-v-speedy-maintenance-2024`; a scan of all 47
scored v4.3 cases found zero other occurrences, so it's real but hasn't
yet distorted a *scored* v4.3 result. (5) A partial-taking case can get a
redundant "value of the whole property" issue priced alongside the
correct strip-taken-plus-severance issues, double-counting the same land
— confirmed on `kks-properties-slingerlands-bypass-2020` (inflated v4.3's
published range to 3-5x the actual award; v4.5 already fixes this on that
one case by dropping the whole-property issue, not by a general rule).
**Decide:** (4) extend `dedupeRepresentedFigures()`'s existing pattern to
the opposing side; (5) instruct the model that a partial taking's damages
are strip-value-taken plus severance-to-remainder only, never a separate
whole-property figure.

**A. Process: the live model and the published numbers disagree, and v6
isn't provably better yet (decisions 1–2, 2026-10-21/22/23 entries).**
`ANALYSIS_VERSION` in the live edge function is `"v4.4"`, but
`goals.json`, `js/backtest-results-data.js` and
case-valuation-calibration.html's changelog all still show v4.3 — v4.4
has never had its own backtest run. `v6` stays backtest-only. On the one
fair, matched 44-case comparison available, v6 and v4.3 are close overall
(64.5% vs 61.3%) but v6 does *worse* on the 7 held-out cases (14.3% vs
57.1% — too small a sample to prove overfitting, but a real caution).
**Decide:** (1) give v4.4 a real paid backtest run so the published
number matches what's live, or move straight to scoring v6/v6.1 live if
one of those is preferred; (2) only settle v6 vs. v4.4 by running both on
the identical current case set. Doing this after D/B/C land means the
comparison isn't re-scoring already-known bugs.

**Correction (2026-12-04): `results-v6`'s 98 cases are a stale, pre-V61_RULES
generation — "v6" in the live code has meant v6+V61_RULES combined since
2026-10-19, and only `results-v6.1` (25 cases) reflects it.** See the
2026-12-04 entry below. Every "v6" figure cited above and in decisions B–D
(the 72.2%/64.5% headline numbers, the credit-role and dedup bug examples)
was read from `results-v6`, which current code can no longer reproduce by
sending `promptVariant: "v6"`. This resolves 2026-10-22's open question
("is v6.1 abandoned, in progress, or superseding v6?") the opposite way
from how the dataset sizes suggested: v6.1 supersedes v6, not the other
way around, and today's actual v6 candidate has only 25 saved backtest
cases, not 98 — materially thinner evidence than the tables above imply.

Full traces for every decision above are in their own dated entry below,
in the order: 2026-10-21 (second run), 2026-10-22, 2026-10-23, 2026-10-25,
2026-10-26, 2026-10-29, 2026-10-30, 2026-10-31 (second run), 2026-11-16,
2026-11-17.

## 2026-10-15 — why v4.3 misses the final-outcome range 47% of the time

**Method:** replayed and inspected the 32 held-and-training backtest cases
in `case_valuation_project/backtest/results-v4.3/` that have a scorable
final outcome, using the already-published scoring in
`js/backtest-results-data.js` (`versions["v4.3"]`, generated by
`scripts/score_backtest.py`). No new API calls, no money spent — this is
all free replay of saved runs, as the playbook requires. 15 of 32 missed
(finalHits 17/32 = 53.1%, matching `ops/metrics/goals.json`). Of the 15
misses, 11 had the predicted range entirely **above** the actual outcome
(overshoot), 3 entirely **below** (undershoot), and 1
(`architectural-stainless-v-tm-partridge-creek-mall-2021`) was a complete
loss — actual $0 — against a predicted range that never includes zero.

### Finding 1 (the dominant pattern, 6+ of the 11 overshoots): a one-sided party figure gets priced as if it were the likely award, with no issue modeling the legal theory that actually capped recovery

In each of these cases a true, well-sourced dollar figure — a loan's face
amount, a punitive-damages prayer, a demand letter's full ask, a second
rent claim — gets attached to a `favorable` (0.6–0.75) or even `conceded`
(0.95–0.99) probability band and becomes (or dominates) the predicted
ceiling, while the actual outcome shows that figure was never the real
measure of damages once a specific defense, abandoned count, setoff, or
damages theory applied:

- `donegal-v-christie-scott-2020`: a $5,000,000 punitive-damages count
  priced `favorable` (0.6–0.75) sets the predicted ceiling at $5M. The
  outcome description says the tenant "abandoned all counts but
  conversion" — the punitive count was never decided on the merits at
  all. Actual net result: **-$43,304.91** (the landlord owed the tenant
  money back). Predicted range $3,013,337–$5,000,000. Off by ~80x.
- `can-iv-packard-square-v-schubiner-2021`: the loan's face amount,
  "nearly $54 million," priced `favorable` (0.6–0.75), sets the ceiling at
  $54M, with only two liens (~$916K, ~$331K) and two small offsetting
  issues subtracted. Actual judgment: **$13,992,936.05** — the guaranty
  claim amount after the theories and credits that actually governed,
  not the loan's original principal. Predicted range
  $31,750,192–$54,000,000, ~1.6x over at the low end.
- `wheeler-reit-khoshaba-2024`: the $25M note purchase and a $7M board
  investment (both true, sourced facts about capital raised) priced
  `favorable`/`even`, producing a $19.9M–$34.8M range. Actual: a
  **$7,125,000 settlement** — in a securities case, the capital a
  defendant raised is not the damages measure (typically price decline
  or restitution), and nothing in the priced issues modeled that
  distinction.
- `1700-market-v-common-grounds-2024`: two large unpaid-rent claims
  ($2,487,630.24 and $783,504.15, covering different and possibly
  overlapping periods) both priced `conceded` (0.95–0.99) and summed,
  producing a $3.12M–$3.24M range. The outcome: the court found the
  tenant "had been evicted (not abandoned)," which under the applicable
  rent-acceleration rule caps recovery to rent **through repossession**,
  not the full claimed period — actual **$223,000**, ~14x under the
  predicted floor. The model priced the claimed total with near-certainty
  without modeling how the evicted-vs-abandoned finding caps it.

**Common thread:** a `conceded`/`favorable`/`strong` band is being
assigned to the *fact that a party asked for or is owed a certain
amount*, not to the probability that *amount survives as damages under
the applicable legal theory*. A high-confidence band on an uncontested
fact (the loan was $54M; the tenant was billed $783,504.15; the complaint
sought $5M in punitives) is being read by the current prompt/math as a
high-confidence band on the *award*, which is a different question.

**Proposed change (NEEDS JEFF):** in the calculator's system prompt
(`supabase/functions/case-valuation-analyze/index.ts`), make explicit
that a `conceded`/`strong`/`favorable` probability band must attach to
the probability the stated figure is actually *awarded as damages under
the theory that governs*, not to whether the figure itself is
undisputed/sourced. Concretely: before pricing an issue derived from a
party's own demand, loan principal, or a damages count, the model should
check the record for (a) whether that count/theory was abandoned,
dismissed, or superseded by a different theory, and (b) whether any
accrual/offset/cap rule stated in the record (eviction vs. abandonment,
a payment already credited, a statutory cap) would reduce it, and lower
the band or add an explicit offsetting issue when so. This is a prompt
change, not a math change, and needs Jeff's review before any live
deploy.

### Finding 2 (eminent domain and other dueling-valuation disputes, 2 of 3 eminent-domain misses): when the record contains two experts' competing numbers but only one side's figure gets quoted into `figures`, the model falls back to one-sided pricing instead of the existing "competing figures" basis

v4.3 already has a `competing` basis (`issue_range()` in
`valuation-math.ts`/mirrored in `scripts/replay_backtest.py`): when an
issue's figures include genuinely competing numbers, the range runs from
the low figure to the high figure instead of summing. This works well
when the model actually extracts both sides' figures into one issue —
e.g. `hrt-enterprises-v-detroit-2025` (owner's $3–5M vs. the city's
$1.5–3.19M appraisals, all five figures on one issue, actual $1,976,820
lands inside) and `state-v-skyway-holdings-2021` (both the commissioners'
$74,429 and the owner's $508,548–$1M ask on one issue, actual $508,548
hits exactly).

But in the two eminent-domain misses below, only the property owner's own
number is ever quoted as a `figure` — the condemning authority's
appraisal never appears, so the issue is priced as `itemized`/`conceded`
using only the owner's figures, and the ceiling anchors to the owner's
own ask with no downward counterweight:

- `kks-properties-slingerlands-bypass-2020`: all figures on the dominant
  issue are KKS's own appraiser's numbers ($2,224,065 / $2,223,000 /
  $92,000-per-acre / $45,000-per-acre). The outcome says the court
  "credited the State's appraiser ... $52,339 per acre" — that number
  never appears anywhere in the predicted issues. Predicted range
  $1,128,559–$3,928,945 vs. actual **$744,500**.
- `elpa-builders-v-state-ny-2021`: figures are the state's advance
  payment ($302,460, not an appraisal) and the owner's own $2,000,000
  claim; no appraisal figure for either side's "before-taking value"
  appears. Predicted range $287,337–$2,000,000 vs. actual **$283,920**
  (the low end is close only because the advance payment happens to be
  close to the true award, not because the model modeled the valuation
  dispute).

**Proposed change (NEEDS JEFF):** in just-compensation / dueling-valuation
categories (eminent-domain here, but the same dynamic likely applies to
any "what is this property worth" dispute), instruct the model to
actively search the record for *both* sides' appraisal or valuation
figures before pricing the issue, and to flag explicitly ("opposing
valuation figure not found in record") when it can only find one side's
number, rather than silently pricing the issue as if only one appraisal
exists. Whether the gap is extraction failure or genuinely absent from
the input excerpt (the backtest excerpts strip "sentences stating the
trial court's award, its findings" per `cases.json`'s `excerptNote`,
which can also remove a competing figure the court's opinion was
summarizing) would need checking against the actual source opinions,
which this routine can't re-fetch from this environment (no live web
access besides WebSearch) — a local/Jeff session re-reading
`elpa-builders-v-state-ny-2021` and `kks-properties-slingerlands-bypass-2020`'s
source opinions against the stored excerpt would settle which it is.

### Finding 3 (smaller, mechanical): summing every issue's probability-weighted floor, including immaterial ones, can flip an exact hit into a miss by a tiny margin

Two near-misses are off by a trivial amount because a small secondary
issue's weighted contribution pushes the aggregate floor just past the
actual figure, even though the dominant issue alone would have hit
exactly:

- `lcra-st-louis-v-osher-2020`: the dominant issue already correctly
  spans both appraisals ($573,000–$4,930,000, `competing` basis) and
  actual is exactly the low figure, $573,000. But a second issue — a
  disputed $65,000 AT&T setoff, priced `even` (0.45–0.55) — adds
  0.45×$65,000 = $29,250 to the summed floor, moving it from $573,000 to
  $573,600 and excluding the actual-exact-match value by $600.
- `holcomb-dunbar-v-mad-hatter-2022`: predicted ceiling $130,000 vs.
  actual $133,900 ("the full amount claimed in the motion" — twenty
  months' rent plus late fees); the late fees were apparently never
  priced as their own figure, so the ceiling undershoots by $3,900 (3%).

**Proposed change (NEEDS JEFF):** not a change to the "no holistic
number" sum-of-issues rule itself (Jeff's instruction that the top line
must be the mechanical sum stands) — but consider whether a dominant
issue whose own figures already bracket the full claimed amount should
suppress double-counting from clearly subsidiary/ancillary issues (small
setoffs, late fees, costs) when those are a sub-component already
implicit in the dominant figure, versus a genuinely separate exposure.
This needs a math/prompt-design decision, not something to guess at from
two cases.

### Finding 4 (undershoots, 2 of 3): multi-claim or multi-count cases where not every winning theory gets its own priced issue

- `huntington-bank-v-limited-investment-group-2022`: outcome is judgment
  "in all four actions" (four consolidated note/guaranty cases); the
  predicted issues appear to price roughly one note's worth. Predicted
  ceiling $671,351.84 vs. actual **$1,374,413.88** (~2x under).
- `stark-v-mccarthy-corp-2021`: the court dismissed the opposing claim
  entirely and awarded Stark on his own counterclaim ($202,090.81
  completion cost less a credit); the predicted range is anchored mostly
  to the opposing (losing) claim's probability-weighted exposure, landing
  mostly negative ($-40,648 to $7,597) against an actual clean win of
  **$85,861.29** for the represented side.

**Proposed change (NEEDS JEFF):** when a record states a judgment "in all
N actions" or similar language signaling multiple consolidated claims,
instruct the model explicitly to enumerate and price each one rather than
the single largest; and when one side's claim is dismissed outright,
check that a comparably-weighted issue exists for the side that actually
won on its own theory, not just a negative-exposure issue for the side
that lost.

## 2026-10-17 — critical analysis for Jeff: liability is calibrated, damages are not

Free analysis of the 33 v4.3 cases with a final outcome (no API spend).
Issue-level outcomes were coded from each opinion into
`case_valuation_project/backtest/issue-coding-v4.3.json` (218 predicted
issues, 22 missing ones).

**Case level.** The model put the right side ahead in 27/33 (82%). Range
hits 17/33; even the widest honest envelope (opposing claims' full value to
the represented side's full ceiling) holds only 22/33, so 11 outcomes sit
outside every figure the model priced. Best guess: median ratio to actual
1.00 (centered) but only 7/33 within 25%. Where the winner was right, the
if-win ceiling ran a median 1.8x the award.

**Issue level (liability won or partial / won in full):** conceded 93% / 67%
(band 95-99%); strong 95% / 90% (80-90%); favorable 75% / 67% (60-75%);
even 39% / 23% (45-55%); unfavorable 33% / 17% (25-40%); weak 13% / 13%
(5-20%). The bands are calibrated on LIABILITY. Losses come from (1) partial
recoveries on claims won (conceded issues won in full only 67%), (2) the
opposing side's claims rated too high (opposing 'even' won 21%, 'favorable'
40%), (3) 22 issues never listed (Williams Alaska had none priced; Jack and
CVS turned on jury damages absent from the input).

**Recalibrating the bands alone barely helps:** replaying v4.3 with bands set
to the observed rates (opposing claims separately) moved final range hits
19/32 -> 20/32 and best guess within 25% 7/30 -> 9/30 (replay excludes fees,
hence 19 vs the published 17). Not adopted: too little gain to justify fitting
33 cases. The levers are the damages measure and issue completeness (v4.5
instructions, then a rule-based damages engine in code: interest to judgment,
collateral/fair-value credits, rent through repossession, guaranty caps,
partial-taking measure), scenario outputs scored for calibration, and asking
for missing deciding inputs instead of pricing without them.

**On a 95% target:** 95% of verdicts inside a narrow range is not a realistic
standard (tried and appealed cases are selected for being hard to predict;
verdicts vary on the same facts). 95% is attainable for a calibrated 95%
interval, for damages once liability is fixed, and is the right aim for
settlement acceptance measured against real settlements rather than
verdicts.

## 2026-10-17 — v4.5 candidate, first run (47 cases, $9.59)

Same cases as v4.3, run through the deployed function with promptVariant
v4.5 (results in case_valuation_project/backtest/results-v4.5/; 44 analyzed,
2 refused for a wrong-side classification, 1 unclassified). On the 37 cases
with a final outcome scored both ways: published range holds the final
outcome 17 -> 23 (46% -> 62%); right side ahead 27 -> 30; no estimate 6 -> 4;
best guess within 25% 7 -> 8; held-out cases 2/8 -> 4/8. Newly right:
1700 Market (eviction cut-off), KKS (State appraisal, partial-taking
measure), Williams Alaska, Elpa, LCRA v. Osher, Holcomb Dunbar. Newly wrong:
Brandon v. Wells Fargo, Can IV Packard Square. Not yet live: per the
two-run rule, a repeat run (planned locally via scripts/run_local_calculator.sh
once ANTHROPIC_API_KEY is on the Mac) must report run-to-run spread first,
and fresh cases (offer-of-judgment and condemnation sourcing) are the real
out-of-sample test. Live stays on v4.4.

## 2026-10-21 (second run) — correction to Finding 2: KKS's opposing appraisal figure was not missing from the model's input or output

Re-read `case_valuation_project/backtest/cases.json`'s actual `input.documentText`
for `kks-properties-slingerlands-bypass-2020` and the already-run
`case_valuation_project/backtest/results-v4.3/kks-properties-slingerlands-bypass-2020.json`
(no new API spend) to check Finding 2's claim that "the condemning
authority's appraisal never appears" for this case. It does appear, and
the model did price it:

- The input `documentText` itself states Thurston (the State's
  appraiser)'s testimony verbatim: "Thurston... calculated the
  property's preappropriation value to be $45,000 per acre, for a total
  preappropriation valuation of approximately $1,430,000."
- v4.3's actual prediction for this case includes that figure on two
  separate issues, each explicitly labeled and basis `competing`: the
  dominant "Pre-appropriation value of the whole property" issue lists
  `"Thurston/State total pre-appropriation value": 1430000` alongside
  KKS's own $2,224,065/$2,223,000 figures, and the "Direct damages for
  the 9.5-acre strip" issue lists `"State's flat rate applied to the
  taken strip": 427500` (= $45,000 x 9.5) alongside KKS's $874,000
  (= $92,000 x 9.5).

Finding 2 mislabeled the $45,000-per-acre figure as one of "KKS's own
appraiser's numbers" — it is Thurston/the State's own testified rate, and
the model already used it as the competing low end. The real gap for
this case is different: the Court of Claims' own adopted figure
($52,339/acre, per the outcome) is neither party's raw appraiser number —
it reflects the court's own adjustments and its own finding on the
western parcel's post-taking highest-and-best use — and that reasoning
is deliberately excluded from the input by the excerpt's own design
(`source.excerptNote`: "Removed: ... the Court of Claims' findings (its
own per-acre value and treatment of each appraisal)"). No instruction to
"search the record harder for both sides' figures" would close this gap,
because the missing number is the court's independent assessment, not
a party submission either side's counsel put in the record. This lines
up with the 2026-10-17 critical-analysis finding that most of v4.3's
damages misses are a liability/damages-measure calibration problem, not
a figure-extraction problem — add KKS to that bucket, not to a
"figure never appears" bucket.

`elpa-builders-v-state-ny-2021`'s half of Finding 2 is unaffected by this
correction: its own `source.excerptNote` already confirms "the decision
describes neither side's appraisal figures" for that case, a genuine
record gap distinct from KKS's.

Also worth noting for whoever reviews Finding 2 next: the already-run
v4.5 candidate (`results-v4.5/`, see the 2026-10-17 note below) lists
KKS as "newly right ... (State appraisal, partial-taking measure)" --
since v4.3 already had the State appraisal figure, whatever v4.5 changed
to fix KKS was more likely the partial-taking damages measure (how the
strip-taken + severance issues combine) than figure availability. Not
confirmed from this environment (would need v4.5's actual KKS result
file compared issue-by-issue); flagging so a future pass doesn't
re-credit the wrong fix.

**Proposed change to Finding 2's recommendation (NEEDS JEFF):** drop the
"search harder for the opposing figure" framing for cases like KKS where
the figure is already present and used; Finding 2's remaining real case
(Elpa) is a genuine record gap and the original proposed language (flag
"opposing valuation figure not found in record" when only one side's
number exists) still applies there, but should not be generalized from
KKS as if it were a second example of the same pattern.

## 2026-10-22 — what version is actually live, and a first free look at v6

**Confirmed from code, not inference** (`supabase/functions/case-valuation-analyze/index.ts`):
the deployed `ANALYSIS_VERSION` constant (line 106) is `"v4.4"`, not `"v4.3"`.
`v6` exists in the same file (imported from `valuation-v6.ts`) but is only
used `if (isBacktest && requestBody.promptVariant === "v6")` (line 2087) — it
is a backtest-only candidate, never served to a real user, exactly like v4.5
was before it. So: **the live site has been running v4.4 since it shipped
(2026-09-26), but every public number is still v4.3's**: `ops/metrics/goals.json`
`calculator.version` reads `"v4.3"`, `js/backtest-results-data.js`'s
`versions` object stops at `v4.3`, and `case-valuation-calibration.html`'s
changelog's newest entry is v4.3. This matches `case_valuation_project/backtest/README.md`'s
own "Version 4.4" section, written 2026-09-26: v4.4 was validated only by
*replaying* the saved v4.3 runs under the new math (no new API calls) —
"published scores stay tied to real runs; version 4.4's live results will be
recorded on its next paid run." That paid run has evidently never happened:
there is no `results-v4.4/` directory in `case_valuation_project/backtest/`,
only `results`, `results-formula`, `results-v2`, `results-v3`, `results-v3b`,
`results-v4`, `results-v4.3`, `results-v4.5`, `results-v4b`, `results-v6`,
`results-v6.1`. **So the number on every public page (53.1%, 39 cases) is a
different, older version than what a real visitor's analysis actually runs
today, and v4.4's own real accuracy has never been measured.**

**v6 — a free (no API spend) first look.** `case_valuation_project/backtest/results-v6/`
already has 98 saved result files (`cases.json` now has 98 cases total, 17
held out — grown from the 71-case "Version 5" set this file's 2026-10-15
entry worked from) and `results-v6.1/` has 25. `scripts/replay_backtest.py`
already mirrors v6's math (`v6_issue_range()`, `paired_losses()`,
`drop_large_totals()` — all present before this run, so a local/Jeff session
has clearly been actively building this out). Running it (no API calls, just
arithmetic on the saved files) gives:

| | all (trial / final) | training | held out | best guess ≤25% | median error |
|---|---|---|---|---|---|
| `results-v4.3` dir, current v4.4-equivalent math | 23/38 · 19/32 | 19/31 · 15/25 | 4/7 · 4/7 | 7/30 | −1% |
| `results-v6` | 56/81 · 52/72 | 46/61 · 41/52 | 10/20 · 11/20 | 20/69 | −13% |
| `results-v6.1` | 15/23 · 14/23 | 12/16 · 11/16 | 3/7 · 3/7 | 4/23 | +12% |

(First row reproduces the README's own documented v4.4-replay figure exactly
— "17 to 19 of 32 final outcomes" — confirming the replay script's math is
current and this comparison method is sound.)

v6's "all" final-outcome hit rate, 72.2% (52/72), looks like a big jump
toward the 75% target against v4.3/v4.4's 59.4% (19/32) — but **this is not
a clean comparison and shouldn't be read as "v6 already hits the target."**
`results-v6` was run against nearly the full current 98-case suite; the
`results-v4.3` directory only has 47 files, an older, smaller snapshot
(likely predating the cases added after the "Version 5" expansion this
file's own 2026-10-15 entry describes). The held-out numbers — the fairer
like-for-like figure, since holdout status is fixed in `cases.json` before
any run — tell a different story: v6 (11/20, 55.0%) is not clearly better
than v4.3/v4.4-math (4/7, 57.1%), and v6.1 (3/7, 42.9%) looks worse, though
every one of these n's is small enough that this could just be noise. v6.1
also has the *worst* best-guess accuracy of the three (4/23 within 25%,
median error +12% overall but +69% on its own training cases) despite being
the newest.

**NEEDS JEFF — two separate decisions, not one:**
1. The live/v4.4 vs. published/v4.3 gap should be closed regardless of what
   happens with v6 or v6.1: either give v4.4 its own real paid backtest run
   (so the public 53.1% figure, the sample cards, and the methodology pages
   describe what a visitor's analysis actually runs today) or, if v6/v6.1
   is close to ready, run that version instead and skip straight to scoring
   it live.
2. Whether v6 (or v6.1) is actually an improvement over v4.4 can't be
   answered for free — it needs v4.4 and the candidate run on the identical
   current 98-case set, which costs API money this routine can't spend.
   The free evidence above is encouraging for v6's non-held-out numbers but
   inconclusive on held-out, and v6.1 doesn't look like a clear improvement
   over v6 in this same free replay. This routine can't tell from here
   whether v6.1 is an abandoned branch, a work-in-progress, or already
   superseded — only a session that was there for that work (a local/Jeff
   session) would know.

Nothing in code or on any public page has been changed by this entry — this
is only a free replay of already-saved files, the same kind of evidence
2026-10-15/17/21's entries above are.

## 2026-10-23 — fixed a scoring bug in replay_backtest.py, then the matched-case-set comparison G15 needed

**The bug.** `scripts/replay_backtest.py`'s `replay()` computes each issue's
range in its main loop with `issue_range(i, as_of if as_of else None)` — the
correct, v6-aware call that routes role-tagged figures (`credit`, `cap`,
`before_value`, `after_value` — v6's figure-role scheme) through
`v6_issue_range()`. But three lines right after that loop — `rep_priced`,
`opp_priced`, `unpriced_claim`, which decide whether the case should return
"no estimate" instead of a number — called `issue_range(i)` with no `as_of`
argument at all, defaulting to `None`. For a v4.3 result (no `role` keys
anywhere — confirmed: `grep -l '"role"' results-v4.3/*.json` matches 0 of 47
files) this never mattered. But for a v6/v6.1 result, the same issue is
scored two different ways in the same function: the main loop correctly
says "unpriced" (no plain `amount`-role figure, nothing to base a range on),
while the unguarded check re-derives a number from the raw figures under
the old v4 rules, which don't know what a `credit`-only or `cap`-only figure
means and mis-treats it as a damages amount.

Caught it concretely on `can-iv-packard-square-v-schubiner-2021` (results-v6):
the live model's own saved prediction already says `"damagesRange": null`
and gives a `whatIsNeededForEstimate` message, because the represented
side's only two claims have no priced `amount` figure (one has no figures
at all; the other has only a `credit`-role $75M figure, which is the
foreclosure sale's credit bid, not a damages ask). That is exactly the
"represented side's claim is unpriced while the opposing side's is" case
the `unpriced_claim` short-circuit exists to catch and exclude. Pre-fix,
replay() didn't catch it — it scored this case as a hard numeric miss
(predicted range collapsing to roughly $0, actual $13,992,936.05).
`cle-venture-fund-v-coventry-2025` (results-v6) looks similar at a glance
(replay also gives [0, 0]) but is different: the live model's own
`damagesRange` is itself `[0, 0]`, not `null` — that's the model's real
answer, not a replay artifact, and is left as a separate open question
(flagged below, not chased further this run).

**Fix** (3 lines, `scripts/replay_backtest.py`): pass the same `as_of`
value to all three checks that the main loop already uses. Verified no
regression: `python3 scripts/replay_backtest.py results-v4.3` alone still
prints exactly "final hits 19/32" — the README's documented v4.4-replay
figure, unchanged, as expected since v4.3 has zero role-tagged figures to
be affected. `results-v6` alone: held-out final hits move from 11/20 to
11/19 (one false "miss" correctly dropped to "no estimate," not swapped to
a hit) — a small, explainable, correct-direction change, not a reshuffle.

**Then, the matched-case-set comparison 2026-10-22's entry flagged as
missing.** All 47 `results-v4.3` case IDs are a subset of `results-v6`'s 98
(confirmed: `v43.keys() - v6.keys()` is empty) — so, post-fix, re-ran both
directories restricted to the identical 44 scorable matched cases (same
cases, same denominators, both sides):

| matched set (n=44, same cases both rows) | final hits (all) | held-out final | non-held final | best guess ≤25% | median error |
|---|---|---|---|---|---|
| v4.3 math | 19/31 (61.3%) | 4/7 (57.1%) | 15/24 (62.5%) | 7/30 | −1% |
| v6 | 20/31 (64.5%) | 1/7 (14.3%) | 19/24 (79.2%) | 8/30 | −15% |

(v4.3 vs v6.1 on their smaller 11-case overlap: final 5/10 both, but best
guess ≤25% improves 0/10 → 3/10 under v6.1 — too small an n to read much
into either way.)

**This changes the read from 2026-10-22's entry materially.** The earlier
72.2%-vs-59.4% "all" comparison was comparing v6's full 98-case set against
v4.3's smaller, older 47-case snapshot — different cases, not a fair test.
On the exact same 44 cases, v6's overall final-hit rate is barely better
than v4.3's (64.5% vs 61.3%, a 1-case difference) — nowhere near the 72.2%
headline. And the gain is not evenly spread: v6 does much better on the
24 non-held-out (training) cases (62.5% → 79.2%) but *worse* on the 7
held-out ones (57.1% → 14.3%, 4/7 → 1/7) — the shape of a model tuned to
its own training cases, not a generalizing accuracy improvement. n=7 is
small enough that one or two cases swing this a lot (see the per-case
detail below), so this is a real yellow flag, not proof v6 is worse — but
it is the opposite of what the unmatched comparison suggested.

Per-case detail on the 7 matched held-out cases (v4.3 → v6, final-outcome
hit/miss): `donegal-v-christie-scott-2020` hit→hit (both correct);
`1215-superior-v-berger-2025`, `jack-v-eldorado-casino-2019`,
`stark-v-mccarthy-corp-2021` miss→miss (both wrong, no change);
`can-iv-packard-square-v-schubiner-2021` hit→excluded (post-fix, this is
the bug case above — v4.3 "hit" here is itself a wide, low-confidence range
that happens to straddle the actual figure, not a real win); `cle-venture-fund-v-coventry-2025`
hit→miss (v6's own live-reported range is `[0, 0]`, a real miss, not a
scoring artifact — worth a closer look, flagged below);
`windsor-tower-v-speedy-maintenance-2024` hit→miss (v4.3 range
[14,370–48,260] contained the actual $48,260; v6's range
[−18,138–28,560] does not).

**NEEDS JEFF, in addition to the two 2026-10-22 decisions (which still
stand):** before treating v6's apparent "all-cases" gain as real, get (or
run) v6 on v4.3's full original case set (or v4.3 on v6's full 98), or at
minimum look at why `cle-venture-fund-v-coventry-2025` and
`windsor-tower-v-speedy-maintenance-2024` moved from correct to wrong under
v6 specifically — on this small a held-out sample, understanding those two
flips matters more than the aggregate percentage.

Also flagged, not investigated further this run (outside what a free
replay can settle): `cle-venture-fund-v-coventry-2025`'s v6 prediction
itself returns `damagesRange: [0, 0]` against an actual $1,735,579.45 —
worth checking against that case's actual input/issues (same kind of
re-read 2026-10-21's Finding-2 correction did) before assuming it's a
genuine "zero recovery" call rather than another figure-role edge case
like the bug above, just one `issue_range`/`v6_issue_range` doesn't null
out.

## 2026-10-25 — found the actual cause of `cle-venture-fund-v-coventry-2025`'s v6 `[0, 0]`: competing `credit` figures get summed, not range-selected

2026-10-23's entry flagged this case's v6 result as "worth checking... before
assuming it's a genuine 'zero recovery' call." It isn't one — it's a
reproducible bug in `v6IssueRange()` (`supabase/functions/case-valuation-analyze/valuation-v6.ts`,
lines 86–122), confirmed by hand-tracing the live saved prediction
(`case_valuation_project/backtest/results-v6/cle-venture-fund-v-coventry-2025.json`)
against the function's own code — no new API spend.

**The case.** We represent the lender, owed a deficiency after a deed-in-lieu
of foreclosure; liability is already decided on summary judgment, and the
only open question at trial was the property's retrospective value (credited
against the debt). Two competing appraisals of that one credit exist: the
lender's own expert at $1,310,000 and the borrowers' expert at $2,030,000.
The court adopted $1,310,000 and entered judgment for the lender for
$1,735,579.45 (affirmed on appeal) — a real, substantial win for our side.
v6's own written `likelyOutcome` gets this right ("Expect a deficiency
judgment in favor of the lender in the range of roughly $1.96M–$2.45M...").
Its mechanical `damagesRange` is `[0, 0]`, directly contradicting its own
narrative.

**Why.** The one issue the model wrote has 4 figures: two tagged
`role: "amount"` ($2,446,775.94, the pled deficiency; and $1,548,000, the
2021 resale proceeds the model itself says were wrongly used as the credit
basis) and two tagged `role: "credit"` ($1,310,000 and $2,030,000, the two
experts' competing retrospective valuations), with `basis: "competing"`.
Tracing `v6IssueRange()` line by line:
- Line 90: `amounts` = the two `amount` figures, `credits` = the two
  `credit` figures.
- Line 93: `base = issueRange(amounts, "competing", "represented")`. Per
  `valuation-math.ts` line 125–127, `"competing"` with ≥2 figures returns
  `[min, max]` of the raw values — so `base = [1548000, 2446775.94]`,
  treating the pled-damages figure and the (model's own words)
  *wrongly-used* resale-proceeds figure as if they were two competing
  opinions of the same thing, which they are not.
- No `before_value`/`after_value` figures exist, so line 105 takes
  `lo, hi = base = [1548000, 2446775.94]`.
- Line 112: `credit = credits.reduce((a, f) => a + f.value, 0)` — **sums**
  the two competing appraisals: `1310000 + 2030000 = 3340000`. This is the
  actual bug: `v6IssueRange` has no competing-vs-additive distinction for
  `credit`-role figures the way `issueRange()` already gives `amount`-role
  figures (line 125 of `valuation-math.ts`) — two figures that are
  *alternative estimates of the same single credit* get treated as if they
  were two separate credits that both apply.
- Lines 113–114: `lo = max(0, 1548000 − 3340000) = 0`; `hi = max(0,
  2446775.94 − 3340000) = 0`. That is exactly the saved `[0, 0]`.

Both halves of the bug point the same way (summing competing `amount`
figures that shouldn't be summed; summing competing `credit` figures that
shouldn't be summed), and either one alone would already have driven the
range toward zero.

**Not fixed here** — `valuation-v6.ts` is Jeff-gated (CLAUDE.md: the
valuation method changes only with Jeff's approval). For the record, the
shape of a fix (not applied, for Jeff's call only): give `credit`-role
figures the same competing/additive branch `issueRange()` already has for
`amount`-role figures — when `basis === "competing"` and `credits.length
>= 2`, take a representative single value (e.g. the range or midpoint
between the competing credit figures) rather than `credits.reduce(sum)`;
and/or keep the resale-proceeds figure the model itself flagged as
methodologically wrong out of the `amount` bucket entirely (it is not a
competing opinion of the damages ask, it's a rejected alternative
calculation basis).

**Secondary, less certain finding on the same held-out case** that flipped
under v6, `windsor-tower-v-speedy-maintenance-2024`: v4.3 modeled Speedy's
entire $66,000 unpaid-balance dispute as one opposing issue (`[-66000,
-66000]`, basis `competing`); v6 split the identical $66,000 into three
separate opposing issues — breach of contract, unjust enrichment, and
mechanics-lien foreclosure — each independently ranged `[-66000, 0]`. These
are three legal theories for recovering the *same* $66,000, not three
separate exposures, and pricing each on its own likely overstates the
lender's... here, Speedy's (the opposing side's) probability-weighted
exposure applied against Windsor by roughly 3x what a single disputed
amount should contribute — the same double-counting shape the v6.1 code
comment already names for duplicate *figures* within one issue (`"adding
them counted the owner's $3.3M twice in MHTC's Potted Steer taking"`), just
for duplicate *theories* on one figure instead. This tracks with v6's
bestGuessValue on this case (10,515) undershooting the actual award
(48,260) more than v4.3's did (22,939.50). Not traced to a specific code
line the way the cle-venture-fund bug was — flagged for a closer look
before weighing it as more than a hunch.

**NEEDS JEFF, added to G15's open decisions:** this is now a concrete,
code-level reason (not just an aggregate-accuracy worry) to fix
`v6IssueRange`'s handling of competing `credit`-role figures before v6 is
considered for a real backtest run or live use — the bug would reproduce on
any future case with a disputed credit priced from two competing
appraisals, a common shape in lending-foreclosure and eminent-domain
matters, both squarely within CREdocket's calculator categories.

## 2026-10-26 — confirmed the other flagged v6 flip: `windsor-tower-v-speedy-maintenance-2024`'s opposing claims are triple-counted, not just "likely overstating ~3x"

2026-10-25's entry flagged this case as a hunch ("not traced to a specific
fix") beside the confirmed `cle-venture-fund` credit-summing bug. Traced it
the same way (hand-tracing the saved `results-v6/windsor-tower-v-speedy-
maintenance-2024.json` prediction against the live code, no API spend) and
it is a second, distinct, confirmed bug — this time in how the mechanical
range sums *opposing* issues, not in `v6IssueRange` itself.

The record: Speedy filed one $66,000 mechanics lien, pled as three
alternative legal theories for the identical money — breach of contract,
unjust enrichment, and lien foreclosure. The model (correctly, as far as
legal theory goes) returned three separate `opposing` issues, each with
`basis: "competing"`, a single disputed `$66,000` figure, and the same
`probabilityRange: [0.05, 0.2]`. Each issue's own `v6IssueRange` is
therefore `[-66000, 0]` (one disputed figure under `issueRange()`'s
itemized fallback: undisputed sum 0, full sum 66000, negated for
`opposing` — correct in isolation).

The bug is in `index.ts`'s per-issue mechanical loop (lines ~2776-2793),
which sums every issue's own expected-value contribution independently:
for an opposing issue, `evLow = pHi * dLo`. Here that is `0.2 * -66000 =
-13200`, and the loop adds this **three times** (once per theory) to
`mechanicalDamagesRange[0]`: `3 x -13200 = -39600`. Combined with the
represented side's two issues (`0.8*24600 + 0.45*3960 = 21462`), the
published low end is `21462 - 39600 = -18138` — exactly matching the saved
prediction's `damagesRange: [-18138, 28560]`. The correct exposure, if the
three theories are recognized as alternative paths to the *same* $66,000
(the most Speedy can ever collect, under any theory, is $66,000 once), is
one `-13200` contribution, not three — a low end of roughly `21462 -
13200 = 8262`, not `-18138`: a swing of $26,400 on a case whose actual
award was $48,260, more than half the case's own damages range width.

Root cause confirmed in code, not guessed: `dedupeRepresentedFigures()`
(`valuation-math.ts` line 85: `if (iss.claimant === "opposing") return;`)
explicitly skips the opposing side. `dedupeV6` (index.ts line 2717) calls
it after filtering to `amount`-role figures, but the skip is unconditional
either way — there is no dedup path at all for the same disputed dollar
figure appearing in multiple *opposing* issues under alternative legal
theories, only for the represented side's own overlapping figures. This is
a different bug from 2026-10-25's `credit`-summing one (which was inside a
single issue's own range calculation); this one is cross-issue, in the
case-level aggregation step that both v4.3/v4.4 (`issueRange`-only) and v6
(`v6IssueRange`) share.

**Is this v6-only?** No — re-reading the same loop (lines 2776-2793) shows
it runs identically for v4.3/v4.4 and v6; only `v6IssueRange` vs.
`issueRange` differs per issue. The same triple-counting would happen
under v4.3/v4.4 if a case ever modeled alternative opposing theories on one
disputed figure as separate issues. It has not shown up in the v4.3 miss
analysis (2026-10-15/21) because none of the 32 scored v4.3 cases happened
to have this shape; this is the first time it has been caught, on a case
that only exists in the `results-v6`/`results-v6.1`/`results-formula`
directories (v6 and later runs).

**NEEDS JEFF, added to G15's open decisions (a fourth, now concrete item):**
fix the case-level aggregation (or add a dedup pass) so that multiple
`opposing` issues pursuing the *same* disputed dollar figure under
alternative legal theories contribute that figure's exposure once, not
once per theory — e.g. by merging them into one issue (probability of
*any* theory succeeding, capped at the shared figure) before the
mechanical loop runs, the same way `dedupeRepresentedFigures` already
merges overlapping represented-side figures, just on the opposing side.
This reproduces on any future case where one party pleads several
alternative theories for one disputed amount — common in contract/lien
disputes (breach + unjust enrichment + lien foreclosure, as here) and
likely in lending-foreclosure matters generally. Not applied — this is
code in `supabase/functions/case-valuation-analyze/`, Jeff-gated and not
cloud-deployable regardless.

## 2026-10-29 — resolved the open question from 2026-10-21: what v4.5 actually fixed on `kks-properties-slingerlands-bypass-2020`, and why v4.3's range was 5x too high

The 2026-10-21 entry flagged, but did not confirm, that v4.5's fix to this
case was "more likely the partial-taking damages measure... than figure
availability," and said this would need v4.5's actual KKS result file
compared issue-by-issue against v4.3's — which exists on disk already
(`results-v4.5/kks-properties-slingerlands-bypass-2020.json`, run
2026-10-17) and had never been opened. Did that comparison now (no API
spend, both files already saved).

**Confirmed, and more specific than the 2026-10-21 hunch.** v4.3's issues
list for this case prices the taken 9.5-acre strip correctly (`$427,500–
$874,000`, `competing` basis, matching both appraisers' rates) but *also*
prices a separate, redundant "Pre-appropriation value of the whole
31.77-acre property" issue at `even` strength with its own competing
range (`$1,430,000–$2,224,065`), plus a third "Consequential/severance
damage to the 18.464-acre western parcel" issue at `even` strength
(`$175,408–$830,880`). This is a partial taking: KKS keeps the western
parcel and is owed (a) the value of the 9.5 acres actually taken, plus
(b) severance damages to the remainder if the taking impairs it — not
(a) the value of the *entire* original 31.77-acre property as if all of
it were taken. Pricing both "whole-property value" and "strip taken +
severance" as separate issues double-counts the same land: the model's
own mechanical sum (`v4.3`'s documented "high end = sum of each issue's
own `supportedCeiling`" rule) adds `$2,224,065` (whole property) to
`$874,000` (strip) to `$830,880` (severance) on top of the correctly-
priced issues, producing the published `[1,128,558, 3,928,945]` range —
more than 5x the actual $744,500 award on the high end.

v4.5 dropped the whole-property issue entirely (not merely re-weighted
it) and priced only the direct-taking strip (`competing`, `$406,125–
$874,000`, `bestGuessValue` 847,780); the severance issue is kept but
given no `damagesRange` at all (`unfavorable` strength, `null` range) on
the correct ground stated in its own `likelyOutcome`: "no after-taking
value or severance figure appears in the materials provided to quantify
that component." That is a sharper, more defensible position than v4.3's
guess at a severance range from numbers the record doesn't support, and
it is why v4.5 is "newly right" on this case per the 2026-10-17 entry —
confirmed now as a real modeling fix, not the figure-availability fix
that entry had speculated about and this entry rules out (v4.3 already
had the State's appraisal figure, used correctly, as the 2026-10-21 entry
already established).

**NEEDS JEFF, adds a fifth concrete item to G15/G3's open findings:** in a
partial-taking eminent-domain case, the model should never price a
separate "value of the whole original property" issue alongside a
direct-taking-of-the-portion-actually-taken issue — the two measure the
same land under incompatible theories (total taking vs. partial taking)
and summing both inflates the range by the overlap. The fix belongs in
the prompt/instructions (tell the model partial-taking damages are
strip-value-taken + severance-to-remainder only, never whole-property
value, when the taking is partial) rather than in the mechanical
aggregation code, since this is a legal-theory-selection error, not an
arithmetic one. Checked the other 7 scored eminent-domain backtest cases
(`elpa-builders`, `hrt-enterprises`, `j-nazzaro-partnership`, `lcra-st-
louis`, `odot-v-trade-winds`, `piedmont-gas`, `state-v-skyway`) for the
same shape (a priced "whole property value" issue coexisting with a
priced "strip taken" or "severance" issue in a partial-taking case): none
of the other seven has this specific redundant-issue pattern, so this is
not (yet) a systemic bug across every eminent-domain case the way the
opposing-figure-dedup bug (G15 decision 4) could be — it is confirmed on
this one case, and worth the prompt instruction above as a preventive
fix for the next partial-taking case shaped this way, not evidence of
a broader existing distortion. Not applied — this is the calculator's
prompt, Jeff-gated and not cloud-deployable regardless.

## 2026-10-30 — the credit-role bug is not a one-off: a systematic scan of all 123 saved v6/v6.1 results finds 3 more cases, plus a second, distinct credit-role bug that silently drops a claim

2026-10-25's `cle-venture-fund-v-coventry-2025` finding (competing `credit`
figures summed instead of range-selected) and 2026-10-26's
`windsor-tower-v-speedy-maintenance-2024` finding (one disputed figure pled
under several opposing theories, summed once per theory) were each confirmed
on a single flagged case. Neither had been checked against the full v6/v6.1
result set for how often the underlying shapes recur. Did that scan today —
free, no API spend, just reading the 98 `results-v6/*.json` and 25
`results-v6.1/*.json` files already on disk — using two mechanical tests:
(a) any issue with 2+ figures carrying `role: "credit"`, and (b) any case
with 2+ `claimant: "opposing"` issues that share an identical figure value.

**Test (b) found nothing new** — `windsor-tower` is still the only case with
that shape across both directories, matching 2026-10-27's imp-036 finding
that the same shape doesn't appear anywhere in `results-v4.3`'s 47 files
either. Decision (4) in the list below stays confirmed-on-one-case.

**Test (a) found 5 matches, 3 not previously examined.** Two
(`stark-v-mccarthy-corp-2021`, 3 credits; `brandon-v-wells-fargo-midland-2020`,
2 credits) are genuinely additive — every figure is `disputed: false`, each
one a separate payment made on a different date (invoices paid, a partial
payment, a later top-up with interest) — not alternative estimates of the
same thing, so `credits.reduce(sum)` is the right arithmetic there. Checked
each one's quotes against its figure to confirm before ruling it out, the
same way 2026-10-26's entry distinguished real duplication from coincidence.

The other two are new, confirmed problems, each a different shape from
either already-documented bug:

**`tank-car-v-springfield-township-2023`** (eminent domain, `basis:
"competing"`): the owner's appraiser (Barth) values the property "as was" at
$2,100,000; the township's appraiser (Lukens) starts from a "hypothetically
clean, before deductions" $750,000 and then subtracts three of his own
deductions — demolition cost ($175,000), environmental-stigma discount
($150,000), and Act 2 remediation cost ($284,000), i.e. $609,000 total — to
reach his own "as is" opinion, plus a separate, genuine $150,000 already paid
by the Township. All three of Lukens' own deductions are tagged `role:
"credit"`, same as the $150,000 already-paid credit. `v6IssueRange()`'s
`competing` branch takes `[min(amounts), max(amounts)] = [750000, 2100000]`
as the base range, then subtracts the *sum of every credit* — $759,000 —
from *both* ends: `[750000-759000, 2100000-759000]` → floored to `[0,
1341000]`. That is exactly the published range. The bug: Lukens' three
deductions are specific to Lukens' own $750,000 starting figure (his own
reconciliation path to an "as is" number near $141,000) — they say nothing
about Barth's $2,100,000 "as was" figure, which was never presented as
needing those same deductions. Subtracting Lukens' deductions from Barth's
number produces $1,341,000, a hybrid that is neither appraiser's actual
opinion and isn't a number either side put before the court. Only the
genuinely side-neutral $150,000 already-paid credit should net against both
competing figures; appraiser-specific adjustments should stay inside that
appraiser's own number before it enters the competing range. This is a third
distinct `credit`-role bug, on top of (3) and (4) below: the code has no way
to tell a credit that adjusts one competing figure's own methodology from a
credit that reduces the claim regardless of which figure wins.

**`westdale-northwest-v-united-states-2021`** (lease dispute, GSA's
opposing "Overpayment Recoupment Claims" issue, `basis: "itemized"`): GSA's
own affirmative claim against Westdale is built from two overpayment
findings — $79,027.78 (a 2012 audit) and $13,630.21 (a partial-2013 audit) —
both tagged `role: "credit"` rather than `role: "amount"`, because the model
followed the roles instruction literally ("credit: money that reduces the
claim... a setoff") without noticing that from GSA's own side, as the
*opposing claimant*, a recoupment demand is the claim itself, not a
reduction against someone else's claim. `v6IssueRange()` only builds a base
range from `role: "amount"` figures (`const base = amounts.length ?
issueRange(...) : null`); with zero `amount` figures, `base` is `null`, the
`before_value`/`after_value` branch doesn't apply either, and the function
returns `null` — the whole $92,657.99 claim silently contributes nothing to
the case's `damagesRange`, with no flag, warning, or `droppedFigures` count
raised anywhere. This is a mistagging-plus-silent-drop bug: a figure role
mistake by the model (a plausible one, given how the roles are described)
turns into a complete, unflagged loss of a real opposing claim rather than a
visibly wrong but nonzero number. Confirmed by code read (`valuation-v6.ts`
lines 89, 93, 105-109) and by checking the case's own saved
`damagesRange: [-653966.1, 567376.8]` is consistent with this issue
contributing exactly 0, not $92,657.99 net against either end.

**NEEDS JEFF — two new items added to G15's list of concrete, confirmed
problems in `v6IssueRange()`/the credit-role design (not applied; Jeff-gated,
not cloud-deployable regardless):**
6. A `credit`-role figure that only adjusts one competing `amount` figure's
   own methodology (an appraiser's own stated deduction from their own
   number) should net against that figure before it enters a `competing`
   basis range, not against the sum/min/max of all competing figures
   including ones that never relied on that deduction. Reproduces on
   `tank-car-v-springfield-township-2023`.
7. `v6IssueRange()` should not return `null` for an issue whose figures are
   entirely `credit`-role with no `amount` figures — at minimum it should
   treat such figures as the issue's own claimed amount (sum or
   range-select them the same way `amount` figures are handled) rather than
   silently dropping the issue's value to zero with no record of having done
   so. Reproduces on `westdale-northwest-v-united-states-2021`, where GSA's
   $92,657.99 opposing recoupment claim is fully dropped from the case total.
   Whether the deeper fix is better model guidance on which figures are
   "amount" vs "credit" from each side's own perspective, or a code-level
   fallback for credit-only issues, is Jeff's call.

## 2026-10-31 (second run) — generalized Findings 1, 2 and 5 across all 123 saved result files; found a new, confirmed mechanical gap (decision 8): a fully dispositive but unpriced defense/legal-bar issue cannot zero out a represented claim's floor

Free scan (no API spend), extending the "turn a single confirmed case into
a full scan" pattern imp-036/imp-043 already used for the `credit`-role
bugs to the three oldest open findings (Finding 1 from 2026-10-15,
Finding 2 from 2026-10-15/21, decision 5 from 2026-10-29), across all four
saved generations (`results-v4.3`, `results-v4.5`, `results-v6`,
`results-v6.1`, 123 files total).

**Decision 5 (redundant whole-property issue) generalized — still
confirmed on exactly one case.** A label-pattern scan for a "whole
property"/"entire parcel" issue co-occurring with a "strip taken" and
"severance" issue in the same eminent-domain case flagged two matches:
`kks-properties-slingerlands-bypass-2020` (the already-confirmed case,
`results-v4.3`) and `state-v-speedway-grapevine-2017` (`results-v6.1`).
Checked the second by hand before counting it: its "whole-property" issue
(`High's Lay Opinion of Precondemnation Whole-Property Value`) has
`basis: null`, no figures and no `damagesRange` — it is tracked but never
priced, so it contributes nothing to the mechanical sum and does not
double-count anything. Not a repeat of the bug. Across all 52 saved
eminent-domain result files in the four directories, decision 5 remains
confirmed on `kks-properties` alone, consistent with imp-040's 2026-10-29
check of the 7 other scored v4.3 cases, now extended to every generation.

**Finding 2 (single-sided dueling-valuation figure) generalized — still
confirmed on exactly two cases (`kks-properties`, `elpa-builders`).** Basis
≠ `"competing"` on an eminent-domain case's dominant issue is not a
reliable proxy by itself (confirmed: `kks-properties`' own
whole-property issue is tagged `competing` even though all three figures
are KKS's own appraiser's numbers — "competing" here just means the
figures disagree with each other, not that they come from opposing
parties). Flagged two non-"competing" dominant issues this way
(`odot-v-trade-winds-motor-hotel-2020`, `wvdoh-v-pifer-2019`, both
`results-v6`) and read each one's actual figures/quotes: neither matches
Finding 2's shape. `odot`'s non-competing issue is a separate insurance
bad-faith claim already correctly netting the insurer's own undisputed
payment against the owner's claim, not a missing opposing appraisal.
`wvdoh`'s "Condemnation Blight Damages" issue is one-sided because DOH's
actual defense ("no blight occurred") is already priced as its own
probability-weighted issue elsewhere in the same prediction, not because
an opposing appraisal is missing. Correcting course rather than
overclaiming: Finding 2 is not shown to recur beyond the two cases already
on record.

**New, confirmed finding (decision 8): a complete, dispositive opposing
defense with no dollar figure of its own cannot reduce a represented
claim's floor below `probabilityFloor × fullClaimAmount`, even when that
defense actually wins outright.** Scanned every case in all four
directories with a known `outcome.finalAmount` for the same overshoot
shape Finding 1 used (predicted range floor more than double the actual
final amount) using `scripts/replay_backtest.py`'s own `replay()`
function as a library call — no reimplementation of the math. Beyond the
4 cases already in Finding 1, found two new ones:

- `architectural-stainless-v-tm-partridge-creek-mall-2021`
  (construction-defect, `results-v4.3`): the sole priced issue is "Lien
  Foreclosure Against Owner's Fee Interest," `itemized` basis, one figure
  (the $213,389.20 recorded lien amount), probability band `[0.45, 0.55]`
  ("even"). Three opposing defense issues are tracked right alongside it
  (a statutory-prerequisite defense at `[0.45, 0.55]`, a mootness defense
  at `[0.25, 0.4]`, a guarantor/policy defense at `[0.05, 0.2]`) but every
  one has `basis: null` and no figures. Actual outcome: **$0** — the court
  held the lien never attached to the owner's interest at all, a complete
  defense win. Predicted range `[96025, 213389]` never comes close to
  including $0.
- `franciscan-cvs-i69-2023` (eminent-domain, `results-v6`): the dominant
  "Loss-of-Access / Highest-and-Best-Use Diminution Damages" issue
  (`competing` basis, figures $1.9M–$3M, probability `[0.45, 0.55]`) sits
  beside its own dispositive issue, "Admissibility of Loss-of-Access
  Valuation Evidence (Motion in Limine)," at `[0.45, 0.55]` — but that
  issue has no figure either. Actual outcome: the Court of Appeals held
  "the traffic-flow rule bars the access damages" entirely, leaving only
  the undisputed $40,500–$47,400 strip-taking value — **$44,000** final.
  Predicted range `[893475, 3047400]` floors nearly 20x above actual.

**Root cause (read from `scripts/replay_backtest.py`'s `issue_range()`/
`replay()`, which mirrors the live `valuation-math.ts`), not a guess:** an
issue with no `figures` produces `issue_range() -> None`, and `replay()`
skips any issue whose range is `None` (`if not d or not p: continue`) —
it does not even reduce the mechanical sum, let alone gate another
issue's probability. So a fully dispositive legal/evidentiary defense that
would, if it wins, reduce a represented claim to $0 is invisible to the
math unless the model folds that risk into the *claim issue's own*
probability band. In both new cases the claim issue's band (`[0.45,
0.55]`) already reflects real uncertainty, but the mechanical floor
(`p[0] × fullAmount`) is a straight multiplication of a non-zero
probability by the full claimed amount — it structurally cannot reach $0
even when a full win for the other side (already tracked, just with no
figure) is a real, substantial, separately-modeled possibility. This is a
sharper, mechanically-identifiable version of Finding 1's "a band on an
undisputed fact is being read as a band on the award" diagnosis, confirmed
twice more, in two different categories (construction-defect,
eminent-domain) and two different model generations (v4.3, v6).

**Proposed change (NEEDS JEFF), additive to Finding 1's proposal:**
instruct the model that when a complete, dispositive defense or legal bar
is tracked as its own issue against a represented claim, the *claim
issue's own* probability floor must reflect the chance that defense
succeeds entirely (i.e., the claim issue's probability band is not just
"the chance we quantified the right number" but "the chance the claim
survives at all") — rather than, or in addition to, tracking the defense
as a separate unpriced issue that the mechanical sum silently ignores.
Whether the fix belongs in the prompt (require the model to lower the
claim issue's own floor to reflect a real dispositive-defense risk) or in
the math (treat a same-side dispositive-defense issue with a probability
band but no figure as a multiplier on the paired claim issue's own range,
rather than dropping it) is Jeff's call — this is evidence, not a change,
and nothing in `supabase/functions/case-valuation-analyze/` has been
touched.

## What we have learned (calculator track)

<!-- dated lines added as proposals here are later tested or Jeff rules on them -->
- 2026-10-15: First systematic miss-pattern analysis since the 53.1%
  finalRangeHitRate was recorded (2026-09-26 backtest run, v4.3,
  unchanged since). All findings above are read from the already-scored,
  already-published v4.3 results; no new backtest run and no API spend
  were needed. Nothing has been changed in the calculator's code or
  prompt — these are proposals for Jeff to accept, reject, or adjust.
- 2026-10-21 (second run): Corrected Finding 2's KKS example above —
  re-reading the actual input text and the already-run v4.3 result file
  (no new API spend) showed the condemning authority's appraisal figure
  ($45,000/acre, Thurston) was already present in the model's input and
  was already priced with `competing` basis, contradicting the original
  claim that it "never appears." KKS's real miss is the Court of Claims'
  own independently-adjusted figure being outside what either party's
  evidence states, not a figure-extraction gap. Next time: before
  writing up a new "figure never appears" case, check the case's own
  `input.documentText` and its already-run results JSON directly rather
  than relying on the outcome description alone — the outcome's
  narrative (written for scoring, after the fact) can describe a figure
  that looks similar to one already in the input and get misattributed
  to the wrong side.
- 2026-10-22: Checked the live edge function's own code rather than
  assuming the published version is current: `ANALYSIS_VERSION` is
  `"v4.4"` live, but every public number/page still shows v4.3, and v4.4
  has never had its own paid backtest run (no `results-v4.4/` directory
  exists). Separately confirmed `v6` is backtest-only (gated on
  `promptVariant === "v6"`), never served live. A free replay of the 98
  saved `results-v6` files (vs. the older 47-file `results-v4.3` snapshot)
  shows a large "all"/"training" hit-rate gain for v6 but a flat-to-worse
  held-out rate — the comparison is confounded by different, unequal case
  sets, so it's suggestive, not conclusive. Next time: don't treat
  `goals.json`'s `calculator.version`/`finalRangeHitRate` as describing
  what the live function actually runs without checking `ANALYSIS_VERSION`
  in `index.ts` first — it has drifted at least once already (v4.3 shown,
  v4.4 live) and a future prompt/math change could drift it again before
  anyone re-scores it with a real run.
- 2026-10-23: Fixed a real bug in `scripts/replay_backtest.py` found while
  trying to remove 2026-10-22's confound (unequal case sets): its
  unpriced-claim short-circuit re-derived each issue's priced/unpriced
  status without the `as_of` argument the main loop uses, so for v6-style
  role-tagged figures (credit/cap, no plain `amount`) it silently fell
  back to v4 logic and disagreed with the main loop — scoring at least one
  case (`can-iv-packard-square-v-schubiner-2021`) as a numeric miss that
  the live v6 model itself had correctly declined to price at all
  (`damagesRange: null`). Verified the fix doesn't move v4.3's own
  published numbers (zero `results-v4.3` files have role-tagged figures to
  be affected; `results-v4.3` alone still replays to exactly 19/32 final
  hits). Then re-ran the matched-case comparison 2026-10-22 asked for
  (restricting both v4.3 and v6 to the identical 44 cases both have):
  overall final-hit rate is close (61.3% vs 64.5%, far below the unmatched
  comparison's 72.2% headline), and the gain splits unevenly — training
  cases improve a lot (62.5% → 79.2%) while the 7 matched held-out cases
  get worse (57.1% → 14.3%) — a possible overfitting signal, not proof.
  Next time: when a free comparison between two backtest result sets
  looks surprisingly large in one direction, check first whether the
  scoring tool treats a role-tagged (v6+) figure the same way in every
  code path it touches — this bug would have kept understating v6/v6.1's
  real calibration in any future replay until caught.
- 2026-10-25: Followed up on 2026-10-23's own flag ("worth checking...
  before assuming it's a genuine 'zero recovery' call") on
  `cle-venture-fund-v-coventry-2025`'s v6 `[0, 0]` result. It is a bug, not
  a real call: hand-traced `v6IssueRange()` against the saved prediction
  and found `credit`-role figures are always summed
  (`credits.reduce((a, f) => a + f.value, 0)`), with no competing-vs-
  additive distinction the way `amount`-role figures already get in
  `issueRange()` — so the case's two *competing* appraisals of the same
  retrospective-value credit ($1.31M and $2.03M) got added together into a
  $3.34M credit, driving both ends of the range to 0 after flooring. No
  code changed (`valuation-v6.ts` is Jeff-gated). Next time: this is the
  kind of bug a free hand-trace against one saved prediction can catch
  without any new API spend — when a model's own written `likelyOutcome`
  contradicts its mechanical `damagesRange` (as it did here), that
  contradiction itself is worth tracing through the math before assuming
  the number is a real, if surprising, model judgment.
- 2026-10-26: Followed up on 2026-10-25's other, less-certain flag (the
  `windsor-tower-v-speedy-maintenance-2024` flip) and confirmed it as a
  second, distinct bug, not just a hunch: when one disputed dollar figure
  is pled as several alternative opposing legal theories (here, one
  $66,000 lien under three theories), the case-level mechanical loop in
  `index.ts` sums each theory's expected-value contribution independently
  instead of once, because `dedupeRepresentedFigures()` only dedupes the
  represented side (`valuation-math.ts` line 85 explicitly skips
  `claimant === "opposing"`). Confirmed the exact arithmetic reproduces the
  saved prediction's `damagesRange[0]` to the dollar. This bug lives in the
  shared aggregation step, not in `v6IssueRange`, so it is not v6-specific
  — it has just never shown up in the v4.3 miss analysis because no scored
  v4.3 case happened to have this shape. Next time: when a flagged
  "hunch" names a specific mechanism (here, "likely overstating ~3x" from
  three similar-looking opposing issues), re-deriving the exact published
  number from the code's own formula (not just eyeballing issue counts) is
  what turns a hunch into a confirmed, fixable bug — the same method that
  worked for the `cle-venture-fund` credit bug the day before.
- 2026-10-29: Closed the 2026-10-21 open question on what v4.5 actually
  fixed for `kks-properties-slingerlands-bypass-2020` — both result files
  were already saved on disk (v4.3 from 2026-09-26, v4.5 from
  2026-10-17), so the issue-by-issue comparison the 2026-10-21 note asked
  for cost nothing. Confirmed it was a partial-taking modeling error, not
  a figure-availability gap: v4.3 priced a redundant "value of the whole
  original property" issue alongside the correctly-priced "strip taken"
  and "severance to the remainder" issues, double-counting the same land
  under two incompatible damage theories and inflating the published
  range to 5x the actual award; v4.5 fixed it by dropping the
  whole-property issue entirely. Checked the other 7 scored eminent-
  domain cases for the same redundant-issue shape — none had it, so this
  is confirmed on one case, not (yet) a systemic pattern. Next time: a
  flagged-but-unconfirmed hypothesis that names a specific saved file to
  compare (as 2026-10-21 did here) is worth resolving the same free way
  whenever the calculator's G3/G15 evidence track comes up again and no
  other fresher anomaly is waiting — don't let it sit open once the files
  needed to check it already exist on disk.
- 2026-10-30: Generalized 2026-10-25/26's two single-case `credit`-role
  findings into a systematic scan (free, no API spend): checked every issue
  in all 98 `results-v6` and 25 `results-v6.1` saved files for 2+
  `credit`-role figures in one issue, and for a figure value shared across
  2+ `claimant: "opposing"` issues. The opposing-shared-figure shape
  (decision 4) still only matches `windsor-tower`, same as imp-036's
  2026-10-27 scan of `results-v4.3` found nothing — that bug stays
  confirmed-on-one-case. The multi-credit shape (decision 3) matches 5
  cases total; 2 are legitimately additive (distinct dated payments, all
  `disputed: false`) and not a bug, but the other 2 are new, confirmed
  problems distinct from decision 3 itself: `tank-car-v-springfield-
  township-2023` nets one appraiser's own methodology-specific deductions
  against *both* competing appraisers' figures, not just the one they came
  from; `westdale-northwest-v-united-states-2021` has an opposing issue
  built entirely from mistagged `credit`-role figures (should have been
  `amount` from that side's own perspective) with no `amount` figures at
  all, so `v6IssueRange()` returns `null` and the issue's whole $92,657.99
  claim silently contributes zero. Added as G15 decisions 6 and 7. Next
  time: the pattern that worked twice now (2026-10-26, today) is to turn a
  single confirmed bug into a full scan of the same role/shape across every
  saved result file before assuming it's isolated — do this again for any
  future single-case `figures`/role finding before calling it closed.
- 2026-10-31 (second run): Applied the same "generalize a single-case
  finding into a full scan" pattern to the three oldest open findings
  (Finding 1, Finding 2, decision 5) across all 123 saved result files in
  all four directories, reusing `scripts/replay_backtest.py`'s own
  `replay()`/`issue_range()` as a library call rather than
  reimplementing the math. Decision 5 and Finding 2 both stayed exactly
  where they were (one and two cases respectively) after the candidates
  the scan flagged turned out, on inspection, not to match the bug's
  real shape — worth recording as a negative result, not just a positive
  one, so a future run doesn't re-flag `state-v-speedway-grapevine-2017`,
  `odot-v-trade-winds-motor-hotel-2020` or `wvdoh-v-pifer-2019` as new
  misses without re-deriving why they aren't. Finding 1's overshoot scan
  did turn up something real and new: two more cases
  (`architectural-stainless-v-tm-partridge-creek-mall-2021`,
  `franciscan-cvs-i69-2023`) where a complete, dispositive opposing
  defense/legal-bar issue has a probability band but no figure, and
  `issue_range()`/`replay()` silently drops any issue with no figures —
  so the defense never reduces the claim issue's own floor, even though
  it actually won outright in both cases (added as G15 decision 8). Next
  time: this "no figure => dropped from the sum entirely, not even a
  partial discount" mechanic is worth checking against any future
  overshoot case before assuming it's just a miscalibrated probability
  band (Finding 1's original framing) — the two are different root
  causes with different fixes.

## 2026-11-16 — the same "no figure" mechanical gap, from the other side (G15 decision 9)

**Method:** every prior scan of `issue_range()`'s "no figures => the issue
is silently dropped from the sum" mechanic (decision 8, 2026-10-31) looked
at *overshoot* misses — a dispositive opposing defense with no figure,
which should have discounted the represented side's claim but didn't.
This run checked the mirror case: *undershoot* misses, where the actual
award exceeds the predicted ceiling. Free, no API spend — ran
`replay()`/`issue_range()` as a library call (same pattern as imp-045)
against every scorable case in all four current-generation directories
(`results-v4.3`, `results-v4.5`, `results-v6`, `results-v6.1`), comparing
each predicted ceiling to the saved `outcome.finalAmount`. 35 (dir, case)
undershoot pairs came back, but most are the same handful of cases
recurring across generations with an identical, already-documented cause:
`cvs-v-carmichael-2021`'s $42.75M jury verdict is absent from the model's
input entirely (noted 2026-10-17: "Jack and CVS turned on jury damages
absent from the input"); `jack-v-eldorado-casino-2019`,
`huntington-bank-v-limited-investment-group-2022` and
`stark-v-mccarthy-corp-2021` are Finding 4's and the 2026-10-17 entry's
own already-known cases, unchanged across generations.

**Three new, confirmed cases, all the same root cause:** a represented-
side claim or theory that actually won at trial was given a
`probabilityRange` (favorable/strong/conceded) but **zero figures** — the
identical mechanical gap decision 8 found on the opposing side, just
mirrored onto the represented side, where it causes undershoot instead of
overshoot:

- `usbank-br-penn-realty-2025` (results-v6; lending-foreclosure): the
  "Core Foreclosure / In Personam Money Judgment on the Note" issue is
  correctly priced at $46,290,900.25 (matches the predicted ceiling
  exactly), but "Interest, Default-Rate Charges, and Attorneys' Fees Under
  the Loan Documents" — `favorable`, `kind: claim` — has `figures: []`.
  Actual judgment: $51,392,086.96. The $5,101,186 gap is almost exactly
  this one unpriced issue.
- `cajun-contractors-v-laguerre-2021` (results-v6; premises-liability):
  "Punitive Damages Against Cajun" — `favorable`, `kind: claim` —
  has `figures: []`, even though the outcome states the exact figure
  (jury awarded $500,336 punitive, statutorily capped to $250,000 in the
  judgment). Actual judgment $5,250,000 vs. predicted ceiling $1,000,000 —
  a $4,250,000 gap. (Secondary, less certain: the same case's "Total
  Compensatory Damages Valuation" issue — strength `favorable` — is itself
  priced at only $1,325,000 combined against a $5,000,000 jury compensatory
  award; this looks like an separate figure-extraction undervaluation, not
  the same "zero figures" mechanic, and isn't traced further here.)
- `walmart-v-howell-2024` (results-v6.1; premises-liability): "Documented
  Economic Damages (Medical Expenses & Lost Wages)" is correctly priced at
  $56,008.41 (matches the predicted ceiling, $56,009). "Future Medical
  Expenses and General (Pain & Suffering) Damages" — `favorable`, `kind:
  claim` — has `figures: []`. Actual verdict $300,000 vs. predicted
  ceiling $56,009 — a $243,991 gap, i.e. the jury's pain-and-suffering
  award, exactly the category this unpriced issue names.

**A fourth case, flagged but not fully diagnosed** (more complex, worth a
closer look another run): `nco-montgomery-park-2025` (results-v6; lease-
disputes; **a held-out case**) has the same shape — "Future Rent Through
Remainder of 12-Year Term" and "Attorney's Fees Under Section 14.04" are
both `figures: []` — but the dominant driver looks different: the outcome
states the whole $9,854,566.95 judgment *is* "its past-due-rent
counterclaim," while the model's own "Unpaid Rent Through Default Letter"
issue (the one issue that did get a figure) is priced at only
$313,662.76 — about 1/31st of the actual past-due-rent judgment. That
looks like the primary rent claim's figure was extracted far too small,
not simply omitted, a different failure shape from the other three.
Not traced further this run.

**This generalizes decision 8 into one mechanical root cause, not two
separate ones:** `issue_range()` (and its v6 counterpart) returns `None`
for any issue with no figures regardless of which side it's on or whether
it's a claim or a defense, and `replay()` drops any issue with `None` from
the sum entirely — not a partial discount, not a flag, just silence. On
the opposing side this means a winning dispositive defense never reduces
the claim it defeats (decision 8, overshoot). On the represented side it
means a winning claim or theory with a probability band contributes
nothing at all, even when (as in `usbank-br-penn-realty` and
`cajun-contractors-v-laguerre`) the record plainly states a number for it
(loan-document interest/fees; a statutorily-capped punitive award) or
(as in `walmart-v-howell`) the issue is a named damages category a jury
plainly priced as part of its lump verdict.

**Proposed change (NEEDS JEFF):** this is now evidence for a single,
general fix rather than two case-specific ones — when an issue is priced
with a `probabilityRange` but the model found no supporting figure, that
should either (a) require the model to extract/estimate a figure before
the issue can be listed at all (reject a figure-less issue the same way
`verifyFigure()` already rejects an unverifiable one), or (b) have
`issue_range()` surface it as an explicit "priced issue, no figure"
warning on the output rather than silently contributing $0 — so a human
reviewer (or a future backtest scorer) can see which issues the range is
silently missing instead of only finding out from a mis-ranged final
outcome. Nothing in the prompt or math has been changed; not
cloud-deployable regardless (CLAUDE.md).

## 2026-11-17 — closing the `nco-montgomery-park-2025` question left open by decision 9

**Method:** the 2026-11-16 entry flagged this case as "more complex, worth
a closer look another run" because its dominant driver looked different
from the other three (an apparent under-extraction rather than a missing
figure). Free, no API spend, no new fetch — read the saved
`results-v6/nco-montgomery-park-2025.json` prediction file already on
disk, specifically its own `source.excerptNote` field (written by the
backtest run itself, describing exactly what was cut from the model's
input).

**Finding: not a fourth failure shape — it's decision 9's mechanic plus
the already-known "input excludes the award" pattern, stacked, not a new
extraction bug.** `excerptNote` states the removed material included "the
sentence stating the bench-trial judgment amount" and "the district
court's fee/cost/interest award figures" — the model was never given any
of the downstream dollar figures needed to price "Future Rent Through
Remainder of 12-Year Term" or "Attorney's Fees Under Section 14.04." This
is the same shape as `cvs-v-carmichael-2021`'s jury verdict being absent
from the input (noted 2026-10-17), not something new.

The $313,662.76 the model priced for "Unpaid Rent Through Default Letter"
is not a mis-extraction of the $9,854,566.95 judgment — it's a different,
correctly-quoted figure: the sum stated due as of the July 2011 default
letter, six years before the bench trial that produced the actual
judgment. The model's own second issue, "Future Rent Through Remainder of
12-Year Term," exists specifically to capture those six additional years
of accrued rent, and correctly carries `figures: []` because none is in
the excerpt — exactly decision 9's "priced issue, no figure" mechanic,
on the same `unpaid_rent` claim type that is the actual driver of the
gap. The model even said so in `likelyOutcome`'s own prose ("the
landlord's much larger potential claim for rent through the remainder of
the 12-year term is not quantifiable on this record and is likely
understated in the figures below") — it flagged the gap in text, but per
decision 9 that flag never reaches the mechanical sum.

**Conclusion:** this case needs no separate fix. Decision 9's proposed
fix (reject a figure-less priced issue, or surface a "priced issue, no
figure" warning instead of silent $0) already covers it. Folded into
decision 9's evidence; the 2026-11-16 entry's "fourth case, flagged but
not fully diagnosed" is resolved, not open. No code or prompt change made
(NEEDS JEFF, not cloud-deployable regardless — CLAUDE.md).

## 2026-12-02 — 'Even' strength band recalibrated to 30-40% (APPROVED by Jeff, deployed)

The band calibration check (2026-11-30, issue-coding-v4.3.json, 33 cases,
~180 decided issues, partial wins counted as half) found 'even' the one
miscalibrated band: assumed 45-55%, observed 31% (n=31). Every other band
was within its range or close (conceded 80% / 93% won-or-partial, strong
92%, favorable 71%, unfavorable 25%, weak 13%). Free replay with even =
30-40%: v4.3 final range hits 19 -> 20/32; v4.5 23 -> 24/33 and median
best-guess error +13% -> 0%; v6 hits unchanged, best guess -10% -> -15%
(v6 already runs low because figures are missing, not because of the
probabilities). Jeff approved 2026-12-02. `STRENGTH_BANDS.even` in
valuation-math.ts is now [0.30, 0.40]. Earlier versions' published
backtest results are unchanged (they were run under 45-55%).

## 2026-12-02 — Statutory prejudgment interest as a separate line (APPROVED by Jeff, deployed)

Free replay (scripts/replay_statutory_interest.py) showed adding statutory
interest into the value raised range hits, but mostly by lifting low v6
estimates: only 4 of 22 changed awards included interest. Recommended, and
Jeff approved, a separate line instead: "plus statutory prejudgment interest
about $X", never added into damagesRange or bestGuessValue.

Built in `statutory-interest.ts`: the model gives each issue an `accrual`
(claim type, the date the money became owed and, for installments, the last
date, each with a verbatim quote; whether the figures already include
interest) and the case's `filed` date. Code verifies each date quote, takes
the rate and start rule from state-rules.json, and computes simple interest
to the valuation date on each issue's own contribution to the range, with
each end scaled by the requested-relief ceiling's cut. Liquidated contract
claims only; filing-date states (MI, ME, MN, AK, TX, NH, WY) need a verified
filing date; no line where the rate is case-by-case (AR, DE, ME, NJ, NM) or
the start is unverified (WV); discretionary states and a lease/note rate
that controls are stated on the line. Claims against the United States are
typed 'other' (federal rules).

Check of the live code on the saved v6 runs (accrual dates from the replay's
in-session agents): 18 of 82 cases get a line. Against the 4 courts that
stated the interest: GSL 13,575 vs 12,417 (+9%); Globe 36,607 vs 108,798;
Slyce 53,933 vs 19,629; 1215 Superior 180,763 vs 419,227 (the court used
the note's contract rate, which the line says controls). So the line is a
labeled estimate, not a calibrated one; backtest outcomes should record the
court's interest separately from principal from now on so it can be scored.

## 2026-12-04 — `results-v6` is not the live v6 candidate; it's a stale pre-V61_RULES generation, confirmed from the deployed code

Re-checked 2026-10-22's still-open question ("this routine can't tell ...
whether v6.1 is an abandoned branch, a work-in-progress, or already
superseded") by reading `supabase/functions/case-valuation-analyze/index.ts`
directly rather than inferring from directory names or dates, since every
decision in this file so far (A–D) has been built mostly on `results-v6`'s
98 cases, treating `results-v6.1`'s 25 as the smaller, secondary set.

**What the live code actually does today (no ambiguity, no new API
spend):** `useV6 = isBacktest && requestBody.promptVariant === "v6"`
(line 2088); the prompt text it builds is
`(useV6 ? v6Rules(asOf) + V61_RULES : "")` (line 2593) — v6Rules and
V61_RULES are always concatenated together, unconditionally, whenever a
backtest request sends `promptVariant: "v6"`. There is no second variant
string, no date check, no flag that lets a caller get v6Rules *without*
V61_RULES. The code's own comment dates V61_RULES to 2026-10-19 ("rules
from the v6 miss analysis ... Jeff, 2026-10-19"). So **sending
`promptVariant: "v6"` to the live function, today, can only ever produce
what this file has been calling "v6.1" output** — "v6" and "v6.1" are not
two candidates or two runs of one candidate; they are the same
`promptVariant` value, before and after the 2026-10-19 prompt change.
`results-v6/`'s 98 files were generated by an earlier deployment of this
same promptVariant, before V61_RULES existed or was wired into the prompt
this way — they are not reproducible by calling today's live function, and
they do not describe what a `promptVariant: "v6"` backtest run would
return now.

**Confirmed directly on a shared case, not just from the code.**
`westdale-northwest-v-united-states-2021` is in both directories (also
decision B-7's example — the opposing recoupment claim mistagged as
credit-role, making it vanish). In `results-v6` the model lists a separate
"GSA's Overpayment Recoupment Claims" issue with two `credit`-role figures
($79,027.78, $13,630.21) — the exact bug. In `results-v6.1`, run under
the current prompt, that issue doesn't exist at all: the model restructured
the whole case (6 separate `amount` figures replace the old single
$567,376.80 claim figure; `damagesRange` moved from `[-653966, 567377]` to
`[0, 567377]`). This isn't proof the underlying `v6IssueRange()` credit-role
code bug (still in `valuation-v6.ts`, untouched) is fixed — it's that this
particular case no longer triggers it under the new prompt, because the
model's whole issue breakdown changed. Decisions B/C/D's mechanical code
bugs are independent of prompt wording and most likely still apply when
triggered — this doesn't retract them — but every specific case cited for
them should be understood as evidence from the old, no-longer-reachable
prompt version, not the one `promptVariant: "v6"` serves today.

**What this changes for decision A.** The encouraging "all-cases" v6 numbers
repeatedly cited in this file (72.2% final hits, 56/81 trial, etc.,
2026-10-22/23 entries) are all read from `results-v6`'s 98 cases under a
prompt version that no longer exists. The only saved results that reflect
today's actual v6 candidate are `results-v6.1`'s 25 cases, and replaying
them alone (`python3 scripts/replay_backtest.py results-v6.1`, confirmed
today, matches the 2026-10-22 table exactly) gives a far less encouraging
read: final hits 14/23 (60.9%), held out 3/7 (42.9%), best guess within 25%
of final only 4/23 (17%), median error +12% (training cases alone: median
error +69%). That is worse than v4.3's matched-set 61.3%, not "close to
75%." **Before any future "settle v6 vs. v4.4" comparison (decision A-2),
it should run against `promptVariant: "v6"` freshly — i.e., today's actual
candidate — not be read off `results-v6`'s larger but now-unreachable
dataset.** Getting an adequately sized read on the current candidate means
either a fresh paid run on most of the 98-case set (cost, Jeff's call) or
accepting that today's free evidence for "v6" is a 25-case, not a 98-case,
sample.

Nothing in code, on any public page, or in `ops/metrics/goals.json` was
changed by this entry — this is a correction to how existing evidence
should be read, found by reading the deployed function directly, with no
new API calls. The decision summary section above has a short pointer to
this entry under A.

## 2026-12-21 — sizing decision D's fix: a mechanical discount only reliably helps single-claim cases; most of decision D's affected cases need issue-to-issue linking, not a blanket discount

Decision D (summary section, group D) has sat as "the single most-evidenced,
most generalized gap" since 2026-11-19 with no aggregate size estimate —
only 5 hand-confirmed cases. Built a free replay experiment (no API calls,
no live-code change) to put a number on it: for every case in the four
scored, saved generations (`results-v4.3`, `results-v4.5`, `results-v6`,
`results-v6.1`), when a represented claim issue sits alongside a
figure-less opposing `defense`-kind issue (the exact shape decision D
describes — `basis: null`, `figures: []`, but a real `probabilityRange`),
discount that claim's probability-weighted floor and best-guess
contribution by the chance the defense succeeds outright (independence
assumption across multiple defenses in the same case), instead of letting
the defense contribute nothing.

**First pass (discarded): discounting every represented claim issue in an
affected case overclaims badly.** Applied the discount case-wide at first
and got a dramatic-looking result — v4.3's final-hit rate jumping from
19/32 (59.4%) to 24/32 (75.0%), hitting the goal target exactly. Checked
the mechanism on `kks-properties-slingerlands-bypass-2020` before trusting
it: the case has 3 represented claim issues and 2 unpriced opposing
defenses, one of them ("Collateral estoppel: western parcel not legally
landlocked," conceded 95–99%) that is specific to the severance-damage
claim on one parcel — it has nothing to do with the case's other two claim
issues (direct-taking strip value, whole-property value). Applying its
96%+ discount to all three claims anyway cut the case's floor by over 99%
(1,128,558 → 6,771), the kind of result that looks like a win but is
actually a modeling error: the fix was pairing a defense with a claim it
was never about. This would have overclaimed decision D's real size by a
wide margin — flagging it rather than reporting the 75.0% headline.

**Refined, honest pass: only apply the discount where the case has exactly
one represented `claim` issue, so there's no ambiguity about which claim a
dispositive defense would zero out.** Multi-claim cases (26 of 28 v4.3
cases with an eligible defense; 24 of 25 in v4.5; 49 of 55 in v6; 13 of 15
in v6.1) are left untouched and reported separately as "ambiguous" —
decision D's own fix, as currently proposed (a probability-floor
instruction with no issue-linking), can't resolve them correctly either,
since neither the model nor this replay can tell which of several claims
a given defense actually defeats without that link.

Results, single-claim-only:

| generation | baseline final hits | adjusted final hits | cases affected (eligible / ambiguous) |
|---|---|---|---|
| results-v4.3 | 19/32 (59.4%) | 20/32 (62.5%) | 2 eligible, 26 ambiguous |
| results-v4.5 | 23/33 (69.7%) | 23/33 (69.7%, ranges tightened, no flip) | 1 eligible, 24 ambiguous |
| results-v6 | 52/71 (73.2%) | 52/71 (73.2%, ranges tightened, no flip) | 6 eligible, 49 ambiguous |
| results-v6.1 | 14/23 (60.9%) | 14/23 (60.9%, ranges tightened, no flip) | 2 eligible, 13 ambiguous |

Only one case flips: `elpa-builders-v-state-ny-2021` (v4.3), floor
287,337 → 71,834 against a final of 283,920, miss → hit. Trial-hit rate
moves the same direction, same size (v4.3: 23/38 → 24/38).

**This also sharpens, not just confirms, decision D's own root-cause
finding.** Neither of the two cases decision D originally cited as
confirmed instances (`architectural-stainless-v-tm-partridge-creek-mall-2021`,
`franciscan-cvs-i69-2023`) flips under this honest version.
`architectural-stainless` *is* single-claim-eligible (3 unpriced defenses,
one claim) — even compounding all three defenses' survival probabilities
at their most favorable reading (0.45 × 0.6 × 0.8 ≈ 21.6%), the floor only
drops to 20,741, nowhere near the actual $0 outcome. That is exactly
decision D's own point restated numerically: a probability-weighted floor
is structurally incapable of reaching $0 unless a defense's probability of
success is read as (near-)100%, which an "even"/"unfavorable"/"weak"-banded
defense, by definition, never is. Fixing this case needs more than a
discount — it needs the model to recognize when a defense is strong enough
that the claim's own floor should be allowed to go to zero, not just be
scaled down.

**Bottom line for Jeff's decision:** decision D is real but narrower than
"confirmed on 5 cases" suggested — a case-wide discount is not a safe
mechanical fix (it mis-pairs defenses with unrelated claims in the common
multi-claim case, as KKS showed) and even where it is safe (single-claim
cases), it only recovers about 1 case in 30 at this evidence size, and
doesn't even recover the two cases that originally motivated it. The
earlier proposed direction (instruct the model that a claim's own
probability floor must reflect a complete-defense-win chance) still stands
as the right diagnosis, but needs an explicit defense→claim link (which
specific claim(s) a given defense would zero out) to be applied correctly
in the common multi-claim case, and may need to let the floor reach
literal $0 rather than only scale it down. Scripts used for this
(`/tmp` scratch files, not committed — a crude re-implementation of
`replay()` with the discount added; nothing in `scripts/replay_backtest.py`
itself was changed) are reproducible from this entry's description alone.

Nothing in code, any public page, or `ops/metrics/goals.json` was changed.
No API calls were made (saved results only). The decision summary's group
D entry above should be read together with this refinement before Jeff
rules on it.

## 2026-12-23 (second run) — the 173-case no-API backtest of v4.4.2 updates decision 1/group A, but isn't the live-API run decision 1 asked for

A local/Jeff session, between this routine's two runs today, expanded the
backtest case set from 98 to 173 (`case_valuation_project/backtest/README.md`'s
"Expansion to 173 cases" section) and ran v4.4.2 on all 173 twice,
independently, through `scripts/run_local_calculator_bridge.sh` — the
edge function's own prompts, math and scoring, but with each model call
answered by a Claude Code subscription session instead of the Anthropic
API, so it costs nothing but is explicitly "never reported as the live
tool's own result" (README, "Running with no API charges"). The result
(`results-v4.4.2-sub`, published as `"v4.4.2 (no-API run)"`) has already
been merged into `js/backtest-results-data.js`,
`case-valuation-calibration.html` and `ops/metrics/goals.json` — nothing
in this entry changed any of those; this is a write-up of evidence that
already shipped, so it isn't lost and decision 1 gets updated instead of
piling up an unreviewed 10th decision.

**The numbers (Run 1, the one actually published):** 173 cases, 127
scored, 109 scorable against the ultimate outcome, 73 hits — 67.0% final
hit rate (goals.json rounds to 0.67), holdout 22/31 = 71.0%. That is a
real rise over v4.3's long-standing 53.1% (47 cases, 2026-09-26 run) — the
first multi-case figure the live v4.4.2 method has ever had, after two
months of decision 1 asking for exactly that.

**Two things make this less clean than "67% beats 53.1%" sounds, both
worth Jeff seeing before trusting the headline:**

1. **Run-to-run variance is large even with the prompt, math and case set
   held identical.** Run 2 (not published) scored 80/109 = 73.4% on the
   same 109 cases — a 6.4-point swing from nothing but which run got
   recorded. Of the 112 cases priced in both runs, only 101 (90.2%) got
   the same hit/miss verdict, and only 65 (58.0%) had best guesses within
   5% of each other. The published 67.0% happens to be the lower of the
   two runs, not an average or the better one.
2. **The accuracy rise is concentrated entirely in the new cases' absence
   from the problem, not a new strength on them.** Split by cohort: the
   original 98 cases alone score 75.4% (Run 1, 52/69) to 77.6% (Run 2,
   52/67) — well above both the 53.1% baseline and the 75% target. The 75
   newly added cases score only 52.5% (Run 1, 21/40) to 66.7% (Run 2,
   28/42) — at or below the old baseline. The 67.0%/73.4% overall figures
   are a blend of a strong old cohort and a weak new one, not evidence the
   method itself improved since v4.3 — the new cases just happen to be
   harder (the README notes the added categories skew toward eminent
   domain, premises and lease disputes, where few opinions state a trial
   figure and a final figure both, i.e. a selection effect on top of any
   real difficulty difference).

**Updates decision 1 (`ops/improvement-playbook.md` G15, group A):** this
is real, new, multi-case evidence that v4.4.2 is NOT still untested the
way v4.4 was when decision 1 was written — but it is a no-API run, not
the live-API paid run decision 1 originally asked for, and the two
caveats above (run-to-run swing, weak-cohort-driven headline) mean 67.0%
should not be read as a confirmed, stable number the way 53.1% had become
through repeated citation. **NEEDS JEFF:** decide whether this no-API
evidence is enough to call decision 1 answered (v4.4.2 now has its own
multi-case backtest, published, honestly labeled as a no-API run), or
whether a live-API paid run is still wanted — on the full 173-case set,
now that it exists — before anyone treats 67.0% (or 73.4%) as more
trustworthy than v4.3's 53.1% was. Decision 2 (v6/v6.1 vs. v4.4) is
unaffected either way; it still needs its own matched run against
whichever version Jeff settles on.

Nothing in code, any public page, or `ops/metrics/goals.json` was changed
by this entry — those were already updated by the session that ran the
no-API backtest, before this run started. No API calls were made by this
routine either.
