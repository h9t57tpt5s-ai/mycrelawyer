// Bakes the live dataset into the HTML so counts, the first page of
// matters, company matter lists and the coverage figures are visible to
// crawlers, buyers and anyone whose JavaScript has not run yet. The page
// scripts still run afterwards and re-render the same markup from the same
// data, so nothing changes for a normal visitor.
//
// Run by .github/workflows/prerender.yml on every push that touches
// js/data.js, and locally with:  deno run --allow-read --allow-write scripts/prerender.ts

type Case = {
  id: string; title: string; category: string; status: string; date: string; addedDate?: string;
  jurisdiction: string; state?: string; amount?: string; source?: string; summary: string; brief?: string; seoTitle?: string;
  significance?: string; tags?: string[]; docketUrl?: string; featured?: boolean; propertyType?: string;
  judge?: string | null; amountUsd?: number | null; parties?: { name: string; role: string }[];
};
type Data = {
  lastUpdatedDate?: string;
  categories: { id: string; label: string; color: string }[];
  statuses: { id: string; label: string; color: string }[];
  cases: Case[];
  trackedParties?: { name: string; slug?: string; matchTerm?: string }[];
  judges?: { name: string; slug?: string; court?: string; title?: string }[];
};

const src = await Deno.readTextFile("js/data.js");
const data: Data = new Function(src + "; return RELAW_DATA;")();

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fmtDate = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const byDateDesc = (a: Case, b: Case) => new Date(b.date).getTime() - new Date(a.date).getTime();
// A matter may have no category (category: null) when none of the tracker's
// categories describes it; every template below leaves the label out then.
const cat = (id: string | null | undefined) => !id ? { id: "", label: "", color: "var(--text-muted)" }
  : data.categories.find((c) => c.id === id) ?? { id, label: id, color: "var(--accent)" };
const status = (id: string) => data.statuses.find((s) => s.id === id) ?? { id, label: id, color: "var(--text-muted)" };

// Same markup as caseCardHtml in js/main.js, with in-view set so the card
// is visible before any script runs.
function caseCard(c: Case): string {
  const k = cat(c.category), s = status(c.status);
  const dateTitle = c.addedDate && c.addedDate !== c.date ? ` title="Added to tracker: ${fmtDate(c.addedDate)}"` : "";
  return `
      <article class="card case-card reveal in-view" data-case-id="${esc(c.id)}">
        <div class="case-card-top">
          ${k.label ? `<span class="badge" style="background:color-mix(in srgb, ${k.color} 16%, transparent); color:${k.color}; border:1px solid color-mix(in srgb, ${k.color} 35%, transparent);">
            <span class="badge-dot" style="background:${k.color}"></span>${esc(k.label)}
          </span>` : ""}
          ${c.source === "live" ? `<span class="badge badge-live">Verified Update</span>` : ""}
          <span class="status-pill" style="color:${s.color}">
            <span class="dot" style="background:${s.color}"></span>${esc(s.label)}
          </span>
        </div>
        <h3><a class="case-link" href="/matters/${esc(c.id)}.html">${c.title}</a></h3>
        ${c.brief ? `<p class="case-brief">${c.brief}</p>` : ""}
        <p class="summary${c.brief ? " summary-sub" : ""}">${c.summary}</p>
        ${c.amount ? `<div class="detail-tag" style="display:inline-block; margin-bottom:14px;">${esc(c.amount)}</div>` : ""}
        <div class="case-card-meta">
          <span${dateTitle}>${fmtDate(c.date)}</span>
          <span>${esc(c.jurisdiction)}</span>
        </div>
      </article>`;
}


// A company page card: the shared card plus the asset class when recorded
// and the matter's own "why it matters" note, which is the part a risk
// officer reads.
function companyCard(c: Case): string {
  const card = caseCard(c);
  const extra = `${c.propertyType ? `<div class="detail-tag" style="display:inline-block; margin-bottom:10px;">${esc(c.propertyType)}</div>` : ""}` +
    `${c.significance ? `<p class="text-secondary" style="font-size:13px; line-height:1.6; margin:0 0 12px;"><strong>Why it matters:</strong> ${c.significance}</p>` : ""}`;
  return extra ? card.replace('<div class="case-card-meta">', extra + '<div class="case-card-meta">') : card;
}

