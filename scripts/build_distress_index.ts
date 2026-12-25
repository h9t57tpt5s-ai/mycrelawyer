// CRE Distress Index (2026-12-20): one citable monthly page of commercial
// real estate distress counts, built from the feeds the site already runs.
//
//   cre-distress-index.html           hub: latest full month, every month, charts
//   cre-distress-index-YYYY-MM.html   one page per month from INDEX_START
//
// Three monthly series, each counted by the date of the public filing:
//   Chapter 11 petitions by commercial real estate businesses (ops/ch11-petitions.json)
//   CMBS loans a servicer newly reports in foreclosure, bank-owned or with the
//     borrower in bankruptcy (ops/cmbs-distress.json, by the trust's SEC filing date)
//   New federal lawsuits naming commercial real estate businesses (ops/federal-suits.json)
// plus the Federal Reserve's quarterly bank CRE loan rates (ops/market-pulse.json)
// as context on the hub.
//
// Why a page of its own: reporters and other sites cite a number with a
// stable address. Every figure here is a literal count of records the site
// publishes (each links to its own page), never an estimate, and never a
// blended score: three months of history cannot support one. A month-over-
// month change is shown only between two complete months of the same series.
// The current month is labeled "to date" and never compared.
//
// Run by .github/workflows/prerender.yml after build_cmbs_pages.ts; locally:
//   deno run --allow-read --allow-write scripts/build_distress_index.ts

type Rec = { caseName: string; court: string; dateFiled: string; slug: string };
type Cmbs = {
  event: string; eventLabel: string; propertyName: string; city: string; state: string; propertyType: string;
  trust: string; balance: number | null; filed: string; slug: string; paymentStatus?: string;
};
type Indicator = {
  id: string; label: string; value: number; unit: string; period?: string; sourceUrl?: string; source?: string;
  comparisons?: { label: string; value: number; change: number; changeUnit?: string; period?: string }[];
};

const SITE = "https://credocket.com";
const INDEX_START = "2026-09"; // first full month of Chapter 11 Watch and Federal Lawsuit Watch
const CMBS_START = "2026-10";  // CMBS Distress Watch was backfilled 60 days from 2026-11-06, so September is partial

const readJson = async <T,>(p: string, fallback: T): Promise<T> => {
  try { return JSON.parse(await Deno.readTextFile(p)) as T; } catch { return fallback; }
};
const ch11File = await readJson<{ updatedAt?: string; filings: Rec[] }>("ops/ch11-petitions.json", { filings: [] });
const suitFile = await readJson<{ updatedAt?: string; filings: Rec[] }>("ops/federal-suits.json", { filings: [] });
const cmbsFile = await readJson<{ generated?: string; events: Cmbs[] }>("ops/cmbs-distress.json", { events: [] });
const pulse = await readJson<{ indicators: Indicator[] }>("ops/market-pulse.json", { indicators: [] });
const ch11 = ch11File.filings, suits = suitFile.filings, cmbs = cmbsFile.events;
if (!ch11.length || !suits.length || !cmbs.length) throw new Error("a distress feed is empty; refusing to publish zero counts");

// "Through" date: the last day every feed has been pulled.
const through = [ch11File.updatedAt, suitFile.updatedAt, cmbsFile.generated].map((d) => String(d || "").slice(0, 10)).filter(Boolean).sort()[0];
if (!/^\d{4}-\d{2}-\d{2}$/.test(through || "")) throw new Error("feeds carry no update date");
const curYm = through.slice(0, 7);

