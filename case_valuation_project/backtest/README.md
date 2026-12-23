# Case Value Calculator backtest

Purpose: measure whether the calculator's predicted range contains what a
commercial real estate case actually resolved for, on cases whose outcome
is public. Results are published, good or bad.

## Protocol

1. **Cases come from published court opinions** hosted by the court itself
   (TAMES, a state supreme court site, or similar). Each case in
   `cases.json` records the opinion's URL under `source`.
2. **The calculator receives only pre-outcome facts.** `input.documentText`
   is a verbatim excerpt of the opinion's facts and procedural background,
   cut off before any sentence that states a verdict, judgment amount,
   award, or the appellate holding. `input.description` states the side
   being valued and nothing else. No paraphrasing that could smuggle the
   result in.
3. **The outcome is stored separately** under `outcome`: the amount awarded
   or agreed at trial (before appellate adjustment unless the appeal
   changed it, in which case both are recorded), the date, and a one-line
   description. `scripts/backtest_case_valuation.py` refuses to run a case
   whose outcome amount appears anywhere in its input text.
4. **Every case is run through the live Edge Function**, not a copy of its
   prompt, so the result is what a user would have received.
5. **Scoring, primary: the ultimate outcome.** Each case is scored first
   against `outcome.finalAmount`, the figure after appeal, because the
   tool is asked what a case is worth and a trial result later corrected
   on appeal was not that. A trial-level miss that becomes a hit after
   appellate correction counts as a hit and is labeled as corrected. A
   case reversed and remanded with no final figure is pending, not scored.
   The trial-level comparisons below are secondary. Two further comparisons are reported for every case, because the
   calculator's top-line range includes a contractual attorney's-fee claim
   when one is pleaded and court awards are usually reported without it:
   - **Ex-fees:** the sum of the calculator's per-issue expected values
     for every issue except those labeled as fees, against the trial award
     on the main claim (`outcome.amount`, which excludes fees).
   - **All-in:** the calculator's top-line `damagesRange` and
     `bestGuessValue` against the whole trial judgment including fees
     (`outcome.amount + outcome.attorneysFeesAtTrial`).
   A case is a hit when the actual figure falls inside the range, and the
   best-guess error is `(predicted - actual) / actual`. Appellate changes
   are recorded but scored separately, since the tool is asked what a
   trial court will do. Cases where the calculator returns no range
   (`whatIsNeededForEstimate` set) are reported as "declined", not
   dropped.
6. Results live in `results/<id>.json`, one file per case, written the
   moment the call returns. A case is never re-run once a result exists.
7. **Court interest is recorded apart from principal** (added 2026-12-02),
   so the calculator's separate statutory-interest line can be scored.
   `outcome.interest` has a `status`: `stated` (the court's prejudgment
   interest figure is in `prejudgment`), `included-not-separated` (interest
   is inside `outcome.amount` with no figure), `awarded-not-stated`
   (awarded on top, no figure) or `denied`. `inAmount` says whether
   `outcome.amount` already includes it, and `quote` is verbatim from the
   outcome description or the saved source (`quoteFrom`). A figure marked
   in `note` as the difference of two stated totals is arithmetic on the
   court's own numbers. Cases with no `interest` key either had none or the
   record does not say. New cases should fill it at intake.

## Known limits

- Appellate opinions describe facts in the court's own words after the
  fact; a real user's input is messier. This tests the model, not the
  intake form.
- Only cases with a stated dollar outcome can be scored, which skews the
  set toward damages disputes that reached judgment.
- Cases in the calculator's own citation database are excluded, since
  the model has seen their outcomes.

## Side check (added 2026-09-24)

The calculator's two sides are fixed per category: in lease disputes side A is the landlord and side B the tenant; in lending, side A is the lender and side B the borrower. A case whose `userSide` names the wrong one is valued for the other party. Every case now carries `expectedRole`, and the runner (and the registry script) refuse to record a result whose `roleLabel` differs from it.

Two cases were found run for the wrong side: Shaw (the client is the tenant) and Hurt (the client is the optionee, the tenant side). Their original results are kept in the files with a `void` note and excluded from scoring. Version 2 was re-run with the side corrected; version 1 cannot be re-run because its prompt is no longer deployed.

## Version 3 (2026-09-24)