// Public court-filing rows that name the company: business Chapter 11
// petitions and SEC Item 1.03 disclosures, the only rows the database
// exposes to anonymous readers. Fails soft: a network problem leaves the
// block empty rather than failing the whole prerender.
const SUPABASE_REST = "https://ribmcdyoydhmafnyfhpp.supabase.co/rest/v1/court_filings";
const ANON_KEY = "sb_publishable_77xSJub0DOpnTSM4nzhVaQ_aztB5p3f";
async function publicFilingsHtml(term: string): Promise<string> {
  const empty = `<p class="text-muted" style="font-size:13px; margin:0;">No public Chapter 11 petition or SEC bankruptcy disclosure naming this company in the filings we monitor. Federal civil suits and state-court matters against a specific company are checked privately for subscribers who save the name in their portfolio.</p>`;
  try {
    const q = `${SUPABASE_REST}?select=filing_type,case_name,court_name,docket_number,date_filed,docket_url&case_name=ilike.*${encodeURIComponent(term.replace(/[%*,()]/g, " ").trim())}*&order=date_filed.desc&limit=10`;
    const r = await fetch(q, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return empty;
    const rows = await r.json() as { filing_type: string; case_name: string; court_name: string | null; docket_number: string | null; date_filed: string; docket_url: string }[];
    if (!rows.length) return empty;
    const ok = (u: string) => u.startsWith("https://www.courtlistener.com/docket/") || u.startsWith("https://www.sec.gov/Archives/edgar/data/");
    return `<ul style="list-style:none; margin:0; padding:0; font-size:13.5px;">` + rows.map((x) =>
      `<li style="padding:10px 0; border-bottom:1px solid var(--border-soft);"><strong>${esc(x.case_name)}</strong> &middot; ${x.filing_type === "sec_8k" ? "SEC Form 8-K, " + esc(x.docket_number) : "Chapter 11 petition, " + esc(x.court_name ?? "")}${x.filing_type !== "sec_8k" && x.docket_number ? ", No. " + esc(x.docket_number) : ""} &middot; filed ${fmtDate(x.date_filed)}${ok(x.docket_url) ? ` &middot; <a href="${esc(x.docket_url)}" target="_blank" rel="noopener noreferrer">${x.filing_type === "sec_8k" ? "filing" : "docket"}</a>` : ""}</li>`).join("") + `</ul>`;
  } catch {
    return empty;
  }
}

// Replace the inner HTML of the element with this id. The element must be
// written as an opening tag followed directly by </tag> (empty) or by a
// previous prerender block, so a re-run replaces rather than appends.
function fill(html: string, id: string, inner: string, file: string): string {
  const open = new RegExp(`(<(\\w+)[^>]*\\bid="${id}"[^>]*>)`);
  const m = html.match(open);
  if (!m || m.index == null) throw new Error(`${file}: no element with id="${id}"`);
  const tag = m[2];
  const start = m.index + m[0].length;
  const marker = `<!--prerender:${id}-->`;
  const endMarker = `<!--/prerender:${id}-->`;
  let end: number;
  if (html.startsWith(marker, start)) {
    end = html.indexOf(endMarker, start);
    if (end < 0) throw new Error(`${file}: unterminated prerender block for ${id}`);
    end += endMarker.length;
  } else if (html.startsWith(`</${tag}>`, start)) {
    end = start;
  } else {
    throw new Error(`${file}: #${id} is neither empty nor a prerender block`);
  }
  return html.slice(0, start) + marker + inner + endMarker + html.slice(end);
}

// Replace the whole content of a <script type="application/ld+json"> element.
// fill() must not be used for these: its <!--prerender--> comment markers end
// up inside the JSON, which makes the block invalid JSON. Google Search
// Console reported exactly that for litigation.html on 2026-12-23
// ("Unparsable structured data: Incorrect value type").
function fillJsonLd(html: string, id: string, value: unknown, file: string): string {
  const re = new RegExp(`(<script[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(</script>)`);
  if (!re.test(html)) throw new Error(`${file}: no script element with id="${id}"`);
  const json = JSON.stringify(value).replace(/</g, "\\u003c");
  return html.replace(re, (_m, open, close) => open + json + close);
}

function setText(html: string, id: string, text: string, file: string): string {
  const re = new RegExp(`(<(\\w+)[^>]*\\bid="${id}"[^>]*>)([^<]*)(</\\2>)`);
  if (!re.test(html)) throw new Error(`${file}: no simple text element with id="${id}"`);
  // A replacement function, not a string: "$1".."$4" are special to
  // String.replace and a text containing e.g. "$170M" would be misread as
  // a backreference (the exact bug found in build_matter_pages.ts /
  // build_record_pages.ts on 2026-10-11, fixed the same way there).
  return html.replace(re, (_, p1, _tag, _inner, p4) => `${p1}${esc(text)}${p4}`);
}

const cases = [...data.cases].sort(byDateDesc);
const states = new Set(data.cases.map((c) => c.state).filter(Boolean));
// D.C. is not a state: counting it as one produced "51 states" (Jeff,
// 2026-09-26: "this make us look like complete idiots").
// Puerto Rico and the other territories are not states either: counting PR
// made "49 states" when only 48 had a matter (found 2026-12-19).
const NOT_STATES: Record<string, string> = { DC: "D.C.", PR: "Puerto Rico", GU: "Guam", VI: "the U.S. Virgin Islands", AS: "American Samoa", MP: "the Northern Mariana Islands" };
const realStates = [...states].filter((s) => !!s && !(s in NOT_STATES)).length;
const withDC = states.has("DC");
const extras = Object.keys(NOT_STATES).filter((k) => states.has(k)).map((k) => NOT_STATES[k]);
const statesLabel = `${realStates} state${realStates === 1 ? "" : "s"}${extras.length ? (extras.length === 1 ? " and " : ", ") + extras.slice(0, -1).join(", ") + (extras.length > 1 ? " and " : "") + extras[extras.length - 1] : ""}`;
const statesShort = withDC ? "States + D.C." : "States";
const written: string[] = [];

// ---- companies.html / judges.html: A-Z link lists -----------------------
// Backlog item 0 (2026-10-09): these lists used to be hand-written, so a
// company or judge the digest added later had no static link and site_audit
// counted its profile page as an orphan (imp-001/imp-002 fixed the lists as
// they stood then; imp-003 moved generation here so a new entry is linked
// automatically as soon as its profile page exists).
async function fileExists(path: string): Promise<boolean> {
  try { await Deno.stat(path); return true; } catch { return false; }
}
async function azList(entries: { name: string; slug?: string }[], prefix: string): Promise<string> {
  const withPages: { name: string; slug: string }[] = [];
  for (const e of entries) {
    if (!e.slug) continue;
    if (await fileExists(`${prefix}-${e.slug}.html`)) withPages.push({ name: e.name, slug: e.slug });
  }
  withPages.sort((a, b) => a.name.localeCompare(b.name));
  return withPages.map((e) => `<a href="${prefix}-${e.slug}.html" style="font-size:12.5px;">${esc(e.name)}</a>`).join("\n      ");
}
{
  const f = "companies.html";
  let h = await Deno.readTextFile(f);
  h = fill(h, "companies-az-list", await azList(data.trackedParties ?? [], "company"), f);
  await Deno.writeTextFile(f, h); written.push(f);
}
{
  const f = "judges.html";
  let h = await Deno.readTextFile(f);
  h = fill(h, "judges-az-list", await azList(data.judges ?? [], "judge"), f);
  await Deno.writeTextFile(f, h); written.push(f);
}

// ---- index.html ---------------------------------------------------------
{
  const f = "index.html";
  let h = await Deno.readTextFile(f);
  h = h.replace(/(<span id="stat-matters" data-count=")\d+(">)\d*(<\/span>)/, `$1${data.cases.length}$2${data.cases.length}$3`);
  h = setText(h, "hero-stat-states", String(realStates), f);
  h = setText(h, "hero-stat-states-label", statesShort, f);
  h = setText(h, "hero-stat-categories", String(data.categories.length), f);
  {
    // The updates button's no-JavaScript label: the date of the latest
    // addition, which stays true until the next build.
    const last = data.lastUpdatedDate || data.cases.map((c) => c.addedDate || "").sort().at(-1) || "";
    const lbl = last ? new Date(last + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
    h = setText(h, "new-today-label", lbl ? `Latest updates · ${lbl}` : "Latest updates", f);
  }
  h = fill(h, "featured-grid", cases.slice(0, 3).map(caseCard).join(""), f);
  // "This week on CREdocket" (2026-11-04): the six newest matters, each
  // with its one-line brief and a link to its page, right under the hero,
  // so a visitor landing on the homepage can scan straight into a case.
  {
    const newest = [...data.cases].sort((a, b) =>
      ((b.addedDate || b.date) + b.date > (a.addedDate || a.date) + a.date ? 1 : -1)).slice(0, 6);
    const catLabel = (id: string) => data.categories.find((k) => k.id === id)?.label ?? id;
    h = fill(h, "this-week-list", newest.map((c) => `
      <a class="this-week-item" href="/matters/${esc(c.id)}.html">
        <span class="this-week-title">${c.title}</span>
        ${c.brief ? `<span class="this-week-brief">${esc(c.brief)}</span>` : ""}
        <span class="this-week-meta">${[c.category ? esc(catLabel(c.category)) : "", fmtDate(c.date)].filter(Boolean).join(" · ")}</span>
      </a>`).join(""), f);
  }
  const words: Record<number, string> = { 6: "Six", 7: "Seven", 8: "Eight", 9: "Nine", 10: "Ten", 11: "Eleven", 12: "Twelve" };
  h = setText(h, "category-count-heading", `${words[data.categories.length] ?? data.categories.length} practice areas, one dashboard`, f);
  h = fill(h, "category-grid", data.categories.map((k) => {
    const n = data.cases.filter((c) => c.category === k.id).length;
    return `<a href="litigation.html?category=${k.id}" class="card in-view" style="display:block;">
        <span class="badge-dot" style="display:inline-block;background:${k.color}; width:10px; height:10px; border-radius:50%; margin-bottom:16px;"></span>
        <h3 style="font-size:1.05rem;">${esc(k.label)}</h3>
        <p class="text-muted mono" style="font-size:12.5px; margin-top:10px;">${n} tracked matter${n === 1 ? "" : "s"}</p>
      </a>`;
  }).join(""), f);
  await Deno.writeTextFile(f, h); written.push(f);
}

// ---- litigation.html: first page of matters, newest first --------------
{
  const f = "litigation.html";
  const PAGE = 24;
  let h = await Deno.readTextFile(f);
  h = setText(h, "results-count", `${data.cases.length} matters`, f);
  // Header stats are baked in so they are right even before (or without)
  // JavaScript; D.C. is counted separately from the states.
  h = setText(h, "stat-tracker-matters", String(data.cases.length), f);
  h = setText(h, "stat-tracker-states", String(realStates), f);
  h = setText(h, "stat-tracker-states-label", statesShort, f);
  h = setText(h, "stat-tracker-categories", String(data.categories.length), f);
  h = fill(h, "case-grid", cases.slice(0, PAGE).map(caseCard).join("") +
    `<p class="text-muted" style="grid-column:1 / -1; font-size:12.5px;">Showing the ${PAGE} most recent of ${data.cases.length} matters. Filters and the full list load with JavaScript.</p>`, f);
  // G46 (playbook, added 2026-12-18): a CollectionPage needs a real
  // dateModified, which a shallow clone's git history can't supply --
  // sourced instead from the data's own freshness (the newest addedDate
  // or date across every tracked matter), the same way build_trackers.ts
  // already computes its own lastUpdated.
  const litigationUpdated = data.cases.map((c) => c.addedDate || c.date).sort().at(-1)!;
  const litigationLd = { "@context": "https://schema.org", "@type": "CollectionPage",
    name: "CRE Litigation Tracker", description: `Search ${data.cases.length} commercial real estate lawsuits, rulings and settlements.`,
    url: "https://credocket.com/litigation.html", dateModified: litigationUpdated };
  h = fillJsonLd(h, "ld-collectionpage", litigationLd, f);
  await Deno.writeTextFile(f, h); written.push(f);
}

// ---- Search titles and descriptions (2026-11-05) --------------------------
// Search Console, last 3 months: judge pages 1,187 impressions at 1.2%
// click-through, company pages 941 at 0.3%, the tracker 2,033 at 1%, with
// titles like "Brightline — CREdocket" that did not say the page lists real
// cases ("brightline docket": 78 impressions, position 6, 0 clicks). Each
// page now gets a title and description built from the matters it lists.
const plain = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
const clipText = (t: string, n: number) => t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
function setHead(html: string, title: string, desc: string): string {
  const t = esc(title), d = esc(desc);
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${t}</title>`)
    .replace(/(<meta name="description" content=")[^"]*"/, (_, p1) => `${p1}${d}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, (_, p1) => `${p1}${t}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, (_, p1) => `${p1}${d}"`)
    .replace(/(<meta name="twitter:title" content=")[^"]*"/, (_, p1) => `${p1}${t}"`)
    .replace(/(<meta name="twitter:description" content=")[^"]*"/, (_, p1) => `${p1}${d}"`);
}
const shortName = (c: Case) => plain(c.seoTitle || c.title).replace(/\s*\(.*$/, "");

// ---- company-*.html: the matter list, dated and with status -------------
for await (const entry of Deno.readDir(".")) {
  if (!entry.isFile || !/^company-.*\.html$/.test(entry.name)) continue;
  const f = entry.name;
  const h0 = await Deno.readTextFile(f);
  const nameM = h0.match(/const COMPANY_NAME = "([^"]+)"/);
  const termM = h0.match(/const MATCH_TERM = (null|"[^"]*")/);
  if (!nameM || !termM) continue;
  const name = nameM[1];
  const term = termM[1] === "null" ? name : JSON.parse(termM[1]);
  const q = term.toLowerCase();
  const matches = data.cases.filter((c) => [c.title, c.summary, (c.tags ?? []).join(" "), c.jurisdiction].join(" ").toLowerCase().includes(q)).sort(byDateDesc);
  const cats = [...new Set(matches.map((c) => c.category).filter(Boolean))];
  const sts = [...new Set(matches.map((c) => c.state).filter(Boolean))];
  const dates = matches.map((c) => c.date).sort();
  const monthYear = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  const stats = `
      <div class="card reveal in-view" style="text-align:center; padding:24px;">
        <div class="mono" style="font-size:2rem; font-weight:600; color:var(--accent);">${matches.length}</div>
        <div class="text-muted" style="font-size:12px; text-transform:uppercase; letter-spacing:0.04em; margin-top:6px;">Matter${matches.length === 1 ? "" : "s"} Tracked</div>
      </div>
      <div class="card reveal in-view" style="padding:24px;">
        <div class="text-muted" style="font-size:12px; text-transform:uppercase; letter-spacing:0.04em; margin-bottom:10px;">Practice Areas</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">${cats.length ? cats.map((id) => { const k = cat(id); return `<span class="badge" style="background:color-mix(in srgb, ${k.color} 16%, transparent); color:${k.color}; border:1px solid color-mix(in srgb, ${k.color} 35%, transparent);">${esc(k.label)}</span>`; }).join("") : `<span class="text-muted" style="font-size:13px;">None yet</span>`}</div>
      </div>
      <div class="card reveal in-view" style="padding:24px;">
        <div class="text-muted" style="font-size:12px; text-transform:uppercase; letter-spacing:0.04em; margin-bottom:6px;">Coverage Window</div>
        <div style="font-size:14px; font-weight:600;">${dates.length ? `${monthYear(dates[0])} &ndash; ${monthYear(dates[dates.length - 1])}` : "&mdash;"}</div>
        <div class="text-muted mono" style="font-size:11.5px; margin-top:6px;">${esc(sts.join(", "))}</div>
      </div>`;
  let h = fill(h0, "cp-stats", stats, f);
  if (matches.length) {
    const n = matches.length;
    h = setHead(h, `${name} Lawsuits & Cases (${n}) — CREdocket`,
      clipText(`${n} commercial real estate ${n === 1 ? "lawsuit or ruling" : "lawsuits and rulings"} involving ${name}: ${matches.slice(0, 2).map(shortName).join("; ")}. Parties, courts, dates and sources.`, 158));
  }
  h = fill(h, "cp-case-grid", matches.length ? matches.map(companyCard).join("") : `<p class="text-secondary">No matters currently tracked for ${esc(name)} &mdash; check back as coverage grows.</p>`, f);
  if (h.includes('id="cp-filings"')) h = fill(h, "cp-filings", await publicFilingsHtml(term), f);
  if (h !== h0) { await Deno.writeTextFile(f, h); written.push(f); }
}

// ---- judge-*.html: search title and description from the judge's matters --
for await (const entry of Deno.readDir(".")) {
  if (!entry.isFile || !/^judge-.*\.html$/.test(entry.name)) continue;
  const f = entry.name;
  const h0 = await Deno.readTextFile(f);
  const m = h0.match(/const JUDGE_NAME = "([^"]+)"/);
  if (!m) continue;
  const name = m[1];
  const j = (data.judges ?? []).find((x) => x.name === name);
  const matches = data.cases.filter((c) => c.judge === name).sort(byDateDesc);
  if (!matches.length) continue;
  const n = matches.length;
  const court = j?.court ? plain(j.court) : "";
  const h = setHead(h0, `Judge ${name}: Real Estate Rulings & Cases — CREdocket`,
    clipText(`${court ? court + ". " : ""}${n} commercial real estate ${n === 1 ? "case" : "cases"} before Judge ${name}: ${matches.slice(0, 2).map(shortName).join("; ")}. Rulings, parties and sources.`, 158));
  if (h !== h0) { await Deno.writeTextFile(f, h); written.push(f); }
}

// ---- litigation.html and judges.html: titles with what the page holds -----
{
  const f = "litigation.html";
  const h0 = await Deno.readTextFile(f);
  const h = setHead(h0, `CRE Litigation Tracker: ${data.cases.length} Lawsuits & Rulings — CREdocket`,
    `Search ${data.cases.length} commercial real estate lawsuits, rulings and settlements: lease disputes, CMBS and bank foreclosures, data center zoning, eminent domain and construction claims, with parties, courts and sources.`);
  if (h !== h0) { await Deno.writeTextFile(f, h); written.push(f); }
}
{
  const f = "judges.html";
  const h0 = await Deno.readTextFile(f);
  const n = (data.judges ?? []).length;
  // The page lists every judge named on a matter (judges.html groups
  // data.cases by c.judge); n of them also have a full profile page. The
  // title said only "${n} Profiles" while the page showed 227 judges.
  const named = new Set(data.cases.map((c) => c.judge).filter(Boolean)).size;
  const h = setHead(h0, `${named} Judges in Commercial Real Estate Cases — CREdocket`,
    `${named} judges who have ruled in commercial real estate lawsuits tracked by CREdocket, ${n} with full profiles, with their courts and every matter before them: leases, foreclosures, zoning, condemnation and construction.`);
  if (h !== h0) { await Deno.writeTextFile(f, h); written.push(f); }
}

// ---- "From the court record" block: index.html + litigation.html -------
// Backlog item 3 (playbook, added 2026-10-09): homepage and litigation.html
// never linked Chapter 11 Watch / Federal Lawsuit Watch outside the nav
// menu. Built from the same JSON the digest writes, so the counts and the
// three newest filings shown are always literally right.
type Filing = { caseName: string; court: string; dateFiled: string; slug: string };
async function newestFilings(path: string): Promise<{ all: Filing[]; newest: Filing[] }> {
  const j = JSON.parse(await Deno.readTextFile(path)) as { filings: Filing[] };
  const newest = [...j.filings].sort((a, b) => b.dateFiled.localeCompare(a.dateFiled)).slice(0, 3);
  return { all: j.filings, newest };
}
function filingCard(label: string, noun: string, newest: Filing[], total: number, prefix: string, href: string): string {
  const items = newest.map((f) => `
      <li style="padding:9px 0; border-bottom:1px solid var(--border-soft);">
        <a href="${prefix}/${esc(f.slug)}.html" style="font-size:13.5px; display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(f.caseName)}</a>
        <div class="text-muted" style="font-size:12px; margin-top:2px;">${esc(f.court)} &middot; filed ${fmtDate(f.dateFiled)}</div>
      </li>`).join("");
  return `
    <div class="card reveal in-view" style="padding:24px;">
      <div class="text-muted" style="font-size:12px; text-transform:uppercase; letter-spacing:0.04em; margin-bottom:10px;">${esc(label)}</div>
      <ul style="list-style:none; margin:0 0 14px; padding:0;">${items}</ul>
      <a href="${href}" class="text-accent" style="display:inline; font-size:13.5px;">See all ${total} ${esc(noun)} &rarr;</a>
    </div>`;
}
{
  const ch11 = await newestFilings("ops/ch11-petitions.json");
  const suits = await newestFilings("ops/federal-suits.json");
  const html = filingCard("Chapter 11 Watch", "Chapter 11 petitions", ch11.newest, ch11.all.length, "chapter-11", "bankruptcy-watch.html") +
    filingCard("Federal Lawsuit Watch", "federal lawsuits", suits.newest, suits.all.length, "federal-cases", "lawsuit-watch.html");
  for (const f of ["index.html", "litigation.html"]) {
    let h = await Deno.readTextFile(f);
    h = fill(h, "court-record-today", html, f);
    await Deno.writeTextFile(f, h); written.push(f);
  }
}

// ---- coverage.html: the coverage math -----------------------------------
{
  const f = "coverage.html";
  let h = await Deno.readTextFile(f);
  // Court names use abbreviations ("U.S.", "S.D.N.Y.", "Bankr."), so no
  // word boundaries here: a "." is not a word character and \b would fail.
  const federalRe = /U\.S\.|United States|Bankr\.|Bankruptcy Court|S\.D\.|N\.D\.|E\.D\.|W\.D\.|(^|[^A-Za-z])D\. ?(Del|N\.J|Mass|Conn|Md|Ariz|Nev|Colo|Minn|Or|Kan|Utah|R\.I|D\.C|Idaho|Neb|Md)|Circuit Court of Appeals|\d(st|nd|rd|th) Cir\.|Fed\. Cl|Federal Claims|Court of International Trade/;
  const federal = data.cases.filter((c) => federalRe.test(c.jurisdiction)).length;
  const docket = data.cases.filter((c) => c.docketUrl).length;
  const lags = data.cases.filter((c) => c.addedDate && c.date).map((c) => (new Date(c.addedDate!).getTime() - new Date(c.date).getTime()) / 86_400_000).filter((d) => d >= 0).sort((a, b) => a - b);
  const median = lags.length ? Math.round(lags[Math.floor(lags.length / 2)]) : null;
  const within7 = lags.length ? Math.round(100 * lags.filter((d) => d <= 7).length / lags.length) : null;
  const stateCounts = new Map<string, number>();
  for (const c of data.cases) if (c.state) stateCounts.set(c.state, (stateCounts.get(c.state) ?? 0) + 1);
  const topStates = [...stateCounts.entries()].sort((a, b) => b[1] - a[1]);
  const catCounts = data.categories.map((k) => [k.label, data.cases.filter((c) => c.category === k.id).length] as const).sort((a, b) => b[1] - a[1]);
  const last30 = data.cases.filter((c) => c.addedDate && (Date.now() - new Date(c.addedDate).getTime()) / 86_400_000 <= 30).length;
  const parties = data.cases.filter((c) => Array.isArray((c as unknown as { parties?: unknown[] }).parties) && ((c as unknown as { parties: unknown[] }).parties).length).length;
  const row = (k: string, v: string, note = "") => `<tr><td style="padding:10px 0; border-bottom:1px solid var(--border-soft);">${k}${note ? `<div class="text-muted" style="font-size:12px; margin-top:2px;">${note}</div>` : ""}</td><td class="mono" style="padding:10px 0; border-bottom:1px solid var(--border-soft); text-align:right; white-space:nowrap; vertical-align:top;">${v}</td></tr>`;
  // The tracker's own freshness was shown here with no staleness check at
  // all, unlike the radar/outcomes rows below -- the one card on this page
  // G7's standing "any live count without a freshness check" sweep had
  // missed. New matters normally land daily or every few days (the digest
  // queues leads; a local session reviews and publishes them), so a short
  // gap is routine; 4 days catches a genuinely stalled pipeline (the kind
  // G32's 44-day-dead feed was) without flagging an ordinary day or two.
  const updateDays = data.lastUpdatedDate ? Math.round((Date.now() - new Date(`${data.lastUpdatedDate}T00:00:00Z`).getTime()) / 86_400_000) : null;
  const updateStale = updateDays != null && updateDays > 4;
  const table = `<table style="width:100%; border-collapse:collapse; font-size:14px;"><tbody>` +
    row("Tracked matters", String(data.cases.length), `Last dataset update ${data.lastUpdatedDate ?? "unknown"}${updateStale ? ` <span style="color:#b45309;">&mdash; ${updateDays} days ago, longer than usual</span>` : ""}; ${last30} added in the last 30 days`) +
    row("Federal court", String(federal), "Read from each matter's court name") +
    row("State court", String(data.cases.length - federal)) +
    row("Docket-linked", `${docket} (${Math.round(100 * docket / data.cases.length)}%)`, "A confirmed link to the actual docket or opinion; every other matter is sourced to reporting") +
    row("Sourced to reporting only", String(data.cases.length - docket)) +
    row("With structured party data", String(parties), "Business and government parties recorded as data, not only in the write-up") +
    row("With a named presiding judge", String(data.cases.filter((c) => c.judge).length), "Only where a source names the judge for that matter") +
    row("With a stated dollar amount", String(data.cases.filter((c) => typeof c.amountUsd === "number").length), "The loan, claim, judgment or settlement figure a source states; never estimated") +
    row("Median lag, event to write-up", median == null ? "n/a" : `${median} days`, within7 == null ? "" : `${within7}% written up within 7 days of the event; the rest are backfilled older matters`) +
    `</tbody></table>`;
  const dense = topStates.slice(0, 8).map(([s, n]) => `${s} ${n}`).join(" · ");
  const thin = topStates.filter(([, n]) => n <= 2).length;
  h = fill(h, "cov-table", table, f);
  h = fill(h, "cov-states", `<p style="font-size:14px; margin:0 0 8px;"><strong>${statesLabel}</strong> have at least one matter. Densest: ${esc(dense)}.</p><p class="text-muted" style="font-size:13px; margin:0;">${thin} of those ${states.size} jurisdictions have two matters or fewer, which is presence, not coverage.</p>`, f);
  h = fill(h, "cov-categories", `<ul style="margin:0; padding-left:18px; font-size:14px;">${catCounts.map(([l, n]) => `<li>${esc(l)}: ${n}</li>`).join("")}</ul>`, f);
  h = setText(h, "cov-generated", `Figures computed from the live dataset on ${new Date().toISOString().slice(0, 10)}.`, f);
  await Deno.writeTextFile(f, h); written.push(f);
}

// ---- coverage.html: Distress Radar & Bank CRE Stress coverage ----------
// Jeff's 2026-11-11 direction made the radar and bank-stress pages
// flagship products; until now coverage.html (subscription-readiness
// checklist items 2/5) described only the litigation tracker above.
{
  const f = "coverage.html";
  let h = await Deno.readTextFile(f);
  try {
    type RadarRec = { kind: string; state?: string };
    const radar = JSON.parse(await Deno.readTextFile("js/radar-data.json")) as { records: RadarRec[]; generated: string };
    const bankData = JSON.parse(await Deno.readTextFile("js/bank-cre.json")) as { quarter: string; asOf: string; banks: { eq: number | null; sh: number }[] };
    const countOf = (k: string) => radar.records.filter((r) => r.kind === k).length;
    const radarStates = new Set(radar.records.map((r) => r.state).filter((s): s is string => !!s && s !== "NA"));
    const hot = bankData.banks.filter((b) => (b.eq ?? 0) >= 300 && b.sh >= 3).length;
    const row = (k: string, v: string, note = "") => `<tr><td style="padding:10px 0; border-bottom:1px solid var(--border-soft);">${k}${note ? `<div class="text-muted" style="font-size:12px; margin-top:2px;">${note}</div>` : ""}</td><td class="mono" style="padding:10px 0; border-bottom:1px solid var(--border-soft); text-align:right; white-space:nowrap; vertical-align:top;">${v}</td></tr>`;
    const table = `<table style="width:100%; border-collapse:collapse; font-size:14px;"><tbody>` +
      row("Real estate Chapter 11 petitions", String(countOf("bankruptcy")), "Every U.S. bankruptcy court") +
      row("Federal CRE-related lawsuits", String(countOf("lawsuit")), "Federal district courts, nationwide") +
      row("Tracker write-ups (lending &amp; foreclosure)", String(countOf("litigation")), "Already counted in the tracker table above, not added again here") +
      row("CMBS loans in default, foreclosure or REO", String(countOf("cmbs")), "SEC-filed CMBS trust remittance reports, nationwide") +
      row("Texas foreclosure-sale postings", String(countOf("foreclosure")), "Bexar, Collin, Dallas, Fort Bend, Harris and Williamson counties only") +
      row("NYC recorded distress deeds", String(countOf("nyc")), "ACRIS; Manhattan and Brooklyn only so far &mdash; Queens, the Bronx and Staten Island are not yet covered") +
      `</tbody></table>`;
    h = fill(h, "cov-radar", table, f);
    const radarDays = Math.round((Date.now() - new Date(`${radar.generated.slice(0, 10)}T00:00:00Z`).getTime()) / 86400000);
    const radarStale = Number.isFinite(radarDays) && radarDays > 2;
    h = fill(h, "cov-radar-states", `<p style="font-size:14px; margin:0;">Radar records exist in <strong>${radarStates.size} states, D.C. and Puerto Rico</strong> combined. Radar data last generated ${esc(radar.generated.slice(0, 10))}${radarStale ? ` <span style="color:#b45309;">&mdash; ${radarDays} days ago, longer than usual</span>` : ""}.</p>`, f);
    h = fill(h, "cov-bank", `<p style="font-size:14px; line-height:1.7; margin:0;">Separately, <strong>${bankData.banks.length} FDIC-insured banks</strong> over $1 billion in assets with at least $100 million of commercial real estate loans are ranked every quarter (most recent: ${esc(bankData.quarter)}, as of ${esc(bankData.asOf)}); <strong>${hot} of them</strong> are both CRE-concentrated and 3%+ noncurrent. See <a href="bank-cre-stress.html">Bank CRE Stress</a> for the full ranking.</p>`, f);
    await Deno.writeTextFile(f, h); written.push(f);
  } catch { /* radar or bank-cre data not present in this checkout */ }
}

// ---- coverage.html: Court Outcomes (opinion-mining) coverage -----------
// outcomes.html's opinion-mining dataset (scripts/mine_opinions.py onward,
// 10,268 written court opinions as of 2026-11-30) was never described on
// coverage.html, the one page subscription-readiness checklist item 5
// (ops/improvement-playbook.md) asks to state coverage depth honestly.
{
  const f = "coverage.html";
  let h = await Deno.readTextFile(f);
  try {
    type OutcomeCat = { cases: number; states: Record<string, unknown>; years: [number, number] };
    const oo = JSON.parse(await Deno.readTextFile("js/opinion-outcomes.json")) as {
      generated: string; opinions: number; minN: number; categories: Record<string, OutcomeCat>;
    };
    const cats = Object.entries(oo.categories);
    const allStates = new Set<string>();
    for (const [, c] of cats) for (const s of Object.keys(c.states)) allStates.add(s);
    const rows = cats.map(([id, c]) => [cat(id).label, c.cases] as const).sort((a, b) => b[1] - a[1]);
    const row = (k: string, v: string, note = "") => `<tr><td style="padding:10px 0; border-bottom:1px solid var(--border-soft);">${k}${note ? `<div class="text-muted" style="font-size:12px; margin-top:2px;">${note}</div>` : ""}</td><td class="mono" style="padding:10px 0; border-bottom:1px solid var(--border-soft); text-align:right; white-space:nowrap; vertical-align:top;">${v}</td></tr>`;
    const table = `<table style="width:100%; border-collapse:collapse; font-size:14px;"><tbody>` +
      row("Written court opinions mined", oo.opinions.toLocaleString("en-US"), "CourtListener's public bulk data, 2000&ndash;2026; totals only, case-level data not published") +
      rows.map(([l, n]) => row(esc(l), n.toLocaleString("en-US"))).join("") +
      `</tbody></table>`;
    h = fill(h, "cov-outcomes", table, f);
    // mine-opinions.yml runs quarterly (2 days after each quarter end) and the
    // outcome extraction itself is a local, manual step, so a 2-day staleness
    // threshold (right for the daily radar/bank-cre jobs above) would mislabel
    // every normal day as stale here -- deliberately not applied (see the
    // 2026-12-12 comment on coverage.html's client-side fallback). But with no
    // ceiling at all, a genuinely dead pipeline (the local step silently never
    // run for months) would never be flagged either. 120 days = one quarter
    // (~91 days) plus a month's buffer for the manual step to catch up.
    const outcomesDays = Math.round((Date.now() - new Date(`${oo.generated.slice(0, 10)}T00:00:00Z`).getTime()) / 86400000);
    const outcomesStale = Number.isFinite(outcomesDays) && outcomesDays > 120;
    h = fill(h, "cov-outcomes-states", `<p style="font-size:14px; margin:0;">At least one opinion exists in <strong>${allStates.size} states</strong>; a state/category only gets its own page at ${oo.minN}+ opinions. Outcome data last generated ${esc(oo.generated)}${outcomesStale ? ` <span style="color:#b45309;">&mdash; ${outcomesDays} days ago, longer than its quarterly refresh should take</span>` : ""}.</p>`, f);
    await Deno.writeTextFile(f, h); written.push(f);
  } catch { /* opinion-outcomes data not present in this checkout */ }
}

// ---- alert-log.html: freshness of the Distress Radar / Bank CRE Stress
// feeds (subscription checklist item 4: "monitoring reliability shown
// publicly ... uptime of the daily jobs"). health_check.py (2026-11-20)
// already alerts Jeff privately if these three jobs fail; this is the
// public-facing counterpart, read from each job's own output file so
// nothing here is hand-typed.
{
  const f = "alert-log.html";
  let h = await Deno.readTextFile(f);
  try {
    const marketPulse = JSON.parse(await Deno.readTextFile("ops/market-pulse.json")) as { generated: string; errors: unknown[] };
    const nyc = JSON.parse(await Deno.readTextFile("ops/nyc-commercial-distress.json")) as { generated: string; acrisThrough: string; filings: unknown[] };
    const radar = JSON.parse(await Deno.readTextFile("js/radar-data.json")) as { generated: string; count: number };
    const row = (job: string, note: string, last: string, status: string) => {
      const days = Math.round((Date.now() - new Date(`${last}T00:00:00Z`).getTime()) / 86400000);
      const stale = !Number.isNaN(days) && days > 2;
      const shown = stale ? `${status} &mdash; ${days} days since last refresh` : status;
      return `<tr><td style="padding:8px 10px 8px 0; border-bottom:1px solid var(--border-soft); vertical-align:top;">${esc(job)}<div class="text-muted" style="font-size:12px; margin-top:2px;">${note}</div></td><td style="padding:8px 10px 8px 0; border-bottom:1px solid var(--border-soft); vertical-align:top; white-space:nowrap;">${esc(last)}</td><td style="padding:8px 10px 8px 0; border-bottom:1px solid var(--border-soft); vertical-align:top;${stale ? " color:#b45309;" : ""}">${shown}</td></tr>`;
    };
    const table = `<div style="overflow-x:auto;"><table style="width:100%; border-collapse:collapse; font-size:13.5px;"><thead><tr><th style="padding:8px 10px 8px 0; border-bottom:1px solid var(--border-soft); text-align:left;">Job</th><th style="padding:8px 10px 8px 0; border-bottom:1px solid var(--border-soft); text-align:left; white-space:nowrap;">Last refreshed</th><th style="padding:8px 10px 8px 0; border-bottom:1px solid var(--border-soft); text-align:left;">Status</th></tr></thead><tbody>` +
      row("Bank CRE Stress credit indicators", "FDIC Call Reports and FRED, via scripts/pull_market_pulse.py", marketPulse.generated.slice(0, 10), marketPulse.errors.length > 0 ? `${marketPulse.errors.length} source error(s) on the last run` : "Clean") +
      row("NYC commercial distress", `ACRIS referee's deeds; city Open Data copy current through ${esc(nyc.acrisThrough)}`, nyc.generated, `${nyc.filings.length} on record`) +
      row("Distress Radar combined feed", "Bankruptcies, federal suits, CMBS defaults, Texas foreclosure postings and NYC deeds, joined by property", radar.generated.slice(0, 10), `${radar.count} records`) +
      `</tbody></table></div>`;
    h = fill(h, "al-flagship-freshness", table, f);
    await Deno.writeTextFile(f, h); written.push(f);
  } catch { /* radar, bank-cre or nyc-distress data not present in this checkout */ }
}

console.log(`prerendered ${written.length} files: ${data.cases.length} matters, ${statesLabel}`);
