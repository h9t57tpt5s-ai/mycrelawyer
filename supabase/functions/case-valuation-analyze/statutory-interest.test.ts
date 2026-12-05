import { capLineToRequest, type PricedIssue, statutoryInterest, statutoryRule, verifyAccrual, verifyFiled, verifyRequestIncludesInterest } from "./statutory-interest.ts";
import { alnumKey } from "./valuation-math.ts";

function assert(cond: unknown, msg = "assertion failed"): asserts cond {
  if (!cond) throw new Error(msg);
}

const TEXT = alnumKey(
  "Tenant failed to pay rent due on March 1, 2022 and every month through August 1, 2022. " +
  "The note matured on June 30, 2021 and Borrower did not pay. Plaintiff filed this suit on October 3, 2022.",
);

Deno.test("an accrual date counts only when its quote is in the record and names the month and year", () => {
  const ok = verifyAccrual({ claimType: "liquidated-contract", fromDate: "2021-06-30", dateQuote: "The note matured on June 30, 2021", throughDate: "", throughQuote: "", includesInterest: false }, TEXT);
  assert(ok && ok.fromDate === "2021-06-30" && ok.throughDate === null, "verified");
  assert(verifyAccrual({ claimType: "liquidated-contract", fromDate: "2021-07-30", dateQuote: "The note matured on June 30, 2021", throughDate: "", throughQuote: "", includesInterest: false }, TEXT) === null, "wrong month");
  assert(verifyAccrual({ claimType: "liquidated-contract", fromDate: "2021-06-30", dateQuote: "The note matured in June 2021", throughDate: "", throughQuote: "", includesInterest: false }, TEXT) === null, "paraphrase");
  assert(verifyAccrual({ claimType: "liquidated-contract", fromDate: "", dateQuote: "", throughDate: "", throughQuote: "", includesInterest: false }, TEXT) === null, "no date");
});

Deno.test("an installment claim with an unverified last date is dropped, not run from its first date", () => {
  const good = verifyAccrual({ claimType: "liquidated-contract", fromDate: "2022-03-01", dateQuote: "rent due on March 1, 2022", throughDate: "2022-08-01", throughQuote: "every month through August 1, 2022", includesInterest: false }, TEXT);
  assert(good && good.throughDate === "2022-08-01", "both verified");
  assert(verifyAccrual({ claimType: "liquidated-contract", fromDate: "2022-03-01", dateQuote: "rent due on March 1, 2022", throughDate: "2022-09-01", throughQuote: "every month through August 1, 2022", includesInterest: false }, TEXT) === null, "bad last date");
});

Deno.test("the filing date needs a verified quote", () => {
  assert(verifyFiled({ date: "2022-10-03", quote: "Plaintiff filed this suit on October 3, 2022" }, TEXT) === "2022-10-03", "filed");
  assert(verifyFiled({ date: "2022-10-03", quote: "" }, TEXT) === null, "no quote");
});

Deno.test("rules come from the state table: NY 9% from the due date, TX from filing, WV and NJ none", () => {
  const ny = statutoryRule("NY");
  assert("ratePct" in ny && ny.ratePct === 9 && !ny.fromFiling && !ny.discretionary, "NY");
  const tx = statutoryRule("TX");
  assert("ratePct" in tx && tx.fromFiling, "TX from filing");
  assert("reason" in statutoryRule("WV"), "WV start unverified");
  assert("reason" in statutoryRule("NJ"), "NJ no single rate");
  assert("reason" in statutoryRule(null), "no state");
  const va = statutoryRule("VA");
  assert("ratePct" in va && va.discretionary, "VA discretionary");
});

const note = (over: Partial<PricedIssue> = {}): PricedIssue => ({
  label: "Note balance", claimant: "represented", hasContractInterest: false,
  accrual: { claimType: "liquidated-contract", fromDate: "2021-06-30", throughDate: null, includesInterest: false },
  evLow: 800000, best: 850000, top: 1000000, ...over,
});

Deno.test("simple interest at the statutory rate on the same amounts as the range", () => {
  const ny = statutoryRule("NY");
  assert("ratePct" in ny);
  const line = statutoryInterest([note()], ny, null, "2023-06-30")!;
  // two years at 9%
  const y = 730 / 365.25;
  assert(Math.abs(line.issues[0].years - 2) < 0.01, `years ${line.issues[0].years}`);
  assert(Math.abs(line.range[1] - 1000000 * 0.09 * y) < 2, `hi ${line.range[1]}`);
  assert(Math.abs(line.best - 850000 * 0.09 * y) < 2, `best ${line.best}`);
});

