// =========================================================
import { alnumKey, dedupeRepresentedFigures, issueRange, STRENGTH_BANDS, verifyFigure, type VerifiedFigure, verifyUnopposedMotion } from "./valuation-math.ts";
import { jurisdictionRules, stateCode } from "./state-rules.ts";
import { ACCRUAL_CLAIM_TYPES, capLineToRequest, type PricedIssue, statutoryInterest, statutoryRule, verifyAccrual, verifyFiled, verifyRequestIncludesInterest } from "./statutory-interest.ts";
import { dropLargeTotals, FIGURE_ROLES, type FigureRole, RENT_END_EVENTS, rentDue, type RoleFigure, seedFrom, simulateOutcomes, v6IssueRange, v6Spread, verifyInterest, verifyRentTerms } from "./valuation-v6.ts";
// CREdocket -- Case Value Calculator: AI document analysis
//
// COST-PROTECTION DESIGN -- read before changing the order of checks:
// 1. Verify the caller's identity from their Supabase auth token.
// 2. Compute their remaining credit balance: sum(credits_granted)
//    across every case_valuation_purchases row for this user, minus
//    all-time usage from case_valuation_analyses. Zero purchased ->
//    402 payment_required. Balance exhausted -> 402
//    no_credits_remaining. Either way, no Claude call is ever made.
//    (One-time credits are cumulative and never expire; a future
//    monthly-subscription plan_type would check usage within the
//    current billing period instead -- not wired up yet.)
// 3. Separately, a small daily burst cap (not tied to credits) guards
//    against a compromised account or scripting bug hammering this
//    endpoint faster than any real user would, even with real credits
//    remaining. Over the cap -> 429, no Claude call is ever made.
// 4. Only after BOTH checks pass does this function log the attempt
//    (consuming one credit) and call Claude. The log write happens
//    before the Claude call (reserving the slot), not after -- a
//    failed analysis still consumes a credit. That's a deliberate
//    choice: it's safer to slightly under-serve a legitimate user on
//    a bad day than to leave a retry loop able to mint free credits.
//
// ANALYSIS PIPELINE -- the AI does real, independent analysis; the
// deterministic engine is a secondary reference point, not a cage:
//   1. Extraction pass (Haiku 4.5, no thinking, structured JSON output)
//      -- pulls the same category-specific facts out of the uploaded
//      document that the manual-entry form on case-valuation.html asks
//      for by hand (see CATEGORY_FIELDS below, kept in sync with
//      QUESTIONS in js/case-valuation.js), plus which side the
//      document was filed by/represents. Cheap, used to (a) pre-fill
//      the manual form fields for review and (b) feed the deterministic
//      engine for a baseline figure.
//   2. The SAME deterministic rules engine the manual-entry tool uses
//      (ported below from js/case-valuation-engine.js) runs against the
//      extracted facts, producing a "baseline" estimate -- identical
//      math to the manual tool, useful as a mechanical cross-check, but
//      it can ONLY see the fixed set of checkbox-style fields per
//      category. It is passed to the next step as a reference data
//      point, not the final answer.
//   3. Comprehensive analysis pass (Opus 5, adaptive thinking, xhigh
//      effort, structured JSON output) -- this is the real analysis,
//      and the point of uploading a document instead of just filling
//      out the form. Reads the FULL original document text directly
//      (not the extracted checkbox facts) and reasons like a litigator
//      reviewing the file: identifies every claim, defense, and issue
//      actually present in the record -- not limited to what the fixed
//      baseline model's field set can capture -- and reaches its OWN
//      probability-weighted conclusion on exposure/recovery, which may
//      agree with, refine, or depart from the baseline. Grounding
//      requirement: it may cite ONLY real cases from that category's
//      full citation pool (collectCategoryCitationPool), copied exactly
//      by name -- never invents a citation. That's enforced twice: once
//      in the prompt, and again in code afterward (resolveCitations),
//      which drops any cited name that doesn't exactly match a real
//      entry rather than trusting the model's compliance. Framed
//      explicitly as a probability-weighted prediction, not styled as
//      an adjudication (see the system prompt below) -- preserves the
//      analytical depth while staying clear of unauthorized-practice-
//      of-law exposure.
//
// Model choice / cost: Haiku 4.5 extraction (~$0.02/analysis) + Opus 5
// comprehensive analysis at xhigh effort (larger prompt -- full document
// text plus the category's full citation pool -- and more output) runs
// roughly $0.15-0.40/analysis in Claude API cost, still healthy margin
// against a $4.90/credit price point ($49 / 10 credits). Drop the
// analysis model to claude-sonnet-5 below for a wider margin if needed;
// extraction should stay on Haiku regardless.
//
// Deploy: Supabase Dashboard -> Edge Functions -> case-valuation-analyze
//   -> Code tab -> select all, delete, paste this file's contents, deploy.
//
// Secrets needed (Dashboard -> Edge Functions -> Secrets, project-wide):
//   ANTHROPIC_API_KEY -- from console.anthropic.com, your own account.
//                        Not set -> this function 501s with a clear
//                        "not configured" message, the safe failure mode.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected automatically.
//
// DAILY_BURST_CAP below is a burst-abuse governor, separate from the
// actual credit balance -- adjust once real usage patterns are visible.
// =========================================================

import { createClient } from "npm:@supabase/supabase-js@2";
import { saveRun } from "./run-store.ts";
import Anthropic from "npm:@anthropic-ai/sdk@0.120";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const DAILY_BURST_CAP = 15;
// Server-side mirror of the browser's cap (js/case-valuation.js) -- never
// trust the client alone. 150,000 characters is about 75 pages. Raised from
// 50,000 on 2026-12-23 after timing real long documents: run time follows
// output length, not input length (see case_valuation_project/ARCHITECTURE.md).
const MAX_DOC_CHARS = 150000;
const MAX_DESCRIPTION_CHARS = 8000; // the user's own freeform case description -- shorter cap than documents, but still a real source of facts, never trust the client alone
const CASE_DATA_URL = "https://credocket.com/js/case-valuation-data.js";
// Sonnet 5 as of 2026-09-23: on Opus 5 the analysis pass ran past
// Supabase's 150-second request limit or its compute cap on roughly half
// of real-length inputs (see case_valuation_project/backtest/results/).
// Every response reports the model that produced it.
// The analysis model is a setting (build brief, Dec 2026): the ANALYSIS_MODEL
// secret switches it with no code change. Only a model listed here (each has
// a row in MODEL_PRICING_PER_MTOK below, so its cost is logged) is accepted;
// anything else, or no setting, keeps the default. A stronger model costs
// more per run and runs longer, so time it against the 400-second limit
// before setting it in production.
const DEFAULT_ANALYSIS_MODEL = "claude-sonnet-5";
const ANALYSIS_MODEL_CHOICES = [DEFAULT_ANALYSIS_MODEL, "claude-opus-5"];
const ANALYSIS_MODEL_SETTING = (Deno.env.get("ANALYSIS_MODEL") ?? "").trim();
const NARRATIVE_MODEL = ANALYSIS_MODEL_CHOICES.includes(ANALYSIS_MODEL_SETTING) ? ANALYSIS_MODEL_SETTING : DEFAULT_ANALYSIS_MODEL;
if (ANALYSIS_MODEL_SETTING && ANALYSIS_MODEL_SETTING !== NARRATIVE_MODEL) {
  console.error(`ANALYSIS_MODEL "${ANALYSIS_MODEL_SETTING}" is not an allowed choice; using ${NARRATIVE_MODEL}`);
}
// Analysis revision, reported on every response so calibration results
// are attributed to the prompt/schema version that produced them.
// v2 (2026-09-23): liability floor for conceded claims, per-issue
// supported ceiling as the range top, mitigation discount only on
// evidence, represented party's own claims when valuing a defendant,
// and opposing claims netted with an enforced negative sign.
// v4.4.1 (2026-12-05, Jeff approved after a free replay of the saved runs):
// an issue the model marks as not pursued carries no value, and when the
// amount requested already includes interest (verified quote) the value
// plus the statutory-interest line stays within that amount.
// v4.4.2 (2026-12-05, Jeff): a claim covered by a summary-judgment motion the
// other side did not oppose (verified quote) is carried at 100%.
const ANALYSIS_VERSION = "v4.4.2";

// v4.5 candidate (2026-10-17, Jeff approved testing): three instructions from
// the miss analysis in ops/calculator-proposals.md. Until the backtest shows
// they help, they apply ONLY to secret-authenticated backtest requests that
// send promptVariant "v4.5"; every live analysis stays on ANALYSIS_VERSION.
const V45_VARIANT = "v4.5";
// v6 candidate (2026-10-17, Jeff: build the rebuild before going live): v4.5's
// instructions plus figure roles and interest terms the code turns into
// damages (valuation-v6.ts), outcome scenarios, and a decline when a fact
// the value turns on is missing. Backtest requests sending promptVariant
// "v6" only, until tested.
const V6_VARIANT = "v6";
const v6Rules = (asOf: string) =>
  "FIGURE ROLES AND INTEREST (v6): give every figure a role. 'amount': part of what is owed or claimed (rent, principal, repair cost, lost profits, severance damages). 'credit': money that reduces the claim (payments received, foreclosure or sale proceeds, the value of collateral credited against the debt, a security deposit held, a setoff). 'cap': a contractual or statutory limit on recovery (a guaranty limited to a stated amount). 'before_value' and 'after_value': the property's value before and after a taking or damage, one figure per appraisal or witness. The system computes the result in code: amounts plus interest, less credits, within any cap; in a taking, before-value minus after-value. Never net a credit into an amount yourself, and never list a before-taking value as an 'amount'. " +
  "In a partial taking, the value of the land actually taken IS an 'amount': when the record gives a per-acre or per-square-foot value and the area taken, list it as rate x periods (the per-unit value as the rate, the acres or square feet taken as the periods), one figure per appraisal, basis 'competing'. Use before/after values for damage to the remainder. " +
  "INTEREST: when the record states an interest rate (contract, default or statutory) and the date it runs from for a claim, set that issue's interest with ratePercent, fromDate (YYYY-MM-DD), and a verbatim rateQuote and dateQuote copied from the materials; otherwise null. The system accrues simple interest to the valuation date, " + asOf + "; do not compute interest yourself, and do not also list accrued interest as an amount when you give the rate and date. ";
// v6.1 (2026-10-19): rules from the v6 miss analysis (43 of 65 won-money
// backtest cases missed by more than 25%; ops/calculator-proposals.md).
// Jeff, 2026-10-19: offers and demands "have absolutely no bearing on what a
// case is worth" -- value comes from each side's evidence.
const V61_RULES =
  "WHAT COUNTS AS A VALUE FIGURE (v6.1): a dollar figure is a value figure only if it is evidence of what is owed or what the loss is: a contract, lease or invoice amount, a documented cost, an appraisal or expert opinion admitted or offered as testimony, an owner's own opinion of value given as testimony, a ledger or computation in the record. NEVER give any of these the role 'amount', 'before_value' or 'after_value': a settlement offer or counteroffer; a statutory final offer or final demand (e.g. Cal. Code Civ. Proc. 1250.410, offers of judgment, proposals for settlement, section 998 offers); a pre-suit or settlement demand; the amount prayed for in a complaint or an ad damnum; a closing-argument request; a superseded commissioners' or special commissioners' award; the condemnor's deposit or advance payment (that is a 'credit' if the owner already received it, never a value); and the opinion of any witness the record says was excluded or not allowed to testify on value. A party's own stated request still goes in requestedReliefCeiling (it caps that side), but never in an issue's figures. " +
  "RATES AND PERIODS (v6.1): a figure stated per month, per year, per acre or per square foot is a rate, never a lump sum: price it as rate x periods, with periods taken from the record. End the period where the record ends the obligation: the date the landlord sold the premises or retook possession, the date of reletting, the lease's end, the end of the blight or delay period the record describes. Never add a rate to a lump-sum figure. " +
  "ALTERNATIVES ARE NOT ADDITIONS (v6.1): different calculations of the same loss -- by different experts, methods or measures (lost profits computed three ways; cost of repair vs. diminution in value; two appraisals) -- go in ONE issue with basis 'competing', never 'itemized'. Rival legal theories of recovery for the same money that turn on how a contract clause or statute is read (acceleration of all future rent vs. only the deficiency to date) are separate issues, each with its own strength band judged against the quoted clause. Never count the same money twice: a demand to replenish a security deposit already applied to rent that is shown net of that deposit; a property's purchase price beside its current value (the loss is at most the difference); a total beside the parts that make it up; a lien foreclosure securing the same debt as the contract claim. " +
  "BEFORE AND AFTER VALUES (v6.1): list each appraiser's or witness's before_value immediately followed by that same witness's after_value; the system pairs them in that order. " +
  "STRENGTH WHEN THE TEXT DECIDES IT (v6.1): when the quoted lease, contract, statute or controlling rule in the materials squarely decides an issue, do not default to 'even'. Rate it 'conceded' or 'strong' when the text supports the represented side (a breach the other side admits; a forfeiture clause that operates only at the landlord's option and the landlord never exercised it) and 'weak' when the text bars it (a damages category a controlling rule excludes; an owner's value resting on a sale the record shows was unwound or tax-credit driven). " +
  "MULTIPLE DAMAGES (v6.1): for a statutory double or treble damages claim (e.g. Mass. G.L. c. 93A, state deceptive-practices statutes), price only the added portion in its own issue: rate = the base figure (quoted), periods = the multiplier minus one (1 for double, 2 for treble), rated by how likely the required finding (knowing, willful, bad faith) is on this record. The base amount stays in the underlying claim. " +
  "RENT FORMULA (v6.2): for every claim for rent -- unpaid rent, holdover rent, accelerated or future rent -- fill rentTerms instead of computing the rent yourself: the monthly rent with a verbatim quote stating it, the first unpaid date with a quote, and what ends the period with its date and quote: possession_retaken, premises_sold, relet, lease_end (future rent to the end of the term, only for an acceleration or future-damages claim), or valuation_date when rent is still accruing. If the premises were relet, add the reletting rent and its start date with quotes; the system subtracts it. The system counts the months and computes the rent; any rent 'amount' figures you also list on that issue are replaced. Late fees, utilities, taxes and repair costs stay ordinary figures (put them on their own issue). Leave rentTerms null for every other kind of issue. " +
  "SCOPE OF WHAT IS PRICED (v6.1): price only the measures of damages the represented side's pleaded claims actually seek, and only claims between the represented party and the opposing party -- a debt the represented party owes its own subcontractor or a third party is not an offset against what the opposing party owes it. A formula input (a tax base, an assessed value used in a rent formula, a price per unit standing alone) is not a damages figure. In a contribution, indemnity-allocation or equitable-apportionment claim among responsible parties, the represented side recovers a share, not all of its costs: mark the cost figure disputed and rate the issue no higher than 'favorable' unless the record states the allocation; costs not yet incurred are not damages to date. ";

const V45_RULES =
  "WHAT A FIGURE IS WORTH (v4.5): a figure being true is not the same as it being awarded. The strength band you choose for an issue is the probability that its figure is actually awarded as damages under the theory that governs -- not whether the figure itself is accurate or undisputed. A loan's face amount, a demand, a prayer for punitive damages, a billed rent total or the capital investors put in are facts about what was owed, asked for or invested. Before rating such an issue 'conceded', 'strong' or 'favorable', check the record for (a) any count that was abandoned, dismissed, withdrawn or superseded -- an abandoned count is not an issue at all -- and (b) any rule the record states or plainly implicates that measures or caps recovery differently: rent recoverable only through repossession after an eviction rather than for the rest of the term, a guaranty limited to a stated amount or to carve-out losses, credits for payments, sale proceeds or collateral value, a securities-damages measure based on price decline rather than capital raised, punitive damages that need findings the record does not show. Where such a rule applies, price the issue on the figure the rule produces if the record states one, lower the band, or add a separate offsetting issue with its own quoted figures. Never let the largest figure in the record become the ceiling merely because it is the largest. " +
  "VALUATION DISPUTES (v4.5): when the dispute is over what property is worth -- a condemnation or partial taking, an appraisal dispute, a fair-value offset -- search the whole record for EVERY side's valuation figure (each appraiser's number, the condemning authority's offer or advance payment, the owner's claim) and put them on the same issue with basis 'competing'. If you can find only one side's figure, say so in the issue's note ('opposing valuation not found in record') and do not rate that one-sided figure above 'favorable'. In a partial taking, the before-taking value of the whole parcel is NOT the compensation: compensation is the loss in value (before-taking value less after-taking value, including severance damage to the remainder) plus any separately compensable items. If the record gives no after-taking value or damages figure, do not price the before-taking value as the award; price only figures that measure the loss, and name the missing figure. " +
  "EVERY CLAIM, EVERY WINNING THEORY (v4.5): when the record describes several consolidated actions, notes, guaranties or claims ('all four actions', 'each of the three notes'), list and price each one as its own issue rather than only the largest. When the represented side asserts its own affirmative claim or counterclaim, it must have its own priced issue in addition to any issue for the other side's claims against it: the represented side can win on its own theory, not only by defeating the other side's. ";
// v6.1: v6 keeps the v4.5 rules except the instruction to treat the
// condemnor's offer or advance payment and the owner's claim as valuation
// figures (Caltrans v. Acosta's $150,000 final offer set the low end; Elpa's
// $2M ad damnum set the high end). v4.5 itself is left unchanged so its
// saved results stay reproducible.
const V45_RULES_FOR_V6 = V45_RULES.replace(
  "(each appraiser's number, the condemning authority's offer or advance payment, the owner's claim)",
  "(each appraiser's or valuation witness's opinion of value, including an owner's own opinion given as testimony -- never an offer, deposit, demand or pleaded amount)",
);
if (V45_RULES_FOR_V6 === V45_RULES) console.error("V45_RULES_FOR_V6: the v4.5 valuation sentence changed; the v6 replacement no longer applies");
const EXTRACTION_MODEL = "claude-haiku-4-5";

// Per-million-token pricing, for the cost-estimate logging below only --
// keep in sync with https://claude.com/pricing if pricing changes. Not
// used for anything user-facing or billing-critical, purely visibility
// into real per-analysis Claude API spend (the in-code estimate above --
// "$0.15-0.40/analysis" -- predates the effort/max_tokens tuning further
// down and was never based on measured tokens).
const MODEL_PRICING_PER_MTOK: Record<string, { input: number; output: number }> = {
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};
function logUsage(
  label: string,
  model: string,
  usage: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | undefined,
): number {
  const inTok = usage?.input_tokens ?? 0;
  const outTok = usage?.output_tokens ?? 0;
  // Cache reads bill at 0.1x the input rate, cache writes at 1.25x.
  const cacheRead = usage?.cache_read_input_tokens ?? 0;
  const cacheWrite = usage?.cache_creation_input_tokens ?? 0;
  const pricing = MODEL_PRICING_PER_MTOK[model];
  const cost = pricing
    ? ((inTok + cacheRead * 0.1 + cacheWrite * 1.25) / 1_000_000) * pricing.input + (outTok / 1_000_000) * pricing.output
    : 0;
  console.log(`[cv-cost] ${label} model=${model} input_tokens=${inTok} cache_read=${cacheRead} cache_write=${cacheWrite} output_tokens=${outTok} est_cost=$${cost.toFixed(4)}`);
  return cost;
}

// Local testing (2026-10-17, Jeff: "run the model testing locally so we
// don't incur supabase charges until we are ready for it to go live"):
// scripts/run_local_calculator.sh runs this file with Deno on the Mac. With
// LOCAL_CITATIONS_FILE set (never in production) the citation bench and the
// public case data are read from local files and contributed settlements are
// skipped, so a local run makes no Supabase calls; it still calls the
// Anthropic API, which is where each analysis costs money.
const LOCAL_CITATIONS_FILE = Deno.env.get("LOCAL_CITATIONS_FILE") ?? "";
const LOCAL_CASE_DATA_FILE = Deno.env.get("LOCAL_CASE_DATA_FILE") ?? "";

const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);

// A user-linked key (local testing) must name the workspace to bill.
const ANTHROPIC_WORKSPACE_ID = Deno.env.get("ANTHROPIC_WORKSPACE_ID") ?? "";
const anthropic = ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: ANTHROPIC_API_KEY, ...(ANTHROPIC_WORKSPACE_ID ? { defaultHeaders: { "anthropic-workspace-id": ANTHROPIC_WORKSPACE_ID } } : {}) })
  : null;

// Browser CORS -- this function is called cross-origin, from
// credocket.com's own JS, to a *.supabase.co URL. Without these headers
// every call fails at the preflight OPTIONS request before this function's
// own logic ever runs, surfacing to the browser as a bare "NetworkError
// when attempting to fetch resource" / "Failed to fetch" -- no HTTP status,
// no response body, nothing this function's own error handling can catch
// or explain, because the browser never lets the real request through.
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

// =========================================================
// Case data (spec + real citations + state-law modifiers) -- fetched
// live from the deployed site rather than duplicated here, so this
// function never drifts out of sync with the ~2,300-line dataset the
// manual-entry tool ships (regenerated by the digest/research process
// independently of this file). Cached per warm instance.
// =========================================================
type CaseData = {
  spec: { categories: Record<string, { label: string; roles: { sideA: string; sideB: string }; claimTypes: Record<string, { side: string }> }> };
  // sourceUrl is the real field on ~91% of entries; url survives only on a
  // small legacy minority -- both accepted since the frontend reads
  // sourceUrl first, falling back to url (fixed 2026-09-13; this type
  // previously claimed `url` only, which no code ever actually enforced
  // at runtime and silently left the majority of citations' links unrendered).
  citations: Record<string, { caseName: string; sourceUrl?: string; url?: string; year?: number; dollarAmount?: number; confidence?: "high" | "medium" | "low"; citation?: string; outcome?: string; jurisdiction?: string; notes?: string }[]>;
  stateLawModifiers: Record<string, {
    mitigationDuty?: string; holdoverStatutoryPenalty?: boolean; selfHelpAvailable?: string;
    wrongfulLockoutRemedyType?: string; wrongfulLockoutRemedyValue?: number | null; wrongfulLockoutCitation?: string;
  }>;
  premisesLiabilityStateModifiers?: Record<string, {
    faultRule?: string; faultRuleCitation?: string;
    punitiveDamagesStandard?: string; punitiveDamagesCap?: string;
    openAndObviousDoctrine?: string; openAndObviousRule?: string; openAndObviousCitation?: string;
    negligentSecurityForeseeabilityTest?: string; negligentSecurityTestNormalized?: string; negligentSecurityCitation?: string;
    modeOfOperationRuleAdopted?: boolean | "partial"; modeOfOperationCitation?: string;
    premisesLiabilityDistinctFromOrdinaryNegligence?: boolean; premisesLiabilityDistinctNote?: string;
  }>;
  foreclosureStateModifiers?: Record<string, {
    nonJudicialDominant?: boolean;
    deficiencyBarredIfNonJudicial?: boolean;
    deficiencyConditionalIfNonJudicial?: boolean;
    deficiencyBarredForBorrowerButGuarantorAvailable?: boolean;
    fairValueOffsetApplies?: boolean;
    procedureTrap?: string | null;
    citation?: string;
    note?: string;
  }>;
  constructionIndemnityStateModifiers?: Record<string, {
    indemnityForm?: "broad" | "broad-capped" | "intermediate" | "limited";
    citation?: string;
    confidence?: string;
    note?: string;
  }>;
  // Optional, deliberately empty until real market data is researched --
  // see the long comment on this key in js/case-valuation-data.js.
  leaseMitigationReference?: Record<string, {
    reLeaseMonthsRange: [number, number];
    rentChangeRange: [number, number];
    asOfDate: string;
    source: string;
    sourceUrl: string;
  }>;
};

let cachedCaseData: CaseData | null = null;
async function loadCaseData(): Promise<CaseData> {
  if (cachedCaseData) return cachedCaseData;
  let raw: string;
  if (LOCAL_CASE_DATA_FILE) {
    raw = await Deno.readTextFile(LOCAL_CASE_DATA_FILE);
  } else {
    const res = await fetch(CASE_DATA_URL);
    if (!res.ok) throw new Error(`Could not load case data (${res.status})`);
    raw = await res.text();
  }
  // js/case-valuation-data.js is genuine JavaScript (`const
  // CASE_VALUATION_DATA = {...};`), not JSON -- it contains legitimate JS
  // block comments between some top-level keys (e.g. before
  // stateLawModifiers), which is valid JS but breaks JSON.parse outright.
  // A naive text-slice + JSON.parse here appeared to work only because
  // cachedCaseData masked it between cold starts -- the moment a redeploy
  // forces a fresh fetch, it throws "Expected double-quoted property
  // name" on the first comment it hits, for every category, not just a
  // newly added one. Execute the file as real JavaScript instead of
  // force-fitting it through JSON.parse, so any valid JS syntax in it
  // (comments, trailing commas, etc.) is handled correctly.
  const fn = new Function(`${raw}\nreturn CASE_VALUATION_DATA;`);
  const publicData = fn() as Omit<CaseData, "citations">;

  // SECURITY (2026-09): the actual case-citation bench (real
  // settlement/verdict outcomes with dollar amounts and sources) used to
  // live inside the public file fetched above -- which meant the entire
  // proprietary research asset grounding this tool was one unauthenticated
  // `curl` away from anyone. It's now a private, RLS-locked table
  // (`private_case_citations`) readable only by this service-role client,
  // never by the anon/publishable key or an end user's session. The public
  // file above still holds the state-law-modifier tables and the
  // category/claimType spec -- real research too, but a restatement of
  // public law, not the hard-won dataset -- and several free guide pages
  // still fetch it directly client-side for exactly that content.
  if (LOCAL_CITATIONS_FILE) {
    cachedCaseData = { ...publicData, citations: JSON.parse(await Deno.readTextFile(LOCAL_CITATIONS_FILE)) } as CaseData;
    return cachedCaseData;
  }
  const { data: citationsRow, error: citationsErr } = await supabaseAdmin
    .from("private_case_citations")
    .select("citations")
    .eq("id", "main")
    .single();
  if (citationsErr || !citationsRow) {
    throw new Error(
      `Could not load private case citations (run the private_case_citations migration if this is a fresh project): ${citationsErr?.message ?? "no row found"}`
    );
  }

  cachedCaseData = { ...publicData, citations: citationsRow.citations } as CaseData;
  return cachedCaseData;
}

// =========================================================
// Contributed settlement benchmarks -- reviewer-approved real outcomes
// submitted through contribute-settlement.html (see
// case_valuation_project/schema_settlement_contributions.sql), NOT the
// curated case-law citation bench above. These are actual settled dollar
// amounts from real matters, which is a materially different (and
// arguably more representative -- published case law skews toward
// disputes that escalated far enough to generate a written opinion)
// calibration signal than case-law outcomes alone.
//
// Queried directly against the base table with the service-role client
// (bypassing RLS), not through the public get_settlement_benchmarks()
// RPC -- that RPC exists for the anon-safe aggregate display on the
// contribute page and enforces its own `count(*) >= 3` floor for the
// same de-anonymization reason applied here. We re-apply the identical
// floor server-side: below 3 approved contributions for a
// category/state slice, a single contributor's real settlement could be
// reverse-identified from the "benchmark" the model quotes back in a
// user-facing report, so we omit it entirely rather than expose a thin
// slice. Matches on category + state only (not property type -- the
// calculator doesn't currently extract that fact) so it degrades to "no
// match" rather than a wrong one.
type SettlementBenchmark = { count: number; median: number; min: number; max: number; drivers: string[] };
async function loadSettlementBenchmarks(category: string, state: string | undefined): Promise<SettlementBenchmark | null> {
  if (LOCAL_CITATIONS_FILE) return null; // local testing: no Supabase
  let query = supabaseAdmin
    .from("settlement_contributions")
    .select("settled_amount, key_factual_drivers")
    .eq("status", "approved")
    .eq("category", category)
    .not("settled_amount", "is", null);
  query = state ? query.eq("jurisdiction", state) : query.is("jurisdiction", null);
  const { data, error } = await query;
  if (error || !data || data.length < 3) return null;

  const amounts = data.map((r) => Number(r.settled_amount)).sort((a, b) => a - b);
  const mid = Math.floor(amounts.length / 2);
  const median = amounts.length % 2 === 0 ? (amounts[mid - 1] + amounts[mid]) / 2 : amounts[mid];
  const drivers = data.map((r) => r.key_factual_drivers).filter((d): d is string => !!d).slice(0, 5);
  return { count: amounts.length, median, min: amounts[0], max: amounts[amounts.length - 1], drivers };
}

