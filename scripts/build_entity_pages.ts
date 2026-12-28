// Builds landing pages for the companies, governments and properties that
// appear in more than one tracker matter (2026-10-14):
//   parties/<slug>.html     "<Company>: commercial real estate litigation"
//   properties/<slug>.html  "<Property>: litigation and court record"
//
// Search traffic comes from people looking up a company or a building
// ("LNR Partners lawsuit", "Via Mizner foreclosure"). A matter page answers
// one case; these pages collect every matter about the same company or
// property, plus the federal court records that name it. A page exists only
// when at least two written matters share the party or property, so no page
// is a thin copy of a single matter. Companies with a curated profile
// (RELAW_DATA.trackedParties -> company-<slug>.html) and federal and state
// governments get no page here. js/entity-index.json maps party keys and
// property keys to their pages so matter pages can link to them.
//
// Run by .github/workflows/prerender.yml before build_matter_pages.ts;
// locally:  deno run --allow-read --allow-write scripts/build_entity_pages.ts

type Party = { name: string; role: string };
type Property = { name?: string | null; address?: string | null; city?: string | null; state?: string | null };
type Case = {
  id: string; title: string; category: string; status: string; date: string; addedDate?: string;
  jurisdiction: string; state?: string; summary: string; parties?: Party[]; property?: Property | null;
  amount?: string; propertyType?: string;
};
type Record_ = { caseName: string; court: string; dateFiled: string; slug: string; docketNumber?: string };

const SITE = "https://credocket.com";
const src = await Deno.readTextFile("js/data.js");
const data = new Function(src + "; return RELAW_DATA;")() as {
  categories: { id: string; label: string; color: string }[];
  statuses: { id: string; label: string; color: string }[];
  states: Record<string, string>;
  cases: Case[];
  trackedParties?: { name: string; matchTerm?: string | null; slug: string }[];
};

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const plain = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");
const fmtDate = (iso?: string) => iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
// A matter may have no category (category: null) when none of the tracker's
// categories describes it; every template below leaves the label out then.
const cat = (id: string | null | undefined) => !id ? { id: "", label: "", color: "var(--text-muted)" }
  : data.categories.find((c) => c.id === id) ?? { id, label: id, color: "var(--accent)" };
const status = (id: string) => data.statuses.find((s) => s.id === id) ?? { id, label: id, color: "var(--text-muted)" };
const slugify = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