Approved by Jeff after the version 2 re-test. Two changes:

1. **Best guess.** Each represented issue contributes its midpoint probability times the high end of its own damages range; each opposing issue its midpoint probability times its midpoint damages. Four candidate formulas were compared on the 19 cases that are not held out, scored against the ultimate outcome; this one had the smallest median error. The six held-out cases were looked at only after the choice was made.
2. **One-sided backstop.** If the other side's claims are priced and none of the client's are, while the client has an unpriced affirmative claim, the calculator declines to give a net figure and names what is missing. Each issue now carries `kind` (claim or defense) so a defense-only case still gets its exposure figure.

Results are in `results-v3/`. The range formula is unchanged from version 2, so range hits should move only through run-to-run variation and the backstop.

## Version 5 expansion (2026-09-26)

46 cases added, taking the backtest from 25 to 71 and covering all eight calculator categories (leases 27, eminent domain 12, construction 9, lending 9, premises 5, zoning 4, environmental 3, REIT securities 2, counting the original 25). Research agents found and prepared them; `scripts/intake_backtest_cases.py` admitted a case only if:

- its source is the court's own opinion (or a court PDF copy), linked by a working https URL;
- its side matches the category's fixed roles (`expectedRole`, `userSide`);
- neither the trial nor the final amount appears in the input in any written form, unless it is a party's own stated demand or valuation (`amountIsTheRequestedAmount`);
- every sentence of `documentText` is found word for word in the saved opinion text, allowing only PDF artifacts (page numbers, running headers, footnote markers) between pieces of a sentence, never an added word;
- it is not a duplicate and not in the calculator's citation database.

Ten candidates were excluded: nine whose excerpts could not be matched word for word without judgment calls (Service Steel, RSS MSBAM, two Marchbanks cases, LMMM Houston, Stapas, Wortham, Landis+Gyr, Hudson Holeyfield Banks), and Mimi's v. BAI Riverwalk, whose court link no longer resolves. The opinion text each case was checked against is in `sources/`.

One case in five was held out by a hash of its id before any run (`holdout: true`). Outcome judgment calls are recorded in each case's `finalNote`: e.g. Exxon Mobil's final figure is pending because its appeal status could not be verified, Burns Concrete's is pending because the court remanded for recalculation, and Donegal's final is the tenant's net loss after the landlord's counterclaim.

## Version 4.4 (2026-09-26): fixes found by replaying the saved runs, no new API calls

1. **A lone "competing" figure is itemized.** "Competing" means two or more alternative values; a single disputed figure listed that way (Packard Square's $54M original-principal theory, Donegal's $5M punitive demand) had been treated as certain, putting most of it into the low end. It can now be lost entirely, like any disputed figure.
2. **The scorer mirrors the requested-relief cap.** The live calculator caps what the user sees at the amount a party actually requested; the fees-excluded score now applies the same cap. That made IGCFCO a hit (capped exactly at the award) and Holcomb a miss (capped at the $130,000 requested, below the $133,900 awarded).

Replayed on the saved runs: the 46 new cases go from 19 to 23 of 38 trial awards in range and 17 to 19 of 32 final outcomes (held-out 4 of 7); the original 25 are unchanged. Published scores stay tied to real runs; version 4.4's live results will be recorded on its next paid run.

## Version 4.4.1 (2026-12-05): two fixes from the GSL interest-line run

Jeff approved both after a free replay of the saved runs.

1. **A claim not being pursued carries no value.** Each issue now carries `pursued`. The model sets it to false for a claim that is abandoned, withdrawn, dismissed, waived or outside the pending motion, and code gives that issue no range. It also takes no part in de-duplication or the one-sided check. The issue's figures are saved as `unpursuedFigures`. The second GSL run had priced "Future Rent Beyond the Pending Motion (Unpursued)" up to $333,310, and the requested-relief cap cut that back to $132,139. Only 3 saved runs priced such an issue. In the replay, GSL's best guess went back to the first run's level and 5th & Walnut's moved slightly toward the award.
2. **Interest is not counted twice when the request already includes it.** The model states whether the amount requested includes interest, with a verbatim quote that must name interest. When the quote is verified, the value plus the statutory-interest line may not exceed the request. A request for "$X plus interest" leaves the line alone, as in Globe and Howard, where courts added interest on top. On GSL the line's top becomes $12,416.92, which is arithmetic on the itemized request, not a prediction.

