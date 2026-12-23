# Case Value Calculator: how a run works

Written 2026-12-20 from the code, for the build brief; storage section
rewritten 2026-12-22. Update it when any of
this changes. Line references are to the files as of that date.

## Where a run starts

1. The visitor signs in on `case-valuation.html` and accepts the terms gate
   (`js/terms-gate.js`).
2. `js/case-valuation.js` reads each uploaded PDF or Word file **in the
   browser** (pdf.js, mammoth) and keeps only its text. The file itself is
   never uploaded.
3. The browser cuts the combined document text to **150,000 characters**
   (`MAX_DOC_CHARS` in `js/case-valuation.js`), about 75 pages, and shows a
   "part of your document wasn't read" note when it cuts. The description box
   is capped at 8,000 characters.
4. One POST goes to the Supabase Edge Function `case-valuation-analyze`
   (`supabase/functions/case-valuation-analyze/index.ts`) and the browser
   waits for the whole answer. There is no job id and no progress state.

## What the function does

1. Checks the sign-in token and a 15-a-day burst cap. `FREE_MODE = true`, so
   no credit check runs.
2. Classifies the dispute into one of the eight categories and extracts the
   form facts: `claude-haiku-4-5` (`EXTRACTION_MODEL`).
3. Runs the fixed-formula engine on those facts (the "baseline" shown at the
   bottom of a result).
4. Runs the analysis: `claude-sonnet-5` (`NARRATIVE_MODEL`), adaptive
   thinking, up to 32,000 output tokens. The model picks a strength band per
   claim and quotes each dollar figure; code verifies the quotes and does all
   the arithmetic (`valuation-math.ts`, `valuation-v6.ts`,
   `statutory-interest.ts`, `state-rules.ts`).
5. Returns one JSON response that names the model and `ANALYSIS_VERSION`
   (`v4.4.2`).

Both model names are constants in the file. Neither is a setting.

## How long it can run

Corrected 2026-12-22: the first version of this note said the code was
written for the free plan's 150-second limit. That was wrong.

- The project moved to Supabase Pro on 2026-09-24 (code comments in
  `index.ts` and the daily database backups, which only paid plans have).
  Pro stops an Edge Function at 400 seconds of wall-clock time.
- Supabase's gateway also closes any request that sends no bytes for 150
  seconds, on every plan. The `Deno.serve` wrapper at the end of `index.ts`
  handles that: a request still running after 5 seconds switches to a
  streamed response with a heartbeat byte every 15 seconds, then the JSON.
- So a run has about 400 seconds. The analysis runs at `effort: "medium"`
  with up to 32,000 output tokens.
- The analysis moved from Opus 5 to Sonnet 5 on 2026-09-23, the day before
  the upgrade, when about half of real-length inputs ran past the old
  150-second limit. It has not been moved back.
- Timed on 2026-12-23 (paid API, local copy of the function with the cap
  lifted, a real 49-page federal lease opinion of about 102,000 characters):

  | Analysis model | Document text | Whole run | API cost |
  |---|---|---|---|
  | Sonnet 5 | first 50,000 characters | 200 s | $0.42 |
  | Sonnet 5 | all 49 pages | 142 s | $0.42 |
  | Opus 5 | all 49 pages | 139 s, repeat 117 s | $0.64, $0.53 |
  | Opus 5 | about 197,000 characters (two opinions joined, timing only) | 141 s | $0.89 |

  Run time follows how much the model writes (about 88 tokens a second),
  not how much it reads. Sonnet 5 wrote more thinking than Opus 5 at the
  same effort setting, so Opus 5 was no slower. All runs were far inside
  400 seconds, so documents of this length do not need a background job.
- Both caps were raised to 150,000 characters on 2026-12-23 (browser from
  18,000, server from 50,000). The fact-extraction model reads the whole
  text in one pass and used about 121,000 input tokens at 197,000
  characters, so the cap stays under 200,000. Longer files still need the
  split-and-summarize handling in the build brief.

## What is stored

- `case_valuation_analyses`: one usage row per run with the user id,
  category, tool and credit source.
- `case_valuation_runs` (since 2026-12-22, Jeff approved): one row per
  completed run by a signed-in user, written by `saveRun()` in
  `supabase/functions/case-valuation-analyze/run-store.ts`. Plain columns:
  model, extraction model, calculator version, `prompt_version` (the first
  12 hex characters of the SHA-256 of the instructions sent), category,
  state, text lengths, run time, `review_status` (always `unreviewed`; no
  code changes it). Encrypted columns: `inputs_enc` (description, document
  text, form answers, valuation date) and `output_enc` (the full response).
- Encryption: AES-256-GCM in the function, before the insert. The key is
  the function secret `RUN_ENCRYPTION_KEY` (32 bytes, base64); `key_id`
  (`k1`) names it. A backup of the key is in the login keychain of Jeff's
  Mac under the service name `credocket-run-encryption-key-k1`. Without the
  key the saved text cannot be read, so keep the backup. If the secret is
  missing the run is not saved; nothing is written unencrypted.
- Access (`supabase/migrations/20261222_case_valuation_runs.sql`): the
  browser can read only the plain columns of its own rows and delete its own
  rows; it cannot read the encrypted columns, insert or update. The account
  page lists and deletes runs (`js/saved-runs.js`).
- The response carries `savedRunId` (null when the run was not saved).
- Not saved: backtest calls (their inputs are published opinions and the
  runner writes results to the repo), failed runs, the uploaded file itself
  (it never leaves the browser), and every run made before 2026-12-22.
- No code reads a saved run back yet. Reopening a past result, re-running it
  on a newer version and reviewer access all need a server-side read path.
- `data-security.html`, `privacy.html` and `procurement.html` describe this
  to visitors and must change with it.

## The unreviewed label

Every result carries "AI estimate for information only. Not legal advice. Not
reviewed by a licensed professional." The wording is `UNREVIEWED_LABEL` in
`js/case-valuation-report.js` (live result and PDF) and `UNREVIEWED` in
`scripts/build_value_pages.ts` (published test results). No review workflow
exists, so nothing removes it.

## How the backtest runs

- Cases: `case_valuation_project/backtest/cases.json` (173 cases, all eight
  categories), each a verbatim excerpt of a published opinion with the award
  removed and the outcome stored separately.
- Runner: `scripts/backtest_case_valuation.py` sends each case to the **live**
  function with the automation secret, refuses any case whose award appears
  in its input, and writes one file per case to `backtest/results-<version>/`.
  It is started by hand from `.github/workflows/case-valuation-backtest.yml`
  and every call costs API money.
- Scoring: `scripts/score_backtest.py` writes `js/backtest-results-data.js`,
  which `case-valuation-calibration.html` draws in the browser and
  `scripts/build_value_pages.ts` bakes into `case-valuation.html` and the
  eight "what is it worth" pages during `prerender.yml`.
- Free checks: `scripts/replay_backtest.py` re-scores saved runs under a
  changed formula without calling the model.
- State on 2026-12-20: the newest version with a full published run is v4.3
  (47 cases). v4.4.2, the live version, has been run on one case; v6.1 on 25.