// Same rule as scripts/build_matter_pages.ts and js/main.js partyKey.
export function partyKey(name: string): string {
  let s = name.toLowerCase().replace(/&/g, "and").replace(/\(.*?\)/g, "").replace(/[.,']/g, "").replace(/\s+/g, " ").trim();
  let prev = "";
  while (prev !== s) {
    prev = s;
    s = s.replace(/\s+(llc|inc|incorporated|corp|corporation|co|company|lp|llp|ltd|na|national association|plc)$/, "").trim();
  }
  return s.replace(/^the\s+/, "");
}
export function propertyKey(p: Property | null | undefined): string {
  if (!p || !p.state || !(p.address || p.name)) return "";
  const base = (p.address || p.name || "").toLowerCase()
    .replace(/\b(street)\b/g, "st").replace(/\b(avenue)\b/g, "ave").replace(/\b(boulevard)\b/g, "blvd").replace(/\b(road)\b/g, "rd")
    .replace(/[^a-z0-9]+/g, " ").trim();
  return base ? `${base}|${p.state.toUpperCase()}` : "";
}

const SOVEREIGN = /^(united states( of america)?|usa|(the )?state of [a-z ]+|(the )?commonwealth of [a-z ]+|(the )?district of columbia)$/;
const curated = (data.trackedParties || []).map((t) => ({ key: partyKey(t.name), term: (t.matchTerm || t.name).toLowerCase(), slug: t.slug }));
const word = (term: string) => new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`);
const curatedFor = (key: string, name: string) =>
  curated.find((t) => t.key === key || word(t.term).test(name.toLowerCase()) || word(partyKey(t.term)).test(key));

// Federal court records that name a party (Chapter 11 Watch and Federal
// Lawsuit Watch pages), matched on either side of the caption.
const records: { rec: Record_; folder: string; keys: string[] }[] = [];
for (const [file, folder] of [["ops/ch11-petitions.json", "chapter-11"], ["ops/federal-suits.json", "federal-cases"]]) {
  try {
    for (const r of JSON.parse(await Deno.readTextFile(file)).filings as Record_[]) {
      records.push({ rec: r, folder, keys: r.caseName.split(/\s+v\.?\s+/i).map((x) => partyKey(x.replace(/,?\s+et al\.?$/i, ""))) });
    }
  } catch { /* file missing: no records */ }
}

// Property-level distress signals (2026-11-06): Texas foreclosure-sale
// notices (scripts/pull_tx_foreclosures.py) and CMBS loan events
// (scripts/pull_cmbs_distress.py). A property with a foreclosure notice gets
// a page; a CMBS property gets one only when another source also names it
// (otherwise its cmbs/ page already is its page).
type Tx = {
  county: string; state: string; saleDate: string; address: string; city: string; zip: string; propertyName: string;
  propertyType: string; use: string; sqft: number | null; units: number | null; yearBuilt: number | null; owner: string;
  lender: string; originalAmount: number | null; parcel: string; parcelUrl: string; matchedBy: string;
  postingUrl: string; postingPage: number | null; postingLabel: string; sourceLabel?: string; docNumber?: string; slug: string; firstSeen: string;
};
type Cmbs = {
  event: string; eventLabel: string; propertyName: string; address: string; city: string; state: string; propertyType: string;
  trust: string; balance: number | null; paymentStatus?: string; reportingPeriodEnd: string; filed: string; slug: string;
};
const readJson = async <T>(path: string, fallback: T): Promise<T> => {
  try { return JSON.parse(await Deno.readTextFile(path)); } catch { return fallback; }
};
const txRows = (await readJson<{ properties: Tx[] }>("ops/tx-foreclosures.json", { properties: [] })).properties;
const cmbsRows = (await readJson<{ events: Cmbs[] }>("ops/cmbs-distress.json", { events: [] })).events;
const ABBR: Record<string, string> = { street: "st", avenue: "ave", boulevard: "blvd", road: "rd", drive: "dr", lane: "ln", parkway: "pkwy",
  highway: "hwy", freeway: "fwy", court: "ct", place: "pl", circle: "cir", trail: "trl", north: "n", south: "s", east: "e", west: "w", suite: "ste" };
// Street address + city + state, normalized, for matching one property across sources.
export function siteKey(address?: string | null, city?: string | null, state?: string | null): string {
  if (!address || !city || !state || !/^\d/.test(address.trim())) return "";
  const a = address.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => ABBR[w] || w).join(" ");
  return `${a}|${city.toLowerCase().replace(/[^a-z]+/g, " ").trim()}|${state.toUpperCase()}`;
}

// Every court and county record that names a business (2026-12-09): federal
// and Chapter 11 captions, state court filings (State Court Watch), Texas
// foreclosure notices (owner of record, lender named) and NYC referee's
// deeds (owner, buyer). A company page collects them with its write-ups, so
// a reader looking up a borrower, lender or sponsor sees every public record
// CREdocket holds in one place. County and appraisal-roll names count only
// when they read as a business (individuals are never listed).
type Hit = { kind: "ch11" | "fed" | "state" | "tx" | "nyc"; role: string; date: string; title: string; href: string; detail: string;
  name: string; docketId?: number | null; external?: boolean; txKey?: string; caseKey: string };
type StateFiling = { court: string; caseType: string; dateFiled: string; caseName: string; plaintiffs: string[]; defendants: string[]; slug: string };
type Nyc = { docTypeLabel: string; recordedDate: string; address: string; borough: string; owner?: string; filer?: string; filerRole?: string;
  amount?: number | null; acrisUrl: string; documentId: string };
const BUSINESS = /\b(llc|l\.?l\.?c|inc|incorporated|corp|corporation|company|co|lp|l\.?p|llp|ltd|trust|bank|bancorp|association|partners|partnership|properties|property|holdings?|capital|realty|fund|funding|group|investments?|ventures?|management|reit|n\.?a|plc|lending|financial|mortgage|servicing|assets?|equities|development|enterprises)\b/i;
// All-caps captions ("B&B REALTY CORP v. STATE FARM ...") read as title case.
const titleCase = (s: string) => /[a-z]{2}/.test(s.replace(/\bv(s)?\.?(?=\s)/g, "")) ? s
  : s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Llc|Lp|Llp|Na|Ii|Iii|Iv|Reit|Usa|Us)\b/g, (m) => m.toUpperCase())
    .replace(/\sVs?\.?(?=\s)/g, " v.").replace(/(?<=\s)(And|Of|The|For|In|At|To|As)(?=\s)/g, (m) => m.toLowerCase());
// "Wilmington Trust, N.A., as trustee for the holders of ..." -> "Wilmington Trust, N.A."
export function cleanName(raw: string): string {
  return String(raw || "").replace(/,?\s+(?:solely\s+)?(?:as|in its capacity as)\s+(?:successor\s+)?(?:trustee|servicer|special servicer|agent|administrative agent|receiver|indenture trustee)\b.*$/i, "")
    .replace(/\s+d\/?b\/?a\s+.*$/i, "").replace(/,?\s+et\.?\s*al\.?,?$/i, "").replace(/\s+/g, " ").trim();
}
const hitMap = new Map<string, Hit[]>();
function addHit(raw: string, h: Omit<Hit, "name" | "caseKey"> & { caseKey?: string }, needsBusiness: boolean) {
  const name = cleanName(raw);
  if (!name || (needsBusiness && !BUSINESS.test(name))) return;
  const k = partyKey(name);
  if (k.length < 4 || SOVEREIGN.test(k)) return;
  hitMap.set(k, [...(hitMap.get(k) || []), { ...h, name, caseKey: h.caseKey || h.href }]);
}
const shortCourt = (c: string) => c.replace(/^United States Bankruptcy Court,\s*/, "Bankruptcy Court, ").replace(/^District Court,\s*/, "U.S. District Court, ");
for (const { rec, folder } of records) {
  const href = `/${folder}/${rec.slug}.html`, docketId = (rec as Record_ & { docketId?: number | null }).docketId ?? null;
  // CourtListener sometimes holds two dockets for one case; the court and
  // case number identify the case.
  // The leading office code ("1:" vs "2:") changes when a case moves between
  // a district's offices, and judge initials trail some numbers.
  const caseKey = `${(rec as Record_ & { courtId?: string }).courtId || rec.court}|${String(rec.docketNumber || rec.slug).toLowerCase().replace(/^\d+:/, "").replace(/-[a-z]{2,4}(-[a-z]{2,4})*$/, "")}`;
  const base = { date: rec.dateFiled, title: titleCase(rec.caseName), href, detail: `${shortCourt(rec.court)} · No. ${rec.docketNumber || ""}`, docketId, caseKey };
  if (folder === "chapter-11") { addHit(rec.caseName, { ...base, kind: "ch11", role: "Debtor" }, false); continue; }
  const sides = rec.caseName.split(/\s+v(?:s)?\.?\s+/i);
  if (sides.length !== 2) continue;
  addHit(sides[0], { ...base, kind: "fed", role: "Plaintiff" }, false);
  addHit(sides[1], { ...base, kind: "fed", role: "Defendant" }, false);
}
for (const f of (await readJson<{ filings: StateFiling[] }>("ops/state-filings.json", { filings: [] })).filings) {
  const base = { kind: "state" as const, date: f.dateFiled, title: titleCase(f.caseName), href: `/state-cases/${f.slug}.html`, detail: `${f.caseType} · ${f.court}` };
  for (const n of f.plaintiffs || []) addHit(n, { ...base, role: "Plaintiff" }, true);
  for (const n of f.defendants || []) addHit(n, { ...base, role: "Defendant" }, true);
}
for (const t of txRows) {
  const base = { kind: "tx" as const, date: t.saleDate, title: titleCase(t.propertyName || t.address) + `, ${titleCase(t.city)}, TX`,
    href: "/texas-foreclosures.html", detail: `${t.county} County notice of trustee's sale, sale date ${fmtDate(t.saleDate)}`, txKey: `${t.county}:${t.parcel}` };
  if (t.owner) addHit(t.owner, { ...base, role: "Owner on the appraisal roll" }, true);
  if (t.lender) addHit(t.lender, { ...base, role: "Lender named in the notice" }, true);
}
for (const n of (await readJson<{ filings: Nyc[] }>("ops/nyc-commercial-distress.json", { filings: [] })).filings) {
  const base = { kind: "nyc" as const, date: n.recordedDate, title: `${titleCase(n.address)}, ${n.borough}, NY`, href: n.acrisUrl, external: true,
    detail: `${n.docTypeLabel}, recorded ${fmtDate(n.recordedDate)}` };
  if (n.owner) addHit(n.owner, { ...base, role: "Owner before the referee's sale" }, true);
  if (n.filer && /grantee|buyer/i.test(n.filerRole || "")) addHit(n.filer, { ...base, role: "Buyer at the referee's sale" }, true);
}

type Group = { kind: "party" | "property"; key: string; name: string; cases: Case[]; slug: string; roles: Map<string, number>; recs: typeof records;
  tx?: Tx[]; cmbs?: Cmbs[]; owner?: string; where?: string; hits?: Hit[] };
const groups: Group[] = [];

const byParty = new Map<string, { names: Map<string, number>; roles: Map<string, number>; ids: Set<string> }>();
for (const c of data.cases) {
  for (const p of c.parties || []) {
    const k = partyKey(p.name);
    if (k.length < 4 || SOVEREIGN.test(k)) continue;
    const e = byParty.get(k) || { names: new Map(), roles: new Map(), ids: new Set() };
    e.names.set(p.name, (e.names.get(p.name) || 0) + 1);
    if (p.role) e.roles.set(p.role, (e.roles.get(p.role) || 0) + 1);
    e.ids.add(c.id);
    byParty.set(k, e);
  }
}
const docketOf = (u?: string) => Number(/courtlistener\.com\/docket\/(\d+)\//.exec(u || "")?.[1] || 0) || null;
for (const key of new Set([...byParty.keys(), ...hitMap.keys()])) {
  const e = byParty.get(key);
  const cases = e ? data.cases.filter((c) => e.ids.has(c.id)) : [];
  // A court record that a write-up already covers is the same case: the
  // write-up links to it, so it is neither counted nor listed twice.
  const covered = new Set(cases.map((c) => docketOf((c as Case & { docketUrl?: string }).docketUrl)).filter(Boolean));
  const seenHit = new Set<string>();
  const hits = (hitMap.get(key) || []).filter((h) => {
    const id = `${h.caseKey}|${h.role}`;
    if (seenHit.has(id) || (h.docketId && covered.has(h.docketId))) return false;
    seenHit.add(id);
    return true;
  }).sort((a, b) => (b.date > a.date ? 1 : -1));
  if (cases.length + new Set(hits.map((h) => h.caseKey)).size < 2) continue;
  const names = e ? [...e.names.entries()] : [];
  const name = names.length
    ? names.sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0]
    : titleCase((hits.find((h) => /[a-z]/.test(h.name)) || hits[0]).name);
  if (curatedFor(key, name)) continue;
  groups.push({ kind: "party", key, name, cases, slug: slugify(name), roles: e?.roles || new Map(), recs: [], hits });
}

const byProp = new Map<string, Case[]>();
for (const c of data.cases) {
  const k = propertyKey(c.property);
  if (k) byProp.set(k, [...(byProp.get(k) || []), c]);
}
for (const [key, cs] of byProp) {
  if (cs.length < 2) continue;
  const p = cs.find((c) => c.property?.name)?.property || cs[0].property!;
  const label = p.name && p.address ? `${p.name}, ${p.address}` : (p.name || p.address)!;
  const where = [p.city, p.state].filter(Boolean).join(", ");
  groups.push({ kind: "property", key, name: label, cases: cs, slug: slugify(`${p.name || p.address} ${p.city || ""} ${p.state}`), roles: new Map(),
    recs: [], ...(where ? { where } : {}) } as Group);
}
{
  const sites = new Map<string, { tx: Tx[]; cmbs: Cmbs[]; cases: Case[] }>();
  const site = (k: string) => sites.get(k) || sites.set(k, { tx: [], cmbs: [], cases: [] }).get(k)!;
  for (const r of txRows) { const k = siteKey(r.address, r.city, r.state); if (k) site(k).tx.push(r); }
  for (const r of cmbsRows) { const k = siteKey(r.address, r.city, r.state); if (k && sites.has(k)) site(k).cmbs.push(r); }
  for (const c of data.cases) { const k = siteKey(c.property?.address, c.property?.city, c.property?.state); if (k && sites.has(k)) site(k).cases.push(c); }
  for (const r of cmbsRows) {
    const k = siteKey(r.address, r.city, r.state);
    if (k && !sites.has(k) && data.cases.some((c) => siteKey(c.property?.address, c.property?.city, c.property?.state) === k)) {
      site(k).cmbs.push(r);
      for (const c of data.cases) if (siteKey(c.property?.address, c.property?.city, c.property?.state) === k) site(k).cases.push(c);
    }
  }
  for (const [k, s] of sites) {
    if (!s.tx.length && !(s.cmbs.length && s.cases.length)) continue;
    // A tracker property page for the same building absorbs the signals.
    const existing = groups.find((g) => g.kind === "property" && s.cases.length && g.cases.some((c) => s.cases.includes(c)));
    const t = [...s.tx].sort((a, b) => (b.saleDate > a.saleDate ? 1 : -1))[0];
    const c0 = s.cmbs[0];
    if (existing) { existing.tx = s.tx; existing.cmbs = s.cmbs; existing.owner = t?.owner; continue; }
    const nm = t?.propertyName || c0?.propertyName || s.cases.find((c) => c.property?.name)?.property?.name || "";
    const addr = t?.address || c0?.address || s.cases[0]?.property?.address || "";
    const city = t?.city || c0?.city || s.cases[0]?.property?.city || "", st = t?.state || c0?.state || s.cases[0]?.property?.state || "";
    groups.push({ kind: "property", key: k, name: nm ? `${nm}, ${addr}` : addr, cases: s.cases, slug: slugify(`${nm || addr} ${city} ${st}`),
      roles: new Map(), recs: t?.owner ? records.filter((r) => r.keys.includes(partyKey(t.owner))) : [], tx: s.tx, cmbs: s.cmbs,
      owner: t?.owner, where: `${city}, ${st}` });
  }
}
for (const g of groups) g.cases.sort((a, b) => (b.date > a.date ? 1 : -1));
// Two parties that appear in exactly the same matters (a borrower and its
// affiliate, REIT I and REIT II), or a party whose matters are exactly one
// property's, would get identical pages; keep one (the property page, else
// the shorter name's) and point the other party's key at it.
const aliases = new Map<string, Group>();
{
  // A property page covering the same matters wins over a party page.
  const bySet = new Map<string, Group>();
  for (const g of groups) if (g.kind === "property") bySet.set(g.cases.map((c) => c.id).sort().join(","), g);
  for (const g of [...groups].sort((a, b) => a.name.length - b.name.length)) {
    if (g.kind !== "party") continue;
    const sig = g.cases.map((c) => c.id).sort().join(",") + (g.hits?.length ? `|${g.hits.map((h) => h.href).sort().join(",")}` : "");
    const kept = bySet.get(sig);
    if (kept) { aliases.set(g.key, kept); groups.splice(groups.indexOf(g), 1); } else bySet.set(sig, g);
  }
}

// Page shell: the alert log's head, nav, footer and shell scripts, as in
// build_matter_pages.ts.
const tpl = await Deno.readTextFile("alert-log.html");
const absolutize = (h: string) => h.replace(/(href|src)="(?!https?:|\/|#|mailto:|tel:|data:)([^"]+)"/g, '$1="/$2"');
let head = absolutize(tpl.slice(0, tpl.indexOf('<main id="main-content"')));
let tail = tpl.slice(tpl.indexOf("</main>") + "</main>".length);
tail = tail.replace(/<script src="js\/data(?:-lite)?\.js"><\/script>\s*<script>[\s\S]*?<\/script>/, "")
  .replace(/<script src="js\/(glossary-tooltip|trending|search)\.js"><\/script>\s*/g, "")
  .replace(/\s*<a href="alert-log\.html" class="active">/, '\n        <a href="alert-log.html">')
  .replace('<script src="js/main.js"></script>', '<script src="js/main.js"></script>\n<script src="js/newsletter-form.js"></script>');