// =========================================================
// Deterministic valuation engine -- a straight port of
// js/case-valuation-engine.js. KEEP THESE IN SYNC: if the rules
// engine changes on the client, mirror the change here too, or the
// AI-assisted path and the manual-entry path will silently disagree.
// =========================================================
type Facts = Record<string, unknown>;
type Claim = {
  claimKey: string;
  label: string;
  probability: [number, number];
  damagesRange: [number, number] | null;
  expectedValueRange: [number, number] | null;
  note: string;
  isBenchmark: boolean;
  citations: CaseData["citations"][string];
};

function num(f: Facts, k: string): number {
  const v = f[k];
  return typeof v === "number" && !Number.isNaN(v) ? v : 0;
}
function bool(f: Facts, k: string): boolean {
  return f[k] === true;
}
function str(f: Facts, k: string): string | undefined {
  const v = f[k];
  return typeof v === "string" ? v : undefined;
}

// Present value of a level (non-escalating) monthly payment stream --
// standard ordinary-annuity PV formula. `totalUndiscounted` is the sum of
// all payments over `months`; converted to an implied level monthly
// payment internally. Required once future rent is accelerated (see the
// cited case in accelerated_rent's citations).
function pvOfLevelStream(totalUndiscounted: number, months: number, annualRate: number): number {
  if (!months || totalUndiscounted <= 0) return 0;
  const monthlyAmt = totalUndiscounted / months;
  const r = annualRate / 12;
  if (r === 0) return totalUndiscounted;
  return monthlyAmt * (1 - Math.pow(1 + r, -months)) / r;
}

// State-specific wrongful-lockout statutory remedy: branches on the actual
// remedy MECHANISM for the property's state (multiplier / per-day penalty /
// statutory floor / actual-damages-only), rather than assuming every state
// uses the same enhancement. Mirrors js/case-valuation-engine.js.
function computeWrongfulLockoutDamages(f: Facts): { low: number; high: number; note: string } {
  const actual = num(f, "wrongfulLockoutDamages");
  const type = str(f, "wrongfulLockoutRemedyType");
  const value = f.wrongfulLockoutRemedyValue;
  const numValue = typeof value === "number" ? value : 0;
  const citation = str(f, "wrongfulLockoutCitation");
  const citeSuffix = citation ? ` (${citation})` : "";
  if (type === "multiplier" && numValue) {
    return { low: actual, high: actual * numValue, note: `State statute allows up to a ${numValue}x multiplier on these damages${citeSuffix}.` };
  }
  if (type === "per-day" && numValue) {
    const days = num(f, "daysLockedOut");
    if (!(days > 0)) {
      return { low: actual, high: actual * 1.15, note: `This state has a $${numValue}/day statutory penalty${citeSuffix} -- enter days locked out to include it; showing actual damages only for now.` };
    }
    const penalty = numValue * days;
    return { low: actual + penalty, high: actual * 1.25 + penalty, note: `Adds a $${numValue}/day statutory penalty over ${days} day(s)${citeSuffix}.` };
  }
  if (type === "floor" && numValue) {
    const floorAmt = Math.max(num(f, "monthlyRent"), numValue);
    return { low: actual + floorAmt, high: actual + floorAmt, note: `Adds the statutory floor -- the greater of one month's rent or $${numValue}${citeSuffix}.` };
  }
  return { low: actual, high: actual * 1.15, note: `No confirmed state statutory enhancement — actual damages only (conservative default)${citeSuffix}.` };
}

// Posture-tiered flat-dollar attorney's-fee model -- fees are driven by
// procedural effort, not claim size, per counsel-of-record review. Mirrors
// js/case-valuation-engine.js. Shared across lease-disputes and
// lending-foreclosure.
function feesByPosture(f: Facts, isContested: boolean): [number, number, string] {
  let posture = str(f, "litigationPosture");
  if (!posture) posture = isContested ? "contested-msj" : "answered-passive";
  const tiers: Record<string, [number, number, string]> = {
    "default": [5000, 10000, "no response filed -- default judgment"],
    "answered-passive": [15000, 25000, "an answer was filed but the matter wasn't actively contested"],
    "contested-msj": [20000, 45000, "actively contested, resolved on summary judgment"],
    "trial": [50000, 200000, "went to trial"],
  };
  const [low, high, label] = tiers[posture] || tiers["contested-msj"];
  return [low, high, `Posture-tiered flat-dollar estimate (${label}) -- fees are driven by procedural effort, not claim size, for a typical matter in this range; a large or unusually complex matter can run higher.`];
}

function makeResult(
  citations: CaseData["citations"],
  claimKey: string, label: string, probRange: [number, number],
  damagesLow: number | null, damagesHigh: number | null, note?: string, isBenchmark?: boolean,
): Claim {
  return {
    claimKey, label,
    probability: probRange,
    damagesRange: damagesLow != null ? [damagesLow, damagesHigh as number] : null,
    expectedValueRange: damagesLow != null ? [probRange[0] * damagesLow, probRange[1] * (damagesHigh as number)] : null,
    note: note || "",
    isBenchmark: !!isBenchmark,
    citations: citations[claimKey] || [],
  };
}

// Projects a real dollar mitigation offset instead of the flat percentage
// haircut below, given an actual (or actually-sourced) re-lease timeline
// and new rent: full rent still accrues against the defaulting tenant for
// the vacancy months before a replacement is found, then only the
// shortfall (if any) between the old and new rent accrues for the
// remainder of the old lease's term.
function computeMitigatedNetFutureRent(monthlyRent: number, remainingMonths: number, reLeaseMonths: number, newMonthlyRent: number): number {
  const vacantMonths = Math.min(remainingMonths, Math.max(0, reLeaseMonths));
  const postReLeaseMonths = Math.max(0, remainingMonths - vacantMonths);
  const shortfallPerMonth = Math.max(0, monthlyRent - Math.max(0, newMonthlyRent));
  return vacantMonths * monthlyRent + postReLeaseMonths * shortfallPerMonth;
}

// Optional, deliberately empty until real market data is researched -- see
// the long comment on leaseMitigationReference in js/case-valuation-data.js.
// Returns null (not a guess) whenever no entry exists for this state/
// property-type pair, which is every lookup today.
function lookupMitigationReference(data: CaseData, stateVal: string, propertyType: string) {
  if (!stateVal || !propertyType) return null;
  const entry = data.leaseMitigationReference?.[`${stateVal}|${propertyType}`];
  return entry || null;
}

function evalLeaseDisputes(f: Facts, cit: CaseData["citations"], data: CaseData): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string, b?: boolean) => R2(cit, k, l, p, lo, hi, n, b);
  if (num(f, "unpaidRentAmount") > 0) {
    let p: [number, number] = [0.90, 0.97];
    if (bool(f, "tenantDisputesDebt")) p = [0.55, 0.75];
    else if (f.hasWrittenLease === false) p = [0.40, 0.60];
    out.push(R("unpaid_rent", "Unpaid Rent", p, num(f, "unpaidRentAmount"), num(f, "unpaidRentAmount")));
  }
  if (bool(f, "leaseTerminated") && num(f, "remainingMonths") > 0 && num(f, "monthlyRent") > 0) {
    const p: [number, number] = str(f, "hasAccelerationClause") === "yes" ? [0.65, 0.90] : [0.15, 0.30];
    const grossFutureRent = num(f, "remainingMonths") * num(f, "monthlyRent");
    // Net of actual/anticipated replacement-tenant rent (dollar-for-dollar,
    // BEFORE discounting) if re-let; otherwise, in priority order: (1) the
    // user's own broker-supplied re-lease estimate, (2) a real, sourced
    // market reference for this state/property type if one has actually
    // been researched (leaseMitigationReference -- empty today), (3) the
    // original flat mitigation-uncertainty haircut, unchanged, as the
    // final fallback when none of the above exist.
    let netLow = grossFutureRent, netHigh = grossFutureRent;
    let mitigationNote = "";
    if (bool(f, "hasRelet") && num(f, "reletRentAmount") >= 0) {
      netLow = netHigh = Math.max(0, grossFutureRent - num(f, "reletRentAmount"));
      mitigationNote = " Net of actual/anticipated replacement-tenant rent.";
    } else if (num(f, "mitigationReleaseMonths") > 0 && num(f, "mitigationNewMonthlyRent") >= 0) {
      const net = computeMitigatedNetFutureRent(num(f, "monthlyRent"), num(f, "remainingMonths"), num(f, "mitigationReleaseMonths"), num(f, "mitigationNewMonthlyRent"));
      netLow = netHigh = net;
      mitigationNote = ` Net of your own re-lease estimate (${num(f, "mitigationReleaseMonths")} month(s) to re-lease at $${num(f, "mitigationNewMonthlyRent").toLocaleString("en-US")}/month) rather than a generic mitigation haircut.`;
    } else {
      const ref = lookupMitigationReference(data, str(f, "state") || "", str(f, "mitigationPropertyType") || "");
      if (ref) {
        const scenario = (reLeaseMonths: number, rentChange: number) =>
          computeMitigatedNetFutureRent(num(f, "monthlyRent"), num(f, "remainingMonths"), reLeaseMonths, num(f, "monthlyRent") * (1 + rentChange));
        const a = scenario(ref.reLeaseMonthsRange[0], ref.rentChangeRange[1]);
        const b = scenario(ref.reLeaseMonthsRange[1], ref.rentChangeRange[0]);
        netLow = Math.min(a, b); netHigh = Math.max(a, b);
        mitigationNote = ` Net of a sourced market re-lease reference for this property type/state (${ref.source}, as of ${ref.asOfDate}) rather than a generic mitigation haircut -- a directional market range, not case-specific evidence.`;
      } else if (str(f, "mitigationDuty") === "Yes") {
        netLow = grossFutureRent * 0.80; netHigh = grossFutureRent * 0.98;
      } else if (str(f, "mitigationDuty") === "Unclear") {
        netLow = grossFutureRent * 0.88; netHigh = grossFutureRent;
      }
    }
    // Present-value discount (5%-9% annual) -- required once future rent is
    // accelerated; see the cited case, which used a 6.0% rate reflecting the
    // anticipated creditworthiness of a replacement tenant.
    const low = pvOfLevelStream(netLow, num(f, "remainingMonths"), 0.09);
    const high = pvOfLevelStream(netHigh, num(f, "remainingMonths"), 0.05);
    out.push(R("accelerated_rent", "Accelerated / Future Rent", p, Math.max(0, low), Math.max(0, high),
      "Discounted to present value using a 5%-9% annual rate range (industry/court practice, not a flat percentage haircut)." + mitigationNote));
  }
  if (num(f, "releaseWorkCosts") > 0) {
    out.push(R("releasing_mitigation_costs", "Re-Leasing / Mitigation Costs", [0.60, 0.85],
      num(f, "releaseWorkCosts") * 0.85, num(f, "releaseWorkCosts"),
      "Landlord's work, tenant-improvement allowances, and leasing commissions incurred to re-lease the space -- usually actual, invoiced costs, so recovery tends to run close to the amount claimed."));
  }
  if (bool(f, "heldOverAfterTerm") && bool(f, "holdoverStatutoryPenalty") && num(f, "monthlyRent") > 0 && num(f, "holdoverMonths") > 0) {
    out.push(R("holdover_damages", "Statutory Holdover Damages", [0.80, 0.95],
      num(f, "monthlyRent") * 1.5 * num(f, "holdoverMonths"), num(f, "monthlyRent") * 2 * num(f, "holdoverMonths"),
      "Per counsel-of-record review: highly fact/lease specific, but a flat 3x multiplier is uncommon in practice; 1.5x-2x is more realistic. Also note a holdover fact pattern is a relatively rare subtype of lease dispute -- most lease disputes are nonpayment or abandonment, not holdover."));
  }
  if (num(f, "propertyDamageAmount") > 0) {
    out.push(R("property_damage", "Property Damage / Repairs", [0.70, 0.90],
      num(f, "propertyDamageAmount") * 0.80, num(f, "propertyDamageAmount") * 0.90,
      "Reduced for a typical 10-20% normal-wear-and-tear haircut."));
  }
  if (bool(f, "selfHelpUsed")) {
    const sh = str(f, "selfHelpAvailable");
    let p: [number, number];
    if (sh === "Not Available") p = [0.85, 0.95];
    else if ((sh === "Available" || sh === "Conditional") && str(f, "selfHelpProcessFollowed") === "yes") p = [0.10, 0.25];
    else if (sh === "Conditional" && str(f, "selfHelpProcessFollowed") === "no") p = [0.60, 0.80];
    else p = [0.30, 0.60];
    if (num(f, "wrongfulLockoutDamages") > 0) {
      const enhanced = computeWrongfulLockoutDamages(f);
      out.push(R("wrongful_lockout", "Wrongful Eviction / Unlawful Lockout", p,
        enhanced.low, enhanced.high, enhanced.note));
    } else {
      out.push(R("wrongful_lockout", "Wrongful Eviction / Unlawful Lockout", p, null, null,
        "No damages amount entered -- probability shown reflects state self-help law and whether statutory process was followed."));
    }
    if (bool(f, "selfHelpDisruptedThirdPartyContracts") && num(f, "lostProfitsFromInterference") > 0) {
      out.push(R("tortious_interference_lost_profits", "Tortious Interference with Contract (Lost Profits)", [0.25, 0.55],
        num(f, "lostProfitsFromInterference") * 0.4, num(f, "lostProfitsFromInterference") * 0.9,
        "A separate theory from the wrongful-lockout claim above: if the lockout disrupted the tenant's contracts with its own customers, suppliers, or employees (not just its occupancy), that can independently support tortious interference with contract, opening lost-profits exposure. Requires proving intent/improper means and a specific disrupted business expectancy -- fact-intensive, no case citation grounded here yet."));
    }
  }
  if (bool(f, "repairFailureOrInterferenceClaimed")) {
    const p: [number, number] = bool(f, "gaveCureNoticeLandlordFailedToAct") ? [0.50, 0.80] : [0.40, 0.65];
    out.push(R("quiet_enjoyment_breach", "Breach of Quiet Enjoyment / Constructive Eviction", p, null, null,
      "Fact-intensive claim, informed by comparable cases rather than a formula -- see cited cases."));
  }
  // Implied warranty of SUITABILITY (not "habitability" -- that residential
  // doctrine has NOT been extended to commercial leases in the large
  // majority of U.S. jurisdictions; the traditional "caveat lessee" rule
  // still governs commercial tenancies absent express lease language).
  // Texas is the clearly-confirmed exception: Davidow v. Inwood North
  // Professional Group-Phase I, 747 S.W.2d 373 (Tex. 1988), holds a
  // commercial landlord impliedly warrants that, at the lease's inception,
  // there were no latent defects vital to the premises' intended commercial
  // use, and that those essential facilities will remain suitable --
  // Davidow further makes the tenant's rent obligation and that warranty
  // MUTUALLY DEPENDENT, so a real breach can excuse withheld rent rather
  // than requiring a separate affirmative damages suit. Davidow also treats
  // this as a DEFAULT, WAIVABLE term the parties can displace by express
  // lease language. Outside Texas, general secondary sources describe only
  // scattered, unconfirmed jurisdictional movement toward an implied-
  // suitability theory -- not confirmed here to at least medium confidence
  // for any specific other state, so this is modeled as a Texas-specific
  // claim and a longshot everywhere else, rather than inventing a broader
  // "habitability" theory commercial lease law doesn't actually support.
  if (bool(f, "impliedWarrantyOfSuitabilityAlleged")) {
    const state = str(f, "state");
    const amount = num(f, "suitabilityRepairCostOrRentWithheld");
    const waived = str(f, "suitabilityWarrantyWaivedByLease");
    let p: [number, number];
    let note: string;
    if (state === "Texas") {
      if (waived === "yes") {
        p = [0.10, 0.25];
        note = "Texas recognizes an implied warranty of suitability for commercial leases (Davidow v. Inwood North Professional Group-Phase I, 747 S.W.2d 373 (Tex. 1988)), but Davidow treats it as a default term the parties can waive or modify by express lease language -- an express provision addressing this condition has been identified here, which sharply narrows this claim to whatever gap that provision leaves open.";
      } else if (waived === "no") {
        p = [0.45, 0.70];
        note = "Texas is the clearest, most-confirmed jurisdiction recognizing an implied warranty of suitability in commercial leases (Davidow v. Inwood North Professional Group-Phase I, 747 S.W.2d 373 (Tex. 1988)). No express lease provision addressing the condition has been identified here, so the default (unwaived) warranty applies, and Davidow's mutual-dependence rule means a proven breach can justify withheld rent directly rather than requiring a separate damages theory.";
      } else {
        p = [0.30, 0.55];
        note = "Texas recognizes an implied warranty of suitability for commercial leases (Davidow v. Inwood North Professional Group-Phase I, 747 S.W.2d 373 (Tex. 1988)), but it is a default, waivable term -- whether an express lease provision addresses this condition (which would narrow or eliminate the claim) hasn't been confirmed here.";
      }
    } else {
      p = [0.05, 0.15];
      note = `${state || "Most states"} follow${state ? "s" : ""} the majority "caveat lessee" rule for commercial tenancies -- courts have generally declined to extend the residential implied warranty of habitability to commercial leases (commercial tenants are treated as sophisticated parties expected to negotiate their own express repair/condition covenants). Texas's implied warranty of SUITABILITY (a distinct, narrower doctrine -- Davidow v. Inwood North Professional Group-Phase I, 747 S.W.2d 373 (Tex. 1988)) is the only jurisdiction confirmed here to recognize an implied-warranty theory for commercial premises at all. Absent confirmed recognition of an implied warranty in this state, treat this theory as a longshot and look instead to the lease's own express repair/maintenance covenants and the Breach of Quiet Enjoyment claim above.`;
    }
    out.push(R("implied_warranty_of_suitability_breach", "Breach of Implied Warranty of Suitability", p,
      amount > 0 ? amount * 0.5 : null, amount > 0 ? amount : null,
      note + (amount > 0 ? " If breach is found, recovery (or the amount of rent excused) tends to track close to the amount actually withheld or spent, since it's usually a dollar-for-dollar rent abatement or an invoiced repair cost -- discounted here only for the chance a court finds the premises only partially unsuitable. No citation-backed damages ratio identified beyond that; treat the low end as a modeling heuristic." : "")));
  }
  if (num(f, "depositAmount") > 0 && bool(f, "depositDisputed")) {
    const p: [number, number] = !bool(f, "landlordProvidedItemization") ? [0.65, 0.90] : [0.55, 0.80];
    out.push(R("security_deposit", "Wrongfully Withheld Security Deposit", p, num(f, "depositAmount"), num(f, "depositAmount"),
      "Most states have no commercial-specific deposit statute -- this is usually a straight lease-terms question, not a statutory one."));
  }
  if (bool(f, "hasFeeShiftingClause") && out.length) {
    const avgP = out.reduce((s, c) => s + (c.probability[0] + c.probability[1]) / 2, 0) / out.length;
    // SUPERSEDES the earlier percentage-of-principal model. Per
    // counsel-of-record review, fees are driven overwhelmingly by procedural
    // effort/posture, not claim size -- see feesByPosture().
    const isContested = bool(f, "tenantDisputesDebt") ||
      out.some((c) => c.claimKey === "wrongful_lockout" || c.claimKey === "quiet_enjoyment_breach");
    const [feeLow, feeHigh, postureNote] = feesByPosture(f, isContested);
    out.push(R("attorney_fees", "Attorney's Fees", [avgP * 0.9, Math.min(0.97, avgP * 1.05)],
      feeLow, feeHigh, postureNote));
  }
  return out;
}

// Applies this loan's state's real deficiency-judgment law (merged from
// js/case-valuation-data.js's 51-jurisdiction foreclosureStateModifiers
// table into flattened `foreclosure*` facts by the request handler, the
// same pattern used for premises-liability's state modifiers above) to the
// flat debt-minus-proceeds deficiency calculation, instead of applying
// that flat formula unconditionally regardless of state law. Bars/zeroes
// the deficiency outright in states whose dominant non-judicial method
// forfeits it (or forfeits it only against the borrower entity, leaving a
// guarantor claim open), flags the states where deficiency rights survive
// non-judicial foreclosure only on an extra procedural step, and applies
// the fair-value offset (credit = the GREATER of sale proceeds or a
// court-determined/appraised fair value, per every researched state's own
// note -- mathematically identical to the "debtor gets the LESSER of the
// two resulting deficiencies" phrasing some of those notes use) when a
// fair-value figure has actually been entered. Falls back to the flat,
// unadjusted formula for a state that hasn't been researched, or when no
// state was identified at all.
function computeDeficiencyStateAdjustment(f: Facts, debt: number, proceeds: number): { deficiency: number; note: string } {
  const flat = Math.max(0, debt - proceeds);
  const state = str(f, "state");
  const citation = str(f, "foreclosureStateCitation");
  if (!state || !citation) {
    return {
      deficiency: flat,
      note: state
        ? `${state}'s deficiency-judgment rules haven't been separately researched for this tool -- using the flat formula (loan balance + lender advances, minus sale proceeds), with no state-law adjustment.`
        : "No state was identified for this loan -- using the flat formula (loan balance + lender advances, minus sale proceeds). Provide the property's state so this state's actual deficiency-judgment law can be applied.",
    };
  }
  const stateNote = str(f, "foreclosureStateNote");
  const nonJudicialDominant = bool(f, "foreclosureNonJudicialDominant");
  const methodInput = str(f, "foreclosureMethod");
  const method: "judicial" | "non-judicial" = methodInput === "judicial" || methodInput === "non-judicial"
    ? methodInput
    : (nonJudicialDominant ? "non-judicial" : "judicial");
  const assumedSuffix = methodInput ? "" : ` (foreclosure method not specified -- assumed ${method}, ${state}'s dominant method)`;

  if (method === "non-judicial" && bool(f, "foreclosureDeficiencyBarredIfNonJudicial")) {
    return {
      deficiency: 0,
      note: `${state} bars a deficiency judgment outright following its dominant non-judicial foreclosure method${assumedSuffix} (${citation}).${stateNote ? " " + stateNote : ""}`,
    };
  }
  if (method === "non-judicial" && bool(f, "foreclosureDeficiencyBarredForBorrowerButGuarantorAvailable")) {
    return {
      deficiency: 0,
      note: `${state}'s non-judicial route generally bars a deficiency claim against the borrower entity itself${assumedSuffix} (${citation}) -- a claim against a personal guarantor may still be available; cross-reference the separate Guaranty Enforcement claim.${stateNote ? " " + stateNote : ""}`,
    };
  }

  let deficiency = flat;
  let note = `${state}'s deficiency-judgment rules were applied${assumedSuffix} (${citation}).`;
  const procedureTrap = str(f, "foreclosureProcedureTrap");
  if (method === "non-judicial" && bool(f, "foreclosureDeficiencyConditionalIfNonJudicial")) {
    note += ` Deficiency rights here are conditional on an extra procedural step${procedureTrap ? ": " + procedureTrap : ""} -- if the lender missed it, the deficiency shown here would instead be barred entirely.`;
  } else if (procedureTrap) {
    note += ` Procedural trap to flag: ${procedureTrap}`;
  }
  if (bool(f, "foreclosureFairValueOffsetApplies")) {
    const fairValue = num(f, "courtDeterminedFairValue");
    if (fairValue > proceeds) {
      deficiency = Math.max(0, debt - fairValue);
      note += ` A fair-value offset applies here -- the entered court-determined/appraised fair value (${fmtMoney(fairValue)}) exceeds the sale proceeds, so it controls the credit against the debt instead of the lower sale price.`;
    } else {
      note += ` A fair-value offset applies here (the credit against the debt is the greater of sale proceeds or a court-determined fair value) -- enter a fair-value figure if one has been determined and it exceeds the sale proceeds, which would reduce this deficiency.`;
    }
  }
  return { deficiency, note };
}

function evalLendingForeclosure(f: Facts, cit: CaseData["citations"]): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string) => R2(cit, k, l, p, lo, hi, n);
  const guarantorDisputes = bool(f, "guarantorAssertsCounterclaimOrOffset");
  const isContested = bool(f, "borrowerDisputesDefault") || guarantorDisputes;
  if (num(f, "loanBalance") > 0 && bool(f, "foreclosureFiled")) {
    const p: [number, number] = bool(f, "borrowerDisputesDefault") ? [0.60, 0.80] : [0.85, 0.97];
    const advances = num(f, "lenderAdvances");
    const proceeds = num(f, "saleProceeds");
    const gross = num(f, "loanBalance") + advances;
    const { deficiency, note: stateAdjustmentNote } = computeDeficiencyStateAdjustment(f, gross, proceeds);
    out.push(R("foreclosure_deficiency_judgment", "Foreclosure / Deficiency Judgment", p,
      deficiency, deficiency,
      `This is the legal deficiency the court would enter judgment for, not a prediction of what will actually be collected. Whether a judgment is ultimately collectable depends heavily on the borrower/guarantor's post-judgment asset picture and is outside the scope of this calculator -- treat this figure as case value, not a collection forecast. ${stateAdjustmentNote}`));
  }
  if (bool(f, "receivershipMotionFiled")) {
    out.push(R("receivership_dispute", "Receivership Grant/Denial", [0.65, 0.85], null, null,
      "Not a dollar claim -- operational-control relief. Sample has grown to 10 real matters; of the 8 with a reported ruling, 7 resulted in a receiver appointed and 1 (Brick Air Capital v. NLD Props.) was denied outright even with a consent-to-receivership clause, on the court's equitable discretion."));
  }
  if (bool(f, "guarantyTriggerAlleged") && num(f, "guaranteedBalance") > 0) {
    if (guarantorDisputes) {
      out.push(R("guaranty_enforcement", "Guaranty Enforcement", [0.45, 0.70],
        num(f, "guaranteedBalance") * 0.50, num(f, "guaranteedBalance") * 0.85,
        "A counterclaim or offset has been pled against the guaranty, which meaningfully reduces both the odds of full recovery and the likely dollar outcome -- this becomes a genuinely contested fact question rather than a clean carve-out breach."));
    } else {
      out.push(R("guaranty_enforcement", "Guaranty Enforcement", [0.80, 0.97],
        num(f, "guaranteedBalance") * 0.95, num(f, "guaranteedBalance"),
        "Once a carve-out (\"bad boy\") trigger is credibly found and undisputed -- no counterclaim or offset pled -- most sampled real cases (5 of 7 with a resolved outcome) show guarantors held liable for close to the full guaranteed balance, even for technical/non-fraud breaches. Two real exceptions cut the other way even on an undisputed trigger: a signature-formality defect can render the guaranty entirely unenforceable (Extech Building Materials v. E&N Construction), and a state's own post-hoc legislative fix can retroactively void the very trigger relied on (Michigan's Nonrecourse Mortgage Loan Act in Borman v. Schwebel). The harder questions -- proving the trigger occurred, and that the guaranty is enforceable in the first place -- aren't modeled as a separate probability here."));
    }
  }
  if (bool(f, "lenderMisconductAlleged")) {
    const claimed = num(f, "lenderLiabilityDamagesClaimed");
    const egregious = bool(f, "egregiousConductAlleged");
    const p: [number, number] = egregious ? [0.20, 0.40] : [0.10, 0.25];
    const low = claimed > 0 ? claimed * (egregious ? 0.35 : 0.20) : null;
    const high = claimed > 0 ? claimed * (egregious ? 1.5 : 0.55) : null;
    out.push(R("lender_liability_claim", "Lender Liability (borrower-asserted)", p, low, high,
      egregious
        ? "Historically borrower-unfriendly absent clear bad faith, but egregious conduct changes the calculus -- damages here can include contract damages, lost profits, out-of-pocket costs, and potentially exemplary/punitive damages, which is reflected in the wider high end."
        : "Historically borrower-unfriendly absent clear bad faith; recent real cases trend toward procedural wins rather than dollar outcomes. Damages, if any, are typically limited to contract damages and out-of-pocket costs."));
  }
  if (bool(f, "hasFeeShiftingClause") && out.length) {
    const avgP = out.reduce((s, c) => s + (c.probability[0] + c.probability[1]) / 2, 0) / out.length;
    const [feeLow, feeHigh, postureNote] = feesByPosture(f, isContested);
    out.push(R("attorney_fees", "Attorney's Fees", [avgP * 0.9, Math.min(0.97, avgP * 1.05)],
      feeLow, feeHigh, postureNote));
  }
  return out;
}

