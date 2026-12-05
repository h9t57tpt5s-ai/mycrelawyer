// CREdocket Case Value Calculator: statutory prejudgment interest, shown as
// its own line beside the case value and never added into it (Jeff approved
// 2026-12-02, after the free replay in scripts/replay_statutory_interest.py).
//
// Why a separate line: courts award "$X plus interest", and most reported
// awards the backtest scores against are principal only, so folding interest
// into the range would make the headline harder to check, not tighter.
//
// What the model supplies, per priced issue: the kind of claim, the date the
// money became owed (and, for installments, the last installment's date),
// each with a verbatim quote, and whether its figures already include
// interest. Once per case: the filing date, with a quote. The model never
// supplies a rate or does arithmetic. Code checks every date quote against
// the case materials (same test as contract interest dates), takes the rate
// and the start rule from state-rules.json, and computes simple interest to
// the valuation date on the same per-issue amounts that make up the range.
//
// Scope, kept narrow on purpose:
//   - liquidated contract claims only (a sum fixed by the lease, note,
//     guaranty, invoice or contract). Unliquidated, tort, condemnation and
//     other claims follow rules the state table does not cover (court
//     discretion, filing-date starts, federal takings rates), so they are
//     named as not computed rather than priced;
//   - the state's statutory rate for 2026 (formula states use their 2026
//     rate); where the award is discretionary the line says so;
//   - in states whose interest runs from filing or notice rather than the
//     due date (MI, ME, MN, AK, TX, NH, WY) the filing date is used and must
//     be verified; without it those issues are not computed;
//   - a lease or note that sets its own rate usually controls instead; the
//     line says so where the statute provides it.

import stateRulesJson from "./state-rules.json" with { type: "json" };
import { alnumKey } from "./valuation-math.ts";
import { quoteStatesDate } from "./valuation-v6.ts";

export const ACCRUAL_CLAIM_TYPES = ["liquidated-contract", "unliquidated-contract", "tort", "condemnation", "other"] as const;
export type AccrualClaimType = typeof ACCRUAL_CLAIM_TYPES[number];

export type Accrual = { claimType: AccrualClaimType; fromDate: string; throughDate: string | null; includesInterest: boolean };

// States whose statute starts prejudgment interest at filing, service or
// notice of the claim rather than when the money fell due (state-rules.json
// accrualStart). Filing is used as the start: for notice-based states it is
// the later, more conservative date. WV's start date is unverified and DE,
// AR, ME, NJ and NM have no single rate, so those states get no figure.
const FILING_STATES = new Set(["MI", "ME", "MN", "AK", "TX", "NH", "WY"]);
const START_UNVERIFIED = new Set(["WV"]);

type PreRule = { available?: unknown; ratePct?: unknown; rateType?: unknown; contractRateControls?: unknown; citation?: unknown; url?: unknown };
const RULES = (stateRulesJson as { rules: Record<string, { prejudgmentInterest?: PreRule }> }).rules;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function quoteFound(quote: unknown, caseTextKey: string): quote is string {
  if (typeof quote !== "string") return false;
  const k = alnumKey(quote);
  return k.length >= 8 && caseTextKey.includes(k);
}

// One issue's accrual, or null when it cannot be verified. A throughDate is
// kept only with its own verified quote; an installment claim whose last
// date cannot be verified is dropped rather than run from its first date
// (that would overstate the interest).
export function verifyAccrual(it: Record<string, unknown> | null | undefined, caseTextKey: string): Accrual | null {
  if (!it || typeof it !== "object") return null;
  const claimType = ACCRUAL_CLAIM_TYPES.includes(it.claimType as AccrualClaimType) ? it.claimType as AccrualClaimType : null;
  const from = typeof it.fromDate === "string" && ISO.test(it.fromDate) ? it.fromDate : null;
  if (!claimType || !from) return null;
  if (!quoteFound(it.dateQuote, caseTextKey) || !quoteStatesDate(it.dateQuote, from)) return null;
  let through: string | null = null;
  if (typeof it.throughDate === "string" && it.throughDate.trim()) {
    if (!ISO.test(it.throughDate) || it.throughDate < from) return null;
    if (!quoteFound(it.throughQuote, caseTextKey) || !quoteStatesDate(it.throughQuote, it.throughDate)) return null;
    through = it.throughDate;
  }
  return { claimType, fromDate: from, throughDate: through, includesInterest: it.includesInterest === true };
}