const STATES: Record<string, string> = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE",
  "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA",
  Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN",
  Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ",
  "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR",
  Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT",
  Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "Puerto Rico": "PR",
};
const ABBR: Record<string, string> = Object.fromEntries(Object.entries(STATES).map(([n, a]) => [a, n]));
const NAMES_LONGEST_FIRST = Object.keys(STATES).sort((a, b) => b.length - a.length); // "West Virginia" before "Virginia"
const courtState = (court: string) => NAMES_LONGEST_FIRST.find((n) => new RegExp(`\\b${n}\\b`).test(court)) || "";
const shortCourt = (c: string) => c.replace("United States Bankruptcy Court", "U.S. Bankruptcy Court").replace("United States District Court", "U.S. District Court").replace(/\.$/, "");

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");
const fmtDate = (iso?: string) => iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const fmtMonth = (ym: string) => new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const monthOnly = (ym: string) => new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
const monthShort = (ym: string) => new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const money = (n: number) => n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`;
const titleCase = (s: string) => /[a-z]/.test(s) ? s
  : s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Llc|Lp|Llp|Ii|Iii|Iv|Usa)\b/g, (m) => m.toUpperCase());
const countBy = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of xs) { const k = key(x); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

// ---------- months
const months: string[] = [];
for (let m = INDEX_START; m <= curYm;) {
  months.push(m);
  const [y, mo] = m.split("-").map(Number);
  m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}
type Stat = {
  ym: string; mtd: boolean; ch11: Rec[]; suits: Rec[];
  cmbs: Cmbs[] | null; // null: the month predates full CMBS coverage
  cmbsBalance: number | null;
};
const stats: Stat[] = months.map((ym) => {
  const cm = ym >= CMBS_START ? cmbs.filter((e) => e.filed.startsWith(ym)).sort((a, b) => (b.balance || 0) - (a.balance || 0)) : null;
  return {
    ym, mtd: ym === curYm,
    ch11: ch11.filter((r) => r.dateFiled.startsWith(ym)).sort((a, b) => (b.dateFiled > a.dateFiled ? 1 : -1)),
    suits: suits.filter((r) => r.dateFiled.startsWith(ym)).sort((a, b) => (b.dateFiled > a.dateFiled ? 1 : -1)),
    cmbs: cm, cmbsBalance: cm ? cm.reduce((t, e) => t + (e.balance || 0), 0) : null,
  };
});
const prevOf = (s: Stat) => stats[stats.indexOf(s) - 1] as Stat | undefined;
const full = stats.filter((s) => !s.mtd);
const latest = full.at(-1);
if (!latest) throw new Error("no complete month yet");

// Change between two complete months of one series, or "" when either side is missing.
function change(cur: number | null | undefined, prev: number | null | undefined, prevYm?: string, comparable = true): string {
  if (!comparable || cur == null || prev == null || !prevYm || prev === 0) return "";
  const p = Math.round(((cur - prev) / prev) * 100);
  if (p === 0) return `unchanged from ${monthOnly(prevYm)}`;
  return `${p > 0 ? "up" : "down"} ${Math.abs(p)}% from ${monthOnly(prevYm)}`;
}
const deltas = (s: Stat) => {
  const p = prevOf(s);
  const ok = !s.mtd && !!p && !p.mtd;
  return {
    ch11: change(s.ch11.length, p?.ch11.length, p?.ym, ok),
    suits: change(s.suits.length, p?.suits.length, p?.ym, ok),
    cmbs: change(s.cmbs?.length, p?.cmbs?.length, p?.ym, ok),
    cmbsBalance: change(s.cmbsBalance, p?.cmbsBalance, p?.ym, ok),
  };
};
const paren = (d: string) => (d ? ` (${d})` : "");

// ---------- page shell (as in build_trackers.ts)
const tpl = await Deno.readTextFile("alert-log.html");
const absolutize = (h: string) => h.replace(/(href|src)="(?!https?:|\/|#|mailto:|tel:|data:)([^"]+)"/g, '$1="/$2"');
const head = absolutize(tpl.slice(0, tpl.indexOf('<main id="main-content"')));
let tail = tpl.slice(tpl.indexOf("</main>") + "</main>".length);
tail = tail.replace(/<script src="js\/(glossary-tooltip|trending)\.js"><\/script>\s*/g, "")
  .replace(/\s*<a href="alert-log\.html" class="active">/, '\n        <a href="alert-log.html">')
  .replace('<script src="js/main.js"></script>', '<script src="js/main.js"></script>\n<script src="js/newsletter-form.js"></script>');
if (!/<script src="js\/data-lite\.js"><\/script>/.test(tail)) throw new Error("template tail lost js/data-lite.js");
if (!/<script src="js\/search\.js"><\/script>/.test(tail)) throw new Error("template tail lost js/search.js");
tail = absolutize(tail);

function page(file: string, title: string, desc: string, crumbs: string, body: string, ld: unknown[]): string {
  const url = `${SITE}/${file}`;
  const h = head
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)} — CREdocket</title>`)
    .replace(/(<meta name="description" content=")[^"]*"/, (_, p1) => `${p1}${esc(desc)}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, (_, p1) => `${p1}${esc(title)}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, (_, p1) => `${p1}${esc(desc)}"`)
    .replace(/(<meta name="twitter:title" content=")[^"]*"/, (_, p1) => `${p1}${esc(title)}"`)
    .replace(/(<meta name="twitter:description" content=")[^"]*"/, (_, p1) => `${p1}${esc(desc)}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, (_, p1) => `${p1}${url}"`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, (_, p1) => `${p1}${url}"`)
    .replace("</head>", `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": ld }).replace(/</g, "\\u003c")}</script>\n  </head>`);
  return h + `<main id="main-content" tabindex="-1">
<div id="returning-visitor-banner" class="returning-banner" hidden></div>

<header class="page-header matter-header">
  <div class="container" style="max-width:1040px;">
    <nav class="matter-crumbs" aria-label="Breadcrumb">${crumbs}</nav>
${body}
  </div>
</section>

</main>` + tail;
}

const newsletter = (source: string) => `
    <div class="card matter-cta" style="margin-top:40px;">
      <div class="eyebrow">Free weekly email</div>
      <h2 class="matter-h2">The CRE Distress Brief, every Monday</h2>
      <p class="text-secondary" style="margin:6px 0 14px; max-width:60ch;">The week's commercial real estate bankruptcies, CMBS defaults, foreclosure postings and lawsuits, with the numbers behind this index.</p>
      <form class="gate-form" data-newsletter-form data-newsletter-source="${esc(source)}" novalidate>
        <label class="sr-only" for="cdi-nl-email">Email address</label>
        <input type="email" id="cdi-nl-email" autocomplete="email" placeholder="you@company.com" />
        <button type="submit" class="btn btn-primary btn-sm">Subscribe</button>
      </form>
      <p class="gate-form-status" data-newsletter-status role="status"></p>
    </div>`;

const CSS = `<style>
  .cdi-tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:12px; margin:8px 0 4px; }
  .cdi-tile { padding:18px 18px 16px; border:1px solid var(--border); border-radius:var(--radius-md); background:var(--surface); }
  .cdi-tile strong { display:block; font-family:var(--font-display); font-size:2.4rem; line-height:1; font-variant-numeric:tabular-nums; }
  .cdi-tile .cdi-l { display:block; font-weight:600; font-size:14px; line-height:1.35; margin-top:8px; }
  .cdi-tile .cdi-d { display:block; font-family:var(--font-mono); font-size:12px; color:var(--text-muted); margin-top:6px; }
  .cdi-charts { display:grid; grid-template-columns:repeat(auto-fit, minmax(215px, 1fr)); gap:12px; margin-top:16px; }
  .cdi-chart { border:1px solid var(--border); border-radius:var(--radius-md); background:var(--surface); padding:14px 14px 8px; margin:0; }
  .cdi-chart figcaption { font-weight:600; font-size:13.5px; line-height:1.35; min-height:4.05em; }
  .cdi-chart svg { display:block; width:100%; height:auto; margin-top:6px; }
  .cdi-chart .bar { fill:var(--accent); }
  .cdi-chart .bar.mtd { fill:var(--accent); fill-opacity:.3; stroke:var(--accent); stroke-dasharray:3 3; }
  .cdi-chart .val { fill:var(--text-primary); font:600 12px var(--font-mono); text-anchor:middle; }
  .cdi-chart .lab { fill:var(--text-muted); font:500 11px var(--font-mono); text-anchor:middle; }
  .cdi-chart .axis { stroke:var(--border); stroke-width:1; }
  .cdi-table-wrap { overflow-x:auto; margin-top:16px; }
  .cdi-table { width:100%; border-collapse:collapse; font-size:14.5px; min-width:620px; }
  .cdi-table th { text-align:left; font-family:var(--font-mono); font-size:11.5px; letter-spacing:.06em; text-transform:uppercase; color:var(--text-muted); font-weight:500; padding:10px 12px; border-bottom:1px solid var(--border); }
  .cdi-table td { padding:11px 12px; border-bottom:1px solid var(--border); vertical-align:top; }
  .cdi-table td.num, .cdi-table th.num { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .cdi-table a { font-weight:600; }
  .cdi-chips { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
  .cdi-note { font-size:13px; color:var(--text-muted); margin-top:12px; max-width:86ch; line-height:1.6; }
  .cdi-cols { columns:2 320px; column-gap:32px; margin:12px 0 0; padding:0; list-style:none; font-size:14px; }
  .cdi-cols li { break-inside:avoid; padding:5px 0; border-bottom:1px solid var(--border-soft, var(--border)); }
  .cdi-cols li span { color:var(--text-muted); font-size:12.5px; }
  .cdi-cite { margin-top:36px; padding:20px 22px; border:1px solid var(--border); border-left:3px solid var(--accent); border-radius:var(--radius-md); background:var(--surface); }
  .cdi-cite h2 { margin:0 0 8px; }
  .cdi-cite code { display:block; font-family:var(--font-mono); font-size:13px; line-height:1.6; padding:10px 12px; margin-top:10px; border-radius:8px; background:var(--surface-hover, var(--bg)); overflow-wrap:anywhere; user-select:all; }
  .cdi-h2 { margin-top:40px; }
</style>`;

const chips = (counts: [string, number][]) => `<div class="cdi-chips">${counts.map(([k, n]) => `<span class="detail-tag">${esc(k)}: ${n}</span>`).join("")}</div>`;

// One small bar chart per series. Months a series does not cover are left blank and said so in the note.
function chart(caption: string, pts: { ym: string; v: number | null; mtd: boolean; text?: string }[], focus?: string): string {
  const W = 300, H = 170, top = 24, base = 138, n = pts.length;
  const max = Math.max(1, ...pts.map((p) => p.v ?? 0));
  const slot = (W - 16) / n, bw = Math.min(46, slot * 0.62);
  const bars = pts.map((p, i) => {
    const cx = 8 + slot * i + slot / 2;
    const lab = `<text class="lab" x="${cx.toFixed(1)}" y="${base + 16}">${esc(monthShort(p.ym))}${p.mtd ? "*" : ""}</text>`;
    if (p.v == null) return `<text class="lab" x="${cx.toFixed(1)}" y="${base - 6}">n/a</text>${lab}`;
    const h = Math.max(2, ((base - top) * p.v) / max);
    return `<rect class="bar${p.mtd ? " mtd" : ""}" x="${(cx - bw / 2).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2"${focus && p.ym !== focus ? ' fill-opacity=".55"' : ""}><title>${esc(fmtMonth(p.ym))}${p.mtd ? " (to date)" : ""}: ${esc(p.text ?? String(p.v))}</title></rect>
        <text class="val" x="${cx.toFixed(1)}" y="${(base - h - 6).toFixed(1)}">${esc(p.text ?? String(p.v))}</text>${lab}`;
  }).join("\n        ");
  const alt = `${caption}: ` + pts.map((p) => `${fmtMonth(p.ym)}${p.mtd ? " (to date)" : ""} ${p.v == null ? "not available" : (p.text ?? p.v)}`).join("; ");
  return `<figure class="cdi-chart"><figcaption>${esc(caption)}</figcaption>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(alt)}">
        <line class="axis" x1="8" y1="${base}" x2="${W - 8}" y2="${base}"/>
        ${bars}
      </svg></figure>`;
}
const charts = (focus?: string) => `<div class="cdi-charts">
      ${chart("Commercial real estate Chapter 11 petitions", stats.map((s) => ({ ym: s.ym, v: s.ch11.length, mtd: s.mtd })), focus)}
      ${chart("CMBS loans newly in foreclosure, bank-owned or in bankruptcy", stats.map((s) => ({ ym: s.ym, v: s.cmbs ? s.cmbs.length : null, mtd: s.mtd })), focus)}
      ${chart("Balance of those CMBS loans", stats.map((s) => ({ ym: s.ym, v: s.cmbsBalance, mtd: s.mtd, text: s.cmbsBalance == null ? undefined : money(s.cmbsBalance) })), focus)}
      ${chart("New federal lawsuits naming commercial real estate businesses", stats.map((s) => ({ ym: s.ym, v: s.suits.length, mtd: s.mtd })), focus)}
    </div>`;
const chartNote = `<p class="cdi-note">${stats.some((s) => s.mtd) ? `* ${esc(fmtMonth(curYm))} is month to date, through ${esc(fmtDate(through))}. ` : ""}CMBS figures start in ${esc(fmtMonth(CMBS_START))}, the first month CREdocket holds in full.</p>`;

const METHOD = `
    <h2 class="matter-h2 cdi-h2" id="method">What is counted, and what is not</h2>
    <p class="body-text" style="max-width:80ch; margin-top:12px;"><strong>Chapter 11 petitions.</strong> Business debtors in commercial real estate (owners, developers, operators and single-asset entities), counted by petition date, from federal bankruptcy court records via CourtListener. Each petition has its own page on <a href="/bankruptcy-watch.html">Chapter 11 Watch</a>.</p>
    <p class="body-text" style="max-width:80ch; margin-top:12px;"><strong>CMBS loans.</strong> Loans in commercial mortgage-backed securities trusts that the servicer reports for the first time as in foreclosure, bank-owned (REO) or with the borrower in bankruptcy, counted by the date the trust filed its monthly loan report (Form ABS-EE) with the SEC. Servicer reports run a month or two behind the underlying event. Each loan has its own page on <a href="/cmbs-watch.html">CMBS Distress Watch</a>, with a link to the SEC filing.</p>
    <p class="body-text" style="max-width:80ch; margin-top:12px;"><strong>Federal lawsuits.</strong> New federal civil cases between businesses or governments that name a commercial real estate business, or that are foreclosure or lease cases between businesses, counted by filing date, from federal court records via CourtListener. Each has its own page on <a href="/lawsuit-watch.html">Federal Lawsuit Watch</a>. Not every such suit is a sign of distress.</p>
    <p class="body-text" style="max-width:80ch; margin-top:12px;"><strong>Limits.</strong> These are counts of the records CREdocket publishes, not of every filing in the country. CourtListener receives most but not all new federal cases. State-court foreclosure cases and out-of-court foreclosure sales are not in these counts, and neither are loans held by banks, insurers or private lenders. Nothing residential and no consumer debt is included. There is no blended score: each series is shown as its own count. A correction to any figure is logged on the <a href="/corrections.html">corrections page</a>.</p>`;

const cite = (label: string, file: string) => `
    <div class="cdi-cite">
      <h2 class="matter-h2">Citing these figures</h2>
      <p class="text-secondary" style="margin:0; max-width:76ch;">Free to quote or chart with credit and a link. Questions about a number, or how it was counted: <a href="mailto:admin@credocket.com">admin@credocket.com</a>.</p>
      <code>Source: CREdocket, CRE Distress Index${label ? ", " + esc(label) : ""}. ${SITE}/${file}</code>
    </div>`;

const monthFile = (ym: string) => `cre-distress-index-${ym}.html`;
const publisher = { "@type": "Organization", name: "CREdocket", url: SITE };
const written: string[] = [];

// ---------- monthly pages
for (const s of stats) {
  const d = deltas(s);
  const p = prevOf(s);
  const label = fmtMonth(s.ym) + (s.mtd ? " (month to date)" : "");
  const name = `CRE Distress Index: ${label}`;
  const cmbsPart = s.cmbs
    ? `${plural(s.cmbs.length, "CMBS loan")} newly reported in foreclosure, bank-owned or with the borrower in bankruptcy, carrying ${money(s.cmbsBalance || 0)} in balances${paren(d.cmbs ? d.cmbs + " by count" : "")}`
    : "";
  const lede = `${s.mtd ? `So far in ${fmtMonth(s.ym)}` : `In ${fmtMonth(s.ym)}`}, CREdocket recorded ${plural(s.ch11.length, "commercial real estate Chapter 11 petition")}${paren(d.ch11)}${cmbsPart ? ", " + cmbsPart : ""} and ${plural(s.suits.length, "new federal lawsuit")} naming commercial real estate businesses${paren(d.suits)}.${s.mtd ? ` Through ${fmtDate(through)}.` : ""}`;
  const desc = clip(lede, 300);

  const ch11States = countBy(s.ch11, (r) => courtState(r.court)).slice(0, 10);
  const ch11Courts = countBy(s.ch11, (r) => shortCourt(r.court)).slice(0, 8);
  const suitStates = countBy(s.suits, (r) => courtState(r.court)).slice(0, 10);
  const cmbsTypes = s.cmbs ? countBy(s.cmbs, (e) => e.propertyType) : [];
  const cmbsEvents = s.cmbs ? countBy(s.cmbs, (e) => e.eventLabel) : [];
  const cmbsStates = s.cmbs ? countBy(s.cmbs, (e) => ABBR[e.state] || "").slice(0, 10) : [];

  const tile = (n: string, l: string, dl: string) => `<div class="cdi-tile"><strong>${esc(n)}</strong><span class="cdi-l">${esc(l)}</span>${dl ? `<span class="cdi-d">${esc(dl)}</span>` : ""}</div>`;
  const tiles = `<div class="cdi-tiles">
      ${tile(String(s.ch11.length), "Commercial real estate Chapter 11 petitions", d.ch11)}
      ${s.cmbs ? tile(String(s.cmbs.length), "CMBS loans newly in foreclosure, bank-owned or in bankruptcy", d.cmbs) : ""}
      ${s.cmbs ? tile(money(s.cmbsBalance || 0), "Combined balance of those CMBS loans", d.cmbsBalance) : ""}
      ${tile(String(s.suits.length), "New federal lawsuits naming commercial real estate businesses", d.suits)}
    </div>`;

  const cmbsRows = s.cmbs ? s.cmbs.map((e) => `
          <tr><td><a href="/cmbs/${esc(e.slug)}.html">${esc(e.propertyName)}</a><div class="text-muted" style="font-size:13px; margin-top:3px;">${esc(e.trust)}</div></td><td>${esc([e.city, e.state].filter(Boolean).join(", "))}</td><td>${esc(e.propertyType)}</td><td>${esc(e.eventLabel)}</td><td class="num">${e.balance ? esc(money(e.balance)) : ""}</td></tr>`).join("") : "";
  const recList = (rs: Rec[], dir: string) => `<ul class="cdi-cols">${rs.map((r) => `
      <li><a href="/${dir}/${esc(r.slug)}.html">${esc(clip(titleCase(r.caseName), 80))}</a> <span>${esc(fmtDate(r.dateFiled))} · ${esc(shortCourt(r.court).replace(/^U\.S\. (Bankruptcy|District) Court, /, ""))}</span></li>`).join("")}
    </ul>`;

  const others = stats.map((o) => o.ym === s.ym ? `<strong>${esc(fmtMonth(o.ym))}</strong>` : `<a href="/${monthFile(o.ym)}">${esc(fmtMonth(o.ym))}</a>`).join(" · ");
  const body = `    <h1 style="font-size:clamp(1.9rem,3.6vw,2.8rem);">${esc(name)}</h1>
    <p class="lede mt-16" style="max-width:76ch;">${esc(lede)}</p>
  </div>
</header>
${CSS}
<section class="section-tight">
  <div class="container" style="max-width:1040px;">
    ${tiles}
    <p class="cdi-note">Each figure is a count of public filings, and every record links to its own page and source. ${p && !s.mtd && !p.mtd ? `Changes compare ${esc(fmtMonth(s.ym))} with ${esc(fmtMonth(p.ym))}. ` : ""}${s.cmbs ? "" : `CMBS figures start in ${esc(fmtMonth(CMBS_START))}. `}<a href="#method">What is counted, and what is not</a>.</p>

    <h2 class="matter-h2 cdi-h2">How ${esc(monthOnly(s.ym))} compares</h2>
    ${charts(s.ym)}
    ${chartNote}

    <h2 class="matter-h2 cdi-h2">Chapter 11 petitions</h2>
    <p class="text-secondary" style="max-width:76ch;">${esc(plural(s.ch11.length, "petition"))} by commercial real estate businesses${s.mtd ? " so far" : ""}${ch11States.length ? `; ${esc(ch11States[0][0])} had the most (${ch11States[0][1]})` : ""}.</p>
    ${ch11States.length ? `<h3 class="eyebrow" style="margin-top:18px;">By state (ten largest)</h3>\n    ${chips(ch11States)}` : ""}
    ${ch11Courts.length ? `<h3 class="eyebrow" style="margin-top:18px;">Busiest bankruptcy courts</h3>\n    ${chips(ch11Courts)}` : ""}
    ${s.ch11.length ? recList(s.ch11, "chapter-11") : ""}
${s.cmbs ? `
    <h2 class="matter-h2 cdi-h2">CMBS loans newly in distress</h2>
    <p class="text-secondary" style="max-width:76ch;">${esc(plural(s.cmbs.length, "loan"))} with ${esc(money(s.cmbsBalance || 0))} in combined balances, as reported by servicers in the trusts' monthly SEC filings${s.mtd ? " so far this month" : ""}. Largest first.</p>
    ${cmbsEvents.length ? `<h3 class="eyebrow" style="margin-top:18px;">By status</h3>\n    ${chips(cmbsEvents)}` : ""}
    ${cmbsTypes.length ? `<h3 class="eyebrow" style="margin-top:18px;">By property type</h3>\n    ${chips(cmbsTypes)}` : ""}
    ${cmbsStates.length ? `<h3 class="eyebrow" style="margin-top:18px;">By state (ten largest)</h3>\n    ${chips(cmbsStates)}` : ""}
    ${s.cmbs.length ? `<div class="cdi-table-wrap">
      <table class="cdi-table">
        <thead><tr><th>Property and trust</th><th>Where</th><th>Type</th><th>Status</th><th class="num">Loan balance</th></tr></thead>
        <tbody>${cmbsRows}
        </tbody>
      </table>
    </div>` : ""}` : ""}

    <h2 class="matter-h2 cdi-h2">New federal lawsuits</h2>
    <p class="text-secondary" style="max-width:76ch;">${esc(plural(s.suits.length, "new federal case"))} naming commercial real estate businesses${s.mtd ? " so far" : ""}.</p>
    ${suitStates.length ? `<h3 class="eyebrow" style="margin-top:18px;">By state (ten largest)</h3>\n    ${chips(suitStates)}` : ""}
    ${s.suits.length ? recList(s.suits, "federal-cases") : ""}
${cite(label, monthFile(s.ym))}
${METHOD}
    <p class="cdi-note" style="margin-top:24px;">Other months: ${others} · <a href="/cre-distress-index.html">All months</a>. For individual properties on a map, see <a href="/distress-radar.html">Distress Radar</a>; for lawsuits and rulings by month, the <a href="/litigation-index-${esc(s.ym)}.html">CRE Litigation Index</a>.</p>
    ${newsletter("distress-index:" + s.ym)}`;
  const ld = [
    { "@type": "Article", headline: name, description: desc, url: `${SITE}/${monthFile(s.ym)}`, dateModified: through, author: publisher, publisher },
    { "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Distress Radar", item: `${SITE}/distress-radar.html` },
      { "@type": "ListItem", position: 2, name: "CRE Distress Index", item: `${SITE}/cre-distress-index.html` },
      { "@type": "ListItem", position: 3, name: label, item: `${SITE}/${monthFile(s.ym)}` }] },
  ];
  const crumbs = `<a href="/distress-radar.html">Distress</a><span aria-hidden="true">/</span><a href="/cre-distress-index.html">CRE Distress Index</a><span aria-hidden="true">/</span><span>${esc(fmtMonth(s.ym))}</span>`;
  await Deno.writeTextFile(monthFile(s.ym), page(monthFile(s.ym), name, desc, crumbs, body, ld));
  written.push(`${monthFile(s.ym)} (${s.ch11.length}/${s.cmbs ? s.cmbs.length : "-"}/${s.suits.length})`);
}