// PSLRA heightened scienter-pleading standard (15 U.S.C. Sec. 78u-4(b)(2)(A) --
// a Rule 10b-5 complaint must plead, WITH PARTICULARITY, facts giving rise
// to a "strong inference" that the defendant acted with scienter, not just
// notice-plead it the way Rule 8 would otherwise allow). Tellabs, Inc. v.
// Makor Issues & Rights, Ltd., 551 U.S. 308 (2007), construed that inference
// requirement: it need not be irrefutable, but must be "cogent and at least
// as compelling as any opposing inference of nonfraudulent intent," judged
// holistically rather than allegation-by-allegation. This is a materially
// harder bar than ordinary pleading, and it operates PRE-DISCOVERY -- a
// case that can't clear it is dismissed before any settlement-percentage
// figure below ever becomes relevant. Modeled as a standalone, PROBABILITY-
// ONLY claim (no damages of its own, same non-monetary pattern as
// receivership_dispute in evalLendingForeclosure above) rather than folded
// silently into securities_fraud_10b5's own number, because "will this
// survive the motion to dismiss" and "how much is the case worth on the
// merits" are genuinely distinct questions a litigator tracks separately --
// but it ALSO caps securities_fraud_10b5's own headline probability below
// (a case can't reach a merits-stage settlement percentage if it never
// clears this pleading gate), so a weak-scienter, pre-MTD case shows a
// LOWER top-line probability than a garden-variety notice-pleading claim
// would, not a higher one.
function computePslraScienterAdjustment(f: Facts): { survivalProb: [number, number]; note: string; strengthLabel: string } {
  const strength = str(f, "scienterPleadingStrength");
  if (strength === "particularized-strong") {
    return {
      survivalProb: [0.55, 0.75],
      strengthLabel: "particularized, contemporaneous evidence of scienter alleged (e.g. internal documents, a subsequent restatement, an SEC/DOJ finding, admissions, or specific executive knowledge tied to the misstatement)",
      note: "Particularized, contemporaneous evidence materially improves the odds of clearing the PSLRA's 'strong inference' bar, though Tellabs still requires weighing it against any innocent competing inference before a court lets the claim proceed to discovery.",
    };
  }
  if (strength === "circumstantial-moderate") {
    return {
      survivalProb: [0.30, 0.50],
      strengthLabel: "circumstantial scienter evidence alleged (e.g. confidential-witness accounts, suspicious insider stock sales, or a red-flag pattern) without a smoking-gun admission or restatement",
      note: "Circumstantial evidence can satisfy Tellabs, but only if specific and compelling enough in the aggregate -- courts routinely dismiss where confidential-witness allegations are vague or insider sales fit an ordinary, pre-scheduled trading pattern (a Rule 10b5-1 plan), so this sits well below a particularized-evidence case.",
    };
  }
  if (strength === "generic-corporate-only") {
    return {
      survivalProb: [0.08, 0.20],
      strengthLabel: 'only generic "the company/its officers must have known" corporate-scienter allegations, with no particularized facts tied to any specific individual\'s knowledge',
      note: "This is close to the fact pattern the PSLRA was written to screen out -- pleading that a defendant must have known of a problem merely because of its importance to the company, without particularized facts, is squarely the kind of generalized, non-particularized theory that fails Tellabs; dismissal (with or without leave to amend) is the likely outcome absent stronger facts.",
    };
  }
  return {
    survivalProb: [0.20, 0.40],
    strengthLabel: "scienter-pleading strength not yet specified",
    note: "The strength of the particularized scienter allegations is the single biggest driver of whether this claim clears the PSLRA's heightened pleading bar before discovery -- provide more detail (documents, witnesses, admissions, timing of insider trades) to narrow this range.",
  };
}

function evalReitSecurities(f: Facts, cit: CaseData["citations"]): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string) => R2(cit, k, l, p, lo, hi, n);
  if (bool(f, "stockDropAlleged") && num(f, "estimatedInvestorLosses") > 0) {
    const tier = bool(f, "hasCriminalConductOrAuditorOrControllingShareholder");
    const pctRange: [number, number] = tier ? [0.10, 0.25] : [0.03, 0.08];
    let baseP: [number, number] = [0.35, 0.55];
    let pslraSuffix = "";
    const atMtd = bool(f, "pslraMotionToDismissStage");
    if (atMtd) {
      const pslra = computePslraScienterAdjustment(f);
      // The merits-stage figure can never exceed the odds of surviving the
      // pleading-stage gate in the first place -- cap, don't just widen.
      baseP = [Math.min(baseP[0], pslra.survivalProb[0]), Math.min(baseP[1], pslra.survivalProb[1])];
      pslraSuffix = ` PRE-MOTION-TO-DISMISS: this figure is capped by the PSLRA's heightened scienter-pleading standard (15 U.S.C. Sec. 78u-4(b)(2); Tellabs, Inc. v. Makor Issues & Rights, Ltd., 551 U.S. 308 (2007)) -- ${pslra.strengthLabel}. See the separate Motion-to-Dismiss Survival claim below for this standard modeled on its own.`;
    }
    out.push(R("securities_fraud_10b5", "Securities Fraud (Rule 10b-5)", baseP,
      num(f, "estimatedInvestorLosses") * pctRange[0], num(f, "estimatedInvestorLosses") * pctRange[1],
      (tier ? "Criminal conduct / auditor / controlling-shareholder self-dealing present -- settlements run an order of magnitude higher than a clean case." : "Clean stock-drop fact pattern -- typical range is 3-8% of estimated investor losses.") + pslraSuffix));
    if (atMtd) {
      const pslra = computePslraScienterAdjustment(f);
      out.push(R("pslra_scienter_pleading_survival", "Motion-to-Dismiss Survival (PSLRA Scienter Pleading Standard)", pslra.survivalProb, null, null,
        `Not a separate cause of action -- this is the threshold pleading hurdle the Rule 10b-5 claim above must clear before discovery, under the PSLRA's heightened scienter-pleading standard (15 U.S.C. Sec. 78u-4(b)(2)) as construed in Tellabs, Inc. v. Makor Issues & Rights, Ltd., 551 U.S. 308 (2007): the complaint must plead, with particularity, facts giving rise to an inference of scienter that is "cogent and at least as compelling as any opposing inference of nonfraudulent intent" -- a materially harder bar than ordinary notice pleading. Modeled here as ${pslra.strengthLabel}. ${pslra.note} Directional, calibrated to the doctrinal standard rather than to a specific empirical motion-to-dismiss-outcome dataset -- refine with real case-outcome data if it becomes available.`));
    }
  }
  // Real, on-point pair from the same underlying facts: RTL/AR Global's
  // $375M internalization payment bundled into the Global Net Lease merger
  // supported a plain fiduciary-duty claim that settled for $3.25M cash
  // (Meyer v. Weil), but a companion suit challenging the SAME self-dealing
  // through a merger-objection theory was dismissed on the merits under
  // Maryland's business-judgment-rule presumption (The Necessity Retail
  // REIT, Inc. Shareholder Litigation v. AR Global Investments, LLC) --
  // most REITs are Maryland (or similarly business-judgment-rule-
  // deferential) entities, so this real split is a genuine, current
  // doctrinal signal for any controlling-insider self-dealing payment
  // structured as part of a merger, not just an outlier.
  const controllingInsiderMergerSelfDealing = bool(f, "controllingInsiderSelfDealingInMerger");
  if (bool(f, "boardBreachAlleged")) {
    const specific = bool(f, "tiedToConcreteSelfDealingTransaction");
    const p: [number, number] = specific ? [0.55, 0.80] : [0.05, 0.15];
    let note = specific ? "Tied to a concrete, quantifiable self-dealing transaction -- real recoveries in this pattern ran $15M-$90M." : "Generic governance complaint with no specific self-dealing transaction -- real cases in this pattern settled for governance changes only, with no disclosed cash recovery.";
    if (specific && controllingInsiderMergerSelfDealing) {
      note += " Where that self-dealing transaction is bundled into a merger (an internalization fee paid to the sponsor/manager as part of the deal), a straight fiduciary-duty theory has proven the more viable vehicle for a real cash recovery than a merger-objection theory over the same conduct: Meyer v. Weil, et al. (The Necessity Retail REIT, Inc. / AR Global Shareholder Litigation) settled for $3.25M cash on this theory even though a companion merger-objection suit over the identical $375M internalization payment was dismissed on the merits (see merger_objection_suit).";
    }
    out.push(R("breach_fiduciary_duty_derivative", "Breach of Fiduciary Duty (Derivative)", p, null, null, note));
  }
  if (bool(f, "proxyOmissionAlleged")) {
    const specific = bool(f, "specificInsiderStakeAlleged");
    const p: [number, number] = specific ? [0.55, 0.80] : [0.10, 0.25];
    out.push(R("proxy_disclosure_claim", "Proxy Disclosure Claim", p, null, null,
      specific ? "A specific, quantifiable undisclosed insider stake was alleged -- this pattern survived dismissal and drew real cash settlements in the research sample." : "Only a generic, already-disclosed industry risk is alleged -- this pattern was dismissed for lack of materiality in the research sample."));
  }
  if (bool(f, "mergerObjection")) {
    let p: [number, number] = [0.10, 0.25];
    let extraNote = "";
    if (controllingInsiderMergerSelfDealing) {
      p = [0.05, 0.15];
      extraNote = " Even a large, specifically-quantified controlling-insider self-dealing figure bundled into a merger doesn't reliably overcome business-judgment-rule deference on a merger-objection theory specifically: The Necessity Retail REIT, Inc. Shareholder Litigation v. AR Global Investments, LLC was dismissed on the merits under Maryland's business-judgment-rule presumption despite a $375M (18% of combined-entity value) alleged self-dealing payment -- a plain fiduciary-duty theory over the same conduct is the more likely path to a real recovery (see breach_fiduciary_duty_derivative) rather than this claim type.";
    }
    out.push(R("merger_objection_suit", "Merger Objection Suit", p, 75000, 500000,
      `Real recovery is rare; when a settlement happens it's typically a 'mootness fee' to plaintiff's counsel, not a per-share shareholder payout.${extraNote}`));
  }
  return out;
}

// Applies this project's state's real construction anti-indemnity statute
// (merged from js/case-valuation-data.js's 51-jurisdiction
// constructionIndemnityStateModifiers table into flattened
// `constructionIndemnity*` facts by the request handler, same pattern as
// the other state-law merges in this file) to the indemnification/
// contribution allocation range, instead of that claim using a flat
// 10%-88% multiplier regardless of state law or how the defect's
// responsibility is actually distributed. Also folds in the real
// allocation-pattern evidence (a single-subcontractor-traced defect vs. a
// diffuse multi-party one) and the insurer-subrogation risk from Seneca v.
// Jade Beach -- none of which evalConstructionDefect() referenced before
// this fix, despite all of it already sitting in the citation data.
function computeConstructionIndemnityAdjustment(f: Facts): { low: number; high: number; note: string } {
  const state = str(f, "state");
  const form = str(f, "constructionIndemnityForm");
  const citation = str(f, "constructionIndemnityCitation");
  const ownNegligenceClause = bool(f, "indemnityClauseCoversIndemniteesOwnNegligence");
  const notes: string[] = [];

  // Base range: the file's original flat 10%-88% of repair cost, before any
  // allocation-pattern or state-law adjustment.
  let low = 0.10, high = 0.88;

  if (bool(f, "defectTracedToSingleSubcontractor")) {
    low = 0.70; high = 0.90;
    notes.push("Defect traced to a single subcontractor's workmanship -- real allocation data (Kellner v. Advance Cast Stone Co., the Milwaukee Parking Structure Panel Collapse) shows an 88%/10%/2% subcontractor/GC/owner split in this fact pattern, pushing the allocated share toward that subcontractor's high end rather than a diffuse multi-party split.");
  } else if (f.defectTracedToSingleSubcontractor === false) {
    notes.push("Defect responsibility is shared across the GC and multiple trades rather than traced to one subcontractor -- allocation tends to run lower and more diffuse than the single-subcontractor pattern; e.g. a design professional co-defendant alongside a developer/GC took only ~10% of the total in one real allocation, since professional E&O coverage limits are typically much smaller than a GC's CGL policy.");
  }

  if (ownNegligenceClause) {
    if (!state || !form) {
      notes.push("This indemnity clause purports to reach the indemnitee's own negligence, but this project's state hasn't been separately researched for its anti-indemnity statute here -- whether that portion of the clause is even enforceable is a real open question not reflected in the range above.");
    } else if (form === "limited") {
      high = Math.min(high, 0.30);
      notes.push(`${state}'s anti-indemnity statute is one of the strictest ("limited" form)${citation ? ` (${citation})` : ""} -- it voids indemnification for essentially ANY of the indemnitee's own negligence, not just sole negligence, so a clause reaching the indemnitee's own fault is largely unenforceable here; the indemnitor's real exposure is capped near its own proportionate fault share, well below what a broad clause would otherwise support.`);
    } else if (form === "intermediate") {
      notes.push(`${state} voids indemnification only for the indemnitee's SOLE negligence ("intermediate" form)${citation ? ` (${citation})` : ""} -- concurrent-negligence indemnity (the indemnitee bears some fault too, but not all of it) generally survives, so this clause likely remains enforceable unless the claim is that the indemnitee was SOLELY at fault, in which case the low end of this range is the more realistic outcome.`);
    } else if (form === "broad-capped") {
      notes.push(`${state} allows indemnification for the indemnitee's own acts "in whole or in part" but only up to a statutory monetary cap ("broad-capped" form)${citation ? ` (${citation})` : ""} -- confirm the actual cap amount against the repair-cost estimate, since it can bind below the modeled high end.`);
    } else {
      notes.push(`${state} has no general construction anti-indemnity statute confirmed ("broad" form)${citation ? ` (${citation})` : ""} -- broad-form indemnity, even for the indemnitee's sole negligence, can generally be enforced here if clearly drafted, though courts strictly construe such language.`);
    }
    if (form === "limited" || form === "intermediate") {
      notes.push("An overbroad clause doesn't always fail entirely, and the REMEDY varies by state: Virginia voids an overbroad indemnity clause outright and refuses to \"blue-pencil\" it into an enforceable one, even where the clause itself invokes \"the fullest extent permitted by law\" (Fortune-Johnson, Inc. v. QFS, LLC; Uniwest Constr., Inc. v. Amtech Elevator Servs., Inc.), while North Carolina instead blue-pencils the offending language down to what the statute allows and evaluates the claim under the narrowed clause (In re New Bern Riverfront Development, LLC) -- confirm which approach this state takes before assuming an overbroad clause is either fully dead or fully rescued.");
    }
  } else if (ownNegligenceClause === false) {
    notes.push("This indemnity clause is not alleged to reach the indemnitee's own negligence -- most state anti-indemnity statutes target only that scenario, so this clause likely isn't at risk of being narrowed or voided on that ground; it can still fail on other grounds, such as the underlying claim not \"arising out of\" the indemnitor's own work (Dibrino v. Rockefeller Center North, Inc.).");
  }

  if (bool(f, "ownerSettledWithContractorsAfterInsurerPayout")) {
    notes.push("A separate risk flagged by real precedent: where a property/liability insurer has already paid the owner/association for the defect and the owner then settles with and releases the contractors, that release can impair the CARRIER's own subrogation/contribution rights and expose the owner to a second, independent breach-of-contract claim from its own insurer (Seneca Specialty Insurance Co. v. Jade Beach Condominium Association, Inc.) -- coordinate any settlement with a carrier that has already paid out before releasing the contractors.");
  }

  return { low, high, note: notes.join(" ") };
}

// Real, current CGL duty-to-defend/indemnify case law shows two of the
// most consequential facts in a construction-defect coverage dispute are
// (1) whether the defect traces to a subcontractor's work vs. the GC's own
// direct work, and (2) whether the claimed damage extends beyond the
// defect itself to other, non-defective property -- neither of which
// insurerDeniedCoverage alone could distinguish before this fix.
function computeCglCoverageAdjustment(f: Facts): { prob: [number, number]; note: string } {
  let prob: [number, number] = [0.45, 0.65];
  const notes: string[] = [];
  const subWork = f.defectCausedBySubcontractorWork;
  if (subWork === true) {
    prob = [0.55, 0.75];
    notes.push("Defect traced to a SUBCONTRACTOR's work, not the general contractor's own direct work -- courts increasingly hold that negligent subcontractor work causing project damage IS \"property damage\" caused by an \"occurrence\" under a standard CGL policy, favoring a duty to defend (Acuity, a Mutual Ins. Co. v. M/I Homes of Chicago, LLC, 2023 IL 129087, expressly overruling prior precedent that treated construction-defect claims as categorically uninsurable business risk; Cornice & Rose International, LLC v. Acuity, 2024 WL 4880102 (7th Cir. 2024), duty to defend owed to an architecture firm).");
  } else if (subWork === false) {
    prob = [0.30, 0.50];
    notes.push("Defect alleged against the general contractor's OWN direct work, with no subcontractor involved -- this is the fact pattern where insurers most often prevail on a no-duty-to-defend theory (Admiral Insurance Co. v. Tocci Building Corp., 122 F.4th 1 (1st Cir. 2024)).");
  } else {
    notes.push("Whether the defect is traced to a subcontractor's work (favors coverage) or the GC's own direct work (favors the insurer) is one of the most consequential facts in a CGL coverage dispute -- not specified here.");
  }
  if (bool(f, "damageExtendsBeyondDefectItself")) {
    notes.push("Claimed damages extend beyond the cost of fixing the defect itself to OTHER, non-defective work or property -- courts that otherwise treat the cost to fix the defect itself as uncovered business risk still treat resulting damage to other property as covered \"property damage\" (Lessard v. R.C. Havens & Sons, Inc., 104 Mass. App. Ct. 572 (2024)), which supports at least partial coverage for that portion.");
  } else if (f.damageExtendsBeyondDefectItself === false) {
    notes.push("Claimed damages are limited to the cost of repairing/removing the defect itself, with no alleged damage to other, non-defective work or property -- several real, recent decisions hold that cost alone is not covered \"property damage\" under a standard CGL policy (Lessard v. R.C. Havens & Sons, Inc.; Westchester Modular Homes of Fairfield County, Inc. v. Arbella Protection Ins. Co., 224 Conn. App. 526 (2024), water intrusion alone).");
  }
  return { prob, note: notes.join(" ") };
}

// Real doctrine this file didn't previously model for ANY defect type: a
// statute of REPOSE (unlike a statute of limitations) runs from substantial
// completion and, in most states, is NOT tolled by late discovery of the
// defect -- e.g. G and H Assocs. v. Ernest W. Hahn, Inc., 113 Nev. 265, 934
// P.2d 229 (1997) (Nevada Supreme Court: no discovery-rule tolling); accord
// Montana Supreme Court, 2017 (rejecting a late-discovery tolling
// argument). Most states' repose windows run roughly 6-15 years post-
// substantial-completion, most commonly 8-10 (multi-state surveys:
// BuildRight, Porter Law Firm, Terrapin Consulting Group's 2026 guide), with
// only a narrow fraudulent-concealment exception in some states (e.g. CA,
// TX, NV). Structural/framing, geotechnical/foundation, and water-
// intrusion/envelope defects are the classic latent, slow-to-manifest fact
// patterns (differential settlement, hidden framing rot, progressive water
// infiltration) that can surface close to or past a repose deadline; MEP
// and cosmetic/workmanship defects are typically caught during
// commissioning or early occupancy, so repose exposure is usually much
// lower for them. This is a real, separate probability-of-recovery risk
// (repose is a complete, binary bar -- not a damages multiplier), not a
// cosmetic label: it nudges the probability band down, it never changes the
// damages estimate.
function computeReposeLatencyAdjustment(f: Facts): { probAdj: number; note: string } {
  const defectType = str(f, "defectType");
  const years = num(f, "yearsSinceSubstantialCompletion");
  if (!defectType) return { probAdj: 0, note: "" };
  const latentTypes = ["structural-framing", "geotechnical-foundation", "water-intrusion-envelope"];
  const isLatentType = latentTypes.includes(defectType);
  const typeLabel = defectType.replace(/-/g, " ");
  if (!isLatentType) {
    return {
      probAdj: 0,
      note: ` This defect type (${typeLabel}) is typically caught during commissioning or early occupancy rather than years later, so statute-of-repose exposure is usually much lower here than for a latent structural/geotechnical/water-intrusion defect.`,
    };
  }
  if (!years) {
    return {
      probAdj: 0,
      note: ` This defect type (${typeLabel}) is a classic latent, slow-to-manifest fact pattern -- confirm years since substantial completion against this project's state statute-of-repose period (commonly 6-15 years, most often 8-10, running regardless of discovery in most states) before relying on this claim.`,
    };
  }
  if (years >= 8) {
    return {
      probAdj: -0.10,
      note: ` This defect type (${typeLabel}) is a classic latent, slow-to-manifest fact pattern, and ${years} years have passed since substantial completion -- most states' construction statute of repose runs 6-15 years (most commonly 8-10) from substantial completion and is generally NOT tolled by late discovery (G and H Assocs. v. Ernest W. Hahn, Inc., 113 Nev. 265 (1997); accord Montana Supreme Court, 2017), with only a narrow fraudulent-concealment exception in some states (CA, TX, NV). Confirm this project's exact state repose period before relying on this claim -- at ${years} years, a repose bar is a real, case-dispositive risk this range would otherwise ignore.`,
    };
  }
  if (years >= 5) {
    return {
      probAdj: -0.05,
      note: ` This defect type (${typeLabel}) typically manifests slowly, and ${years} years have passed since substantial completion -- worth confirming against this project's state statute-of-repose period (commonly 6-15 years, most often 8-10, running from substantial completion regardless of discovery in most states) well before any repose deadline risk becomes acute.`,
    };
  }
  return { probAdj: 0, note: "" };
}

// Real, published authority treats PROGRESSIVE property damage -- the
// paradigm case being water intrusion -- differently, for CGL
// trigger-of-coverage purposes, from a single discrete event like a
// structural collapse: courts applying a "continuous trigger" theory hold
// that EVERY CGL policy on the risk from first exposure through the date
// the damage's essential nature and scope became known can potentially be
// triggered and stacked, not just the policy on the risk when the damage
// was discovered. Air Master & Cooling, Inc. v. Selective Ins. Co. of Am.,
// 451 N.J. Super. 297 (App. Div. 2017) is the leading construction-defect
// application (progressive water infiltration into a building). This means
// one insurer's denial doesn't necessarily end the coverage inquiry the way
// it typically would for a single-event occurrence -- a real reason to
// nudge the probability of finding SOME coverage upward, not just a label.
function computeDefectTypeCoverageNote(f: Facts): { probAdj: number; note: string } {
  const defectType = str(f, "defectType");
  if (defectType === "water-intrusion-envelope") {
    return {
      probAdj: 0.05,
      note: " Water-intrusion/envelope defects are the paradigm \"progressive damage\" fact pattern courts apply a continuous-trigger theory to (Air Master & Cooling, Inc. v. Selective Ins. Co. of Am., 451 N.J. Super. 297 (App. Div. 2017)) -- ALL CGL policies on the risk from first exposure through when the damage's nature and scope became known can potentially be triggered and stacked, so one insurer's denial doesn't necessarily end the coverage inquiry the way it would for a single-event occurrence; identify every policy period the defect could span, not just the current insurer's.",
    };
  }
  if (defectType === "structural-framing") {
    return {
      probAdj: 0,
      note: " A structural/framing failure is more often tied to a single, more identifiable occurrence and policy period than a progressive-damage claim, so the continuous-trigger stacking analysis that expands the pool of potentially-responsible policies for progressive water-intrusion damage is less likely to apply here.",
    };
  }
  return { probAdj: 0, note: "" };
}

function evalConstructionDefect(f: Facts, cit: CaseData["citations"]): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string) => R2(cit, k, l, p, lo, hi, n);
  const repose = computeReposeLatencyAdjustment(f);
  const clampProb = (p: [number, number], adj: number): [number, number] =>
    [Math.max(0.02, Math.min(0.98, p[0] + adj)), Math.max(0.02, Math.min(0.98, p[1] + adj))];
  if (bool(f, "contractorDefectAlleged") && num(f, "repairCostEstimate") > 0) {
    const catastrophic = bool(f, "catastrophicOrLifeSafety");
    out.push(R("contractor_breach_negligence", "Contractor Breach / Negligence",
      clampProb([catastrophic ? 0.70 : 0.55, catastrophic ? 0.90 : 0.80], repose.probAdj),
      num(f, "repairCostEstimate") * 0.85, num(f, "repairCostEstimate") * 0.95,
      (catastrophic ? "Catastrophic/life-safety failures anchor the top of the real-case range ($39M-$997M in the research sample)." : "Post-occupancy latent defects clustered $10M-$116M in the research sample; defect pervasiveness across units mattered more than unit count.") + repose.note));
  }
  if (bool(f, "designErrorAlleged") && num(f, "repairCostEstimate") > 0) {
    out.push(R("design_professional_malpractice", "Design Professional Malpractice", clampProb([0.35, 0.60], repose.probAdj),
      num(f, "repairCostEstimate") * 0.6, num(f, "repairCostEstimate") * 0.9,
      "Harder to prove than a workmanship defect -- expert-testimony-dependent standard-of-care question." + repose.note));
  }
  if (bool(f, "multiplePartiesIndemnityExists") && num(f, "repairCostEstimate") > 0) {
    const adj = computeConstructionIndemnityAdjustment(f);
    out.push(R("indemnification_contribution_claim", "Indemnification / Contribution", [0.40, 0.70],
      num(f, "repairCostEstimate") * adj.low, num(f, "repairCostEstimate") * adj.high,
      adj.note));
  }
  if (bool(f, "insurerDeniedCoverage")) {
    const cgl = computeCglCoverageAdjustment(f);
    const typeNote = computeDefectTypeCoverageNote(f);
    out.push(R("insurance_coverage_defect_dispute", "Insurance Coverage Dispute (CGL)", clampProb(cgl.prob, typeNote.probAdj), null, null,
      `Coverage disputes usually resolve the legal question (duty to defend/indemnify) rather than a dollar figure -- treat this as a coverage yes/no signal. ${cgl.note}${typeNote.note}`));
  }
  if (bool(f, "differingSiteConditionsAlleged") && num(f, "extraCostsFromSiteCondition") > 0) {
    const dscType = str(f, "differingSiteConditionsType");
    let prob: [number, number] = [0.30, 0.50];
    let note = "Runs CONTRACTOR-to-OWNER -- the reverse direction of this category's other claim types -- for the contractor's extra costs/delay from an unforeseen subsurface condition, not an owner-side defect claim. Timely, proper notice under the DSC clause is a threshold requirement independent of the merits (Randa/Madison Joint Venture III v. Dahlberg, 239 F.3d 1264, 1274 (Fed. Cir. 2001)) -- confirm notice was given before relying on this claim at all.";
    if (dscType === "type-1") {
      prob = [0.45, 0.65];
      note = `A Type I claim (actual conditions differ materially from what the contract documents represented) requires the contractor prove: (1) the contract documents represented the site condition, (2) the actual condition wasn't reasonably foreseeable from information outside the contract, (3) the contractor reasonably relied on the contract documents, and (4) the conditions differed materially and caused damages (Stuyvesant Dredging Co. v. United States, 834 F.2d 1576, 1581 (Fed. Cir. 1987); H.B. Mac, Inc. v. United States, 153 F.3d 1338, 1345 (Fed. Cir. 1998)) -- generally the easier of the two DSC theories, since it turns on contract-document interpretation rather than proving the condition was unusual. ${note}`;
    } else if (dscType === "type-2") {
      prob = [0.20, 0.40];
      note = `A Type II claim (no contract representation, but the condition was of an unusual nature differing materially from what's ordinarily encountered in similar work) is generally the HARDER of the two DSC theories -- it turns on the abnormality of the actual condition rather than a specific misrepresentation, and courts have denied large claims on this ground even where the condition was genuinely unexpected. ${note}`;
    } else {
      note = `Whether this is a Type I (differs from what the contract documents represented) or Type II (unusual/unforeseeable, no contract representation) claim materially changes the burden of proof and the odds of success -- not specified here, so a wider band is shown. ${note}`;
    }
    out.push(R("differing_site_conditions_claim", "Differing Site Conditions (Contractor v. Owner)", prob,
      num(f, "extraCostsFromSiteCondition") * 0.5, num(f, "extraCostsFromSiteCondition") * 0.95, note));
  }
  return out;
}