// The case's filing date, or null when it cannot be verified.
export function verifyFiled(it: Record<string, unknown> | null | undefined, caseTextKey: string): string | null {
  if (!it || typeof it !== "object") return null;
  const d = typeof it.date === "string" && ISO.test(it.date) ? it.date : null;
  return d && quoteFound(it.quote, caseTextKey) && quoteStatesDate(it.quote, d) ? d : null;
}

export type StatutoryRule = {
  code: string; ratePct: number; discretionary: boolean; fromFiling: boolean; formula: boolean;
  contractRateControls: boolean; citation: string | null; url: string | null;
};

// The state's rule, or a reason there is none.
export function statutoryRule(code: string | null): StatutoryRule | { reason: string } {
  const p = code ? RULES[code]?.prejudgmentInterest : undefined;
  if (!code || !p) return { reason: "the case's state was not identified" };
  if (p.available === false) return { reason: "the state's statute does not provide it on a contract claim" };
  if (START_UNVERIFIED.has(code)) return { reason: "the statute does not say when interest starts" };
  const rate = typeof p.ratePct === "number" && p.ratePct > 0 && p.ratePct <= 30 ? p.ratePct : null;
  if (rate === null) return { reason: "the rate is set case by case, not by a single statutory figure" };
  return {
    code, ratePct: rate, discretionary: p.available === "discretionary", fromFiling: FILING_STATES.has(code),
    formula: p.rateType === "formula", contractRateControls: p.contractRateControls === true,
    citation: typeof p.citation === "string" ? p.citation : null, url: typeof p.url === "string" ? p.url : null,
  };
}