if (/js\/data(?:-lite)?\.js/.test(tail)) throw new Error("template tail still loads the dataset");
tail = absolutize(tail);

const pageUrl = (g: Group) => `${SITE}/${g.kind === "party" ? "parties" : "properties"}/${g.slug}.html`;
const states = (g: Group) => [...new Set(g.cases.map((c) => (c.state && data.states[c.state]) || c.state).filter(Boolean))];

function headFor(g: Group, title: string, desc: string): string {
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "CollectionPage", name: title, description: desc, url: pageUrl(g),
        mainEntity: { "@type": "ItemList", itemListElement: [
          ...g.cases.map((c) => ({ url: `${SITE}/matters/${c.id}.html`, name: clip(plain(c.title), 110) })),
          ...[...new Map((g.hits || []).filter((h) => h.href.startsWith("/") && h.kind !== "tx").map((h) => [h.href, h])).values()]
            .map((h) => ({ url: `${SITE}${h.href}`, name: clip(h.title, 110) })),
        ].map((x, i) => ({ "@type": "ListItem", position: i + 1, ...x })) } },
      ...(g.tx?.length ? [{ "@type": "Place", name: g.name, address: { "@type": "PostalAddress", streetAddress: g.tx[0].address,
        addressLocality: g.tx[0].city, addressRegion: "TX", postalCode: g.tx[0].zip, addressCountry: "US" } }] : []),
      { "@type": "BreadcrumbList", itemListElement: [
        g.tx?.length ? { "@type": "ListItem", position: 1, name: "Texas Foreclosure Sales", item: `${SITE}/texas-foreclosures.html` }
          : g.hits?.length ? { "@type": "ListItem", position: 1, name: "Distress Radar", item: `${SITE}/distress-radar.html` }
          : { "@type": "ListItem", position: 1, name: "Litigation Tracker", item: `${SITE}/litigation.html` },
        { "@type": "ListItem", position: 2, name: clip(g.name, 110), item: pageUrl(g) }] },
    ],
  };
  return head
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)} — CREdocket</title>`)
    .replace(/(<meta name="description" content=")[^"]*"/, (_, p1) => `${p1}${esc(desc)}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, (_, p1) => `${p1}${esc(title)}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, (_, p1) => `${p1}${esc(desc)}"`)
    .replace(/(<meta name="twitter:title" content=")[^"]*"/, (_, p1) => `${p1}${esc(title)}"`)
    .replace(/(<meta name="twitter:description" content=")[^"]*"/, (_, p1) => `${p1}${esc(desc)}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, (_, p1) => `${p1}${pageUrl(g)}"`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, (_, p1) => `${p1}${pageUrl(g)}"`)
    .replace("</head>", `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n  </head>`);
}