// js/case-valuation-data.js's own note on cercla_cost_recovery claims this
// allocation share is "computed directly in evalEnvironmental() ... based on
// the innocentLandownerStatus fact" -- that was false until this function:
// no such fact or branch existed anywhere in this file. Implements the real
// doctrinal fork the note actually describes (CERCLA Sec. 107(b), 5-factor
// test in Advanced Tech. Corp. v. Eliskim, Inc.): a plaintiff who qualifies
// as an innocent landowner can bring a full Sec. 107(a) cost-recovery claim
// (recovering the ENTIRE cleanup cost from other PRPs); a plaintiff who is
// itself a PRP (owner/operator, arranger, or transporter) is functionally
// limited to a contribution-style claim recovering only the other parties'
// equitable share. Falls back to the prior flat 50%-100% range when the
// status hasn't been specified, rather than guessing which side of the
// fork applies.
function computeCerclaAllocationShare(f: Facts): { low: number; high: number; note: string } {
  const status = str(f, "innocentLandownerStatus");
  const citation = "Advanced Tech. Corp. v. Eliskim, Inc., No. 1:96CV755 (N.D. Ohio 2000)";
  if (!status) {
    return {
      low: 0.5, high: 1.0,
      note: `Whether this plaintiff qualifies as a CERCLA Sec. 107(b) "innocent landowner" (5-factor test, ${citation}) materially changes this allocation share -- not specified here, so a flat 50%-100% range is shown rather than the sharper split a real innocent-landowner determination would produce.`,
    };
  }
  if (status === "innocent-landowner-defense-asserted") {
    return {
      low: 0.85, high: 1.0,
      note: `An asserted, qualifying Sec. 107(b) innocent-landowner defense (5-factor test, ${citation}) supports a full Sec. 107(a) cost-recovery claim -- recovering the ENTIRE cleanup cost from other PRPs, not merely an equitable share -- reflected in the high end of this range; the low end reflects the real risk the defense doesn't hold up on the facts (e.g. a due-diligence gap defeats the "all appropriate inquiry" prong).`,
    };
  }
  // owner-operator / arranger / transporter -- a PRP itself, not innocent.
  return {
    low: 0.20, high: 0.60,
    note: `Because this plaintiff is itself a PRP (${status.replace(/-/g, " ")}) rather than a qualifying Sec. 107(b) innocent landowner (${citation}), it is functionally limited to a contribution-style claim -- recovering only the OTHER parties' equitable share, not the full cost -- modeled here in the same range as this category's own CERCLA Contribution claim.`,
  };
}

function evalEnvironmental(f: Facts, cit: CaseData["citations"]): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string, b?: boolean) => R2(cit, k, l, p, lo, hi, n, b);
  if (num(f, "cleanupCostsIncurred") > 0) {
    const alloc = computeCerclaAllocationShare(f);
    out.push(R("cercla_cost_recovery", "CERCLA Cost Recovery", [0.65, 0.85],
      num(f, "cleanupCostsIncurred") * alloc.low, num(f, "cleanupCostsIncurred") * alloc.high,
      `Liability is strict/joint/several once PRP status attaches -- allocation share is the real question, not whether liability exists at all. ${alloc.note}`));
  }
  if (bool(f, "multiplePRPs") && num(f, "cleanupCostsIncurred") > 0) {
    out.push(R("cercla_contribution_claim", "CERCLA Contribution (PRP vs. PRP)", [0.55, 0.80],
      num(f, "cleanupCostsIncurred") * 0.20, num(f, "cleanupCostsIncurred") * 0.60,
      "Courts apply equitable factors that typically REDUCE a mechanically-calculated share, and an unrecoverable 'orphan share' for defunct/judgment-proof historical operators is common."));
  }
  if (bool(f, "stateConsentDecree")) {
    out.push(R("state_cleanup_consent_decree", "State Cleanup Order / Consent Decree", [1, 1], null, null,
      "Benchmark only, not an adversarial probability -- nearly all consent decrees are negotiated.", true));
  }
  if (bool(f, "insurerDeniedEnvCoverage")) {
    out.push(R("environmental_insurance_coverage_dispute", "Environmental Insurance Coverage Dispute", [0.25, 0.45], null, null,
      "Sample skewed toward insurers winning on pollution-exclusion grounds. Outcome is usually binary (coverage owed / not owed), not a dollar figure."));
  }
  return out;
}

function evalEminentDomain(f: Facts, cit: CaseData["citations"]): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string) => R2(cit, k, l, p, lo, hi, n);
  if (num(f, "initialOffer") > 0) {
    const severance = bool(f, "severanceOrBusinessValueDispute");
    const [loMult, hiMult] = severance ? [2.0, 5.0] : [0.5, 1.0];
    out.push(R("just_compensation_valuation", "Just Compensation Valuation", [1, 1],
      num(f, "initialOffer") * (1 + loMult), num(f, "initialOffer") * (1 + hiMult),
      severance
        ? "Severance/access/business-value disputes ran 2x-5x+ above the initial offer in the research sample (one case ~49x)."
        : "Routine comparable-sales-driven disputes ran ~50-100% above the initial offer in the research sample."));
  }
  if (bool(f, "challengingTheTaking")) {
    out.push(R("quick_take_challenge", "Quick-Take / Public-Use Challenge", [0.05, 0.15], null, null,
      "Courts are highly deferential to public-use determinations post-Kelo -- this rarely blocks a taking outright."));
  }
  if (bool(f, "opposingSurveyAccess")) {
    out.push(R("pre_condemnation_access_dispute", "Pre-Condemnation Survey/Access Dispute", [0.05, 0.20], null, null,
      "Courts consistently allowed survey access once the entity showed a plausible path to eminent-domain authority."));
  }
  if (bool(f, "regulatoryTakingAlleged")) {
    const fmv = num(f, "propertyFairMarketValue");
    out.push(R("regulatory_taking", "Regulatory Taking (Penn Central/Lucas)", [0.10, 0.25],
      fmv > 0 ? fmv * 0.9 : null, fmv > 0 ? fmv : null,
      "Rarely succeeds absent a near-total wipeout of economic value; when it does, damages tend toward full pre-regulation value."));
  }
  return out;
}

function evalZoningLandUse(f: Facts, cit: CaseData["citations"]): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string) => R2(cit, k, l, p, lo, hi, n);
  if (bool(f, "varianceOrPermitDenied")) {
    out.push(R("variance_permit_denial_appeal", "Variance / Permit Denial Appeal", [0.25, 0.45], null, null,
      "Zoning boards get significant judicial deference; reversal requires a clear legal or procedural error."));
  }
  if (bool(f, "spotZoningAlleged")) {
    out.push(R("spot_zoning_challenge", "Spot Zoning Challenge", [0.30, 0.50], null, null,
      "Small research sample skewed favorably (3 of 3 succeeded) -- treat cautiously as possibly outcome-selection-biased."));
  }
  if (bool(f, "arbitraryOrDiscriminatoryDenialAlleged")) {
    let p: [number, number] = [0.10, 0.20];
    if (bool(f, "vestedRightPlusBadFaith")) p = [0.45, 0.70];
    else if (bool(f, "longPatternShiftingDemands")) p = [0.35, 0.55];
    else if (bool(f, "noNoticeOrHearing")) p = [0.40, 0.60];
    else if (bool(f, "discriminatoryIntentEvidence")) p = [0.30, 0.50];
    const lostVal = num(f, "lostValueEstimate");
    out.push(R("section_1983_zoning_claim", "Section 1983 Civil Rights Claim", p,
      lostVal > 0 ? lostVal * 0.7 : null, lostVal > 0 ? lostVal : null,
      "Ordinary administrative error is not enough -- only 2 of 8 sampled real cases produced a disclosed recovery. Mandatory fee-shifting under 42 U.S.C. Section 1988 stacks on top of a merits win."));
  }
  if (bool(f, "developmentAgreementBreached") && num(f, "lostValueEstimate") > 0) {
    out.push(R("development_agreement_breach", "Development Agreement Breach", [0.45, 0.70],
      num(f, "lostValueEstimate") * 0.6, num(f, "lostValueEstimate"),
      "Small, success-skewed research sample -- treat the probability range as directional."));
  }
  return out;
}

function R2(cit: CaseData["citations"], claimKey: string, label: string, probRange: [number, number], damagesLow: number | null, damagesHigh: number | null, note?: string, isBenchmark?: boolean): Claim {
  return makeResult(cit, claimKey, label, probRange, damagesLow, damagesHigh, note, isBenchmark);
}

// =========================================================
// Premises liability -- a straight port of evalPremisesLiability and its
// four helper functions in js/case-valuation-engine.js. This category was
// added to the client, the citation database, and CATEGORY_FIELDS above,
// but was never ported to this evaluator -- every AI-document-upload
// analysis request for it failed immediately with "Unrecognized
// litigation category" (CATEGORY_FIELDS lacked an entry) and, even once
// that's fixed, would have silently returned zero claims without this
// evaluator (EVALUATORS lacked an entry too). KEEP IN SYNC with the
// client per the warning above.
// =========================================================

function computePremisesLiabilityFaultAdjustment(
  f: Facts, baseProb: [number, number], damagesLow: number, damagesHigh: number,
): { prob: [number, number]; low: number; high: number; note: string | null } {
  const faultPct = num(f, "plaintiffComparativeFaultPercent");
  const rule = str(f, "premisesFaultRule");
  const state = str(f, "state") || "This state";
  let prob = baseProb, low = damagesLow, high = damagesHigh, note: string | null = null;
  if (!rule || !(faultPct > 0)) return { prob, low, high, note };
  const citation = str(f, "premisesFaultRuleCitation");
  const citeSuffix = citation ? ` (${citation})` : "";
  if (rule === "Pure Contributory") {
    prob = [Math.min(prob[0], 0.03), Math.min(prob[1], 0.08)];
    note = `${state} is a pure contributory negligence jurisdiction${citeSuffix} -- ANY plaintiff fault, even ${faultPct}%, bars recovery entirely as a matter of law. Probability shown reflects only the small chance a court finds the plaintiff free of fault despite the alleged percentage.`;
  } else if (rule === "Modified Comparative (50% Bar)") {
    if (faultPct >= 50) {
      prob = [Math.min(prob[0], 0.05), Math.min(prob[1], 0.12)];
      note = `${state} bars recovery once the plaintiff's fault reaches 50%${citeSuffix} -- at ${faultPct}% alleged fault, recovery is barred outright unless that percentage is successfully contested down.`;
    } else {
      const factor = 1 - faultPct / 100;
      low *= factor; high *= factor;
      note = `${state} reduces recovery by the plaintiff's own fault percentage, barring recovery only at 50% or more${citeSuffix} -- damages reduced ${faultPct}% for the alleged comparative fault.`;
    }
  } else if (rule === "Modified Comparative (51% Bar)") {
    if (faultPct > 50) {
      prob = [Math.min(prob[0], 0.05), Math.min(prob[1], 0.12)];
      note = `${state} bars recovery once the plaintiff's fault exceeds 50%${citeSuffix} -- at ${faultPct}% alleged fault, recovery is barred outright unless that percentage is successfully contested down.`;
    } else {
      const factor = 1 - faultPct / 100;
      low *= factor; high *= factor;
      note = `${state} reduces recovery by the plaintiff's own fault percentage, barring recovery only once it exceeds 50%${citeSuffix} -- damages reduced ${faultPct}% for the alleged comparative fault.`;
    }
  } else if (rule === "Pure Comparative") {
    const factor = 1 - faultPct / 100;
    low *= factor; high *= factor;
    note = `${state} is a pure comparative negligence jurisdiction${citeSuffix} -- damages reduced ${faultPct}% for the plaintiff's own alleged fault, with no bar regardless of how high that percentage runs.`;
  } else if (rule.indexOf("Slight/Gross") === 0) {
    if (faultPct >= 30) {
      prob = [Math.min(prob[0], 0.05), Math.min(prob[1], 0.12)];
      note = `South Dakota uses a unique "slight/gross" comparison rather than a percentage allocation${citeSuffix} -- courts have found alleged fault as low as 30% too much to qualify as "slight," which bars recovery outright. At ${faultPct}% alleged fault, treat recovery as barred absent a strong argument the plaintiff's conduct was genuinely minor.`;
    } else {
      note = `South Dakota uses a unique "slight/gross" comparison rather than a percentage allocation${citeSuffix} -- at ${faultPct}% alleged fault, this may still qualify as "slight" if the defendant's negligence was comparatively "gross," but the standard is vague and fact-specific; no formulaic damages reduction applies the way it would in a percentage-based state.`;
    }
  }
  return { prob, low, high, note };
}

function computeOpenAndObviousStateAdjustment(f: Facts, baseProb: [number, number]): { prob: [number, number]; note: string | null } {
  if (!bool(f, "openAndObviousDefenseRaised")) return { prob: baseProb, note: null };
  const rule = str(f, "premisesOpenAndObviousRule");
  const state = str(f, "state") || "This state";
  const citation = str(f, "premisesOpenAndObviousCitation");
  const citeSuffix = citation ? ` (${citation})` : "";
  if (rule === "Traditional No-Duty Bar") {
    return { prob: [0.05, 0.15], note: `${state} treats an open-and-obvious hazard as a full no-duty bar${citeSuffix} -- this defense is usually outright dispositive here, not just a factor.` };
  }
  if (rule === "Comparative-Fault-Factor-Only") {
    return { prob: [0.30, 0.50], note: `${state} does not treat obviousness as a duty bar at all${citeSuffix} -- it goes to the jury purely as a comparative-fault factor, so this claim survives with only a modest reduction (the real effect shows up in the fault-percentage adjustment, not here).` };
  }
  if (rule === "No-Duty-to-Warn-but-Duty-to-Remedy") {
    return { prob: [0.15, 0.30], note: `${state} follows the Restatement (Second) Sec. 343A rule${citeSuffix} -- no duty to warn of the obvious hazard, but a separate duty to remedy it survives if harm was still foreseeable despite the obviousness.` };
  }
  const doctrine = str(f, "premisesOpenAndObviousDoctrine");
  return { prob: [0.15, 0.30], note: doctrine ? `${state}'s open-and-obvious rule: ${doctrine}${citeSuffix}.` : null };
}

function computeNegligentSecurityStateAdjustment(f: Facts, hasPriorIncidents: boolean): { prob: [number, number]; note: string | null } {
  const test = str(f, "premisesNegligentSecurityTestNormalized");
  const state = str(f, "state") || "This state";
  const citation = str(f, "premisesNegligentSecurityCitation");
  const citeSuffix = citation ? ` (${citation})` : "";
  if (test === "Specific Harm Rule") {
    const prob: [number, number] = hasPriorIncidents ? [0.28, 0.48] : [0.05, 0.12];
    return { prob, note: `${state} applies the restrictive "specific harm" rule${citeSuffix} -- the owner must have known of an imminent, SPECIFIC danger to this plaintiff; even a real pattern of prior incidents doesn't automatically clear this bar, which is why the odds here stay capped well below what a looser-test state would show on the same facts.` };
  }
  if (test === "Totality of the Circumstances" || test === "Balancing Test") {
    const prob: [number, number] = hasPriorIncidents ? [0.50, 0.72] : [0.20, 0.35];
    return { prob, note: `${state} uses a ${test.toLowerCase()}${citeSuffix} -- prior incidents are only one factor among several (nature of the business, location, area crime patterns, existing security measures), so this claim carries real weight even without them, and is stronger still with them.` };
  }
  if (test === "Prior Similar Incidents") {
    const prob: [number, number] = hasPriorIncidents ? [0.45, 0.68] : [0.08, 0.18];
    return { prob, note: `${state} applies the strict "prior similar incidents" rule${citeSuffix} -- without a substantially similar prior crime on the property or its immediate vicinity, this claim faces a real, specific obstacle beyond the general difficulty of negligent-security claims.` };
  }
  const prob: [number, number] = hasPriorIncidents ? [0.45, 0.68] : [0.18, 0.32];
  return { prob, note: null };
}

function computePunitiveDamagesAvailability(f: Facts, compensatoryLow: number, compensatoryHigh: number): { prob: [number, number]; low: number; high: number; note: string } {
  const standard = str(f, "premisesPunitiveDamagesStandard") || "";
  const capNote = str(f, "premisesPunitiveDamagesCap") || "";
  const state = str(f, "state") || "this state";
  if (/^PROHIBITED/.test(standard)) {
    return { prob: [0, 0], low: 0, high: 0, note: `Punitive damages are unavailable in ${state} for an ordinary premises-liability claim: ${standard.replace(/^PROHIBITED -- /, "")}` };
  }
  if (/^STATUTE-ONLY/.test(standard)) {
    return { prob: [0, 0.05], low: 0, high: compensatoryHigh * 0.5, note: `${state} generally does not allow punitive damages absent a specific enabling statute: ${standard.replace(/^STATUTE-ONLY -- /, "")} Confirm whether a specific statute applies to this fact pattern before assuming this theory is viable at all.` };
  }
  let prob: [number, number] = [0.08, 0.20];
  if (/BEYOND A REASONABLE DOUBT/.test(standard)) {
    prob = [0.03, 0.10];
  } else if (/^Preponderance/.test(standard)) {
    prob = [0.12, 0.28];
  }
  const low = compensatoryLow * 0.5;
  const high = compensatoryHigh * 1.5;
  return { prob, low, high, note: `Requires proof the property owner's conduct was willful, wanton, or in reckless disregard of a known danger -- ordinary negligence alone never supports punitive damages. Evidentiary standard in ${state}: ${standard || "not researched"}.${capNote ? " Cap: " + capNote : ""}` };
}

function evalPremisesLiability(f: Facts, cit: CaseData["citations"]): Claim[] {
  const out: Claim[] = [];
  const R = (k: string, l: string, p: [number, number], lo: number | null, hi: number | null, n?: string) => R2(cit, k, l, p, lo, hi, n);
  const state = str(f, "state") || "This state";
  const specials = num(f, "medicalSpecialsIncurred");
  const wages = num(f, "lostWagesClaimed");
  const severityMultipliers: Record<string, [number, number]> = {
    "minor": [1.5, 2.5],
    "moderate": [2, 4],
    "severe": [3, 5],
    "catastrophic": [4, 8],
  };
  const injurySeverity = str(f, "injurySeverity") || "";
  const mult = severityMultipliers[injurySeverity] || [2, 4];
  const damageNote = "Uses the general-damages \"multiplier method\" common in personal-injury claims practice (medical specials x a severity-tiered multiplier, plus lost wages added separately) -- an industry rule-of-thumb range, not itself drawn from a specific cited case; actual jury/settlement values in a given matter can fall well outside it.";

  function pushInjuryClaim(claimKey: string, label: string, baseProb: [number, number], extraNote: string) {
    if (!(specials > 0)) return;
    const rawLow = specials * mult[0] + wages;
    const rawHigh = specials * mult[1] + wages;
    const adj = computePremisesLiabilityFaultAdjustment(f, baseProb, rawLow, rawHigh);
    const note = [extraNote, damageNote, adj.note].filter(Boolean).join(" ");
    out.push(R(claimKey, label, adj.prob, adj.low, adj.high, note));
  }

  const premisesLiabilityDistinct = bool(f, "premisesLiabilityDistinct");
  const distinctClaimNote = premisesLiabilityDistinct
    ? ` PLEADING NOTE: ${state} treats premises liability as legally distinct from an ordinary negligent-activity claim -- confirm this is pled/argued under the correct theory, since mischaracterizing it can be outcome-determinative here.`
    : "";

  if (bool(f, "slipAndFallAlleged")) {
    let p: [number, number] = [0.35, 0.55];
    let extraNote = "Slip-and-fall claims turn overwhelmingly on whether the property owner had actual or constructive NOTICE of the hazardous condition long enough before the injury to have fixed or warned of it -- most claims that fail, fail on notice, not on whether a hazard existed at all.";
    const hazardNoticeProven = str(f, "hazardNoticeProven");
    if (hazardNoticeProven === "yes") {
      p = [0.55, 0.75];
      extraNote += " Notice has been proven here, which materially improves the odds above the baseline range.";
    } else if (hazardNoticeProven === "no") {
      p = [0.12, 0.28];
      extraNote += " No notice evidence has been identified here, which materially worsens the odds below the baseline range -- see Albertsons, LLC v. Mohammadi (Tex. 2024), where knowledge of an upstream cause was held not to be evidence of knowledge of the specific hazard itself.";
      const modeAdopted = f.premisesModeOfOperationAdopted;
      if (bool(f, "selfServiceModeOfOperationApplicable") && (modeAdopted === true || modeAdopted === "partial")) {
        p = [0.28, 0.48];
        const modeCitation = str(f, "premisesModeOfOperationCitation");
        extraNote += ` However, ${state} has ${modeAdopted === "partial" ? "at least partially " : ""}adopted the "mode of operation" rule${modeCitation ? ` (${modeCitation})` : ""} -- since this hazard fits a self-service business's own operating method, the plaintiff may be able to skip proving notice of THIS specific hazard entirely, which meaningfully improves the odds despite the notice gap above.`;
      }
    }
    pushInjuryClaim("slip_and_fall_hazardous_condition", "Slip-and-Fall / Hazardous Condition", p, extraNote + distinctClaimNote);
  }

  if (bool(f, "inadequateSecurityAlleged")) {
    const priorIncidents = bool(f, "priorSimilarCrimeIncidents");
    const secAdj = computeNegligentSecurityStateAdjustment(f, priorIncidents);
    let extraNote = "Inadequate/negligent-security claims require proving the criminal act was FORESEEABLE to the property owner -- a genuinely harder bar than an ordinary hazard claim, and the state's specific foreseeability test (see below) usually matters more than any other single fact.";
    extraNote += priorIncidents
      ? " Prior similar incidents have been identified here (see Georgia CVS Pharmacy, LLC v. Carmichael, 316 Ga. 718 (2023))."
      : " No prior similar incidents have been identified here.";
    if (secAdj.note) extraNote += " " + secAdj.note;
    pushInjuryClaim("inadequate_security_third_party_crime", "Inadequate Security / Third-Party Criminal Act", secAdj.prob, extraNote + distinctClaimNote);
  }

  if (bool(f, "structuralFailureAlleged")) {
    const p: [number, number] = [0.40, 0.60];
    const extraNote = "Structural/maintenance failures (collapsed railings, failed stairs, defective elevators, etc.) are typically easier to prove than a transient hazard like a spill, since the defect itself is durable and can usually be established through inspection and expert testimony rather than relying on notice timing alone.";
    pushInjuryClaim("negligent_maintenance_structural_failure", "Negligent Maintenance / Structural Failure", p, extraNote + distinctClaimNote);
  }

  if (bool(f, "failureToWarnAlleged")) {
    const base: [number, number] = [0.35, 0.55];
    const oaoAdj = computeOpenAndObviousStateAdjustment(f, base);
    let extraNote = "A failure-to-warn theory turns on whether the danger was hidden/non-obvious -- how an obvious hazard is treated is one of the more consequential state-law splits in this whole area (see the state's open-and-obvious doctrine type below).";
    if (bool(f, "openAndObviousDefenseRaised")) {
      extraNote += oaoAdj.note ? " " + oaoAdj.note : " The open-and-obvious defense has been raised here.";
    }
    pushInjuryClaim("dangerous_condition_failure_to_warn", "Dangerous Condition / Failure to Warn", oaoAdj.prob, extraNote + distinctClaimNote);
  }

  if (bool(f, "egregiousConductAllegedForPunitives") && out.length) {
    const compLow = out.reduce((s, c) => s + (c.damagesRange ? c.damagesRange[0] : 0), 0);
    const compHigh = out.reduce((s, c) => s + (c.damagesRange ? c.damagesRange[1] : 0), 0);
    const pun = computePunitiveDamagesAvailability(f, compLow, compHigh);
    out.push(R("premises_punitive_damages", "Punitive Damages", pun.prob, pun.low, pun.high, pun.note));
  }

  return out;
}

const EVALUATORS: Record<string, (f: Facts, cit: CaseData["citations"], data: CaseData) => Claim[]> = {
  "premises-liability": evalPremisesLiability,
  "lease-disputes": evalLeaseDisputes,
  "lending-foreclosure": evalLendingForeclosure,
  "reit-securities": evalReitSecurities,
  "construction-defect": evalConstructionDefect,
  "environmental": evalEnvironmental,
  "eminent-domain": evalEminentDomain,
  "zoning-land-use": evalZoningLandUse,
};

function evaluate(categorySlug: string, facts: Facts, data: CaseData) {
  const fn = EVALUATORS[categorySlug];
  const catSpec = data.spec.categories[categorySlug];
  if (!fn || !catSpec) return { claims: [] as Claim[], sideATotal: [0, 0] as [number, number], sideBTotal: [0, 0] as [number, number], roles: null, categoryLabel: categorySlug };
  const claims = fn(facts, data.citations, data);
  const sideATotal: [number, number] = [0, 0], sideBTotal: [number, number] = [0, 0];
  for (const c of claims) {
    if (!c.expectedValueRange || c.isBenchmark) continue;
    const claimSpec = catSpec.claimTypes[c.claimKey];
    const side = claimSpec ? claimSpec.side : "sideA";
    if (side === "sideA") { sideATotal[0] += c.expectedValueRange[0]; sideATotal[1] += c.expectedValueRange[1]; }
    else if (side === "sideB") { sideBTotal[0] += c.expectedValueRange[0]; sideBTotal[1] += c.expectedValueRange[1]; }
  }
  return { claims, sideATotal, sideBTotal, roles: catSpec.roles, categoryLabel: catSpec.label };
}

// Every real citation known for a category, across ALL its claim types --
// not just the ones the fixed-formula engine happened to trigger. This is
// the comprehensive-analysis pass's reference library: it may cite ANY of
// these (grounding requirement), but nothing outside this list -- validated
// server-side after the call, not just prompted.
function collectCategoryCitationPool(category: string, data: CaseData) {
  const catSpec = data.spec.categories[category];
  const pool: CaseData["citations"][string] = [];
  const seen = new Set<string>();
  if (!catSpec) return pool;
  for (const claimKey of Object.keys(catSpec.claimTypes)) {
    for (const cit of data.citations[claimKey] || []) {
      if (seen.has(cit.caseName)) continue;
      seen.add(cit.caseName);
      pool.push(cit);
    }
  }
  return pool;
}

// Coverage tier for the frontend's "how well-supported is this number"
// indicator (2026-09-15, per Jeff: don't let a thin category look as
// authoritative as a well-covered one). Thresholds calibrated against
// the real distribution across the 7 categories the day this shipped
// (10-25 unique citations/category) -- revisit as the daily
// citation-research automation (see case_valuation_project/data/
// citation_index.json) grows coverage over time; these aren't
// permanent, just a reasonable starting cut of the real spread.
function citationCoverageTier(count: number): "none" | "limited" | "developing" | "strong" {
  if (count === 0) return "none";
  if (count <= 11) return "limited";
  if (count <= 19) return "developing";
  return "strong";
}

function fmtMoney(n: number): string {
  return n < 0 ? "-$" + Math.round(-n).toLocaleString("en-US") : "$" + Math.round(n).toLocaleString("en-US");
}

// =========================================================
// Cost to Litigate & Settlement Comparison -- deterministic, not
// AI-generated (same "fixed-formula, general industry norms" framing
// the manual baseline engine and the tool's own UI copy already use --
// "These cost/timeline figures are general commercial-litigation
// industry norms, not individually cited to a specific real case").
// Frontend contract: js/case-valuation-report.js's requestFullReport()
// reads costData.costEstimate.{pathLabel,costRange,monthsRange,isCustom},
// costData.netAfterCosts, costData.comparison.{clearlyFavorsLitigating,
// clearlyFavorsSettling,settlementOnTable}, and
// costData.{feeShiftingApplied,feeShiftingNote} -- keep this in sync with
// that file (and js/case-valuation.js's costCardHtml, which mirrors it
// on-screen) if the shape ever changes.
//
// General attorney-fee ranges for a moderately complex commercial real
// estate dispute, by resolution path -- deliberately broad ranges since
// actual cost varies enormously by jurisdiction, firm rate structure,
// and how hard-fought the matter turns out to be. Not case-specific;
// this is the same kind of industry-norm figure litigators already
// budget against when scoping a matter, not a citation-backed number.
const COST_NORMS: Record<"settlement" | "trial", { pathLabel: string; costRange: [number, number]; monthsRange: [number, number] }> = {
  settlement: { pathLabel: "Resolved via settlement or dispositive motion", costRange: [20000, 85000], monthsRange: [3, 8] },
  trial: { pathLabel: "Litigated through trial", costRange: [90000, 275000], monthsRange: [10, 20] },
};

type CostData = {
  costEstimate: { pathLabel: string; costRange: [number, number]; monthsRange: [number, number]; isCustom: boolean };
  netAfterCosts: [number, number] | null;
  comparison: { clearlyFavorsLitigating: boolean; clearlyFavorsSettling: boolean; settlementOnTable: number } | null;
  feeShiftingApplied: boolean;
  feeShiftingNote: string | null;
};