// ---------- hub
{
  const s = latest, d = deltas(s);
  const name = "CRE Distress Index";
  const title = "CRE Distress Index: Chapter 11, CMBS Foreclosures & Lawsuits";
  const cmbsPart = s.cmbs ? `, ${plural(s.cmbs.length, "CMBS loan")} newly in foreclosure, bank-owned or in bankruptcy with ${money(s.cmbsBalance || 0)} in balances${paren(d.cmbs ? d.cmbs + " by count" : "")}` : "";
  const lede = `${fmtMonth(s.ym)}: ${plural(s.ch11.length, "commercial real estate Chapter 11 petition")}${paren(d.ch11)}${cmbsPart} and ${plural(s.suits.length, "new federal lawsuit")} naming commercial real estate businesses${paren(d.suits)}.`;
  const desc = clip(`A monthly count of commercial real estate distress from public filings. ${lede}`, 300);
  const rows = [...stats].reverse().map((o) => `
          <tr><td><a href="/${monthFile(o.ym)}">${esc(fmtMonth(o.ym))}</a>${o.mtd ? ' <span class="text-muted">(to date)</span>' : ""}</td><td class="num">${o.ch11.length}</td><td class="num">${o.cmbs ? o.cmbs.length : "n/a"}</td><td class="num">${o.cmbsBalance != null ? esc(money(o.cmbsBalance)) : "n/a"}</td><td class="num">${o.suits.length}</td></tr>`).join("");
  const rates = pulse.indicators.filter((i) => /^fred-(drcrelexfacbs|drcrelexft100s|drcrelexfobs|corcrexfacbs)$/.test(i.id) && i.period);
  const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(2);
  const rateRows = rates.map((i) => {
    const q = i.comparisons?.find((c) => /previous quarter/.test(c.label)), y = i.comparisons?.find((c) => /year earlier/.test(c.label));
    return `
          <tr><td>${i.sourceUrl ? `<a href="${esc(i.sourceUrl)}" rel="noopener" target="_blank">${esc(i.label)}</a>` : esc(i.label)}</td><td class="num">${esc(i.period)}</td><td class="num">${i.value.toFixed(2)}%</td><td class="num">${q ? esc(sign(q.change)) + " pts" : ""}</td><td class="num">${y ? esc(sign(y.change)) + " pts" : ""}</td></tr>`;
  }).join("");
  const body = `    <h1 style="font-size:clamp(1.9rem,3.6vw,2.8rem);">${name}</h1>
    <p class="lede mt-16" style="max-width:76ch;">A monthly count of commercial real estate distress, taken from public filings: bankruptcy petitions, CMBS loans turning to foreclosure, and new federal lawsuits.</p>
  </div>
</header>
${CSS}
<section class="section-tight">
  <div class="container" style="max-width:1040px;">
    <h2 class="matter-h2" style="margin-top:0;">Latest full month: <a href="/${monthFile(s.ym)}">${esc(fmtMonth(s.ym))}</a></h2>
    <p class="body-text" style="max-width:80ch;">${esc(lede)}</p>
    ${charts()}
    ${chartNote}

    <h2 class="matter-h2 cdi-h2">Every month</h2>
    <div class="cdi-table-wrap">
      <table class="cdi-table">
        <thead><tr><th>Month</th><th class="num">CRE Chapter 11 petitions</th><th class="num">CMBS loans newly in distress</th><th class="num">Their balance</th><th class="num">New federal CRE lawsuits</th></tr></thead>
        <tbody>${rows}
        </tbody>
      </table>
    </div>
    <p class="cdi-note">Updated ${esc(fmtDate(through))}. Counts start in ${esc(fmtMonth(INDEX_START))}; CMBS figures in ${esc(fmtMonth(CMBS_START))}. A new month is added on the first of each month, and the month in progress is marked to date.</p>
${rateRows ? `
    <h2 class="matter-h2 cdi-h2">Bank loans, for context</h2>
    <p class="text-secondary" style="max-width:76ch;">The index above covers bankruptcy courts, CMBS trusts and federal suits, not loans held by banks. The Federal Reserve reports banks' delinquency and charge-off rates on commercial real estate loans each quarter. More on <a href="/bank-cre-stress.html">Bank CRE Stress</a>.</p>
    <div class="cdi-table-wrap">
      <table class="cdi-table">
        <thead><tr><th>Federal Reserve series</th><th class="num">Quarter</th><th class="num">Rate</th><th class="num">vs. prior quarter</th><th class="num">vs. a year earlier</th></tr></thead>
        <tbody>${rateRows}
        </tbody>
      </table>
    </div>` : ""}
${cite("", "cre-distress-index.html")}
${METHOD}
    <p class="cdi-note" style="margin-top:24px;">Related: <a href="/distress-radar.html">Distress Radar</a> (every property on a map) · <a href="/markets.html">Markets by State &amp; Metro</a> · <a href="/litigation-index.html">CRE Litigation Index</a> · <a href="/briefs.html">The CRE Distress Brief</a> (weekly).</p>
    ${newsletter("distress-index:hub")}`;
  const ld = [
    { "@type": "Dataset", name: "CREdocket CRE Distress Index",
      description: "Monthly counts of U.S. commercial real estate distress from public filings: Chapter 11 petitions by commercial real estate businesses, CMBS loans newly reported in foreclosure, bank-owned (REO) or with the borrower in bankruptcy and their balances, and new federal lawsuits naming commercial real estate businesses.",
      // "license" is a field Google's Dataset report asks for (Search Console,
      // 2026-12-23). It points at the site's own terms, which reserve the
      // rights to the compilation; it does not grant an open license.
      url: `${SITE}/cre-distress-index.html`, license: `${SITE}/terms.html`, creator: publisher, publisher, isAccessibleForFree: true, dateModified: through,
      temporalCoverage: `${INDEX_START}/${curYm}`, spatialCoverage: { "@type": "Place", name: "United States" },
      keywords: ["commercial real estate distress", "Chapter 11", "CMBS foreclosure", "commercial real estate bankruptcy", "commercial real estate lawsuits"],
      variableMeasured: ["Commercial real estate Chapter 11 petitions per month", "CMBS loans newly in foreclosure, REO or bankruptcy per month", "Balance of CMBS loans newly in distress per month", "New federal lawsuits naming commercial real estate businesses per month"] },
    { "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Distress Radar", item: `${SITE}/distress-radar.html` },
      { "@type": "ListItem", position: 2, name: name, item: `${SITE}/cre-distress-index.html` }] },
  ];
  const crumbs = `<a href="/distress-radar.html">Distress</a><span aria-hidden="true">/</span><span>CRE Distress Index</span>`;
  await Deno.writeTextFile("cre-distress-index.html", page("cre-distress-index.html", title, desc, crumbs, body, ld));
}
console.log("written: " + written.join(", ") + ", cre-distress-index.html");