// Tracker matters, federal records naming the party or owner, and the
// newsletter sign-up, shared by both page kinds.
function sharedBlocks(g: Group) {
  const items = g.cases.map((c) => {
    const s = status(c.status), k = cat(c.category);
    return `
      <li class="card entity-matter">
        <div class="entity-matter-meta" style="display:flex; flex-wrap:wrap; gap:6px 14px; font-size:13px; color:var(--text-muted); margin-bottom:8px;"><span>${esc(fmtDate(c.date))}</span>${k.label ? `<span>${esc(k.label)}</span>` : ""}<span style="color:${s.color}">${esc(s.label)}</span>${c.state ? `<span>${esc(c.state)}</span>` : ""}</div>
        <h2 class="matter-h2"><a href="/matters/${esc(c.id)}.html">${esc(plain(c.title))}</a></h2>
        <p class="text-secondary">${esc(clip(plain(c.summary), 420))}</p>
      </li>`;
  }).join("");
  const recs = g.recs.sort((a, b) => (b.rec.dateFiled > a.rec.dateFiled ? 1 : -1)).slice(0, 20);
  const recList = recs.length ? `
    <h2 class="matter-h2" style="margin-top:40px;">Federal court records naming ${esc(g.kind === "party" ? g.name : g.owner || g.name)}</h2>
    <p class="text-secondary">Filings found in federal court records (Chapter 11 Watch and Federal Lawsuit Watch), shown from the court record only.</p>
    <ul class="matter-related">${recs.map((r) => `
      <li><a href="/${r.folder}/${esc(r.rec.slug)}.html">${esc(r.rec.caseName)}</a><span>${esc(fmtDate(r.rec.dateFiled))} · ${esc(r.rec.court)}</span></li>`).join("")}
    </ul>` : "";
  const cta = `<div class="card matter-cta" style="margin-top:40px;">
      <div class="eyebrow">Free weekly email</div>
      <h2 class="matter-h2">The CRE Distress Brief, every Monday</h2>
      <form class="gate-form" data-newsletter-form data-newsletter-source="${g.kind}:${esc(g.slug).slice(0, 40)}" novalidate>
        <label class="sr-only" for="entity-nl-email">Email address</label>
        <input type="email" id="entity-nl-email" autocomplete="email" placeholder="you@company.com" />
        <button type="submit" class="btn btn-primary btn-sm">Subscribe</button>
      </form>
      <p class="gate-form-status" data-newsletter-status role="status"></p>
    </div>`;
  const foot = `<p class="text-muted matter-foot">CREdocket summarizes public ${g.tx?.length || g.cmbs?.length ? "court, county and SEC records" : "court records"} and reporting; see our <a href="/methodology.html#standards">sourcing standards</a> and <a href="/corrections.html">corrections log</a>. Not legal advice.</p>`;
  return { items, recList, cta, foot };
}