// Disclosure text for the fee-shifting adjustment below -- surfaced
// identically on both the on-screen card (js/case-valuation.js's
// costCardHtml) and the PDF report (js/case-valuation-report.js) per the
// sync comment above costCardHtml. Deliberately hedged: a fee-shifting
// clause entitles a "prevailing party" to its fees, but whether a court
// actually finds one side "prevailing" (and awards fees in full, versus a
// discretionary or partial amount) is never guaranteed just because the
// clause exists -- this tool has no way to assess that likelihood, so it
// models the full-award case and says so plainly rather than pretending
// to more precision than that.
const FEE_SHIFTING_NOTE =
  "This lease has a fee-shifting (attorney's-fees) clause, so the cost range below is no longer modeled as \"each side bears its own fees\" (the American Rule default used otherwise). Instead: the best case assumes you're the prevailing party and recover your own litigation costs from the other side, so litigating carries no net cost drag beyond the case value itself; the worst case assumes the other side prevails and you're ordered to pay both sides' litigation costs (the other side's costs aren't separately estimated here, so this uses the same cost range as a stand-in, roughly doubling the standalone worst-case cost). This assumes a full fee award of standard litigation costs -- fee-shifting clauses are often subject to a court's discretion or a \"prevailing party\" determination that isn't guaranteed even when the clause exists, so treat this as an illustrative bracket, not a predicted outcome.";

function computeCostData(
  expectToTrial: boolean,
  customCostLow: number | null,
  customCostHigh: number | null,
  netPosition: [number, number] | null,
  settlementOnTable: number | null,
  feeShifting = false,
): CostData {
  const norm = expectToTrial ? COST_NORMS.trial : COST_NORMS.settlement;
  const hasCustom = customCostLow != null && customCostHigh != null && customCostHigh >= customCostLow;
  const costRange: [number, number] = hasCustom ? [customCostLow as number, customCostHigh as number] : norm.costRange;
  const costEstimate = { pathLabel: norm.pathLabel, costRange, monthsRange: norm.monthsRange, isCustom: hasCustom };

  // Net position (netPosition) is already signed so that HIGHER IS
  // ALWAYS BETTER for the represented party, regardless of whether
  // they're nominally plaintiff or defendant (see its computation
  // above: mySide - otherSide). Litigation costs reduce that position --
  // by default (the American Rule) each side bears its own fees
  // regardless of who wins, so this is paired conservatively: worst case
  // nets the low end of the case value against the high end of cost;
  // best case nets the high end of the case value against the low end
  // of cost.
  //
  // When feeShifting is true (a lease's own attorney's-fees clause, see
  // hasFeeShiftingClause in the lease-disputes extraction fields), that
  // symmetric assumption no longer holds, so the range is reshaped
  // asymmetrically instead of just widened: best case assumes you
  // prevail and recover your own costs from the other side (no net cost
  // drag at all -- see FEE_SHIFTING_NOTE's caveat about this being the
  // full-award case, not a guaranteed one), worst case assumes you don't
  // prevail and pay both sides' costs at the high end of the estimated
  // range (using the same range for the other side's costs, since this
  // tool has no separate estimate for them).
  const netAfterCosts: [number, number] | null = netPosition
    ? feeShifting
      ? [netPosition[0] - costRange[1] * 2, netPosition[1]]
      : [netPosition[0] - costRange[1], netPosition[1] - costRange[0]]
    : null;

  // settlementOnTable uses the SAME signed convention as netPosition --
  // a positive number is money that improves the represented party's
  // position (received, or avoided paying), negative is a net cost to
  // them (see the field's hint text in case-valuation.html). Only
  // computable once there's an actual net-after-costs range to compare
  // it against.
  const comparison = netAfterCosts && settlementOnTable != null
    ? {
        clearlyFavorsLitigating: netAfterCosts[0] > settlementOnTable,
        clearlyFavorsSettling: netAfterCosts[1] < settlementOnTable,
        settlementOnTable,
      }
    : null;

  return {
    costEstimate,
    netAfterCosts,
    comparison,
    feeShiftingApplied: feeShifting,
    feeShiftingNote: feeShifting ? FEE_SHIFTING_NOTE : null,
  };
}

// =========================================================
// Per-category extraction fields -- mirrors QUESTIONS in
// js/case-valuation.js. KEEP THESE IN SYNC if that object changes.
// =========================================================
type FieldDef = { key: string; type: "boolean" | "number" | "select" | "state"; label: string; options?: string[] };

const STATE_CODES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "Florida", "Georgia",
  "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland",
  "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey",
  "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina",
  "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming", "District of Columbia",
];

const CATEGORY_FIELDS: Record<string, FieldDef[]> = {
  "lease-disputes": [
    { key: "state", type: "state", label: "Property state" },
    { key: "unpaidRentAmount", type: "number", label: "Unpaid rent accrued to date ($)" },
    { key: "tenantDisputesDebt", type: "boolean", label: "Does the tenant dispute the debt (e.g. claims rent abatement)?" },
    { key: "hasWrittenLease", type: "boolean", label: "Is there a written lease?" },
    { key: "leaseTerminated", type: "boolean", label: "Has the lease been terminated / tenant vacated?" },
    { key: "remainingMonths", type: "number", label: "Months remaining on the lease term at termination" },
    { key: "monthlyRent", type: "number", label: "Monthly rent ($)" },
    { key: "hasAccelerationClause", type: "select", label: "Does the lease have an acceleration clause?", options: ["yes", "no", "unsure"] },
    { key: "hasRelet", type: "boolean", label: "Has the landlord already re-let the space?" },
    { key: "reletRentAmount", type: "number", label: "If re-let, new rent received over the overlapping period ($)" },
    { key: "heldOverAfterTerm", type: "boolean", label: "Did the tenant hold over after the lease term expired?" },
    { key: "holdoverMonths", type: "number", label: "Months held over" },
    { key: "propertyDamageAmount", type: "number", label: "Property damage / repair costs claimed ($)" },
    { key: "selfHelpUsed", type: "boolean", label: "Did the landlord use self-help (change locks, etc.)?" },
    { key: "selfHelpProcessFollowed", type: "select", label: "If self-help was used, was the state's required process followed?", options: ["yes", "no", "unclear"] },
    { key: "wrongfulLockoutDamages", type: "number", label: "If wrongful lockout: tenant's actual damages claimed ($)" },
    { key: "daysLockedOut", type: "number", label: "If wrongful lockout: number of days the tenant was locked out (for per-day statutory penalty states)" },
    { key: "selfHelpDisruptedThirdPartyContracts", type: "boolean", label: "Did the lockout disrupt the tenant's contracts with its own customers/suppliers/employees (not just occupancy)?" },
    { key: "lostProfitsFromInterference", type: "number", label: "If so: tenant's lost profits claimed from that third-party contract disruption ($)" },
    { key: "repairFailureOrInterferenceClaimed", type: "boolean", label: "Is the tenant alleging failure to repair / interference with use?" },
    { key: "gaveCureNoticeLandlordFailedToAct", type: "boolean", label: "Did the tenant give notice and the landlord fail to act?" },
    { key: "depositAmount", type: "number", label: "Security deposit amount ($)" },
    { key: "depositDisputed", type: "boolean", label: "Is the deposit withheld/disputed?" },
    { key: "landlordProvidedItemization", type: "boolean", label: "Did the landlord provide an itemization of deductions?" },
    { key: "releaseWorkCosts", type: "number", label: "Costs incurred/anticipated to re-lease the space -- landlord's work, tenant-improvement allowance, leasing commissions ($)" },
    { key: "impliedWarrantyOfSuitabilityAlleged", type: "boolean", label: "Is the tenant alleging the landlord breached an implied warranty that the premises are/remain suitable for their intended commercial use (a latent defect vital to that use)?" },
    { key: "suitabilityWarrantyWaivedByLease", type: "select", label: "If so: does the lease contain an express provision addressing this condition, or disclaiming an implied suitability warranty?", options: ["yes", "no", "unclear"] },
    { key: "suitabilityRepairCostOrRentWithheld", type: "number", label: "If so: dollar amount at stake -- tenant's repair costs incurred and/or rent withheld/abated based on the alleged unsuitability ($)" },
    { key: "hasFeeShiftingClause", type: "boolean", label: "Does the lease have an attorney's-fees (fee-shifting) clause?" },
    { key: "litigationPosture", type: "select", label: "Litigation posture (for attorney's-fees estimate)", options: ["default", "answered-passive", "contested-msj", "trial"] },
  ],
  "lending-foreclosure": [
    { key: "state", type: "state", label: "Property state (for deficiency-judgment rules)" },
    { key: "loanBalance", type: "number", label: "Outstanding loan balance ($)" },
    { key: "foreclosureFiled", type: "boolean", label: "Has a foreclosure action been filed?" },
    { key: "foreclosureMethod", type: "select", label: "Foreclosure method used, if known", options: ["judicial", "non-judicial", "unknown"] },
    { key: "borrowerDisputesDefault", type: "boolean", label: "Does the borrower dispute the default itself?" },
    { key: "lenderAdvances", type: "number", label: "Lender protective advances -- taxes/insurance paid ($)" },
    { key: "saleProceeds", type: "number", label: "Foreclosure sale proceeds, if known ($)" },
    { key: "courtDeterminedFairValue", type: "number", label: "Court-determined or appraised fair market value at foreclosure, if any -- for states with a fair-value offset ($)" },
    { key: "receivershipMotionFiled", type: "boolean", label: "Has a receivership motion been filed?" },
    { key: "guarantyTriggerAlleged", type: "boolean", label: "Is a guaranty carve-out trigger event alleged?" },
    { key: "guaranteedBalance", type: "number", label: "Guaranteed loan balance ($)" },
    { key: "guarantorAssertsCounterclaimOrOffset", type: "boolean", label: "Does the guarantor assert a counterclaim or offset against the guaranty?" },
    { key: "lenderMisconductAlleged", type: "boolean", label: "Does the borrower allege lender misconduct?" },
    { key: "egregiousConductAlleged", type: "boolean", label: "If lender misconduct alleged: is it egregious / clear bad faith (opens exemplary damages)?" },
    { key: "lenderLiabilityDamagesClaimed", type: "number", label: "If lender misconduct alleged: borrower's claimed damages (contract, lost profits, out-of-pocket) ($)" },
    { key: "hasFeeShiftingClause", type: "boolean", label: "Does the loan/guaranty documentation have an attorney's-fees (fee-shifting) clause?" },
    { key: "litigationPosture", type: "select", label: "Litigation posture (for attorney's-fees estimate)", options: ["default", "answered-passive", "contested-msj", "trial"] },
  ],
  "reit-securities": [
    { key: "stockDropAlleged", type: "boolean", label: "Is a stock-price drop tied to a misrepresentation/omission alleged?" },
    { key: "estimatedInvestorLosses", type: "number", label: "Estimated aggregate investor losses ($)" },
    { key: "hasCriminalConductOrAuditorOrControllingShareholder", type: "boolean", label: "Is there criminal conduct, an auditor co-defendant, or controlling-shareholder self-dealing alleged?" },
    { key: "boardBreachAlleged", type: "boolean", label: "Is a board/sponsor fiduciary-duty breach alleged?" },
    { key: "tiedToConcreteSelfDealingTransaction", type: "boolean", label: "Is it tied to a specific, quantifiable self-dealing transaction?" },
    { key: "proxyOmissionAlleged", type: "boolean", label: "Is a material omission in proxy/vote materials alleged?" },
    { key: "specificInsiderStakeAlleged", type: "boolean", label: "Is a specific undisclosed insider financial stake alleged?" },
    { key: "mergerObjection", type: "boolean", label: "Is this a merger/sale-terms objection suit?" },
    { key: "controllingInsiderSelfDealingInMerger", type: "boolean", label: "Is a specific self-dealing payment to a controlling insider (e.g. an internalization fee to the sponsor/manager) alleged as part of the merger itself?" },
    { key: "pslraMotionToDismissStage", type: "boolean", label: "Is the Rule 10b-5 claim currently at, or before, the motion-to-dismiss stage?" },
    { key: "scienterPleadingStrength", type: "select", label: "Strength of the pled facts giving rise to a 'strong inference' of scienter under the PSLRA's heightened pleading standard", options: ["particularized-strong", "circumstantial-moderate", "generic-corporate-only", "unclear"] },
  ],
  "construction-defect": [
    { key: "state", type: "state", label: "Project state (for the construction anti-indemnity statute)" },
    { key: "contractorDefectAlleged", type: "boolean", label: "Is a defect alleged against the general contractor?" },
    { key: "repairCostEstimate", type: "number", label: "Estimated repair cost ($)" },
    { key: "catastrophicOrLifeSafety", type: "boolean", label: "Is this a catastrophic/structural/life-safety failure?" },
    { key: "designErrorAlleged", type: "boolean", label: "Is a design error alleged against the architect/engineer?" },
    { key: "multiplePartiesIndemnityExists", type: "boolean", label: "Are there multiple responsible parties with an indemnity clause?" },
    { key: "indemnityClauseCoversIndemniteesOwnNegligence", type: "boolean", label: "If so: does the indemnity clause purport to cover the indemnitee's OWN negligence (sole or concurrent), not just the indemnitor's own fault?" },
    { key: "defectTracedToSingleSubcontractor", type: "boolean", label: "Is the defect traced to a single, identifiable subcontractor's workmanship (rather than shared among the GC and multiple trades)?" },
    { key: "ownerSettledWithContractorsAfterInsurerPayout", type: "boolean", label: "Has the owner/association already settled with and released the contractor(s) after an insurer already paid out for the defect?" },
    { key: "insurerDeniedCoverage", type: "boolean", label: "Has a CGL insurer denied or disputed coverage?" },
    { key: "defectCausedBySubcontractorWork", type: "boolean", label: "If coverage is disputed: was the defect caused by a subcontractor's work (rather than the general contractor's own direct work)?" },
    { key: "damageExtendsBeyondDefectItself", type: "boolean", label: "If coverage is disputed: does the claimed damage extend beyond the cost of fixing the defect itself to other, non-defective work or property?" },
    { key: "defectType", type: "select", label: "Primary defect type -- changes statute-of-repose latency risk, and for water intrusion, CGL trigger-of-coverage analysis", options: ["structural-framing", "water-intrusion-envelope", "mep-systems", "geotechnical-foundation", "workmanship-cosmetic-finish"] },
    { key: "yearsSinceSubstantialCompletion", type: "number", label: "Years since substantial completion (for statute-of-repose exposure)" },
    { key: "differingSiteConditionsAlleged", type: "boolean", label: "Is the CONTRACTOR claiming a differing/unforeseen subsurface site condition (a Type I or Type II DSC clause claim) against the owner -- the reverse direction of an owner-side geotechnical defect claim?" },
    { key: "differingSiteConditionsType", type: "select", label: "If so: Type I (actual conditions differ materially from what the contract documents represented) or Type II (an unusual, unforeseeable condition not ordinarily encountered, with no contract representation)?", options: ["type-1", "type-2", "unsure"] },
    { key: "extraCostsFromSiteCondition", type: "number", label: "If so: contractor's additional costs/delay damages claimed due to the differing site condition ($)" },
  ],
  "environmental": [
    { key: "cleanupCostsIncurred", type: "number", label: "Cleanup/remediation costs incurred or estimated ($)" },
    { key: "contaminationScale", type: "select", label: "Contamination scale", options: ["single-parcel", "multi-decade/waterway", "small-commercial-penalty"] },
    { key: "innocentLandownerStatus", type: "select", label: "Plaintiff's CERCLA PRP status/role -- affects whether this is a full cost-recovery claim or a contribution-style claim (Sec. 107(b))", options: ["owner-operator", "arranger", "transporter", "innocent-landowner-defense-asserted"] },
    { key: "multiplePRPs", type: "boolean", label: "Are there multiple potentially responsible parties (PRPs)?" },
    { key: "stateConsentDecree", type: "boolean", label: "Is this a state cleanup enforcement action / consent decree?" },
    { key: "insurerDeniedEnvCoverage", type: "boolean", label: "Has an insurer denied environmental coverage?" },
  ],
  "eminent-domain": [
    { key: "initialOffer", type: "number", label: "Condemning authority's initial offer ($)" },
    { key: "severanceOrBusinessValueDispute", type: "boolean", label: "Does the dispute involve severance damages, access loss, or business value?" },
    { key: "challengingTheTaking", type: "boolean", label: "Is the owner challenging the taking itself?" },
    { key: "opposingSurveyAccess", type: "boolean", label: "Is this a pre-condemnation survey/access dispute?" },
    { key: "regulatoryTakingAlleged", type: "boolean", label: "Is a regulatory taking alleged?" },
    { key: "propertyFairMarketValue", type: "number", label: "Property's fair market value, if a regulatory taking is alleged ($)" },
  ],
  "zoning-land-use": [
    { key: "varianceOrPermitDenied", type: "boolean", label: "Was a variance or permit denied and appealed?" },
    { key: "spotZoningAlleged", type: "boolean", label: "Is a rezoning being challenged as improper spot zoning?" },
    { key: "arbitraryOrDiscriminatoryDenialAlleged", type: "boolean", label: "Is an arbitrary or discriminatory zoning denial alleged?" },
    { key: "vestedRightPlusBadFaith", type: "boolean", label: "Was a permit issued, money spent, then the code changed to kill the project?" },
    { key: "longPatternShiftingDemands", type: "boolean", label: "Is there a long pattern of repeated, shifting requirements?" },
    { key: "noNoticeOrHearing", type: "boolean", label: "Was there a complete absence of notice or hearing?" },
    { key: "discriminatoryIntentEvidence", type: "boolean", label: "Is there direct evidence of discriminatory intent?" },
    { key: "lostValueEstimate", type: "number", label: "Estimated lost project/development value ($)" },
    { key: "developmentAgreementBreached", type: "boolean", label: "Is a development agreement alleged to have been breached?" },
  ],
  "premises-liability": [
    { key: "state", type: "state", label: "State where the injury occurred (for comparative-fault and punitive-damages rules)" },
    { key: "medicalSpecialsIncurred", type: "number", label: "Medical specials incurred/anticipated ($)" },
    { key: "lostWagesClaimed", type: "number", label: "Lost wages claimed ($)" },
    { key: "injurySeverity", type: "select", label: "Injury severity", options: ["minor", "moderate", "severe", "catastrophic"] },
    { key: "slipAndFallAlleged", type: "boolean", label: "Is this a slip-and-fall / hazardous-condition claim?" },
    { key: "hazardNoticeProven", type: "select", label: "If slip-and-fall: has actual or constructive notice of the hazard been proven?", options: ["yes", "no", "unclear"] },
    { key: "selfServiceModeOfOperationApplicable", type: "boolean", label: "If notice hasn't been proven: does the hazard fit a self-service business's own operating method (e.g. self-serve produce, drink stations)?" },
    { key: "inadequateSecurityAlleged", type: "boolean", label: "Is inadequate/negligent security (third-party criminal act) alleged?" },
    { key: "priorSimilarCrimeIncidents", type: "boolean", label: "If so: were there prior similar criminal incidents on the property or in its immediate vicinity?" },
    { key: "structuralFailureAlleged", type: "boolean", label: "Is negligent maintenance / structural failure alleged (railing, stairs, elevator, etc.)?" },
    { key: "failureToWarnAlleged", type: "boolean", label: "Is failure to warn of a dangerous condition alleged?" },
    { key: "openAndObviousDefenseRaised", type: "boolean", label: "If so: has the property owner raised an open-and-obvious defense?" },
    { key: "plaintiffComparativeFaultPercent", type: "number", label: "Plaintiff's own alleged comparative-fault percentage (0-100)" },
    { key: "egregiousConductAllegedForPunitives", type: "boolean", label: "Is the property owner's conduct alleged to be willful, wanton, or in reckless disregard of a known danger (punitive damages)?" },
  ],
};

// Short human-readable descriptions of each category, used ONLY to build
// the classification prompt below (classifyCategory) -- kept next to
// CATEGORY_FIELDS since the ids must stay in exact sync with it, but kept
// separate from CaseData/loadCaseData() on purpose: classification must
// work even before/without a successful fetch of case-valuation-data.js,
// and keeping it self-contained makes classifyCategory reviewable on its
// own without tracing through the fetched-data plumbing.
const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  "lease-disputes": "Commercial lease disputes between landlord and tenant -- unpaid rent, lease termination/acceleration of future rent, holdover, landlord self-help/wrongful lockout, security deposits, breach of quiet enjoyment, re-leasing/mitigation costs.",
  "lending-foreclosure": "Commercial real-estate lending and foreclosure disputes -- loan default, foreclosure actions and deficiency judgments, receivership, guaranty enforcement/carve-out ('bad boy') triggers, borrower-asserted lender-liability claims.",
  "reit-securities": "REIT and real-estate securities litigation -- stock-drop securities fraud, board/sponsor breach-of-fiduciary-duty derivative suits, proxy disclosure claims, merger-objection suits.",
  "construction-defect": "Construction defect disputes on a commercial or multi-unit property -- contractor workmanship or design-professional defects (structural/framing, water intrusion/envelope, MEP, geotechnical/foundation), repair costs, indemnification/contribution among contractors, CGL insurance coverage disputes over defect claims, and contractor-side differing/unforeseen site condition (DSC) claims against the owner.",
  "environmental": "Environmental contamination and cleanup disputes on commercial/industrial property -- CERCLA cost recovery, contribution claims among potentially responsible parties (PRPs), state cleanup consent decrees, environmental insurance coverage disputes.",
  "eminent-domain": "Eminent domain / condemnation disputes -- just-compensation valuation fights, challenges to the taking itself, pre-condemnation survey/access disputes, regulatory-takings claims.",
  "zoning-land-use": "Zoning and land-use disputes -- variance or permit denials, spot-zoning challenges, arbitrary or discriminatory denial of development approvals (including Section 1983 civil-rights claims), development-agreement breaches.",
  "premises-liability": "Premises liability / personal-injury claims arising on commercial property -- slip-and-fall or other hazardous-condition injuries, inadequate/negligent security against third-party crime, structural or maintenance failures, failure to warn of a dangerous condition.",
};

// Anthropic's structured-output schema validator rejects the "array-form
// type + enum containing null" shorthand -- `{type: ["string","null"],
// enum: [...values, null]}` -- with a 400 ("Enum value '…' does not match
// declared type"), even though every enum member IS a member of one of the
// declared types. The correct, accepted way to express a nullable enum is
// `anyOf: [{type: "string", enum: [...values]}, {type: "null"}]` --
// confirmed against the actual API error text, not just documentation.
function nullableEnum(values: (string | null)[]) {
  return { anyOf: [{ type: "string", enum: values }, { type: "null" }] };
}

// Anthropic also caps a single schema at 16 union/nullable-typed
// properties ("too many parameters with union types ... exponential
// compilation cost") -- confirmed against the actual API error text.
// Every field in these extraction schemas is nullable by design (the
// model should say null for anything not found, never guess), so a
// category with more than ~15 fields (lease-disputes has 27) genuinely
// cannot fit in one schema/call. Split into chunks and run one extraction
// call per chunk instead of narrowing what gets extracted.
const MAX_UNION_FIELDS_PER_SCHEMA = 15; // leaves room for filingParty (1) in the first chunk, staying under the 16 cap

function chunkFields(fields: FieldDef[]): FieldDef[][] {
  const chunks: FieldDef[][] = [];
  for (let i = 0; i < fields.length; i += MAX_UNION_FIELDS_PER_SCHEMA) {
    chunks.push(fields.slice(i, i + MAX_UNION_FIELDS_PER_SCHEMA));
  }
  return chunks.length ? chunks : [[]];
}

// Builds one schema for a SUBSET of a category's fields (see chunking
// above). `includeFilingParty` is only true for the first chunk, so it's
// asked for -- and merged back in -- exactly once.
function buildExtractionSchema(fields: FieldDef[], includeFilingParty: boolean) {
  const properties: Record<string, unknown> = {};
  if (includeFilingParty) {
    properties.filingParty = {
      ...nullableEnum(["sideA", "sideB"]),
      description: "Which side the uploaded document was filed by or represents the perspective of",
    };
  }
  for (const f of fields) {
    if (f.type === "boolean") properties[f.key] = { type: ["boolean", "null"], description: f.label };
    else if (f.type === "number") properties[f.key] = { type: ["number", "null"], description: f.label };
    else if (f.type === "select") properties[f.key] = { ...nullableEnum(f.options || []), description: f.label };
    else if (f.type === "state") properties[f.key] = { ...nullableEnum(STATE_CODES), description: f.label };
  }
  // Anthropic's structured-output json_schema format also requires
  // additionalProperties:false on every object AND every key in
  // `properties` to also appear in `required` (nullable types, via the
  // `[type, "null"]` unions/anyOf above, are how an individual field is
  // allowed to come back empty -- "required" here means "present in the
  // output, possibly as null", not "the model must find a value").
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

// =========================================================
// Category classification -- runs BEFORE the existing per-category
// evaluator pipeline described at the top of this file. The frontend no
// longer offers a category dropdown, so the litigation category has to be
// inferred server-side from whatever the user gave us: their own typed
// `description`, extracted `documentText`, or (usually) both. Deliberately
// kept as its own small, single-purpose function -- separate from the
// fact-extraction pass below -- so it can be reviewed and tuned on its
// own. Uses the same Anthropic client and the same structured-JSON-output
// call shape as the fact-extraction pass (EXTRACTION_MODEL / Haiku --
// classifying into one of a fixed, short list of ids is a much easier
// task than full fact extraction or the comprehensive narrative analysis,
// so there's no reason to spend Opus effort or tokens on it).
//
// Returns the category id (a real key of CATEGORY_FIELDS) on a confident
// match, or null if it genuinely can't be placed -- callers must treat
// null as "ask the user for more detail," never coerce it to a guess.
// Handles both directions of partial input correctly: `description` alone
// with an empty `documentText` (no files uploaded), and `documentText`
// alone with an empty `description` (uploaded document but nothing typed)
// -- either one on its own is sent to the model; only when BOTH are empty
// does this short-circuit to null without even calling the API.
async function classifyCategory(description: string, documentText: string): Promise<{ category: string | null; cost: number }> {
  const categoryIds = Object.keys(CATEGORY_FIELDS);
  const categoryListText = categoryIds
    .map((id) => `- "${id}": ${CATEGORY_DESCRIPTIONS[id] || ""}`)
    .join("\n");

  const combinedSourceText = [
    description ? `=== User's own description of the case ===\n${description}` : "",
    documentText ? `=== Uploaded/pasted document(s) ===\n${documentText}` : "",
  ].filter(Boolean).join("\n\n");

  // Nothing to classify from -- return null rather than calling the API
  // (the caller already guards against this case, but classifyCategory
  // should be safe to call directly with either input empty or both).
  if (!combinedSourceText) return { category: null, cost: 0 };

  const response = await anthropic!.messages.create({
    model: EXTRACTION_MODEL,
    max_tokens: 200,
    system:
      "You classify a commercial real-estate litigation matter into EXACTLY ONE of a fixed list of categories, based on the user's own description of their case and/or an uploaded document. " +
      "Only pick a category if the facts actually and specifically fit it. If the matter is too vague or generic to place with confidence, doesn't clearly match any category, could plausibly fit more than one with no way to tell which, or isn't commercial real-estate litigation at all, return null for category rather than guessing -- a wrong guess here is worse than admitting uncertainty. " +
      "Categories:\n" + categoryListText,
    messages: [{ role: "user", content: combinedSourceText }],
    output_config: {
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { category: nullableEnum(categoryIds) },
          required: ["category"],
          additionalProperties: false,
        },
      },
    },
  });

  const cost = logUsage("classify", EXTRACTION_MODEL, response.usage);
  const text = response.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text;
  if (!text) return { category: null, cost };
  try {
    const parsed = JSON.parse(text);
    const cat = typeof parsed.category === "string" ? parsed.category : null;
    return { category: cat && CATEGORY_FIELDS[cat] ? cat : null, cost };
  } catch {
    return { category: null, cost };
  }
}

