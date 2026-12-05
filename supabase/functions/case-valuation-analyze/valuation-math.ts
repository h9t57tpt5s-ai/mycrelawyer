// CREdocket Case Value Calculator, version 4 numeric helpers.
// Pure functions, tested in valuation-math.test.ts.

// Fixed probability bands. The model picks a band; it never writes a
// percentage, so two runs that agree on the band agree on the number.
export const STRENGTH_BANDS = {
  conceded: [0.95, 0.99],
  strong: [0.80, 0.90],
  favorable: [0.60, 0.75],
  // 'even' was 45-55%. Recalibrated to 30-40% (Jeff approved 2026-12-02): in
  // the band calibration check, issues rated 'even' were won 31% of the time
  // (n=31); every other band matched its observed rate.
  even: [0.30, 0.40],
  unfavorable: [0.25, 0.40],
  weak: [0.05, 0.20],
} as const satisfies Record<string, readonly [number, number]>;

export type VerifiedFigure = { label: string; value: number; disputed: boolean; quote: string; computed: string | null };

// Letters and digits only, lowercased: quotes are matched on this so line
// breaks, curly quotes and PDF spacing cannot cause a false miss.
export function alnumKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Every dollar-like number in a passage: "$1,234.56", "4,500,000",
// "$19.3 million", "2.1M", "250 thousand".
export function moneyValues(text: string): number[] {
  const out: number[] = [];
  const re = /(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(million|billion|thousand|mm|m|bn|k)?\b/gi;
  for (const m of text.matchAll(re)) {
    let v = parseFloat(m[1].replace(/,/g, "") + (m[2] ?? ""));
    const unit = (m[3] ?? "").toLowerCase();
    if (unit === "million" || unit === "mm" || unit === "m") v *= 1e6;
    else if (unit === "billion" || unit === "bn") v *= 1e9;
    else if (unit === "thousand" || unit === "k") v *= 1e3;
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

// Figures below this are not dollar amounts in a CRE dispute; a v4 run
// counted a stray "1" (a section number) as a figure.
export const MIN_FIGURE = 100;

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.5, Math.abs(b) * 0.005);

// A figure counts only if its quote appears in the case materials and
// the quote states the number (the amount, or the rate for rate x periods).
export function verifyFigure(it: Record<string, unknown>, caseTextKey: string): VerifiedFigure | null {
  const quote = typeof it.quote === "string" ? it.quote : "";
  const qKey = alnumKey(quote);
  if (qKey.length < 12 || !caseTextKey.includes(qKey)) return null;
  const inQuote = moneyValues(quote);
  const amount = typeof it.amount === "number" && Number.isFinite(it.amount) ? Math.abs(it.amount) : null;
  const rate = typeof it.rate === "number" && Number.isFinite(it.rate) ? Math.abs(it.rate) : null;
  const periods = typeof it.periods === "number" && Number.isFinite(it.periods) ? Math.abs(it.periods) : null;
  const label = typeof it.label === "string" ? it.label : "Figure";
  const disputed = it.disputed === true;
  if (amount !== null && amount >= MIN_FIGURE && inQuote.some((v) => near(v, amount))) {
    return { label, value: amount, disputed, quote, computed: null };
  }
  if (rate !== null && rate >= MIN_FIGURE && periods !== null && periods > 0 && periods <= 600 && inQuote.some((v) => near(v, rate))) {
    return { label, value: rate * periods, disputed, quote, computed: `${rate} x ${periods}` };
  }
  return null;
}


// ---- v4.3 (2026-09-25): count each dollar once ---------------------------
// Replaying the saved v4 runs showed the biggest run-to-run swings came
// from the same money counted twice: a complaint's total demand listed as
// its own claim beside the parts that make it up (Lagoon, Frye), and one
// figure priced under several alternative theories (Four Elyria). Two
// rules, applied to the represented side's figures only:
//   1. a figure value that appears in more than one claim counts once, on
//      the claim in the strongest band;
//   2. a figure equal to the sum of two or three other figures is a total
//      of those parts and is dropped.
const BAND_RANK: Record<string, number> = { conceded: 5, strong: 4, favorable: 3, even: 2, unfavorable: 1, weak: 0 };

export type FigureIssue = { claimant: string; strength: string; figures: VerifiedFigure[] };

export function dedupeRepresentedFigures<T extends FigureIssue>(issues: T[]): T[] {
  const key = (v: number) => Math.round(v * 100);
  const owner = new Map<number, { rank: number; idx: number }>();
  issues.forEach((iss, idx) => {
    if (iss.claimant === "opposing") return;
    const rank = BAND_RANK[iss.strength] ?? 2;
    for (const f of iss.figures) {
      const k = key(f.value), cur = owner.get(k);
      if (!cur || rank > cur.rank) owner.set(k, { rank, idx });
    }
  });
  const values = [...owner.keys()].map((k) => k / 100).sort((a, b) => a - b);
  const totals = new Set<number>();
  for (const v of values) {
    const parts = values.filter((x) => x < v);
    const tol = Math.max(1, v * 0.001);
    let found = false;
    for (let i = 0; i < parts.length && !found; i++) {
      for (let j = i + 1; j < parts.length && !found; j++) {
        if (Math.abs(parts[i] + parts[j] - v) <= tol) found = true;
        for (let k = j + 1; k < parts.length && !found; k++) {
          if (Math.abs(parts[i] + parts[j] + parts[k] - v) <= tol) found = true;
        }
      }
    }
    if (found) totals.add(key(v));
  }
  return issues.map((iss, idx) => iss.claimant === "opposing" ? iss : {
    ...iss,
    figures: iss.figures.filter((f) => !totals.has(key(f.value)) && owner.get(key(f.value))?.idx === idx),
  });
}

// An issue's damages range from its verified figures (v4 rules): itemized
// = [undisputed sum, full sum]; competing = [lowest, highest]; opposing
// issues are negative exposure.
export function issueRange(figures: VerifiedFigure[], basis: string, claimant: string): [number, number] | null {
  if (!figures.length) return null;
  let r: [number, number];
  // v4.4: "competing" needs at least two figures to compete. A lone
  // disputed figure listed as competing (Packard Square's $54M original-
  // principal theory, Donegal's $5M punitive demand) was treated as
  // certain, putting most of it into the low end; it is itemized instead,
  // so a disputed lone figure can be lost entirely.
  if (basis === "competing" && figures.length >= 2) {
    const vals = figures.map((f) => f.value);
    r = [Math.min(...vals), Math.max(...vals)];
  } else {
    const all = figures.reduce((a, f) => a + f.value, 0);
    const undisputed = figures.filter((f) => !f.disputed).reduce((a, f) => a + f.value, 0);
    r = [undisputed, all];
  }
  return claimant === "opposing" ? [-r[1], -r[0]] : r;
}

// v4.4.2 (2026-12-05, Jeff: "an unopposed msj should get scored at 100% for
// any unopposed claims"): a summary-judgment motion the other side did not
// oppose counts only when the model quotes the record saying so. The quote
// must be found word for word, name the motion, and say it went unopposed
// (GSL: "Defendants did not respond to GSL Investments' motion for summary
// judgment.").
export function verifyUnopposedMotion(it: Record<string, unknown> | null | undefined, caseTextKey: string): boolean {
  if (!it || typeof it !== "object" || it.unopposed !== true || typeof it.quote !== "string") return false;
  const q = it.quote;
  const k = alnumKey(q);
  if (k.length < 8 || !caseTextKey.includes(k)) return false;
  if (!/summary\s+judgment|summary\s+disposition|dispositive\s+motion/i.test(q)) return false;
  return /\bunopposed\b|without\s+opposition|\b(not|never|no|failed\s+to|neglected\s+to)\b[^.]{0,40}\b(oppos|respon)/i.test(q);
}