const money = (n: number | null | undefined) => (n ? "$" + Math.round(n).toLocaleString("en-US") : "");
const longDay = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const TODAY = new Date().toISOString().slice(0, 10);

// A property with a foreclosure-sale notice or a CMBS loan event: what the
// appraisal roll says the property is, each distress record with a link to
// its public source, then any tracker matters and federal records naming the
// owner of record.
function signalMain(g: Group): { title: string; desc: string; html: string } {
  const tx = [...(g.tx || [])].sort((a, b) => (b.saleDate > a.saleDate ? 1 : -1));
  const cmbs = [...(g.cmbs || [])].sort((a, b) => (b.filed > a.filed ? 1 : -1));
  const t = tx[0];
  const kinds = [tx.length ? "Foreclosure Sale Notice" : "", cmbs.length ? "CMBS Loan Distress" : "", g.cases.length ? "Litigation" : ""].filter(Boolean);
  const title = `${g.name}${g.where && !g.name.includes(g.where) ? ` (${g.where})` : ""}: ${kinds.join(" and ")}`;
  const upcoming = t && t.saleDate >= TODAY;
  const intro = t
    ? `The ${esc(t.county)} County Clerk posted a notice that this ${esc((t.propertyType || t.use || "commercial").toLowerCase())} property ${upcoming ? "is scheduled to be" : "was scheduled to be"} sold at a trustee's foreclosure sale on ${esc(longDay(t.saleDate))}. A posted sale can be postponed or called off before it happens, for example if the loan is brought current or the owner files for bankruptcy.`
    : `This property's loan is in a CMBS trust whose servicer reports it ${esc(cmbs[0].eventLabel.toLowerCase())}.`;
  const desc = clip(plain(t
    ? `${g.name}, ${g.where}: posted for a trustee's foreclosure sale on ${fmtDate(t.saleDate)}${t.lender ? `; lender named in the notice: ${t.lender}` : ""}. ${t.use ? `${t.use} property` : ""}${t.sqft ? `, ${t.sqft.toLocaleString("en-US")} sq ft` : ""}${t.units && ["Multifamily", "Senior Living"].includes(t.propertyType) ? `, ${t.units} units` : ""}.`
    : `${g.name}, ${g.where}: CMBS loan ${cmbs[0].eventLabel.toLowerCase()} (${cmbs[0].trust}).`), 300);
  const fact = (k: string, v: string) => v ? `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>` : "";
  const facts = t ? [
    fact("Address", esc(`${t.address}, ${t.city}, TX ${t.zip}`.trim())),
    fact("Use (appraisal district)", esc(t.use)),
    fact("Property type", esc(t.propertyType)),
    fact("Building area", t.sqft ? `${t.sqft.toLocaleString("en-US")} sq ft` : ""),
    fact(t.propertyType === "Hospitality" ? "Rooms" : "Units", t.units && ["Multifamily", "Senior Living", "Hospitality"].includes(t.propertyType) ? String(t.units) : ""),
    fact("Year built", t.yearBuilt ? String(t.yearBuilt) : ""),
    fact("Owner on the appraisal roll", esc(t.owner)),
    fact("Appraisal record", t.parcelUrl ? `<a href="${esc(t.parcelUrl)}" rel="nofollow noopener" target="_blank">${esc(t.county)} CAD account ${esc(t.parcel)}</a>` : `${esc(t.county)} CAD account ${esc(t.parcel)}`),
  ].join("") : "";
  const txItems = tx.map((r) => `
      <li class="card entity-matter">
        <div class="entity-matter-meta" style="display:flex; flex-wrap:wrap; gap:6px 14px; font-size:13px; color:var(--text-muted); margin-bottom:8px;"><span>Sale date ${esc(fmtDate(r.saleDate))}</span><span>Notice of trustee's sale</span><span>${esc(r.county)} County, TX</span></div>
        <h2 class="matter-h2">${r.saleDate >= TODAY ? "Scheduled" : "Posted"} for foreclosure sale ${esc(fmtDate(r.saleDate))}</h2>
        <p class="text-secondary">${[r.lender ? `Lender named in the notice: ${esc(r.lender)}.` : "", r.originalAmount ? `Original loan amount: ${money(r.originalAmount)}.` : "",
          `Texas trustee's sales are held on the first Tuesday of the month, between 10 a.m. and 4 p.m., at the place the county designates.`].filter(Boolean).join(" ")}</p>
        <p class="text-muted" style="font-size:13px;">Source: <a href="${esc(r.postingUrl)}${r.postingPage ? `#page=${r.postingPage}` : ""}" rel="nofollow noopener" target="_blank">${r.sourceLabel ? esc(r.sourceLabel) : `${esc(r.county)} County Clerk notice${r.docNumber ? ` ${esc(r.docNumber)}` : ""}${r.postingPage ? `, page ${r.postingPage}` : ""}`}</a>. Matched to the appraisal roll by ${esc(r.matchedBy)}.</p>
      </li>`).join("");
  const cmbsItems = cmbs.map((r) => `
      <li class="card entity-matter">
        <div class="entity-matter-meta" style="display:flex; flex-wrap:wrap; gap:6px 14px; font-size:13px; color:var(--text-muted); margin-bottom:8px;"><span>Reported ${esc(fmtDate(r.filed))}</span><span>CMBS loan</span></div>
        <h2 class="matter-h2"><a href="/cmbs/${esc(r.slug)}.html">${esc(r.eventLabel)}: ${esc(r.trust)}</a></h2>
        <p class="text-secondary">${[r.balance ? `Loan balance ${money(r.balance)}.` : "", r.paymentStatus ? `Payment status: ${esc(r.paymentStatus)}.` : ""].filter(Boolean).join(" ")}</p>
      </li>`).join("");
  const { items, recList, cta, foot } = sharedBlocks(g);
  const html = `<main id="main-content" tabindex="-1">

<header class="page-header matter-header">
  <div class="container" style="max-width:860px;">
    <nav class="matter-crumbs" aria-label="Breadcrumb"><a href="/texas-foreclosures.html">Texas Foreclosure Sales</a><span aria-hidden="true">/</span><span>Properties</span></nav>
    <h1 style="font-size:clamp(1.8rem,3.4vw,2.6rem);">${esc(title)}</h1>
    <p class="lede mt-16">${intro}</p>
  </div>
</header>

<section class="section-tight">
  <div class="container" style="max-width:860px;">
    ${facts ? `<dl class="card matter-meta-grid" style="display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:14px 24px; margin-bottom:32px;">${facts}</dl>` : ""}
    <ul class="entity-matters" style="list-style:none; padding:0; display:grid; gap:16px;">${txItems}${cmbsItems}${items}
    </ul>
    ${recList}
    ${cta}
    ${foot}
  </div>
</section>

</main>`;
  return { title, desc, html };
}

// A company or agency: its write-ups, then every court and county record
// naming it, each with the role the record gives it. Only what the records
// state; no characterization of the company.
const HIT_KIND: Record<Hit["kind"], { one: string; many: string; head: string; title: string }> = {
  ch11: { one: "Chapter 11 case", many: "Chapter 11 cases", head: "Chapter 11 cases", title: "Bankruptcy" },
  fed: { one: "federal lawsuit", many: "federal lawsuits", head: "Federal lawsuits", title: "Lawsuit" },
  state: { one: "state court case", many: "state court cases", head: "State court cases", title: "Lawsuit" },
  tx: { one: "Texas foreclosure notice", many: "Texas foreclosure notices", head: "Texas foreclosure notices", title: "Foreclosure" },
  nyc: { one: "NYC referee's deed", many: "NYC referee's deeds", head: "NYC referee's deeds", title: "Foreclosure" },
};
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
function partyMain(g: Group): { title: string; desc: string; html: string } {
  const hits = g.hits || [];
  if (!hits.length) return mainFor(g, true);
  const n = g.cases.length;
  const byKind = new Map<Hit["kind"], Hit[]>();
  for (const h of hits) byKind.set(h.kind, [...(byKind.get(h.kind) || []), h]);
  const parts: string[] = [];
  if (n) parts.push(count(n, "CREdocket write-up", "CREdocket write-ups"));
  for (const [k, hs] of byKind) {
    const roles = new Map<string, number>();
    for (const h of hs) roles.set(h.role.toLowerCase(), (roles.get(h.role.toLowerCase()) || 0) + 1);
    const cases = new Set(hs.map((h) => h.caseKey)).size;
    parts.push(`${count(cases, HIT_KIND[k].one, HIT_KIND[k].many)}${roles.size ? ` (${[...roles].map(([r, c]) => cases > 1 || roles.size > 1 ? `${r} in ${c}` : r).join(", ")})` : ""}`);
  }
  const dates = [...g.cases.map((c) => c.date), ...hits.map((h) => h.date)].filter(Boolean).sort();
  const total = n + new Set(hits.map((h) => h.caseKey)).size;
  const kindsInTitle = [...new Set([...(n ? ["Lawsuit"] : []), ...[...byKind.keys()].map((k) => HIT_KIND[k].title)])]
    .sort((a, b) => ["Lawsuit", "Bankruptcy", "Foreclosure"].indexOf(a) - ["Lawsuit", "Bankruptcy", "Foreclosure"].indexOf(b));
  const title = `${g.name}: ${kindsInTitle.length > 1 ? kindsInTitle.slice(0, -1).join(", ") + " and " + kindsInTitle.at(-1) : kindsInTitle[0]} Records`;
  const listText = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0];
  const intro = `${esc(g.name)} is named in ${total} public record${total === 1 ? "" : "s"} CREdocket tracks: ${esc(listText)}, dated ${esc(fmtDate(dates[0]))} to ${esc(fmtDate(dates.at(-1)))}.`;
  const desc = clip(plain(`${g.name}: ${listText} in commercial real estate court and property records tracked by CREdocket, ${fmtDate(dates[0])} to ${fmtDate(dates.at(-1))}.`), 300);
  const hitHref = (h: Hit) => h.kind === "tx" && h.txKey && index.tx[h.txKey] ? index.tx[h.txKey] : h.href;
  const sections = [...byKind].map(([k, hs]) => `
    <h2 class="matter-h2" style="margin-top:36px;">${esc(HIT_KIND[k].head)}</h2>
    <ul class="matter-related">${[...new Map(hs.map((h) => [`${h.caseKey}|${h.role}`, h])).values()].map((h) => `
      <li><a href="${esc(hitHref(h))}"${h.external ? ' rel="nofollow noopener" target="_blank"' : ""}>${esc(h.title)}</a><span>${esc(h.role)} · ${esc(h.detail)}${h.kind === "tx" || h.kind === "nyc" ? "" : ` · ${esc(fmtDate(h.date))}`}</span></li>`).join("")}
    </ul>`).join("");
  const { items, cta, foot } = sharedBlocks(g);
  const watch = `<div class="card matter-cta entity-watch" style="margin-top:36px;" data-flag-name="${esc(g.name)}">
      <div class="eyebrow">Free alert</div>
      <h2 class="matter-h2">Get an email when ${esc(g.name)} shows up in a new record</h2>
      <p class="text-secondary">New Chapter 11 filings, lawsuits, foreclosure notices and deeds naming it, in your morning email. Names you watch are private to your account.</p>
      <form class="gate-form" data-flag-form novalidate>
        <label class="sr-only" for="entity-flag-email">Email address</label>
        <input type="email" id="entity-flag-email" autocomplete="email" placeholder="you@company.com" />
        <button type="submit" class="btn btn-primary btn-sm">Watch this name</button>
      </form>
      <p class="gate-form-status" data-flag-status role="status"></p>
    </div>`;
  const html = `<main id="main-content" tabindex="-1">

<header class="page-header matter-header">
  <div class="container" style="max-width:860px;">
    <nav class="matter-crumbs" aria-label="Breadcrumb"><a href="/distress-radar.html">Distress Radar</a><span aria-hidden="true">/</span><span>Companies</span></nav>
    <h1 style="font-size:clamp(1.8rem,3.4vw,2.6rem);">${esc(title)}</h1>
    <p class="lede mt-16">${intro}</p>
    <p class="text-muted" style="font-size:13px; margin-top:10px;">A listing reflects a public filing, notice or report. It is not a finding that any party did anything wrong or cannot pay its debts.</p>
  </div>
</header>

<section class="section-tight">
  <div class="container" style="max-width:860px;">
    ${n ? `<h2 class="matter-h2">CREdocket write-ups</h2>
    <ul class="entity-matters" style="list-style:none; padding:0; display:grid; gap:16px;">${items}
    </ul>` : ""}
    ${sections}
    ${watch}
    ${cta}
    ${foot.replace("public court records", "public court, county and property records")}
  </div>
</section>

</main>`;
  return { title, desc, html };
}

function mainFor(g: Group, plainParty = false): { title: string; desc: string; html: string } {
  const n = g.cases.length;
  if (g.kind === "party" && !plainParty) return partyMain(g);
  if (g.tx?.length || g.cmbs?.length) return signalMain(g);
  const first = g.cases[n - 1].date, last = g.cases[0].date;
  const st = states(g);
  const cats = [...new Set(g.cases.map((c) => cat(c.category).label.toLowerCase()).filter(Boolean))];
  const where = g.where;
  const title = g.kind === "party" ? `${g.name}: Commercial Real Estate Litigation` : `${g.name}${where && !g.name.includes(where) ? ` (${where})` : ""}: Litigation`;
  const roles = [...g.roles.entries()].sort((a, b) => b[1] - a[1]).map(([r, k]) => `${r.toLowerCase()} in ${k}`).join(", ");
  const intro = g.kind === "party"
    ? `CREdocket tracks ${n} commercial real estate matters involving ${esc(g.name)}${roles ? ` (${esc(roles)})` : ""}, dated ${fmtDate(first)} to ${fmtDate(last)}${st.length ? `, in ${esc(st.join(", "))}` : ""}. Types: ${esc(cats.join(", "))}.`
    : `CREdocket tracks ${n} matters about this property, dated ${fmtDate(first)} to ${fmtDate(last)}. Types: ${esc(cats.join(", "))}.`;
  const desc = clip(`${g.kind === "party" ? g.name : "This property"}: ${n} commercial real estate matters tracked by CREdocket — ${g.cases.slice(0, 3).map((c) => plain(c.title)).join("; ")}`, 300);
  const { items, recList, cta, foot } = sharedBlocks(g);
  const html = `<main id="main-content" tabindex="-1">

<header class="page-header matter-header">
  <div class="container" style="max-width:860px;">
    <nav class="matter-crumbs" aria-label="Breadcrumb"><a href="/litigation.html">Litigation Tracker</a><span aria-hidden="true">/</span><span>${g.kind === "party" ? "Companies and agencies" : "Properties"}</span></nav>
    <h1 style="font-size:clamp(1.8rem,3.4vw,2.6rem);">${esc(title)}</h1>
    <p class="lede mt-16">${intro}</p>
  </div>
</header>

<section class="section-tight">
  <div class="container" style="max-width:860px;">
    <ul class="entity-matters" style="list-style:none; padding:0; display:grid; gap:16px;">${items}
    </ul>
    ${recList}
    ${cta}
    ${foot}
  </div>
</section>

</main>`;
  return { title, desc, html };
}

// tx: parcel -> page and cmbs: event slug -> page let the Texas foreclosure
// list and the CMBS pages link to a property's page.
// records: court-record page -> the company pages for the parties it names
// (build_record_pages.ts and build_state_pages.ts link them).
const index: { parties: Record<string, string>; properties: Record<string, string>; tx: Record<string, string>; cmbs: Record<string, string>;
  records: Record<string, { name: string; page: string }[]> } = { parties: {}, properties: {}, tx: {}, cmbs: {}, records: {} };
const keep = new Set<string>();
const used = new Set<string>();
for (const folder of ["parties", "properties"]) await Deno.mkdir(folder, { recursive: true });
// Every page's path first, so a company page can link a Texas notice to
// its property page whichever is written first.
const fileOf = new Map<Group, string>();
for (const g of groups) {
  while (used.has(`${g.kind}/${g.slug}`)) g.slug += "-2";
  used.add(`${g.kind}/${g.slug}`);
  const file = `${g.kind === "party" ? "parties" : "properties"}/${g.slug}.html`;
  fileOf.set(g, file);
  index[g.kind === "party" ? "parties" : "properties"][g.key] = `/${file}`;
  for (const r of g.tx || []) index.tx[`${r.county}:${r.parcel}`] = `/${file}`;
  for (const r of g.cmbs || []) index.cmbs[r.slug] = `/${file}`;
  for (const h of g.hits || []) {
    if (h.external || !/^\/(chapter-11|federal-cases|state-cases)\//.test(h.href)) continue;
    const list = (index.records[h.href] ||= []);
    if (!list.some((x) => x.page === `/${file}`)) list.push({ name: g.name, page: `/${file}` });
  }
}
for (const g of groups) {
  const file = fileOf.get(g)!;
  const { title, desc, html } = mainFor(g);
  await Deno.writeTextFile(file, headFor(g, title, desc) + html + tail);
  keep.add(file);
}
let removed = 0;
for (const folder of ["parties", "properties"]) {
  for await (const e of Deno.readDir(folder)) {
    const file = `${folder}/${e.name}`;
    if (e.isFile && e.name.endsWith(".html") && !keep.has(file)) { await Deno.remove(file); removed++; }
  }
}
for (const [key, g] of aliases) index.parties[key] = g.kind === "party" ? index.parties[g.key] : index.properties[g.key];
// Parties with a curated profile link to it from matter pages.
for (const [key, e] of byParty) {
  const name = [...e.names.keys()][0];
  const t = curatedFor(key, name);
  if (!t || index.parties[key]) continue;
  try { await Deno.stat(`company-${t.slug}.html`); index.parties[key] = `/company-${t.slug}.html`; } catch { /* no page */ }
}
await Deno.writeTextFile("js/entity-index.json", JSON.stringify(index, null, 1) + "\n");
console.log(`${keep.size} entity pages written (${[...keep].filter((f) => f.startsWith("parties/")).length} party, ${[...keep].filter((f) => f.startsWith("properties/")).length} property), ${removed} removed`);