async function handle(req: Request): Promise<Response> {
  const startedAt = Date.now();
  // The browser sends this before the real POST whenever the request has
  // custom headers (Authorization, apikey) -- must succeed with the CORS
  // headers below, or the browser blocks the actual request and never
  // even shows this function's own error responses.
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  // ---- Step 1: identify the caller ----------------------------------
  // Backtest path (2026-09-22): scripts/backtest_case_valuation.py runs
  // resolved cases through this exact function to measure calibration.
  // It authenticates with the shared AUTOMATION_SECRET instead of a user
  // session, fails closed if the secret is unset, and is never logged to
  // case_valuation_analyses (that table is per-user usage history).
  const BACKTEST_SECRET = Deno.env.get("AUTOMATION_SECRET") ?? "";
  const providedSecret = req.headers.get("x-automation-secret") ?? "";
  const isBacktest = Boolean(BACKTEST_SECRET) && providedSecret === BACKTEST_SECRET;

  let userId = "";
  if (!isBacktest) {
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) {
      return jsonResponse({ error: "Missing Authorization header" }, 401);
    }

    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !userData?.user) {
      return jsonResponse({ error: "Invalid or expired session — please sign in again" }, 401);
    }
    userId = userData.user.id;
  }

  // ---- Step 2: determine what this request may draw against ----------
  // Two independent pools, checked in priority order: (1) an active
  // subscription's monthly allotment (resets each billing period, never
  // touches the one-time pack balance), (2) the original one-time
  // $49/10-credit pack (cumulative, never expires). A subscriber who has
  // exhausted this period's allotment falls through to (2) as overage,
  // exactly the "buy the existing pack as a top-up" design the
  // subscription-pricing memo recommends -- no separate metered-billing
  // product needed. creditSource is threaded through to the usage-log
  // insert below so the two pools' usage never gets counted against each
  // other (see schema_subscriptions.sql's credit_source column comment).
  //
  // FREE_MODE (2026-09-14): pricing is paused while the product gets
  // built out further per the 100-agent stakeholder review -- no real
  // subscribers exist yet, so this skips the credit/subscription check
  // entirely rather than leaving a half-enforced gate live. Every call
  // still gets logged with credit_source="promo" (a real, unconstrained
  // text value -- see schema_subscriptions.sql) so usage volume during
  // this period is still visible later.
  //
  // The blocker that used to be here is fixed (2026-09-16): js/case-
  // valuation.js's getCreditBalance() only ever checked
  // case_valuation_purchases, never case_valuation_subscriptions, so a
  // real subscriber would have hit the frontend's own "no credits"
  // paywall before ever reaching this endpoint. It now checks the
  // subscription's monthly allotment first, falling through to the
  // one-time pool as overage -- same priority order as this function.
  // Same fix already applied to lease-clause-redline/index.ts's
  // counterpart, js/lease-clause-redline.js. To re-enable paid access:
  // flip this back to false and redeploy (both this function and
  // lease-clause-redline) -- no other known blocker remains.
  const FREE_MODE = true;
  let creditSource: "subscription" | "one_time" | "promo" | null = null;

  if (FREE_MODE) {
    creditSource = "promo";
  } else {
    const { data: subscription, error: subscriptionError } = await supabaseAdmin
      .from("case_valuation_subscriptions")
      .select("monthly_credit_allotment, current_period_start, current_period_end")
      .eq("user_id", userId)
      .eq("status", "active")
      .gt("current_period_end", new Date().toISOString())
      .maybeSingle();
    if (subscriptionError) {
      return jsonResponse({ error: "Could not verify access — try again" }, 500);
    }

    if (subscription) {
      const { count: periodUsedCount, error: periodUsedError } = await supabaseAdmin
        .from("case_valuation_analyses")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("credit_source", "subscription")
        .gte("created_at", subscription.current_period_start);
      if (periodUsedError) {
        return jsonResponse({ error: "Could not verify usage — try again" }, 500);
      }
      if ((periodUsedCount ?? 0) < subscription.monthly_credit_allotment) {
        creditSource = "subscription";
      }
    }

    if (!creditSource) {
      const { data: purchases, error: purchaseError } = await supabaseAdmin
        .from("case_valuation_purchases")
        .select("credits_granted")
        .eq("user_id", userId);
      if (purchaseError) {
        return jsonResponse({ error: "Could not verify access — try again" }, 500);
      }
      const totalCredits = (purchases ?? []).reduce((sum, p) => sum + (p.credits_granted ?? 0), 0);
      if (totalCredits === 0) {
        return jsonResponse({
          error: subscription
            ? "You've used this month's included analyses. Purchase additional credits to continue, or wait for your plan to renew."
            : "This feature requires purchasing analysis credits for the Case Value Calculator.",
          code: "payment_required",
        }, 402);
      }

      const { count: usedCount, error: usedError } = await supabaseAdmin
        .from("case_valuation_analyses")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("credit_source", "one_time");
      if (usedError) {
        return jsonResponse({ error: "Could not verify usage — try again" }, 500);
      }
      const remainingCredits = totalCredits - (usedCount ?? 0);
      if (remainingCredits <= 0) {
        return jsonResponse({
          error: "You've used all your purchased analysis credits. Purchase more to continue.",
          code: "no_credits_remaining",
        }, 402);
      }
      creditSource = "one_time";
    }
  }

  // ---- Step 3: burst-abuse governor, separate from the credit balance -
  // Skipped for backtests: the runner paces itself and has no user row.
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: todayCount, error: todayError } = isBacktest
    ? { count: 0, error: null }
    : await supabaseAdmin
      .from("case_valuation_analyses")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", oneDayAgo);

  if (todayError) {
    return jsonResponse({ error: "Could not verify usage — try again" }, 500);
  }
  if ((todayCount ?? 0) >= DAILY_BURST_CAP) {
    return jsonResponse({
      error: `You've hit the ${DAILY_BURST_CAP}-per-day request limit. Try again tomorrow.`,
      code: "rate_limited",
    }, 429);
  }

  // ---- Step 4: validate the request, THEN (and only then) call Claude ----
  // A credit is logged/consumed only once an analysis actually completes
  // and a real result is about to be returned (see the success path at
  // the bottom of the try block below) -- NOT here, before Claude is even
  // called. This used to reserve the slot up front on the theory that
  // "safer to slightly under-serve a user on a bad day than let a retry
  // loop mint free credits" -- but the daily burst cap above already
  // guards against abusive retries independently of the credit balance,
  // and charging a credit for a request that was always going to fail
  // (a malformed schema, a missing API key, a network/CORS problem that
  // never even reached this function) isn't "serving a user on a bad
  // day," it's charging them for a bug. Confirmed this was happening in
  // practice: several consecutive schema-validation failures during
  // debugging each still logged a row here and burned a real credit.
  // `category` is intentionally NOT required anymore -- the frontend's
  // category dropdown is gone; the category is now inferred server-side
  // (see classifyCategory below) from `description` and/or `documentText`.
  // It's still accepted here and, if present and valid, still trusted
  // directly (skipping classification) -- purely so any old cached
  // frontend JS still mid-rollout, which may still send an explicit
  // dropdown-selected `category`, keeps working exactly as before. New
  // requests are expected to omit it entirely.
  let requestBody: { documentText?: string; description?: string; category?: string; userSide?: "sideA" | "sideB" | null; expectToTrial?: boolean; settlementOnTable?: number | null; customCostLow?: number | null; customCostHigh?: number | null; mitigationReleaseMonths?: number | null; mitigationNewMonthlyRent?: number | null; mitigationPropertyType?: string | null; promptVariant?: string; valuationDate?: string; baselineOnly?: boolean };
  try {
    requestBody = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }
  // The v4.5 candidate instructions: backtest requests only (see V45_RULES).
  const useV6 = isBacktest && requestBody.promptVariant === V6_VARIANT;
  const useV45 = isBacktest && (requestBody.promptVariant === V45_VARIANT || useV6);
  const asOf = typeof requestBody.valuationDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requestBody.valuationDate)
    ? requestBody.valuationDate : new Date().toISOString().slice(0, 10);
  const description = (requestBody.description ?? "").slice(0, MAX_DESCRIPTION_CHARS);
  const documentText = (requestBody.documentText ?? "").slice(0, MAX_DOC_CHARS);
  if (!description && !documentText) {
    return jsonResponse({ error: "No case description or document text provided" }, 400);
  }

  if (!ANTHROPIC_API_KEY || !anthropic) {
    // Safe failure mode: the gate above is fully live and correct even
    // though the actual analysis isn't wired up yet.
    return jsonResponse({
      error: "Document analysis isn't fully configured yet — the access/payment gate is live, the AI call is not.",
      code: "not_configured",
    }, 501);
  }

  // ---- Step 5: keep everything from here on comfortably inside
  // Supabase's hard wall-clock execution ceiling (150s free tier / 400s
  // Pro) -- confirmed directly against Supabase's own troubleshooting
  // docs that sending partial response bytes does NOT reset or extend
  // that timer ("the supervisor monitors wall clock and CPU independently
  // of what the function sends over the network"), so an earlier
  // heartbeat-streaming attempt at working around this was addressing the
  // wrong mechanism entirely and has been reverted -- back to a plain
  // request/response, real HTTP status codes throughout, no streaming
  // complexity that wasn't actually buying anything.
  try {
    const data = await loadCaseData();

    // ---- New step: classify the litigation category (runs before the ----
    // ---- existing 4a/4b/4c pipeline below, which is otherwise unchanged) -
    // If an old cached frontend still sent an explicit (dropdown-selected)
    // category, trust it directly rather than second-guessing a real user
    // choice with an AI guess. Otherwise -- the expected path going
    // forward -- infer it from the user's description and/or document text.
    const classifyResult = requestBody.category && CATEGORY_FIELDS[requestBody.category]
      ? { category: requestBody.category, cost: 0 }
      : await classifyCategory(description, documentText);
    const category = classifyResult.category;
    if (!category) {
      return jsonResponse({
        error: "unrecognized-category",
        message: "We couldn't confidently tell what kind of commercial real estate dispute this is — try adding a bit more detail, like the type of dispute (e.g. lease, injury on the property, construction defect, foreclosure) and who the parties are.",
      }, 400);
    }
    const catSpec = data.spec.categories[category];
    if (!catSpec) throw new Error("Category not found in case data");

    // A user's own freeform description is now a first-class source of
    // facts (parties, dollar amounts, dates, what happened) -- not just an
    // afterthought to whatever document(s) got uploaded. It may in fact be
    // the ONLY source (upload-only requests still work: description is ""
    // and this reduces to documentText alone; description-only requests
    // also still work: documentText is "" and this reduces to the
    // description alone). Combined once here, with its own clearly labeled
    // section, and reused for both the extraction pass below and the
    // comprehensive analysis pass further down -- so neither one silently
    // ignores half of what the user gave us.
    const combinedCaseText = [
      description ? `=== User's own description of the case ===\n${description}` : "",
      documentText,
    ].filter(Boolean).join("\n\n");

    // ---- 4a. Extraction pass (Haiku 4.5, structured JSON, no thinking) ----
    // combinedCaseText may contain the user's own typed description, and/or
    // more than one filing (e.g. the original petition AND an answer/
    // counterclaim), concatenated client-side with "=== Document N:
    // filename ===" section headers -- read across all of it and synthesize
    // one consistent set of facts, since a fact like "does the tenant
    // dispute the debt" typically only shows up in the answer, not the
    // petition, and a fact like a specific dollar amount may only show up
    // in what the user typed, not in any document at all.
    //
    // Every field is nullable by design (the model should say null for
    // anything not found, never guess) -- but Anthropic caps a single
    // schema at 16 union/nullable-typed properties, and several
    // categories (lease-disputes has 27 fields) exceed that. Split into
    // chunks of <=15 fields (plus filingParty in the first chunk only)
    // and run one extraction call per chunk in parallel, then merge.
    const fieldChunks = chunkFields(CATEGORY_FIELDS[category] || []);
    const baseSystemPrompt =
      `You extract structured facts about a commercial real estate litigation matter for the "${catSpec.label}" category. Your source material may include the user's own typed description of their case, one or more uploaded/pasted document(s) (e.g. a petition, answer, or counterclaim), or both. ` +
      `The user message may contain multiple filings from the same matter, separated by "=== Document N: ... ===" headers, and/or a "=== User's own description of the case ===" section -- read all of it together as one case record and synthesize a single consistent set of facts; a later filing (or the user's own description) can add or update facts an earlier document didn't cover. ` +
      `Only extract facts explicitly stated or very clearly implied in the material provided — output null for anything you can't determine, never guess.`;
    const filingPartyPrompt =
      ` Also determine "filingParty": whether the ORIGINAL/first document (or, if there's no document, the user's own description) represents the "${catSpec.roles.sideA}" side or the "${catSpec.roles.sideB}" side (e.g. captions like "Plaintiff [name], as Landlord, alleges..." indicate sideA here is the ${catSpec.roles.sideA}). If the user has told you separately which side they represent, that takes precedence over your own read of the caption.` +
      (requestBody.userSide ? ` The user has stated they represent the "${requestBody.userSide === "sideA" ? catSpec.roles.sideA : catSpec.roles.sideB}" side — set filingParty to "${requestBody.userSide}" accordingly.` : "");

    const extractionResults = await Promise.all(fieldChunks.map((chunk, i) => {
      const includeFilingParty = i === 0;
      return anthropic!.messages.create({
        model: EXTRACTION_MODEL,
        max_tokens: 2048,
        system: baseSystemPrompt + (includeFilingParty ? filingPartyPrompt : ""),
        messages: [{ role: "user", content: combinedCaseText }],
        output_config: { format: { type: "json_schema", schema: buildExtractionSchema(chunk, includeFilingParty) } },
      });
    }));
    const extractedFacts: Facts = {};
    let extractionInputTokens = 0, extractionOutputTokens = 0;
    for (const extraction of extractionResults) {
      extractionInputTokens += extraction.usage?.input_tokens ?? 0;
      extractionOutputTokens += extraction.usage?.output_tokens ?? 0;
      const extractionText = extraction.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text;
      if (!extractionText) throw new Error("Extraction pass returned no output");
      Object.assign(extractedFacts, JSON.parse(extractionText));
    }
    const extractionCost = logUsage("extraction", EXTRACTION_MODEL, {
      input_tokens: extractionInputTokens,
      output_tokens: extractionOutputTokens,
    });

    // Merge state-law modifiers for lease-disputes, same as the client does
    if (category === "lease-disputes") {
      const stateVal = str(extractedFacts, "state");
      const mods = stateVal ? data.stateLawModifiers[stateVal] : undefined;
      if (mods) {
        extractedFacts.mitigationDuty = mods.mitigationDuty;
        extractedFacts.holdoverStatutoryPenalty = mods.holdoverStatutoryPenalty;
        extractedFacts.selfHelpAvailable = mods.selfHelpAvailable;
        extractedFacts.wrongfulLockoutRemedyType = mods.wrongfulLockoutRemedyType;
        extractedFacts.wrongfulLockoutRemedyValue = mods.wrongfulLockoutRemedyValue;
        extractedFacts.wrongfulLockoutCitation = mods.wrongfulLockoutCitation;
      }
      // User-supplied lease-mitigation override (Case Value Calculator's
      // cost section, optional, landlord-tenant only) -- a case-specific
      // real number from the user's own broker always outranks a market-
      // average lookup, so this is read directly in evalLeaseDisputes()
      // ahead of leaseMitigationReference. Merged into facts (not read
      // straight off requestBody there) so it flows through the exact
      // same num()/str() helpers every other fact does.
      if (typeof requestBody.mitigationReleaseMonths === "number") extractedFacts.mitigationReleaseMonths = requestBody.mitigationReleaseMonths;
      if (typeof requestBody.mitigationNewMonthlyRent === "number") extractedFacts.mitigationNewMonthlyRent = requestBody.mitigationNewMonthlyRent;
      if (requestBody.mitigationPropertyType) extractedFacts.mitigationPropertyType = requestBody.mitigationPropertyType;
    }

    // Merge the 51-jurisdiction premises-liability state-law table, same as
    // the client's collectFacts() does in js/case-valuation.js.
    if (category === "premises-liability") {
      const stateVal = str(extractedFacts, "state");
      const mods = stateVal ? data.premisesLiabilityStateModifiers?.[stateVal] : undefined;
      if (mods) {
        extractedFacts.premisesFaultRule = mods.faultRule;
        extractedFacts.premisesFaultRuleCitation = mods.faultRuleCitation;
        extractedFacts.premisesPunitiveDamagesStandard = mods.punitiveDamagesStandard;
        extractedFacts.premisesPunitiveDamagesCap = mods.punitiveDamagesCap;
        extractedFacts.premisesOpenAndObviousDoctrine = mods.openAndObviousDoctrine;
        extractedFacts.premisesOpenAndObviousRule = mods.openAndObviousRule;
        extractedFacts.premisesOpenAndObviousCitation = mods.openAndObviousCitation;
        extractedFacts.premisesNegligentSecurityTest = mods.negligentSecurityForeseeabilityTest;
        extractedFacts.premisesNegligentSecurityTestNormalized = mods.negligentSecurityTestNormalized;
        extractedFacts.premisesNegligentSecurityCitation = mods.negligentSecurityCitation;
        extractedFacts.premisesModeOfOperationAdopted = mods.modeOfOperationRuleAdopted;
        extractedFacts.premisesModeOfOperationCitation = mods.modeOfOperationCitation;
        extractedFacts.premisesLiabilityDistinct = mods.premisesLiabilityDistinctFromOrdinaryNegligence;
        extractedFacts.premisesLiabilityDistinctNote = mods.premisesLiabilityDistinctNote;
      }
    }

    // Merge the 51-jurisdiction foreclosure deficiency-judgment state-law
    // table into flattened `foreclosure*` facts, same pattern as the other
    // two categories above -- feeds computeDeficiencyStateAdjustment() in
    // evalLendingForeclosure() instead of that claim ignoring state law.
    if (category === "lending-foreclosure") {
      const stateVal = str(extractedFacts, "state");
      const mods = stateVal ? data.foreclosureStateModifiers?.[stateVal] : undefined;
      if (mods) {
        extractedFacts.foreclosureNonJudicialDominant = mods.nonJudicialDominant;
        extractedFacts.foreclosureDeficiencyBarredIfNonJudicial = mods.deficiencyBarredIfNonJudicial;
        extractedFacts.foreclosureDeficiencyConditionalIfNonJudicial = mods.deficiencyConditionalIfNonJudicial;
        extractedFacts.foreclosureDeficiencyBarredForBorrowerButGuarantorAvailable = mods.deficiencyBarredForBorrowerButGuarantorAvailable;
        extractedFacts.foreclosureFairValueOffsetApplies = mods.fairValueOffsetApplies;
        extractedFacts.foreclosureProcedureTrap = mods.procedureTrap;
        extractedFacts.foreclosureStateCitation = mods.citation;
        extractedFacts.foreclosureStateNote = mods.note;
      }
    }

    // Merge the 51-jurisdiction construction anti-indemnity state-law table
    // into flattened `constructionIndemnity*` facts, same pattern as the
    // other state-law merges above -- feeds
    // computeConstructionIndemnityAdjustment() in evalConstructionDefect()
    // instead of that claim ignoring state law entirely.
    if (category === "construction-defect") {
      const stateVal = str(extractedFacts, "state");
      const mods = stateVal ? data.constructionIndemnityStateModifiers?.[stateVal] : undefined;
      if (mods) {
        extractedFacts.constructionIndemnityForm = mods.indemnityForm;
        extractedFacts.constructionIndemnityCitation = mods.citation;
      }
    }

    // Contributed real-settlement benchmarks for this category/state, if
    // enough reviewer-approved contributions exist to safely surface (see
    // loadSettlementBenchmarks above). Independent of, and a different
    // kind of signal than, both the citation-pool case law below and the
    // deterministic baseline -- these are actual settled dollar amounts,
    // not modeled or reported-opinion figures.
    const settlementBenchmark = await loadSettlementBenchmarks(category, str(extractedFacts, "state"));

    // ---- 4b. Deterministic engine — identical math to the manual tool ----
    const evalResult = evaluate(category, extractedFacts, data);
    // An explicit userSide from the form always wins over the AI's read of
    // the document captions -- defense in depth beyond the prompt instruction above.
    const filingParty = requestBody.userSide === "sideB" || requestBody.userSide === "sideA"
      ? requestBody.userSide
      : (extractedFacts.filingParty === "sideB" ? "sideB" : "sideA");
    const mySide = filingParty === "sideA" ? evalResult.sideATotal : evalResult.sideBTotal;
    const otherSide = filingParty === "sideA" ? evalResult.sideBTotal : evalResult.sideATotal;
    const netPosition: [number, number] = [mySide[0] - otherSide[1], mySide[1] - otherSide[0]];
    const roleLabel = evalResult.roles ? (filingParty === "sideA" ? evalResult.roles.sideA : evalResult.roles.sideB) : filingParty;

    // FORMULA-ONLY BACKTEST (2026-10-20, Jeff: "There has to be a formula").
    // The deterministic engine had never been scored against real outcomes;
    // every backtest scored the AI layer on top of it. A backtest request
    // with baselineOnly stops here, after the small extraction model and the
    // fixed per-category formulas, and skips the analysis model (~$0.005 a
    // case instead of ~$0.25). Never reachable from the live site.
    if (isBacktest && requestBody.baselineOnly === true) {
      return jsonResponse({
        analysis: {
          analysisVersion: "formula",
          category,
          roleLabel,
          damagesRange: evalResult.claims.length ? netPosition : null,
          bestGuessValue: evalResult.claims.length ? (netPosition[0] + netPosition[1]) / 2 : null,
          baseline: { damagesRange: netPosition, claims: evalResult.claims.map((c) => ({ ...c, citations: undefined })) },
          extractedFacts,
          issues: [],
        },
      }, 200);
    }

    const baselineCitedCasesMap = new Map<string, CaseData["citations"][string][number]>();
    for (const c of evalResult.claims) for (const cit of c.citations) baselineCitedCasesMap.set(cit.caseName, cit);

    // ---- 4c. Comprehensive analysis pass (Opus 5, adaptive thinking, xhigh
    // effort, structured JSON) -- this is the real analysis. It reads the
    // FULL document text directly (not just the extracted checkbox-style
    // facts) and reasons like a litigator reviewing the file: identifies
    // whatever claims, defenses, and issues are actually IN THE RECORD --
    // not limited to the fixed set of fields the deterministic engine
    // checks -- and reaches its OWN probability-weighted conclusion on
    // exposure/recovery. The deterministic engine's output is passed in
    // as ONE reference data point (a mechanical baseline), not a cage --
    // the model's own reasoning drives the final assessment, and it is
    // free to diverge from the baseline and say so.
    //
    // Grounding requirement (hallucination guardrail): the model may cite
    // ONLY cases from citationPool below, by exact name -- never invent a
    // case. This is enforced twice: once in the prompt, and again in code
    // afterward (validateCitations), which drops anything that doesn't
    // exactly match a real entry rather than trusting the model's compliance.
    const citationPool = collectCategoryCitationPool(category, data);
    const citationPoolText = citationPool
      .map((c) => `- ${c.caseName}${c.year ? ` (${c.year})` : ""}${c.dollarAmount ? ` — ${fmtMoney(c.dollarAmount)}` : ""}`)
      .join("\n");

    const baselineSummary = evalResult.claims.length
      ? evalResult.claims.map((c) => ({
          label: c.label,
          probabilityPct: `${Math.round(c.probability[0] * 100)}-${Math.round(c.probability[1] * 100)}%`,
          damagesRange: c.damagesRange ? `${fmtMoney(c.damagesRange[0])} - ${fmtMoney(c.damagesRange[1])}` : null,
        }))
      : "none -- the fixed-formula model found no matching claims from the extracted checkbox-style facts. This can mean either (a) the case materials describe real claims the fixed field set doesn't capture -- analyze the document/description itself for those, not just this baseline -- or (b) the case materials simply don't contain enough economic detail (no rent figure, no stated damages, no dollar amount at all) to compute anything, in which case the correct response is a null damagesRange/bestGuessValue, not an invented number standing in for the baseline's absence.";

    // A [low, high] pair as a JSON Schema array (minItems/maxItems: 2) is
    // rejected outright -- Anthropic's structured-output validator only
    // accepts minItems/maxItems of 0 or 1 ("'minItems' values other than 0
    // or 1 are not supported"), confirmed against the actual API error
    // text. Expressed as a {low, high} object instead, which sidesteps
    // array-size constraints entirely using the same object shape
    // (properties/required/additionalProperties:false) already confirmed
    // to work elsewhere in this file. Parsed back into a [low, high] tuple
    // right after the API call returns (see rangeToTuple below), so
    // nothing downstream of that -- including the client -- sees this
    // object shape; it exists only in what gets sent TO Claude.
    const rangeSchema = (description: string) => ({
      type: "object",
      properties: { low: { type: "number" }, high: { type: "number" } },
      required: ["low", "high"],
      additionalProperties: false,
      description,
    });
    const nullableRangeSchema = (description: string) => ({
      anyOf: [
        { type: "object", properties: { low: { type: "number" }, high: { type: "number" } }, required: ["low", "high"], additionalProperties: false },
        { type: "null" },
      ],
      description,
    });

    const analysisSchema = {
      type: "object",
      properties: {
        narrativeSections: {
          type: "array",
          description: "The comprehensive, detailed reasoned analysis of the actual case materials -- the key facts, every claim/defense/issue you identify (not limited to the baseline model's fixed categories), how the cited precedent applies, evidentiary or procedural weaknesses on either side, and how it all nets out for the filing party -- broken into distinct, clearly-titled sections instead of one undifferentiated block of prose. Write like a sharp litigator's case assessment memo -- direct, specific, thorough. Typically 5-9 sections. Order them the way a memo would actually flow: ground the reader in what you have/don't have first, address the baseline if you're departing from it, then work through liability, the main damages battlegrounds, defenses, and any secondary issues (guaranty/collectibility, deposits, procedural traps) roughly in order of how much they actually matter to the outcome.",
          items: {
            type: "object",
            properties: {
              heading: { type: "string", description: "A short, punchy section title (2-6 words, Title Case, not shouted in all-caps) -- e.g. 'The Real Battleground: Mitigation', 'Core Liability', 'Termination vs. Holdover'. Specific to what's actually in THIS section, never a generic label like 'Analysis' or 'Discussion'." },
              body: { type: "string", description: "The actual analysis for this section -- one or more paragraphs. As detailed and specific as the rest of this tool's writing; splitting into sections is about giving the reader visual structure to navigate, not about writing less." },
            },
            required: ["heading", "body"],
            additionalProperties: false,
          },
        },
        likelyOutcome: { type: "string", description: "A short (2-3 sentence) bottom-line summary of the likely outcome and why." },
        damagesRange: nullableRangeSchema("Your own net exposure/recovery range for the filing party, in dollars (low/high) -- the system computes this in code from each issue's strength band and quoted figures and uses that recomputed value instead of whatever you put here, so treat this field as your own check on that arithmetic, not a separate 'holistic' judgment call -- a top-line number that diverges from the sum of your own per-issue math (e.g. because it 'feels like the case should be worth more' given how strong liability looks) is exactly the kind of unsupported number the NO-INVENTED-NUMBERS requirement below exists to prevent, just moved up a level from a single claim to the whole case. Never a single point estimate. MUST be null -- not a placeholder or illustrative range -- if the case materials contain NO actual economic anchor at all (no rent/lease-value figure, no stated damages amount, no dollar figure of any kind tied to the specific dispute). If the case materials show a specific dollar amount actually requested from the court by that side, this range's high end must never exceed that amount -- see the REQUESTED-RELIEF CEILING instruction and the requestedReliefCeiling field below, which the system also enforces in code."),
        bestGuessValue: { anyOf: [{ type: "number" }, { type: "null" }], description: "A single best-guess point estimate of net case value in dollars, positioned inside damagesRange above (the system will clamp it into range regardless, so it is not fatal if this drifts slightly, but reason carefully). This is NOT simply the midpoint of the range -- weight it toward whichever end the actual balance of probabilities and damages evidence favors, the same way you'd give a client one number to plan around after already giving them the honest range. Reason from the same per-issue probability x damages assessment you use in `issues` below -- this should read as a specific point within the distribution those per-issue numbers actually describe, not an independently-chosen number that happens to fall in the range. MUST be null whenever damagesRange above is null -- there is no such thing as a best guess at a number that doesn't exist yet." },
        requestedReliefCeiling: { anyOf: [{ type: "number" }, { type: "null" }], description: "If the case materials show the filing party has actually requested a specific, stated dollar amount from the court in a live motion, demand, or pleading (e.g. a motion for summary judgment's prayer, a demand letter's stated figure) -- as opposed to unliquidated damages 'to be proven at trial' with no number attached -- put that exact total amount here (sum multiple stated components, e.g. damages plus fees, into one ceiling figure if the same motion requests both). The system will not let damagesRange or bestGuessValue exceed this number, regardless of what your own math would otherwise support; note any larger, legally-defensible amount in the narrative prose instead. Null if no such specific request exists in the record." },
        unopposedMotion: {
          type: "object",
          properties: {
            unopposed: { type: "boolean", description: "True when the record states that a summary-judgment motion (or summary disposition) was not opposed or not responded to by the side it was filed against. False otherwise." },
            quote: { type: "string", description: "When unopposed is true: a VERBATIM passage from the case materials stating the motion went unopposed (e.g. 'Defendants did not respond to the motion for summary judgment'). Empty string otherwise. The system checks it word for word." },
          },
          required: ["unopposed", "quote"],
          additionalProperties: false,
          description: "Whether a summary-judgment motion went unopposed. Claims in that motion get liabilityStatus 'unopposed'.",
        },
        requestedReliefInterest: {
          type: "object",
          properties: {
            includesInterest: { type: "boolean", description: "True ONLY when the amount in requestedReliefCeiling itself contains prejudgment interest -- e.g. the motion or affidavit itemizes an interest figure inside the total requested. False when interest is asked for on top of the amount ('$X plus interest', 'together with additional interest', 'damages and prejudgment interest' with no interest figure in the total), when requestedReliefCeiling is null, or when the record does not say." },
            quote: { type: "string", description: "When includesInterest is true: a VERBATIM passage from the case materials showing interest is part of the amount requested (it must name interest). Empty string otherwise. The system checks it word for word." },
          },
          required: ["includesInterest", "quote"],
          additionalProperties: false,
          description: "Whether the amount requested already includes interest, so the separate statutory-interest line is not counted twice.",
        },
        whatIsNeededForEstimate: {
          anyOf: [{ type: "string" }, { type: "null" }],
          description: "REQUIRED (non-null) whenever damagesRange/bestGuessValue above are null; MUST be null when they aren't. A short, specific, plain-English list of exactly what facts are missing to compute a real dollar estimate -- e.g. 'the monthly rent amount and how much time remains on the lease' or 'the property's appraised value and the amount of the lender's claimed deficiency.' Name the actual missing inputs for THIS category and these facts, not a generic 'more information needed.' This is shown to the user as a direct, actionable prompt for what to add next -- write it that way, addressed to the user (\"the monthly rent...\" not \"the model requires...\").",
        },
        filed: {
          type: "object",
          properties: {
            date: { type: "string", description: "YYYY-MM-DD the lawsuit was filed, if the materials state it; empty string otherwise." },
            quote: { type: "string", description: "Verbatim passage from the materials stating the filing date; empty string if none." },
          },
          required: ["date", "quote"],
          additionalProperties: false,
          description: "The filing date, for states whose prejudgment interest runs from filing.",
        },
        issues: {
          type: "array",
          description: "Every distinct claim, defense, or issue you identified in the actual document(s) -- may include ones the fixed baseline model doesn't capture at all (e.g. a specific factual dispute, an evidentiary weakness, a procedural defect, a defense actually raised in an answer). Order by significance.",
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "Short name for this claim/issue." },
              analysis: { type: "string", description: "Your reasoning on this specific issue: the facts supporting it, how cited precedent applies (if any), and its strength." },
              claimType: { type: "string", enum: [...Object.keys(catSpec.claimTypes || {}), "other"], description: "The category's standard claim type this issue is, or 'other' only when none fits. Two issues about the same claim type for the same claimant should be one issue." },
              strength: { type: "string", enum: ["conceded", "strong", "favorable", "even", "unfavorable", "weak"], description: "How likely this issue's claimant is to win it, as one band: 'conceded' (admitted, stipulated, defaulted or established by an order), 'strong' (well-settled law on facts the record shows), 'favorable' (more likely than not, with a real dispute), 'even' (a genuine toss-up), 'unfavorable' (less likely than not), 'weak' (a long shot). The system converts the band to a probability; do not give a percentage." },
              amount: {
                anyOf: [
                  {
                    type: "object",
                    properties: {
                      basis: { type: "string", enum: ["itemized", "competing"], description: "'itemized': the issue's value is the sum of the listed figures (rent owed, fees, repair invoices, a loan balance). 'competing': the listed figures are alternative values of the same thing and the result will be one of them or between them (two appraisals, each side's number)." },
                      items: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            label: { type: "string", description: "What this figure is, e.g. 'unpaid rent Aug 2023 - Dec 2024' or 'owner's appraisal'." },
                            amount: { anyOf: [{ type: "number" }, { type: "null" }], description: "The dollar figure exactly as the record states it (positive). Null only when the figure is a rate times a number of periods, given below." },
                            rate: { anyOf: [{ type: "number" }, { type: "null" }], description: "A per-period dollar rate the record states (e.g. monthly rent), when the amount is rate x periods. Null otherwise." },
                            periods: { anyOf: [{ type: "number" }, { type: "null" }], description: "The number of periods the rate applies to, from the record's dates or terms. Null when amount is given." },
                            quote: { type: "string", description: "A VERBATIM passage copied from the case materials that states this figure (the amount, or the rate). The system checks the quote against the materials and drops any figure whose quote is not found word for word or does not contain the number." },
                            disputed: { type: "boolean", description: "True when the other side actually contests this figure (not liability, the amount). Undisputed figures form the low end of the issue's range; all figures form the high end." },
                          },
                          required: ["label", "amount", "rate", "periods", "quote", "disputed"],
                          additionalProperties: false,
                        },
                      },
                    },
                    required: ["basis", "items"],
                    additionalProperties: false,
                  },
                  { type: "null" },
                ],
                description: "The dollar figures in the record for this issue, each with a verbatim quote. Null when the record states no figure for this issue. Never estimate, round or invent a figure; the system computes the range from these.",
              },
              citedCaseNames: { type: "array", items: { type: "string" }, description: "Exact case name(s) from the reference list below that support this issue -- ONLY names copied exactly from that list, or an empty array if none apply." },
              claimant: { type: "string", enum: ["represented", "opposing"], description: "Whose money this issue is about. 'represented': a claim, counterclaim or affirmative recovery of the side being valued (the filing party), or a defense that protects that side's recovery. 'opposing': a claim, counterclaim or fee/interest exposure that the OTHER side would recover from the represented side. Every issue with a damagesRange must say which." },
              liabilityStatus: { type: "string", enum: ["contested", "conceded", "defaulted", "unopposed", "unknown"], description: "'unopposed' when this claim is part of a summary-judgment motion the other side did not oppose or respond to (see unopposedMotion; the system carries it at 100%). 'conceded' when the record shows liability admitted, stipulated, undisputed or established by an order; 'defaulted' when the other side has not answered or responded; 'contested' when it is actually disputed on the record; 'unknown' when the materials do not say." },
              pursued: { type: "boolean", description: "False when the record shows this claim or count is not being pursued now: abandoned, withdrawn, dismissed, waived, or outside the motion, demand or pleading actually pending (e.g. future rent the claimant has not asked the court for). True otherwise. An issue that is not pursued carries no value in the range; list it only if it matters to the analysis." },
              kind: { type: "string", enum: ["claim", "defense"], description: "'claim': an affirmative claim, counterclaim or setoff that seeks money or property for its claimant. 'defense': a defense, argument or procedural issue that only reduces or defeats the other side's recovery and seeks no money of its own." },
              // Statutory interest dates (2026-12-02). Empty strings, not
              // nulls: the API caps a schema's nullable fields at 16.
              accrual: {
                type: "object",
                properties: {
                  claimType: { type: "string", enum: [...ACCRUAL_CLAIM_TYPES], description: "'liquidated-contract': a sum fixed by a contract or instrument or computable from it (unpaid rent, a loan or note balance, a guaranty, an unpaid invoice or contract price, a deposit to return, a stated fee, liquidated damages). 'unliquidated-contract': contract damages that depend on judgment (lost profits, diminution in value, cost of repair, reletting-based future rent). 'tort', 'condemnation' (just compensation, severance), or 'other'. A claim against the United States or a federal agency is always 'other': federal interest rules apply there, not the state's." },
                  fromDate: { type: "string", description: "YYYY-MM-DD the money became owed or the claim accrued (the missed payment's due date, maturity or acceleration, default, breach, the invoice due date, the loss, the taking); for installments, the FIRST installment. Empty string if the materials do not state it." },
                  dateQuote: { type: "string", description: "Verbatim passage from the case materials naming fromDate's month and year. Empty string if fromDate is empty." },
                  throughDate: { type: "string", description: "Installment claims only: YYYY-MM-DD of the LAST installment. Empty string otherwise." },
                  throughQuote: { type: "string", description: "Verbatim passage naming throughDate's month and year. Empty string if throughDate is empty." },
                  includesInterest: { type: "boolean", description: "True if this issue's figures already include accrued interest, or another issue prices that interest." },
                },
                required: ["claimType", "fromDate", "dateQuote", "throughDate", "throughQuote", "includesInterest"],
                additionalProperties: false,
                description: "When the money in this issue became owed, for statutory prejudgment interest. See STATUTORY INTEREST DATES.",
              },
            },
            // Structured-output schemas require every property in
            // `required` (nullable types carry the real "optional"
            // semantics) plus additionalProperties:false on every object,
            // same as the top-level schema below -- both were missing
            // here, which the API rejects.
            required: ["label", "analysis", "claimType", "strength", "amount", "citedCaseNames", "claimant", "liabilityStatus", "kind", "pursued", "accrual"],
            additionalProperties: false,
          },
        },
      },
      required: ["narrativeSections", "likelyOutcome", "damagesRange", "bestGuessValue", "whatIsNeededForEstimate", "filed", "issues", "requestedReliefCeiling", "requestedReliefInterest", "unopposedMotion"],
      additionalProperties: false,
    };
    // v6: each figure gets a role and each issue may carry interest terms.
    // The schema is built per request, so live requests never see these.
    if (useV6) {
      // deno-lint-ignore no-explicit-any
      const issueSchema = (analysisSchema as any).properties.issues.items;
      const figItem = issueSchema.properties.amount.anyOf[0].properties.items.items;
      figItem.properties.role = { type: "string", enum: FIGURE_ROLES, description: "'amount', 'credit', 'cap', 'before_value' or 'after_value' -- see FIGURE ROLES." };
      figItem.required.push("role");
      issueSchema.properties.interest = {
        anyOf: [{
          type: "object",
          properties: {
            ratePercent: { type: "number", description: "Annual rate in percent as the record states it, e.g. 9 for 9%." },
            fromDate: { type: "string", description: "Date interest runs from, YYYY-MM-DD." },
            rateQuote: { type: "string", description: "Verbatim passage from the materials stating the rate." },
            dateQuote: { type: "string", description: "Verbatim passage from the materials stating the start date." },
          },
          required: ["ratePercent", "fromDate", "rateQuote", "dateQuote"],
          additionalProperties: false,
        }, { type: "null" }],
        description: "Interest terms the record states for this issue, or null. See INTEREST.",
      };
      issueSchema.required.push("interest");
      // v6.2: rent claims carry the formula's inputs; code counts the months.
      const q = (d: string) => ({ type: "string", description: d });
      issueSchema.properties.rentTerms = {
        anyOf: [{
          type: "object",
          properties: {
            monthlyRent: { type: "number", description: "Monthly rent the record states, in dollars." },
            rentQuote: q("Verbatim passage from the materials stating that monthly rent."),
            fromDate: q("First day of the unpaid period, YYYY-MM-DD."),
            fromQuote: q("Verbatim passage stating that date."),
            endEvent: { type: "string", enum: [...RENT_END_EVENTS], description: "What ends the period: possession_retaken, premises_sold, relet, lease_end (future rent to the end of the term), or valuation_date (rent is still accruing)." },
            toDate: { anyOf: [{ type: "string" }, { type: "null" }], description: "Date the period ends, YYYY-MM-DD; null for valuation_date." },
            toQuote: { anyOf: [{ type: "string" }, { type: "null" }], description: "Verbatim passage stating the end date; null for valuation_date." },
            reletMonthlyRent: { anyOf: [{ type: "number" }, { type: "null" }], description: "Monthly rent from reletting the premises, if the record states it." },
            reletQuote: { anyOf: [{ type: "string" }, { type: "null" }], description: "Verbatim passage stating the reletting rent." },
            reletFromDate: { anyOf: [{ type: "string" }, { type: "null" }], description: "Date the reletting rent starts, YYYY-MM-DD." },
            reletFromQuote: { anyOf: [{ type: "string" }, { type: "null" }], description: "Verbatim passage stating that date." },
          },
          required: ["monthlyRent", "rentQuote", "fromDate", "fromQuote", "endEvent", "toDate", "toQuote", "reletMonthlyRent", "reletQuote", "reletFromDate", "reletFromQuote"],
          additionalProperties: false,
        }, { type: "null" }],
        description: "For a claim for rent (unpaid rent, holdover rent, accelerated or future rent): the formula inputs. Null for every other issue. See RENT FORMULA.",
      };
      issueSchema.required.push("rentTerms");
    }

    // (2026-09-24: superseded on the Pro plan -- see the Deno.serve
    // wrapper at the end of this file, which heartbeats past the idle
    // timeout within Pro's 400s wall clock. Kept for history.)
    // Confirmed directly against Supabase's own docs: sending partial
    // response bytes does NOT reset or extend their hard wall-clock
    // execution ceiling (150s free tier / 400s Pro) -- that ceiling is
    // enforced independently of network activity, so a heartbeat-
    // streaming attempt to work around it (tried, reverted) could never
    // have worked. The only real lever is keeping this call's actual
    // running time well under that ceiling. Streamed to Anthropic
    // (client.messages.stream + finalMessage()) purely to avoid an SDK-
    // level timeout on the long-running call itself -- unrelated to, and
    // not a fix for, the Supabase-side ceiling.
    // The exact instructions sent, kept so the saved run records a
    // fingerprint of them (run-store.ts).
    let analysisSystemText = "";
    const analysisStream = anthropic.messages.stream({
      model: NARRATIVE_MODEL,
      // Cut from 32000 -> 16000: still generous headroom over the
      // 8192 that caused an earlier "no output" failure (thinking
      // starving the final answer), but a smaller ceiling bounds worst-
      // case generation time further.
      // 2026-09-24: raised 16000 -> 32000. On the Pro plan (400s wall
      // clock, heartbeat past the idle timeout) the old cap was the binding
      // limit: large two-sided records ran out mid-JSON ("Unterminated
      // string in JSON").
      max_tokens: 32000,
      thinking: { type: "adaptive" },
      // Cut from "xhigh" -> "high" -> now "medium": xhigh and high were
      // each tried and the request still failed to complete before
      // Supabase's hard wall-clock ceiling. "medium" trades some depth
      // of reasoning for a real, meaningful reduction in thinking time --
      // the actual lever that matters here, since streaming/heartbeats do
      // not extend that ceiling at all.
      output_config: { effort: "medium", format: { type: "json_schema", schema: analysisSchema } },
      // Cost (2026-09-25, Jeff: "we need to be more efficient with the use
      // of the api credits"): the instructions and the category's case-law
      // list are identical from call to call, so both are cached blocks,
      // billed at a fraction of the input rate when reused within the
      // cache window. Only the case materials are new input each time.
      system: [{ type: "text", cache_control: { type: "ephemeral" }, text: (analysisSystemText =
        "You are an experienced commercial real estate litigator producing a probability-weighted case assessment -- not a legal opinion, not an adjudication, and not legal advice. " +
        `Read the case materials provided -- the user's own description of their case and/or uploaded/pasted document(s) -- and do a comprehensive analysis for the "${catSpec.label}" category: identify every claim, defense, and issue actually present in the record -- not just what a fixed checklist would catch. Weigh evidentiary strength, procedural posture, and any defenses or counterclaims raised. If the only material provided is the user's own description with no supporting document, analyze it exactly as rigorously, and say so candidly where the lack of a document leaves a fact unverified. ` +
        "GROUNDING REQUIREMENT: you may cite ONLY cases from the reference list below, copied EXACTLY by name -- never invent, alter, or guess at a case name, citation, or outcome. If no listed case supports a point, make the point without a citation rather than fabricating one. " +
        "A fixed-formula baseline model's mechanical output is provided as ONE reference data point -- it is not the answer key. Use your own judgment from the actual case materials; you may agree with, refine, or depart from the baseline, and should say which and why. Departing from the baseline means correcting its LEGAL classification (which claims actually apply, how they're framed) with your own reading of the record -- it is never license to invent a dollar figure the record doesn't support just because the baseline came back empty. " +
        "NO-INVENTED-NUMBERS REQUIREMENT, as important as the case-name grounding requirement above: a dollar estimate is only as honest as the facts underneath it. If the case materials -- the user's description and/or any document(s) -- contain NO actual economic anchor for the specific dispute (no rent or lease-value figure, no stated damages amount, no dollar figure tied to what actually happened here), you MUST set damagesRange and bestGuessValue to null rather than filling in a plausible-sounding 'typical case' number -- a range like '$15,000-$90,000' for a rent dispute where no rent amount was ever given is fabrication dressed up as analysis, not a real estimate, and directly contradicts this tool's core promise that every number is grounded in the actual facts provided. This applies even when the legal analysis itself is strong and the liability picture is clear -- confidence about who wins does not create a number for how much when none exists. When you do this, you MUST also populate whatIsNeededForEstimate with the SPECIFIC facts that would let you compute a real range (e.g. 'the monthly rent amount and how much time remains on the lease' -- not a vague 'more information needed') -- this is shown to the user as a direct prompt for what to add, so name the actual missing inputs. Still give full legal analysis (claims, defenses, likely outcome, citations) despite the missing number -- a legal assessment without a price tag is far more useful than a price tag invented from nothing. Only assign a real damagesRange/bestGuessValue (and leave whatIsNeededForEstimate null) when at least one concrete dollar figure or a computable proxy for one (e.g. a stated monthly rent AND a stated remaining term, from which a rent stream can actually be computed) appears in the case materials. " +
        "REQUESTED-RELIEF CEILING: if the case materials include or describe a specific motion, pleading, or demand that states a specific dollar amount actually being requested/prayed for from the court (e.g. a motion for summary judgment asking for a stated total, a demand letter with a stated figure, a petition with a specific prayer rather than an open-ended 'to be proven at trial'), populate requestedReliefCeiling with that exact total and your damagesRange/bestGuessValue for the side making that request must NEVER exceed it, even if your own analysis of the underlying facts would support a larger recovery -- the system also enforces this in code as a backstop, so treat it as a real constraint, not a soft suggestion. Reasoning that a bigger number is legally defensible belongs in the analysis prose as an explicit note (e.g. 'the record separately supports an additional $X not included in this motion's request') -- it must never be folded into the numeric damagesRange/bestGuessValue themselves. This mirrors real practice: a party's own choice about what to formally put in front of a court is real information about the state of that specific proceeding, not a ceiling this tool gets to second-guess upward. This ceiling applies only to the side that made the request and only up to what THAT request actually seeks -- it doesn't cap the other side's claims, and it doesn't apply when the operative pleading seeks unliquidated damages 'to be proven at trial' with no specific number attached (there, requestedReliefCeiling is null and your own analysis sets the range as usual). " +
        "Every dollar range must be a range, never a single number -- EXCEPT bestGuessValue, which (when a real number is warranted at all, per the requirement above) is deliberately the one point estimate in this whole analysis: after laying out the honest range, commit to the single number inside it you'd actually tell the client to plan around, reasoned from the same probability-weighting you used for the range and issues, not just its arithmetic midpoint. Write like a sharp litigator's internal case assessment memo for a client deciding whether to settle or fight -- direct and specific, not hedged into vagueness. " +
        "HOW THE NUMBERS ARE MADE (version 4 -- read carefully): you do NOT write probabilities or dollar ranges for issues. The system computes them in code so that the same record always produces the same numbers. For each issue you make two kinds of input only. (1) strength: one band for how likely the issue's claimant is to win it -- 'conceded' (liability admitted, stipulated, defaulted, unanswered or established by an order), 'strong' (well-settled law on facts the record shows), 'favorable' (more likely than not, with a real dispute), 'even' (a genuine toss-up), 'unfavorable', or 'weak'. Pick the band the record supports; when a key fact is simply unknown, that is 'even', not 'strong'. (2) amount: the dollar figures the record states for this issue, each with a VERBATIM quote copied from the case materials that contains the number -- the rent the lease states, the balance the note states, the invoices, each side's appraisal, the demand in the prayer. Use a rate and a number of periods when the value is rent or interest over time. Mark a figure disputed only when the other side contests that amount. Choose basis 'itemized' when the figures add up to the issue's value and 'competing' when they are alternative values of the same thing. The code checks every quote against the materials and drops any figure it cannot find word for word, so copy exactly; do not round, restate or compute a figure yourself. If the record states no figure for an issue, set amount to null. " +
        "STATUTORY INTEREST DATES: for every issue, fill accrual: the kind of claim, and the date the money became owed as the materials state it (for installments such as monthly rent, the first and last installment dates), each with a verbatim quote naming the month and year, and whether the figures already include interest. Also fill filed with the date the lawsuit was filed, if stated. Leave a date empty when the materials do not state it; never infer one from the filing or trial date. A claim against the United States or a federal agency is claimType 'other'. Do not give a rate or compute interest: the system takes the rate from the state's statute and shows statutory interest as a separate line, not part of the value. " +
        "CLAIM TYPES: map every issue to the category's standard claimType, and use 'other' only when none fits. Two issues about the same claim type for the same claimant are one issue. Defenses are their own issues with kind 'defense' and usually no amount. " +
        "MITIGATION AND OFFSETS: apply a mitigation, reletting or offset discount to a landlord's or lender's recovery ONLY where the case materials contain actual evidence of it -- a reletting at a stated rent, a rejected replacement tenant, a sale, a payment, a stated credit. In most jurisdictions the breaching party bears the burden of proving failure to mitigate; where the materials show no such evidence, say so in the issue's analysis and carry the claim at its supported amount rather than assuming a haircut. " +
        "THE REPRESENTED PARTY'S OWN CLAIMS: when the side being valued is a defendant -- a tenant, borrower, guarantor or contractor -- the matter is not only defense. List every affirmative claim, counterclaim and setoff the represented side asserts (constructive eviction, deposit return, unjust enrichment, lien foreclosure, contract damages, moving costs, lost profits) as its own issue with claimant 'represented', its own probability and its own damagesRange, and state in likelyOutcome which side's NET position the numbers describe. A defendant who wins its counterclaim has a positive value; do not report zero because the other side's claim fails. " +
        "PRICE THE REPRESENTED PARTY'S OWN CLAIMS: if you list figures for any of the other side's claims, you must also list the figures for every affirmative claim of the represented side from the same record -- the rent the lease states, the balance the note states, the contract price, the invoices. A net figure that prices only the other side's claims reads as a loss when the client may be owed money. Leave the represented claim's amount null only when the record contains no figure for it at all; the system will then decline to give a net figure rather than show a one-sided one. Mark each issue's kind: 'claim' if it seeks money or property, 'defense' if it only reduces the other side's recovery. " +
        "CLAIMANT: every issue that is the OTHER side's claim, counterclaim, fee or interest exposure against the represented side is claimant 'opposing'; list its figures as positive numbers and the system treats them as what the represented side may have to pay. Mark the claimant correctly: it decides which way the money goes. " +
        (useV6 ? V45_RULES_FOR_V6 : useV45 ? V45_RULES : "") +
        (useV6 ? v6Rules(asOf) + V61_RULES : "") +
        "REMINDER ON CITATIONS -- every one of the requirements above is about the analysis TEXT, not the structured citedCaseNames field on each issue, and satisfying them is not a substitute for filling that field in. If you name a case from the reference list in an issue's prose (per the GROUNDING REQUIREMENT), that same case name must also appear in that issue's citedCaseNames array -- do not let a case exist only in the prose. Before finalizing each issue, check it against the reference list a second time and list every supporting case by exact name." +
        (settlementBenchmark
          ? ` CONTRIBUTED SETTLEMENT DATA: below the case materials you'll also find real, reviewer-verified settlement amounts from ${settlementBenchmark.count} other matters in this same category and state -- actual money that actually changed hands, not a modeled or reported-opinion figure. Treat this as a distinct, valuable calibration anchor alongside the case-law citations, not a replacement for them: case law tells you how a court reasons about liability, this tells you what similar disputes actually settled for once collectibility, litigation cost, and every other real-world discount got baked in. Weigh your damagesRange and bestGuessValue against it -- if your own estimate lands far outside this real range, say so explicitly in the analysis and explain what makes this case different (different property scale, different facts, more/less exposure), rather than silently ignoring a real, on-point data point. Never cite it in citedCaseNames (that field is reserved for actual case law from the reference list) -- reference it in the analysis prose instead, e.g. 'contributed settlement data for comparable disputes in this state.'`
          : "")),
      }],
      messages: [{
        role: "user",
        content: [{
          type: "text",
          cache_control: { type: "ephemeral" },
          text: `Real cited precedent you may draw on (cite ONLY from this list, by exact name):\n${citationPoolText}\n`,
        }, {
          type: "text",
          text:
          `Category: ${catSpec.label}\n` +
          `Filing party's role: ${roleLabel}\n` +
          `Expect trial: ${requestBody.expectToTrial ? "yes" : "no (settlement/motion practice expected)"}\n` +
          (requestBody.settlementOnTable ? `Settlement currently on the table: ${fmtMoney(requestBody.settlementOnTable)}\n` : "") +
          `\nFixed-formula baseline model output (reference only, not authoritative):\n${JSON.stringify(baselineSummary, null, 2)}\n` +
          (settlementBenchmark
            ? `\nContributed real-settlement data (${settlementBenchmark.count} reviewer-approved matters, same category + state): median settled ${fmtMoney(settlementBenchmark.median)}, range ${fmtMoney(settlementBenchmark.min)}-${fmtMoney(settlementBenchmark.max)}.` +
              (settlementBenchmark.drivers.length ? ` Notable drivers from these matters: ${settlementBenchmark.drivers.join("; ")}.\n` : "\n")
            : "") +
          `\n=== The case materials to analyze (the user's own description and/or uploaded document(s)) ===\n${combinedCaseText}`,
        }],
      }],
    });
    const analysis = await analysisStream.finalMessage();
    const analysisCost = logUsage("analysis", NARRATIVE_MODEL, analysis.usage);
    const analysisText = analysis.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text;
    if (!analysisText) {
      // TEMPORARY (same debug-scaffolding pattern as the outer catch
      // block): include stop_reason and the actual content block types
      // returned, so if raising max_tokens above doesn't fully fix this,
      // the next report says exactly why instead of needing another
      // guess-and-redeploy round.
      throw new Error(
        `Analysis pass returned no output (stop_reason: ${analysis.stop_reason}, content block types: [${analysis.content.map((b) => b.type).join(", ")}])`
      );
    }
    if (analysis.stop_reason === "max_tokens") {
      throw new Error(`Analysis ran out of output tokens before finishing (${analysis.usage?.output_tokens ?? "?"} used)`);
    }
    const analysisParsed = JSON.parse(analysisText);

    // Validate every cited case name against the real pool -- drop anything
    // that isn't an exact match rather than trusting the prompt instruction.
    const poolByName = new Map(citationPool.map((c) => [c.caseName, c]));
    const resolveCitations = (names: unknown): CaseData["citations"][string] => {
      if (!Array.isArray(names)) return [];
      const out: CaseData["citations"][string] = [];
      for (const n of names) {
        const match = typeof n === "string" ? poolByName.get(n) : undefined;
        if (match) out.push(match);
      }
      return out;
    };

    // Claude returns {low, high} objects (see rangeSchema/nullableRangeSchema
    // above) -- convert back to the [low, high] tuple shape every other
    // part of this app (and the client) already expects, right here at the
    // boundary, so nothing downstream needs to know the wire format to
    // Claude ever differed from the wire format to the browser.
    const rangeToTuple = (r: unknown): [number, number] | null => {
      if (!r || typeof r !== "object") return null;
      const { low, high } = r as { low?: unknown; high?: unknown };
      if (typeof low !== "number" || typeof high !== "number") return null;
      return [low, high];
    };

    // v4 (2026-09-25): per-issue numbers are computed here from discrete,
    // checkable model inputs, so the same record produces the same numbers.
    // Probability comes from a fixed band; damages come only from figures
    // the model quotes verbatim from the materials, each checked against
    // the text before it counts. See STRENGTH_BANDS and verifyFigure().
    const caseTextKey = alnumKey(combinedCaseText);
    // v4.4.2: an unopposed summary-judgment motion, verified by quote.
    const unopposedMotion = verifyUnopposedMotion(analysisParsed.unopposedMotion as Record<string, unknown> | null, caseTextKey);
    const issuesRaw = Array.isArray(analysisParsed.issues) ? analysisParsed.issues.map((iss: Record<string, unknown>) => {
      const claimant: "represented" | "opposing" = iss.claimant === "opposing" ? "opposing" : "represented";
      // v4.4.1: a claim the model itself marks as not pursued (abandoned,
      // withdrawn, outside the pending motion) carries no value. Its figures
      // are kept aside for the record but take no part in the range or the
      // de-duplication (GSL: "Future Rent Beyond the Pending Motion
      // (Unpursued)" had been priced up to $333,310).
      const pursued = iss.pursued !== false;
      // An "unopposed" claim without a verified unopposed motion is treated
      // as defaulted (the 95% floor), as before this change.
      const statusRaw = typeof iss.liabilityStatus === "string" ? iss.liabilityStatus : "unknown";
      const liabilityStatus = statusRaw === "unopposed" && !unopposedMotion ? "defaulted" : statusRaw;
      // LIABILITY FLOOR, enforced in code: a conceded or defaulted issue is
      // carried in the 'conceded' band whatever band the model chose.
      const band = (liabilityStatus === "conceded" || liabilityStatus === "defaulted" || liabilityStatus === "unopposed")
        ? "conceded"
        : (typeof iss.strength === "string" && iss.strength in STRENGTH_BANDS ? iss.strength : "even");
      const [pBandLo, pBandHi] = STRENGTH_BANDS[band as keyof typeof STRENGTH_BANDS];
      // UNOPPOSED MOTION (v4.4.2, Jeff): a claim in a summary-judgment motion
      // the other side did not oppose is carried at 100%.
      const probabilityRange: [number, number] = liabilityStatus === "unopposed" ? [1, 1] : [pBandLo, pBandHi];
      const amt = iss.amount && typeof iss.amount === "object" ? iss.amount as { basis?: unknown; items?: unknown } : null;
      const rawItems = amt && Array.isArray(amt.items) ? amt.items as Record<string, unknown>[] : [];
      const figures = rawItems.map((it) => {
        const f = verifyFigure(it, caseTextKey);
        // v6: keep the figure's role; anything unrecognized is an amount.
        return f && useV6 ? { ...f, role: (FIGURE_ROLES.includes(it.role as FigureRole) ? it.role : "amount") as FigureRole } : f;
      }).filter((f): f is VerifiedFigure => f !== null);
      const droppedFigures = rawItems.length - figures.length;
      let damagesRange: [number, number] | null = null;
      if (figures.length) {
        if (amt?.basis === "competing") {
          const vals = figures.map((f) => f.value);
          damagesRange = [Math.min(...vals), Math.max(...vals)];
        } else {
          // v4.2 (2026-09-25): back to v4's low end. v4.1 made an itemized
          // claim's range the full sum, to stop the "disputed" flag moving
          // the low end between runs; a free replay of the saved v4 runs
          // showed that cost two correct ranges, while the flag's swings had
          // never changed a hit-or-miss verdict or the best guess.
          const all = figures.reduce((a, f) => a + f.value, 0);
          const undisputed = figures.filter((f) => !f.disputed).reduce((a, f) => a + f.value, 0);
          damagesRange = [undisputed, all];
        }
        // An opposing issue is exposure: what the represented side may pay.
        if (claimant === "opposing") damagesRange = [-damagesRange[1], -damagesRange[0]];
      }
      // The supported ceiling is the issue won outright: every verified
      // figure (or the higher competing figure).
      if (!pursued) damagesRange = null;
      const supportedCeiling = damagesRange ? (claimant === "opposing" ? damagesRange[0] : damagesRange[1]) : null;
      // v6.2 RENT FORMULA: verified rent terms replace the issue's own rent
      // amounts with rent x months counted in code (v6IssueRange recomputes
      // the range from these figures).
      const rentTerms = useV6 && pursued ? verifyRentTerms(iss.rentTerms as Record<string, unknown> | null, caseTextKey, asOf) : null;
      const rentFigure: RoleFigure | null = rentTerms ? (() => {
        const r = rentDue(rentTerms);
        return { label: "Rent (formula)", value: r.value, disputed: false, quote: String((iss.rentTerms as Record<string, unknown>).rentQuote), computed: r.computed, role: "amount" as const };
      })() : null;
      return {
        label: typeof iss.label === "string" ? iss.label : "Issue",
        analysis: typeof iss.analysis === "string" ? iss.analysis : "",
        claimType: typeof iss.claimType === "string" ? iss.claimType : "other",
        claimant,
        kind: iss.kind === "defense" ? "defense" : "claim",
        liabilityStatus,
        strength: band,
        probabilityRange,
        damagesRange,
        supportedCeiling,
        // Saved with each result so formula changes can be replayed from
        // stored runs without new API calls (Jeff, 2026-09-25, on cost).
        basis: rentFigure ? "itemized" : amt?.basis === "competing" ? "competing" : (figures.length ? "itemized" : null),
        figures: !pursued ? [] : rentFigure ? [...figures.filter((f) => (f as RoleFigure).role !== "amount"), rentFigure] : figures,
        pursued,
        ...(pursued ? {} : { unpursuedFigures: figures }),
        droppedFigures,
        ...(useV6 ? { interest: verifyInterest(iss.interest as Record<string, unknown> | null, caseTextKey), rentTerms } : {}),
        accrual: verifyAccrual(iss.accrual as Record<string, unknown> | null, caseTextKey),
        citations: resolveCitations(iss.citedCaseNames),
      };
    }) : [];
    // v4.3: count each dollar once across the represented side's claims
    // (a total listed beside its parts, one figure under several theories),
    // then compute each claim's range from the figures that remain.
    // issuesRaw is built from the model's untyped JSON, so name its shape.
    // deno-lint-ignore no-explicit-any
    // v6: only 'amount' figures are deduplicated; credits, caps and
    // before/after values are carried through untouched.
    // deno-lint-ignore no-explicit-any
    const dedupeV6 = (list: any[]) => dropLargeTotals<any>(dedupeRepresentedFigures<any>(list.map((i) => ({
      ...i, figures: i.figures.filter((f: RoleFigure) => f.role === "amount"), _other: i.figures.filter((f: RoleFigure) => f.role !== "amount"),
    }))).map(({ _other, ...i }) => ({ ...i, figures: [...i.figures, ..._other] })));
    // deno-lint-ignore no-explicit-any
    const issues = (useV6 ? dedupeV6(issuesRaw) : dedupeRepresentedFigures<any>(issuesRaw)).map((iss) => {
      const damagesRange = useV6
        ? v6IssueRange(iss.figures as RoleFigure[], iss.basis ?? "itemized", iss.claimant, iss.interest ?? null, asOf)
        : issueRange(iss.figures, iss.basis ?? "itemized", iss.claimant);
      const supportedCeiling = damagesRange ? (iss.claimant === "opposing" ? damagesRange[0] : damagesRange[1]) : null;
      return { ...iss, damagesRange, supportedCeiling };
    });

    const allCitedMap = new Map<string, CaseData["citations"][string][number]>();
    for (const iss of issues) for (const cit of iss.citations) allCitedMap.set(cit.caseName, cit);
    for (const cit of baselineCitedCasesMap.values()) allCitedMap.set(cit.caseName, cit);

    // The baseline's own netPosition is [0,0] both when it genuinely
    // computed a zero-value case AND when it simply found no matching
    // claims at all (evalResult.claims.length === 0) -- those are very
    // different situations, and treating the second as "$0" would be
    // exactly the kind of invented-number problem the AI is now
    // instructed above to avoid. Only fall back to the baseline's number
    // when the baseline actually computed something from real claims;
    // otherwise there is no number, full stop.
    const baselineHasComputableValue = evalResult.claims.length > 0;

    // The top-line case value MUST equal the sum of each issue's own
    // expected value (probability x damages) -- computed here in code,
    // not trusted from a second, independently-reasoned number the model
    // also returns. Letting those diverge is how a "holistic" case value
    // ends up bigger than what the claim-by-claim math actually supports
    // (caught in production 2026-09-16: a hand-run valuation added an
    // unsupported upward adjustment on top of its own per-claim numbers,
    // exactly the failure mode this guards against). Only issues with
    // BOTH a real damagesRange and a real probabilityRange contribute --
    // an issue with only a probability (no dollar figure attached) adds
    // no dollars, same "don't invent a number" logic as elsewhere here.
    // v2 (2026-09-23): the range runs from the probability-weighted
    // downside to the supported upside. The v1 backtest (25 cases) showed
    // a range whose top was itself an expected value could not contain an
    // award the record fully supported: every hit had a wide range and
    // thirteen of fifteen misses were low. Still per-issue and mechanical:
    //   low  = sum over represented issues of p_low x d_low
    //        + sum over opposing issues of p_high x d_low (d negative: the
    //          most the represented side may pay, at its likeliest)
    //   high = sum over represented issues of supportedCeiling (or d_high);
    //          opposing issues contribute 0 (the upside is that they fail)
    //   expected value (for bestGuessValue) = midpoint of each issue's own
    //          weighted range, summed.
    // v3 (2026-09-24, Jeff-approved after the v2 re-test): the best guess
    // is each issue's midpoint probability times the HIGH end of its own
    // damages range (opposing issues at their midpoint), summed. v2's
    // weighted midpoint ran 18% low against final outcomes on the 19
    // training cases; this formula, chosen on those cases alone, ran 6%
    // low and put 6 of 12 within 25% (v2: 3), and the held-out cases went
    // from 1 of 4 to 3 of 4 within 25%. Still per-issue and mechanical.
    let mechanicalDamagesRange: [number, number] | null = null;
    let mechanicalExpectedValue: number | null = null;
    let mechanicalBestGuess: number | null = null;
    const pricedForInterest: PricedIssue[] = [];
    for (const iss of issues) {
      if (!iss.damagesRange || !iss.probabilityRange) continue;
      const [pLo, pHi] = iss.probabilityRange;
      const [dLo, dHi] = iss.damagesRange;
      const evLow = iss.claimant === "opposing" ? pHi * dLo : pLo * dLo;
      const evHigh = iss.claimant === "opposing" ? pLo * dHi : pHi * dHi;
      // The top is the supported upside: every represented claim at its
      // ceiling and every opposing claim failing, so an opposing issue
      // contributes nothing to the high end (it is fully priced into the
      // low end and the expected value).
      const top = iss.claimant === "opposing" ? 0 : (iss.supportedCeiling ?? dHi);
      mechanicalDamagesRange = mechanicalDamagesRange
        ? [mechanicalDamagesRange[0] + evLow, mechanicalDamagesRange[1] + top]
        : [evLow, top];
      mechanicalExpectedValue = (mechanicalExpectedValue ?? 0) + (evLow + evHigh) / 2;
      const pMid = (pLo + pHi) / 2;
      const bestPart = iss.claimant === "opposing" ? pMid * (dLo + dHi) / 2 : pMid * dHi;
      mechanicalBestGuess = (mechanicalBestGuess ?? 0) + bestPart;
      pricedForInterest.push({ label: iss.label, claimant: iss.claimant, accrual: iss.accrual ?? null, hasContractInterest: !!iss.interest, evLow, best: bestPart, top });
    }

    // v3 ONE-SIDED BACKSTOP: when the other side's claims are priced but
    // none of the represented side's is, and the represented side has an
    // affirmative claim left unpriced, the net can only read as a loss
    // even where the client may be owed money (Cumberland: a landlord owed
    // $444,055 came out at -$52,620). Decline the figure instead and say
    // what is missing. A defense-only case (no represented claim) still
    // gets its negative exposure figure.
    type IssueShape = { label: string; claimant: string; kind: string; pursued?: boolean; damagesRange: [number, number] | null; probabilityRange: [number, number] | null };
    const pricedRepresented = issues.some((i: IssueShape) => i.claimant === "represented" && i.damagesRange);
    const pricedOpposing = issues.some((i: IssueShape) => i.claimant === "opposing" && i.damagesRange);
    const unpricedClaims: IssueShape[] = issues.filter((i: IssueShape) => i.claimant === "represented" && i.kind === "claim" && !i.damagesRange
      && i.pursued !== false && (!i.probabilityRange || i.probabilityRange[1] > 0.1));
    const oneSided = !pricedRepresented && pricedOpposing && unpricedClaims.length > 0;

    // v6 MISSING DECIDING FACTS: some values turn on a fact the record must
    // state; without it the calculator asks for it instead of pricing what
    // it has (the 2026-10-17 backtest coding: Jack and CVS turned on medical
    // and non-economic damages absent from the input; KKS on an after-taking
    // value). Declines are reported as such, never as a valuation.
    const v6Missing: string[] = [];
    if (useV6) {
      // deno-lint-ignore no-explicit-any
      const figs = issues.flatMap((i: any) => (i.figures || []) as RoleFigure[]);
      if (category === "premises-liability" && !figs.some((f) => /medical|hospital|treatment|surgery|wage|earning|income/i.test(f.label))) {
        v6Missing.push("the injured person's medical expenses and lost earnings, past and future, with their amounts");
      }
      // deno-lint-ignore no-explicit-any
      const pricedRep = issues.some((i: any) => i.claimant === "represented" && i.damagesRange);
      if (category === "eminent-domain" && figs.some((f) => f.role === "before_value") && !figs.some((f) => f.role === "after_value") && !pricedRep) {
        v6Missing.push("the property's value after the taking from each side's appraisal (or each side's figure for the damages caused by the taking)");
      }
    }

    const requestedReliefCeiling = typeof analysisParsed.requestedReliefCeiling === "number"
      ? analysisParsed.requestedReliefCeiling
      : null;

    const rawAiDamagesRange: [number, number] | null = (oneSided || v6Missing.length)
      ? null
      : mechanicalDamagesRange ?? rangeToTuple(analysisParsed.damagesRange) ?? (baselineHasComputableValue ? netPosition : null);

    // REQUESTED-RELIEF CEILING, enforced here as a backstop rather than
    // trusting the prompt instruction alone -- never let either end of
    // the range exceed what the filing party actually asked the court
    // to award, regardless of what the per-issue math would otherwise
    // sum to (a stronger-than-necessary case for a $X motion is still
    // only worth $X to this specific proceeding).
    const aiDamagesRange: [number, number] | null =
      rawAiDamagesRange && requestedReliefCeiling != null
        ? [Math.min(rawAiDamagesRange[0], requestedReliefCeiling), Math.min(rawAiDamagesRange[1], requestedReliefCeiling)]
        : rawAiDamagesRange;

    // Clamp rather than trust blindly -- a structured-output number field
    // has no schema-level way to constrain it to fall inside another
    // field's range, so enforce that here instead of shipping a "best
    // guess" that could land outside the range it's supposed to pin down.
    // No range at all means no best guess either -- there's nothing to
    // clamp into and nothing honest to report.
    // v2: the best guess is the mechanical expected value when one exists,
    // not the model's separately chosen point.
    const rawBestGuess = mechanicalBestGuess !== null
      ? mechanicalBestGuess
      : (typeof analysisParsed.bestGuessValue === "number" ? analysisParsed.bestGuessValue : null);
    const bestGuessValue: number | null = aiDamagesRange === null
      ? null
      : rawBestGuess === null
        ? (aiDamagesRange[0] + aiDamagesRange[1]) / 2
        : Math.min(Math.max(rawBestGuess, aiDamagesRange[0]), aiDamagesRange[1]);

    // STATUTORY INTEREST (2026-12-02, Jeff-approved): its own line beside
    // the value, never added into it. Computed on the same per-issue
    // amounts as the range; each end shrinks by the share of its principal
    // the requested-relief ceiling kept. See statutory-interest.ts.
    const interestRule = statutoryRule(stateCode(str(extractedFacts, "state")));
    const statutoryInterestLineRaw = aiDamagesRange && mechanicalDamagesRange && "ratePct" in interestRule
      ? statutoryInterest(pricedForInterest, interestRule, verifyFiled(analysisParsed.filed as Record<string, unknown> | null, caseTextKey), asOf, {
        lo: mechanicalDamagesRange[0] > 0 ? aiDamagesRange[0] / mechanicalDamagesRange[0] : 1,
        hi: mechanicalDamagesRange[1] > 0 ? aiDamagesRange[1] / mechanicalDamagesRange[1] : 1,
        best: rawBestGuess && rawBestGuess > 0 && bestGuessValue !== null ? bestGuessValue / rawBestGuess : 1,
      })
      : null;
    // v4.4.1: when the amount requested already includes interest (verified
    // quote), the value plus the line may not exceed that amount.
    const requestIncludesInterest = requestedReliefCeiling != null
      && verifyRequestIncludesInterest(analysisParsed.requestedReliefInterest as Record<string, unknown> | null, caseTextKey);
    const statutoryInterestLine = statutoryInterestLineRaw && requestIncludesInterest && aiDamagesRange && bestGuessValue !== null
      ? capLineToRequest(statutoryInterestLineRaw, requestedReliefCeiling!, { lo: aiDamagesRange[0], hi: aiDamagesRange[1], best: bestGuessValue })
      : statutoryInterestLineRaw;
    const statutoryInterestNote = statutoryInterestLineRaw && !statutoryInterestLine
      ? "Statutory interest is not added: the amount requested already includes interest, and the value above already reaches that amount."
      : aiDamagesRange && mechanicalDamagesRange && !statutoryInterestLine
      ? ("reason" in interestRule ? `Statutory interest is not estimated: ${interestRule.reason}.` : "Statutory interest is not estimated: no claim in the value has a stated due date on a fixed sum.")
      : null;

    const costData = computeCostData(
      !!requestBody.expectToTrial,
      typeof requestBody.customCostLow === "number" ? requestBody.customCostLow : null,
      typeof requestBody.customCostHigh === "number" ? requestBody.customCostHigh : null,
      aiDamagesRange,
      typeof requestBody.settlementOnTable === "number" ? requestBody.settlementOnTable : null,
      bool(extractedFacts, "hasFeeShiftingClause"),
    );

    const totalEstCost = classifyResult.cost + extractionCost + analysisCost;
    console.log(`[cv-cost] TOTAL est_cost=$${totalEstCost.toFixed(4)} category=${category}`);

    // Only NOW, with a real completed analysis about to go back to the
    // user, does this consume a credit -- see the note at Step 4 above.
    // Deliberately not awaited-and-checked as fatally as the other
    // Supabase calls in this function: the analysis itself already
    // succeeded and cost real Claude API spend, so a logging hiccup here
    // shouldn't throw away a good result the user is about to receive.
    // It does mean a user could in rare cases get one extra free analysis
    // if this specific insert fails -- an acceptable trade given the
    // alternative (silently eating a successful, paid-for result) is worse.
    if (!isBacktest) {
      const { error: logError } = await supabaseAdmin
        .from("case_valuation_analyses")
        .insert({ user_id: userId, category, tool: "case-valuation", credit_source: creditSource });
      if (logError) console.error("Failed to log completed analysis (credit not deducted):", logError);
    }

    const responseBody: Record<string, unknown> = {
      extractedFacts,
      analysis: {
        narrativeSections: Array.isArray(analysisParsed.narrativeSections)
          ? analysisParsed.narrativeSections
              .filter((s: unknown): s is { heading: unknown; body: unknown } => !!s && typeof s === "object")
              .map((s: { heading: unknown; body: unknown }) => ({
                heading: typeof s.heading === "string" ? s.heading : "",
                body: typeof s.body === "string" ? s.body : "",
              }))
              .filter((s: { heading: string; body: string }) => s.heading || s.body)
          : [],
        likelyOutcome: analysisParsed.likelyOutcome,
        damagesRange: aiDamagesRange,
        bestGuessValue,
        whatIsNeededForEstimate: aiDamagesRange === null
          ? v6Missing.length
            ? `This value turns on facts the materials do not state: ${v6Missing.join("; ")}. Add them and run the estimate again.`
            : oneSided
            ? `A dollar figure for your side's own claims: ${unpricedClaims.map((i: IssueShape) => i.label).join("; ")}. The other side's claims could be priced from the record but yours could not, so a net figure would show only what you might pay. Add the amounts you are claiming (rent, balance, contract price, invoices) and run it again.`
            : (typeof analysisParsed.whatIsNeededForEstimate === "string" && analysisParsed.whatIsNeededForEstimate
              ? analysisParsed.whatIsNeededForEstimate
              : "Add specific dollar figures for this dispute -- at minimum, the amounts actually in controversy -- so a damages range can be computed.")
          : null,
        roleLabel,
        category,
        categoryLabel: evalResult.categoryLabel,
        // How well-supported this category's estimate is by real, verified
        // case law, distinct from confidence on any one citation -- lets
        // the frontend flag a thinly-covered category honestly instead of
        // it looking as authoritative as a well-covered one. See
        // citationCoverageTier() and collectCategoryCitationPool() above.
        citationCoverage: { count: citationPool.length, tier: citationCoverageTier(citationPool.length) },
        issues,
        citedCases: [...allCitedMap.values()],
        baseline: {
          damagesRange: netPosition,
          claims: evalResult.claims,
        },
        // Present only when >=3 reviewer-approved contributions exist for
        // this category/state (see loadSettlementBenchmarks) -- the
        // frontend can show this as its own "grounded in N real
        // settlements" indicator, distinct from citedCases above.
        contributedSettlementBenchmark: settlementBenchmark,
        // Which model produced this analysis, so a calibration result is
        // never attributed to the wrong model if NARRATIVE_MODEL changes.
        model: NARRATIVE_MODEL,
        analysisVersion: useV6 ? V6_VARIANT : useV45 ? V45_VARIANT : ANALYSIS_VERSION,
        // v6: outcome scenarios from the same per-issue bands and figures
        // (valuation-v6.ts): chance of coming out ahead, settlement value
        // (expected value), 50% / 80% likely-outcome ranges, the range when
        // the represented side comes out ahead. Seeded from the case text.
        ...(useV6 ? {
          valuationDate: asOf,
          missingFacts: v6Missing,
          scenarios: aiDamagesRange === null ? null : simulateOutcomes(
            // deno-lint-ignore no-explicit-any
            issues.filter((i: any) => i.damagesRange && i.probabilityRange)
              // deno-lint-ignore no-explicit-any
              .map((i: any) => ({ claimant: i.claimant, p: i.probabilityRange, range: i.damagesRange, spread: v6Spread(i.figures, i.basis ?? "itemized") })),
            seedFrom(caseTextKey),
          ),
        } : {}),
        // v5: the state's interest, fee and deficiency rules, with statute
        // citations, shown beside the valuation (not folded into it).
        jurisdictionRules: jurisdictionRules(str(extractedFacts, "state"), category),
        statutoryInterest: statutoryInterestLine,
        // v4.4.1: saved with backtest results so the interest cap can be replayed.
        requestedReliefCeiling,
        requestIncludesInterest,
        unopposedMotion,
        statutoryInterestNote,
        // Backtest callers get the run's estimated API cost so spending is
        // measured per run (Jeff, 2026-09-25, on API cost).
        ...(isBacktest ? { cost: { totalUsd: Number(totalEstCost.toFixed(4)), analysisUsd: Number(analysisCost.toFixed(4)), analysisUsage: analysis.usage } } : {}),
      },
      costData,
    };

    // Save the run (2026-12-22, Jeff approved): model, calculator version,
    // a fingerprint of the instructions, and the inputs and output, the
    // last two encrypted before they are written (run-store.ts). The user
    // can delete it from the account page. Backtest calls are not saved
    // here: their inputs are published opinions and their results are
    // written to the repo by the runner. A save that fails never costs the
    // user a finished result; the response says whether it was saved.
    const savedRunId = isBacktest ? null : await saveRun(supabaseAdmin, {
      userId,
      category,
      state: str(extractedFacts, "state") ?? null,
      model: NARRATIVE_MODEL,
      extractionModel: EXTRACTION_MODEL,
      analysisVersion: ANALYSIS_VERSION,
      systemPrompt: analysisSystemText,
      inputs: {
        description,
        documentText,
        userSide: requestBody.userSide ?? null,
        expectToTrial: requestBody.expectToTrial === true,
        settlementOnTable: requestBody.settlementOnTable ?? null,
        customCostLow: requestBody.customCostLow ?? null,
        customCostHigh: requestBody.customCostHigh ?? null,
        mitigationReleaseMonths: requestBody.mitigationReleaseMonths ?? null,
        mitigationNewMonthlyRent: requestBody.mitigationNewMonthlyRent ?? null,
        mitigationPropertyType: requestBody.mitigationPropertyType ?? null,
        valuationDate: asOf,
      },
      output: responseBody,
      descriptionChars: description.length,
      docChars: documentText.length,
      durationMs: Date.now() - startedAt,
    });

    return jsonResponse({ ...responseBody, savedRunId }, 200);
  } catch (err) {
    // TEMPORARY: surfacing the real upstream error text/status in the
    // response body (not just server logs) while tracking down a 502
    // that several prior fixes (CORS, schema additionalProperties, the
    // nullable-enum shape, the union-field cap, minItems, a too-small
    // max_tokens) haven't fully resolved -- none independently confirmed
    // since this environment has no way to call the Anthropic API or
    // read Supabase function logs directly. Root-caused (schema validity,
    // then the effort/token/timing tuning) and confirmed working end to
    // end -- debug field removed from the user-facing response now that
    // it's done its job; console.error below still logs the real error
    // server-side for anything unexpected going forward.
    if (err instanceof Anthropic.AuthenticationError) {
      console.error("Anthropic auth error — check ANTHROPIC_API_KEY:", err);
      return jsonResponse({ error: "Analysis is temporarily unavailable — try again shortly.", code: "upstream_auth_error" }, 502);
    }
    if (err instanceof Anthropic.RateLimitError) {
      return jsonResponse({ error: "The analysis service is busy — try again in a minute.", code: "upstream_rate_limited" }, 503);
    }
    if (err instanceof Anthropic.APIError) {
      console.error("Anthropic API error:", err);
      // Backtest callers (secret-gated) get the upstream message so a
      // failure can be diagnosed from the run log; users never do.
      return jsonResponse({ error: "Analysis failed — try again.", code: "upstream_error", ...(isBacktest ? { detail: `${err.status ?? ""} ${String(err.message ?? err).slice(0, 700)}` } : {}) }, 502);
    }
    console.error("case-valuation-analyze error:", err);
    return jsonResponse({ error: "Something went wrong analyzing this document — try again.", code: "internal_error", ...(isBacktest ? { detail: `${(err as Error)?.name ?? ""}: ${String((err as Error)?.message ?? err).slice(0, 700)}` } : {}) }, 500);
  }
}