Deno.test("only fixed-sum contract claims with no interest already counted get a figure", () => {
  const ny = statutoryRule("NY");
  assert("ratePct" in ny);
  const tort = note({ label: "Negligence", accrual: { claimType: "tort", fromDate: "2021-06-30", throughDate: null, includesInterest: false } });
  const incl = note({ label: "Balance with interest", accrual: { claimType: "liquidated-contract", fromDate: "2021-06-30", throughDate: null, includesInterest: true } });
  const contract = note({ label: "Default interest", hasContractInterest: true });
  const undated = note({ label: "Undated", accrual: null });
  assert(statutoryInterest([tort, incl, contract, undated], ny, null, "2023-06-30") === null, "nothing computed");
  const line = statutoryInterest([note(), tort], ny, null, "2023-06-30")!;
  assert(line.issues.length === 1 && line.notComputed.length === 1 && line.notComputed[0].label === "Negligence", "tort named, not priced");
});

Deno.test("installments run from the midpoint; filing states run from a verified filing date", () => {
  const ny = statutoryRule("NY");
  assert("ratePct" in ny);
  const rent = note({ accrual: { claimType: "liquidated-contract", fromDate: "2022-03-01", throughDate: "2022-09-01", includesInterest: false } });
  assert(statutoryInterest([rent], ny, null, "2023-06-01")!.issues[0].from === "2022-06-01", "midpoint");
  const tx = statutoryRule("TX");
  assert("ratePct" in tx);
  assert(statutoryInterest([note()], tx, null, "2023-06-30") === null, "TX needs the filing date");
  assert(statutoryInterest([note()], tx, "2022-10-03", "2023-06-30")!.issues[0].from === "2022-10-03", "TX from filing");
});

Deno.test("an opposing claim's interest is exposure, and the ceiling's cut carries to the interest", () => {
  const ny = statutoryRule("NY");
  assert("ratePct" in ny);
  const opp = note({ claimant: "opposing", evLow: -200000, best: -100000, top: 0 });
  const line = statutoryInterest([note(), opp], ny, null, "2023-06-30")!;
  assert(line.range[0] < 800000 * 0.18 && line.best < 850000 * 0.18, "opposing interest nets against");
  const capped = statutoryInterest([note()], ny, null, "2023-06-30", { lo: 500000 / 800000, hi: 0.5, best: 500000 / 850000 })!;
  assert(Math.abs(capped.range[1] - 1000000 * 0.09 * (730 / 365.25) * 0.5) < 2, `hi scaled ${capped.range}`);
});

Deno.test("a request includes interest only with a verified quote that names interest", () => {
  const t = alnumKey("Smith averred that defendants owed $104,295.80 in overdue rent; $12,416.92 in prejudgment statutory interest; and $416.00 in court costs. The University requests judgment in the amount of $1,475,000, together with additional interest.");
  assert(verifyRequestIncludesInterest({ includesInterest: true, quote: "$12,416.92 in prejudgment statutory interest" }, t), "itemized interest");
  assert(!verifyRequestIncludesInterest({ includesInterest: true, quote: "$104,295.80 in overdue rent" }, t), "quote must name interest");
  assert(!verifyRequestIncludesInterest({ includesInterest: true, quote: "$12,416.92 in prejudgment interest" }, t), "paraphrase");
  assert(!verifyRequestIncludesInterest({ includesInterest: false, quote: "" }, t), "false");
  assert(!verifyRequestIncludesInterest(null, t), "missing");
});

Deno.test("when the request includes interest, value plus line stays within it (GSL)", () => {
  const ny = statutoryRule("NY");
  assert("ratePct" in ny);
  const line = { ...statutoryInterest([note()], ny, null, "2023-06-30")!, range: [14800, 19000] as [number, number], best: 15800 };
  const capped = capLineToRequest(line, 132139.24, { lo: 90892.55, hi: 119722.32, best: 99064 })!;
  assert(capped.range[1] === 12417 && capped.range[0] === 12417 && capped.best === 12417, `capped ${capped.range} ${capped.best}`);
  assert(capped.cappedByRequest === 132139.24, "flagged");
  assert(capLineToRequest(line, 400000, { lo: 90892.55, hi: 119722.32, best: 99064 }) === line, "room left: unchanged");
  assert(capLineToRequest(line, 119722.32, { lo: 119722.32, hi: 119722.32, best: 119722.32 }) === null, "no room: no line");
});