function years(from: string, to: string): number {
  const d = (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000;
  return Number.isFinite(d) && d > 0 ? Math.min(d / 365.25, 30) : 0;
}

function midpoint(a: string, b: string): string {
  const t = (Date.parse(a + "T00:00:00Z") + Date.parse(b + "T00:00:00Z")) / 2;
  return new Date(t).toISOString().slice(0, 10);
}

// The per-issue amounts the case range is built from, so the interest line
// sits on exactly the same principal as the value it accompanies.
export type PricedIssue = {
  label: string; claimant: string; accrual: Accrual | null; hasContractInterest: boolean;
  evLow: number; best: number; top: number;
};

export type StatutoryInterestLine = {
  state: string; ratePct: number; formula: boolean; discretionary: boolean; contractRateControls: boolean;
  citation: string | null; url: string | null; valuationDate: string; filedDate: string | null;
  range: [number, number]; best: number;
  issues: { label: string; claimant: string; from: string; years: number; interestBest: number }[];
  notComputed: { label: string; reason: string }[];
  // v4.4.1: set when the amount requested already includes interest and
  // the line was cut so the value plus the line stays within that amount.
  cappedByRequest?: number;
};

// Interest on each eligible issue's contribution to the range, with the
// same signs (an opposing claim's interest is more that the represented
// side may pay). `scale` shrinks each end by the share of its principal the
// requested-relief ceiling kept, so no interest is shown on dollars the
// range no longer includes. Returns null when nothing could be computed;
// `notComputed` says why for each priced issue left out.
export function statutoryInterest(
  priced: PricedIssue[], rule: StatutoryRule, filedDate: string | null, asOf: string,
  scale: { lo: number; hi: number; best: number } = { lo: 1, hi: 1, best: 1 },
): StatutoryInterestLine | null {
  const out: StatutoryInterestLine["issues"] = [];
  const notComputed: StatutoryInterestLine["notComputed"] = [];
  let lo = 0, hi = 0, best = 0;
  for (const p of priced) {
    const a = p.accrual;
    let reason: string | null = null;
    if (p.hasContractInterest) reason = "interest at the contract rate is already in the value";
    else if (!a) reason = "the materials do not state, in words that could be checked, when the money became owed";
    else if (a.includesInterest) reason = "its figures already include interest";
    else if (a.claimType !== "liquidated-contract") reason = "statutory interest on this kind of claim is usually set by the court, so it is not estimated";
    let from = a ? (a.throughDate ? midpoint(a.fromDate, a.throughDate) : a.fromDate) : "";
    if (!reason && rule.fromFiling) {
      if (!filedDate) reason = "interest in this state runs from the filing date, which the materials do not state";
      else if (filedDate > from) from = filedDate;
    }
    const y = reason ? 0 : years(from, asOf);
    if (!reason && y === 0) reason = "the money was not yet owed by the valuation date";
    if (reason) { notComputed.push({ label: p.label, reason }); continue; }
    const f = (rule.ratePct / 100) * y;
    lo += p.evLow * f;
    hi += p.top * f;
    best += p.best * f;
    out.push({ label: p.label, claimant: p.claimant, from, years: Math.round(y * 100) / 100, interestBest: Math.round(p.best * f) });
  }
  if (!out.length) return null;
  const clip = (x: number) => Math.max(0, Math.min(1, x));
  lo *= clip(scale.lo);
  hi *= clip(scale.hi);
  best *= clip(scale.best);
  if (lo > hi) [lo, hi] = [hi, lo];
  best = Math.min(Math.max(best, lo), hi);
  return {
    state: rule.code, ratePct: rule.ratePct, formula: rule.formula, discretionary: rule.discretionary,
    contractRateControls: rule.contractRateControls, citation: rule.citation, url: rule.url,
    valuationDate: asOf, filedDate: rule.fromFiling ? filedDate : null,
    range: [Math.round(lo), Math.round(hi)], best: Math.round(best), issues: out, notComputed,
  };
}

// v4.4.1 (2026-12-05, Jeff approved after the free replay): whether the
// amount the represented side requested already includes prejudgment
// interest. True only when the model says so with a verbatim passage that
// is found in the materials and names interest (e.g. an affidavit itemizing
// "$12,416.92 in prejudgment statutory interest" inside the sum requested).
// A request for "$X plus interest" or "together with additional interest"
// leaves interest on top, so the line is left alone (Globe, Howard).
export function verifyRequestIncludesInterest(it: Record<string, unknown> | null | undefined, caseTextKey: string): boolean {
  if (!it || typeof it !== "object" || it.includesInterest !== true) return false;
  return quoteFound(it.quote, caseTextKey) && /interest/i.test(it.quote);
}

// When the request already includes interest, the value plus the line may
// not exceed the request: each positive end of the line is cut to the room
// left between that end of the value and the request (GSL: a $132,139.24
// request, a value up to $119,722.32, so at most $12,416.92 of interest).
// Returns null when no room is left.
export function capLineToRequest(
  line: StatutoryInterestLine, ceiling: number, value: { lo: number; hi: number; best: number },
): StatutoryInterestLine | null {
  const cut = (x: number, v: number) => x > 0 ? Math.min(x, Math.max(0, ceiling - v)) : x;
  const hi = cut(line.range[1], value.hi);
  const lo = Math.min(cut(line.range[0], value.lo), hi);
  const best = Math.min(Math.max(cut(line.best, value.best), lo), hi);
  if (lo === 0 && hi === 0 && best === 0) return null;
  if (lo === line.range[0] && hi === line.range[1] && best === line.best) return line;
  return { ...line, range: [Math.round(lo), Math.round(hi)], best: Math.round(best), cappedByRequest: ceiling };
}