// Supabase's gateway closes any request that sends no bytes for 150
// seconds (504 IDLE_TIMEOUT), on every plan. The Pro plan (upgraded
// 2026-09-24) raises the function's own wall clock to 400 seconds, but
// that only helps if bytes flow before the 150-second idle mark. An
// earlier heartbeat attempt (e91f13a, reverted in 7724ba4) was right about
// the idle timeout; it failed because the free plan's 150-second wall
// clock killed the function anyway.
//
// Fast responses (auth, credits, rate limit, validation) still return with
// their real status codes. A request still running after FAST_PATH_MS
// switches to a streamed 200: one space every HEARTBEAT_MS (JSON.parse
// ignores leading whitespace), then the handler's JSON body as the last
// chunk with `httpStatus` added when it was not a success. The browser
// client already treats success as `resp.ok && json.analysis`.
const FAST_PATH_MS = 5000;
const HEARTBEAT_MS = 15000;

Deno.serve(async (req) => {
  const pending = handle(req);
  const early = await Promise.race([
    pending,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), FAST_PATH_MS)),
  ]);
  if (early) return early;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const beat = setInterval(() => {
        try { controller.enqueue(encoder.encode(" ")); } catch { /* closed */ }
      }, HEARTBEAT_MS);
      controller.enqueue(encoder.encode(" "));
      pending
        .then(async (res) => {
          const text = await res.text();
          if (res.ok) return text;
          try {
            return JSON.stringify({ ...JSON.parse(text), httpStatus: res.status });
          } catch {
            return JSON.stringify({ error: text.slice(0, 500), httpStatus: res.status });
          }
        })
        .catch((err) => {
          console.error("case-valuation-analyze unhandled error:", err);
          return JSON.stringify({ error: "Something went wrong analyzing this document — try again.", code: "internal_error", httpStatus: 500 });
        })
        .then((body) => {
          clearInterval(beat);
          try {
            controller.enqueue(encoder.encode(body));
            controller.close();
          } catch { /* closed */ }
        });
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
});