Scoring: from v4.4 on, a run's value is scored against the award minus the court's stated prejudgment interest when the award includes it, and the interest line against that interest (`interest` in the scored results). Earlier versions are scored as before.

## Version 4.4.2 (2026-12-05): unopposed summary-judgment claims at 100%

Jeff's rule: "an unopposed msj should get scored at 100% for any unopposed claims." The model reports whether a summary-judgment motion went unopposed, with a verbatim quote (`unopposedMotion`). Code accepts it only when the quote is found word for word, names the motion, and says it was not opposed or not responded to. Claims in that motion (`liabilityStatus: "unopposed"`) are then carried at 100%. A claim marked unopposed without a verified quote falls back to the 95% defaulted floor, as before. A free replay of the saved v4.4.1 GSL run: the fees-excluded best guess becomes $107,711.80, the court's principal award to the dollar (previously -15.5%). Only GSL among the backtest cases has an unopposed motion in its input.

## Expansion to 173 cases (2026-12-22)

75 cases added, taking the backtest from 98 to 173: leases 57, eminent domain 39,
premises 21, construction 19, lending 19, environmental 7, zoning 7, REIT
securities 4. 19 of the 75 are held out by the same id hash (36 of 173 in all).

How they were found and checked, at no API cost:

- Candidates came from court opinions already read for the private calibration
  research, limited to opinions whose court-hosted link still opens and whose
  first pages match the case name or docket number. 119 opinions qualified.
- A reader prepared each case from the opinion's full text under the protocol
  above (word-for-word fact excerpts, every ruling, finding and award sentence
  removed). 40 opinions were set aside by the reader: no stated trial figure,
  not commercial real estate, facts too thin, or a side that fits no category.
- A second reader that did not prepare the case checked each one against the
  opinion: the trial figure, the final figure after appeal, fees, the side,
  commercial-real-estate scope, and any sentence that gives away the result.
  Its corrections were taken only when its quote was found in the opinion text.
  One final figure and one fee figure were corrected, result-revealing
  sentences were removed from six cases, and three cases were rejected (a
  mobile-home park rent-control case and two contamination suits that are not
  commercial real estate disputes on their face).
- `scripts/intake_backtest_cases.py` then ran its own checks. Sentences it could
  not match word for word were deleted (eight cases, one or two sentences each),
  never reworded. One case was a duplicate of an existing case.

The thin categories are still thin: few zoning, environmental and REIT
securities opinions state a dollar result at trial and a final figure on appeal.

### Results on the 173 (no-API runs, 2026-12-22 and 2026-12-23)

Version 4.4.2 on all 173 cases, run twice independently.
Run 1: 73 of 109 ultimate outcomes inside the range (first 98 cases 52 of 69;
the 75 added cases 21 of 40); 10 cases could not be sorted into a category and
5 were stopped by the side check.
Run 2: 80 of 109 (first 98 cases 52 of 67; the 75 added cases 28 of 42); 13
could not be sorted (9 the same cases as run 1) and 5 were stopped by the side
check (4 the same).
Between the two runs, of 112 cases priced both times, 65 best guesses were
within 5% of each other and 101 hit-or-miss verdicts were the same.
The runner re-runs old cases whose saved result was an error, so after any
runner call restore those files with `git checkout --` before committing.

## Running with no API charges (2026-12-22)

`scripts/run_local_calculator_bridge.sh` runs the function on this Mac with every
model call answered from `scripts/local_model_bridge.ts` instead of the Anthropic
API. Each call becomes a job file under `.task-tmp/bridge/jobs/` (git-ignored: it
holds the private case-law list); a Claude Code session on the subscription reads
the job and writes the answer, and re-posting the case picks it up. Three rounds
per case (classify, extract facts, analyze), then the normal
`backtest_case_valuation.py --local --confirm --version <name>` records the run
from the saved answers. `BRIDGE_RUN=run2` gives an independent second run.

The instructions, answer schema, quote checks and arithmetic are the function's
own. The reader is not the live API model, so these runs get their own results
folder and label (`results-v4.4.2-sub`, published as "v4.4.2 (no-API run)") and
are never reported as the live tool's own result.
