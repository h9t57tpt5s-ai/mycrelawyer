// Builds the court-record pages: one static page per record and the list
// page that links them all (2026-10-07).
//
//   Chapter 11 petitions   ops/ch11-petitions.json -> chapter-11/<slug>.html, bankruptcy-watch.html
//   Federal civil lawsuits ops/federal-suits.json  -> federal-cases/<slug>.html, lawsuit-watch.html
//   Supreme Court dockets  ops/scotus-cases.json   -> their own short list on lawsuit-watch.html (no pages)
//
// Search visitors arrive looking for a specific business. Each page carries
// only what the federal court record shows (parties as captioned, court,
// case number, date, docket link), the latest orders and outcomes the daily
// docket job found (ops/ch11-activity.json, ops/suit-activity.json), a
// "follow this case" box, links to other filings naming the same business,
// and any CREdocket write-up of it. Nothing is written about a party beyond
// the record. scripts/ingest_court_filings.py decides what is commercial
// real estate (is_cre_debtor, is_cre_suit). Pages for records no longer
// listed are deleted.
//
// Run by .github/workflows/prerender.yml; locally:
//   deno run --allow-read --allow-write scripts/build_record_pages.ts

type Rec = {
  caseName: string; court: string; courtId: string; docketNumber: string; dateFiled: string;
  docketUrl: string; docketId: number | null; slug: string; suitNature?: string; cause?: string;
};
type Entry = { date: string | null; number: number | string | null; text: string; url?: string | null; ruling?: boolean };
type Docket = { entries?: Entry[]; dateTerminated?: string | null; lastEntryDate?: string | null; checkedAt?: string };
type Activity = { updatedAt?: string; dockets?: Record<string, Docket> };
type Case = { id: string; title: string; date: string; addedDate?: string; state?: string; brief?: string; docketUrl?: string; parties?: { name: string }[] };

const SITE = "https://credocket.com";
const readJson = async <T>(p: string, fallback: T): Promise<T> => {
  try { return JSON.parse(await Deno.readTextFile(p)); } catch { return fallback; }
};
const recs = async (p: string) => (await readJson<{ filings: Rec[] }>(p, { filings: [] })).filings
  .filter((r) => r.slug && /^[a-z0-9-]+$/.test(r.slug));
const src = await Deno.readTextFile("js/data.js");
const relaw = new Function(src + "; return RELAW_DATA;")();
const cases: Case[] = relaw.cases;
const stateCode = new Map<string, string>(Object.entries(relaw.states as Record<string, string>).map(([code, name]) => [name.toLowerCase(), code]));

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const fmtDate = (iso?: string | null) => iso ? new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const shortDate = (iso?: string | null) => iso ? new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const longDay = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const isCourtListener = (u?: string | null) => !!u && /^https:\/\/www\.courtlistener\.com\//.test(u);
const clipText = (t: string, n: number) => t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
const plainTitle = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');

// "United States Bankruptcy Court, S.D. Texas" / "District Court, S.D. Florida" -> "S.D. Texas" / "S.D. Florida"
const district = (court: string) => court.replace(/^(United States )?(Bankruptcy|District) Court,?\s*(for the\s*)?/i, "").replace(/\.$/, "").trim() || court;
const bankruptcyCourt = (court: string) => `U.S. Bankruptcy Court, ${district(court)}`;
const civilCourt = (r: Rec) => r.courtId === "uscfc" ? "U.S. Court of Federal Claims" : `U.S. District Court, ${district(r.court)}`;

// Same normalization as build_matter_pages.ts partyKey.
function partyKey(name: string): string {
  let s = name.toLowerCase().replace(/&/g, "and").replace(/\(.*?\)/g, "").replace(/[.,']/g, "").replace(/\s+/g, " ").trim();
  let prev = "";
  while (prev !== s) {
    prev = s;
    s = s.replace(/\s+(llc|inc|incorporated|corp|corporation|co|company|lp|llp|lllp|ltd|na|national association|plc|limited liability company|limited partnership|a limited partnership|et al)$/, "").trim();
  }
  return s.replace(/^the\s+/, "");
}
// Trailing series numbers too, so "… REIT, Inc." and "… REIT II, Inc." read as one family.
const familyKey = (name: string) => partyKey(name).replace(/\s+(i{1,3}|iv|vi{0,3}|ix|x{1,3}|\d{1,3})$/, "");
const sides = (caseName: string) => {
  const p = caseName.split(/\s+v(?:s)?\.?\s+/i);
  return (p.length === 2 ? p : [caseName]).map((x) => x.replace(/,?\s+et\.?\s*al\.?,?$/i, "").trim());
};
// Banks, trustees and governments sit on so many cases that linking by them is noise.
const tooCommon = /\b(bank|trust company|trustee|national association|united states|city of|county|state of|department|wells fargo|u\.?s\.? bank|federal national mortgage|fannie mae|federal home loan|freddie mac|insurance)\b/i;

const KINDS = {
  ch11: {
    file: "ops/ch11-petitions.json", activityFile: "ops/ch11-activity.json", dir: "chapter-11",
    listPage: "bankruptcy-watch.html", listName: "Chapter 11 Watch", marker: "ch11", noun: "petitions",
  },
  suit: {
    file: "ops/federal-suits.json", activityFile: "ops/suit-activity.json", dir: "federal-cases",
    listPage: "lawsuit-watch.html", listName: "Federal Lawsuit Watch", marker: "suit", noun: "cases",
  },
} as const;
type Kind = keyof typeof KINDS;

const data: Record<Kind, Rec[]> = { ch11: await recs(KINDS.ch11.file), suit: await recs(KINDS.suit.file) };
const activity: Record<Kind, Activity> = {
  ch11: await readJson<Activity>(KINDS.ch11.activityFile, {}),
  suit: await readJson<Activity>(KINDS.suit.activityFile, {}),
};
const docketOf = (k: Kind, r: Rec): Docket => (r.docketId && activity[k].dockets?.[String(r.docketId)]) || {};
const pagePath = (k: Kind, r: Rec) => `/${KINDS[k].dir}/${r.slug}.html`;
const pageUrl = (k: Kind, r: Rec) => SITE + pagePath(k, r);
const partyNames = (k: Kind, r: Rec) => k === "ch11" ? [r.caseName] : sides(r.caseName);
// Company pages for the parties this record names (scripts/build_entity_pages.ts).
const entityRecords = (await readJson<{ records?: Record<string, { name: string; page: string }[]> }>("js/entity-index.json", {})).records || {};
const companyLinks = (path: string) => (entityRecords[path] || []).length
  ? `<p class="body-text"><strong>Every record naming ${entityRecords[path].length === 1 ? "this party" : "these parties"}:</strong> ${entityRecords[path].map((x) => `<a href="${esc(x.page)}">${esc(x.name)}</a>`).join("; ")}</p>`
  : "";

// Every party key -> the records (of both kinds) that name it.
const byParty = new Map<string, { k: Kind; r: Rec }[]>();
for (const k of Object.keys(KINDS) as Kind[]) {
  for (const r of data[k]) {
    for (const n of partyNames(k, r)) {
      if (tooCommon.test(n)) continue;
      const key = familyKey(n);
      if (key.length < 4) continue;
      const list = byParty.get(key) || [];
      list.push({ k, r });
      byParty.set(key, list);
    }
  }
}

// Tracker coverage: a write-up of this same case (same CourtListener
// docket), and other matters that name a party (live-145 names the
// American Hospitality Properties REITs).
const docketIdRe = /courtlistener\.com\/docket\/(\d+)\//;
function coverage(k: Kind, r: Rec): { sameCase?: Case; involving: Case[] } {
  const keys = new Set(partyNames(k, r).filter((n) => !tooCommon.test(n)).map(partyKey));
  const sameCase = cases.find((c) => !!r.docketId && docketIdRe.exec(c.docketUrl || "")?.[1] === String(r.docketId));
  const involving = cases.filter((c) => c !== sameCase && (c.parties || []).some((x) => keys.has(partyKey(x.name))));
  return { sameCase, involving };
}

// Page shell: the same one the matter pages use (alert log's head, nav,
// footer), links made absolute, the dataset loader removed.
const tpl = await Deno.readTextFile("alert-log.html");
const absolutize = (h: string) => h.replace(/(href|src)="(?!https?:|\/|#|mailto:|tel:|data:)([^"]+)"/g, '$1="/$2"');
let head = tpl.slice(0, tpl.indexOf('<main id="main-content"'));
let tail = tpl.slice(tpl.indexOf("</main>") + "</main>".length);
tail = tail.replace(/<script src="js\/data(?:-lite)?\.js"><\/script>\s*<script>[\s\S]*?<\/script>/, "")
  .replace(/<script src="js\/(glossary-tooltip|trending|search)\.js"><\/script>\s*/g, "")
  .replace(/\s*<a href="alert-log\.html" class="active">/, '\n        <a href="alert-log.html">');
if (/js\/data(?:-lite)?\.js/.test(tail)) throw new Error("template tail still loads the dataset");
tail = tail.replace("<script src=\"js/main.js\"></script>", '<script src="js/main.js"></script>\n<script src="js/matter-page.js"></script>\n<script src="/js/top-search.js"></script>');
head = absolutize(head);
tail = absolutize(tail);

// What differs between the two kinds of page.
function words(k: Kind, r: Rec) {
  if (k === "ch11") {
    const court = bankruptcyCourt(r.court);
    return {
      title: `${r.caseName} — Chapter 11 case, ${district(r.court)} — CREdocket`,
      desc: clipText(`A Chapter 11 bankruptcy case for ${r.caseName} opened in the ${court} on ${fmtDate(r.dateFiled)} (case no. ${r.docketNumber}). Court record, latest orders and case alerts.`, 300),
      name: `${r.caseName} — Chapter 11 case`, badge: "Chapter 11 case", court,
      meta: [["Debtor", esc(r.caseName)], ["Court", esc(court)], ["Case number", esc(r.docketNumber)], ["Case opened", esc(fmtDate(r.dateFiled))], ["Chapter", "11"]] as [string, string][],
      intro: `<p class="body-text">A Chapter 11 bankruptcy case for ${esc(r.caseName)} was opened in the ${esc(court)} on ${esc(fmtDate(r.dateFiled))}, case no. ${esc(r.docketNumber)}, according to the federal court record.</p>
    <p class="body-text">It is on CREdocket's <a href="/bankruptcy-watch.html">Chapter 11 Watch</a> because the debtor's name indicates a commercial real estate owner, developer or single-property company. That is a reading of the name only; the docket shows the property, the lenders and the debts. If this debtor is your borrower, tenant, landlord or counterparty, the automatic stay generally took effect when the petition was filed.</p>`,
      followLabel: `${r.caseName} (Chapter 11, ${district(r.court)})`, mailSubject: `${r.caseName} — Chapter 11`,
      contact: `${r.caseName} (Chapter 11, ${r.docketNumber})`,
      foot: "CREdocket lists business debtors only and adds nothing about the debtor beyond the record.",
    };
  }
  const court = civilCourt(r);
  const kind = r.suitNature ? r.suitNature.replace(/^\d+\s+/, "") : "";
  return {
    title: `${r.caseName} — ${r.courtId === "uscfc" ? "Court of Federal Claims" : district(r.court)} lawsuit — CREdocket`,
    desc: clipText(`${r.caseName}: a federal lawsuit filed in the ${court} on ${fmtDate(r.dateFiled)} (case no. ${r.docketNumber}). Court record, latest orders and case alerts.`, 300),
    name: r.caseName, badge: "Federal lawsuit", court,
    meta: [["Court", esc(court)], ["Case number", esc(r.docketNumber)], ["Filed", esc(fmtDate(r.dateFiled))],
      ["Nature of suit", esc(kind)], ["Cause", esc(r.cause || "")]] as [string, string][],
    intro: `<p class="body-text">${esc(r.caseName)} was filed in the ${esc(court)} on ${esc(fmtDate(r.dateFiled))}, case no. ${esc(r.docketNumber)}${kind ? `, as a "${esc(kind)}" case` : ""}, according to the federal court record.</p>
    <p class="body-text">It is on CREdocket's <a href="/lawsuit-watch.html">Federal Lawsuit Watch</a> because both sides are businesses or governments and a party's name indicates a commercial real estate owner, developer, hotel or property company (or it is a real property foreclosure or lease case between businesses). That is a reading of the caption only; the complaint on the docket says what the dispute is about.</p>`,
    followLabel: `${r.caseName} (${r.docketNumber})`, mailSubject: r.caseName,
    contact: `${r.caseName} (${r.docketNumber})`,
    foot: "CREdocket lists cases between businesses or governments only and adds nothing about the parties beyond the record.",
  };
}

function headFor(k: Kind, r: Rec): string {
  const w = words(k, r), d = docketOf(k, r), url = pageUrl(k, r);
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage", name: w.name, description: w.desc, url,
        datePublished: r.dateFiled, dateModified: [r.dateFiled, d.lastEntryDate || ""].sort().at(-1),
        about: partyNames(k, r).map((n) => ({ "@type": "Organization", name: n })),
        publisher: { "@type": "Organization", name: "CREdocket", url: SITE },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: KINDS[k].listName, item: `${SITE}/${KINDS[k].listPage}` },
          { "@type": "ListItem", position: 2, name: r.caseName, item: url },
        ],
      },
    ],
  };
  // Replacement STRINGS are not safe here: "$1" etc. are special to
  // String.replace, and a description containing a dollar figure like
  // "$170M" gets misread as a backreference, splicing a second meta tag
  // into the attribute value (found in 31 published pages, 2026-10-11).
  // Replacement FUNCTIONS return their value verbatim, with no such
  // reinterpretation.
  return head
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(w.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*"/, (_, p1) => `${p1}${esc(w.desc)}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, (_, p1) => `${p1}${esc(w.title)}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, (_, p1) => `${p1}${esc(w.desc)}"`)
    .replace(/(<meta name="twitter:title" content=")[^"]*"/, (_, p1) => `${p1}${esc(w.title)}"`)
    .replace(/(<meta name="twitter:description" content=")[^"]*"/, (_, p1) => `${p1}${esc(w.desc)}"`)
    .replace(/(<meta property="og:type" content=")[^"]*"/, (_, p1) => `${p1}article"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, (_, p1) => `${p1}${url}"`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, (_, p1) => `${p1}${url}"`)
    .replace("</head>", `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n  </head>`);
}

const byDate = (a: Rec, b: Rec) => (b.dateFiled > a.dateFiled ? 1 : b.dateFiled < a.dateFiled ? -1 : a.caseName.localeCompare(b.caseName));
const list = (items: { k: Kind; r: Rec }[]) => items.map(({ k, r }) => `
          <li><a href="${esc(pagePath(k, r))}">${esc(r.caseName)}</a><span>${esc(shortDate(r.dateFiled))} · ${k === "ch11" ? "Chapter 11, " : ""}${esc(r.courtId === "uscfc" ? "Court of Federal Claims" : district(r.court))}</span></li>`).join("");

// Search at the top of every write-up (2026-12-17): readers who search
// usually stay, and the only search box sat at the very bottom. js/top-search.js
// loads the site search on first use; without JavaScript it goes to the tracker.
const TOP_SEARCH = `<form class="matter-top-search" data-top-search action="/litigation.html" method="get" role="search">
      <label class="sr-only" for="matter-top-q">Search CREdocket</label>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      <input id="matter-top-q" name="q" type="search" placeholder="Search companies, properties, courts…" autocomplete="off" />
    </form>`;
// "Follow" buttons for each business a page names (2026-12-17): signed-in
// readers opened a second page in 70 in 100 visits against 8 signed out; one
// click turns a name into a morning-email alert (js/auth.js wireFlagChips).
const NOT_FOLLOWABLE = /^(city|county|town|village|state|commonwealth|people|united states|u\.s\.|department|board|borough|township|district)\b/i;
function followChips(names: string[]): string {
  const list = [...new Set(names.map((n) => String(n || "").trim()).filter((n) => n.length > 2 && !NOT_FOLLOWABLE.test(n)))].slice(0, 4);
  if (!list.length) return "";
  return `<div class="follow-chips" data-flag-chips>
      <span class="follow-chips-label">Get an email when a new filing names</span>
      ${list.map((n) => `<button type="button" class="follow-chip" data-flag-chip="${esc(n)}">+ ${esc(n)}</button>`).join("")}
      <form class="gate-form follow-chips-form" data-flag-chip-form hidden novalidate>
        <label class="sr-only" for="follow-chips-email">Email address</label>
        <input type="email" id="follow-chips-email" autocomplete="email" placeholder="you@company.com" />
        <button type="submit" class="btn btn-primary btn-sm">Email me a sign-in link</button>
      </form>
      <p class="gate-form-status" data-flag-chip-status role="status"></p>
    </div>`;
}

function mainFor(k: Kind, r: Rec): string {
  const w = words(k, r), d = docketOf(k, r);
  const entries = (d.entries || []).slice(0, 8);
  const tracked = !!d.checkedAt, closed = d.dateTerminated;
  const self = (x: { k: Kind; r: Rec }) => x.k === k && x.r === r;
  const seen = new Set<Rec>([r]);
  const related: { k: Kind; r: Rec }[] = [];
  for (const n of partyNames(k, r)) {
    for (const x of byParty.get(familyKey(n)) || []) {
      if (!self(x) && !seen.has(x.r)) { seen.add(x.r); related.push(x); }
    }
  }
  related.sort((a, b) => byDate(a.r, b.r));
  const mine = data[k].map((x) => ({ k, r: x }));
  const sameCourt = mine.filter((x) => !seen.has(x.r) && x.r.courtId === r.courtId).sort((a, b) => byDate(a.r, b.r)).slice(0, 5);
  sameCourt.forEach((x) => seen.add(x.r));
  const recent = mine.filter((x) => !seen.has(x.r)).sort((a, b) => byDate(a.r, b.r)).slice(0, 6);
  const cov = coverage(k, r);
  // Write-ups from the same state (2026-12-17): 94 in 100 visitors who
  // landed on a record page left without a second page; the page offered
  // only other bare filings. "N.D. Alabama" -> AL; none for the Court of
  // Federal Claims.
  const code = r.courtId === "uscfc" ? undefined : stateCode.get(district(r.court).replace(/^([NSEWMC]\.\s*)?D\.\s*/, "").trim().toLowerCase());
  const covered = new Set([cov.sameCase, ...cov.involving].filter(Boolean));
  const stateWriteups = code ? cases.filter((c) => c.state === code && !covered.has(c))
    .sort((a, b) => ((b.addedDate || b.date) > (a.addedDate || a.date) ? 1 : -1)).slice(0, 4) : [];
  const stateLabel = code ? (relaw.states as Record<string, string>)[code] : "";
  const follow = r.docketId ? { docketId: r.docketId, label: w.followLabel.slice(0, 200), path: pagePath(k, r) } : null;
  const share = encodeURIComponent(pageUrl(k, r));
  const meta = [...w.meta, ["Docket status", closed ? `Closed ${esc(fmtDate(closed))}` : tracked ? "Open" : ""] as [string, string]];
  const crumb = r.courtId === "uscfc" ? "Court of Federal Claims" : district(r.court);
  return `<main id="main-content" tabindex="-1">

<header class="page-header matter-header">
  <div class="container" style="max-width:860px;">
    <nav class="matter-crumbs" aria-label="Breadcrumb"><a href="/${KINDS[k].listPage}">${KINDS[k].listName}</a><span aria-hidden="true">/</span><span>${esc(crumb)}</span></nav>
    <h1 style="font-size:clamp(1.8rem,3.4vw,2.6rem);">${esc(r.caseName)}</h1>
    <div class="matter-badges">
      <span class="badge"><span class="badge-dot" style="background:var(--accent)"></span>${w.badge}</span>
      <span class="status-pill"><span class="dot" style="background:${closed ? "var(--text-muted)" : "var(--accent)"}"></span>${closed ? "Closed" : "Filed " + esc(shortDate(r.dateFiled))}</span>
    </div>
    ${TOP_SEARCH}
  </div>
</header>

<section class="section-tight">
  <div class="container" style="max-width:860px;">
    <div class="detail-meta-grid matter-meta">
      ${meta.filter(([, v]) => v).map(([l, v]) => `<div><div class="label">${l}</div><div class="value">${v}</div></div>`).join("\n      ")}
    </div>
    ${followChips(partyNames(k, r))}

    ${w.intro}
    ${cov.sameCase ? `<p class="body-text"><strong>CREdocket write-up of this case:</strong> <a href="/matters/${esc(cov.sameCase.id)}.html">${esc(plainTitle(cov.sameCase.title))}</a></p>` : ""}
    ${cov.involving.length ? `<p class="body-text"><strong>Other CREdocket matters naming ${k === "ch11" ? esc(r.caseName) : "these parties"}:</strong> ${cov.involving.map((c) => `<a href="/matters/${esc(c.id)}.html">${esc(plainTitle(c.title))}</a>`).join("; ")}</p>` : ""}
    ${companyLinks(pagePath(k, r))}
    <div class="matter-sources">${isCourtListener(r.docketUrl) ? `<a href="${esc(r.docketUrl)}" target="_blank" rel="noopener">Court docket (CourtListener) ↗</a>` : ""}</div>

    <h2 class="matter-h2" style="margin-top:32px;">Latest orders and rulings</h2>
    ${closed ? `<p class="docket-activity-closed">The docket shows this case closed on ${esc(fmtDate(closed))}.</p>` : ""}
    ${entries.length ? `<ul class="docket-activity-list">${entries.map((e) => `
      <li><span class="docket-activity-date">${esc(shortDate(e.date))}</span><span class="docket-activity-text">${e.ruling ? '<span class="docket-activity-flag">Ruling</span>' : ""}${isCourtListener(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.text || "Docket entry")}</a>` : esc(e.text || "Docket entry")}${e.number ? ` <span class="docket-activity-no">No. ${esc(e.number)}</span>` : ""}</span></li>`).join("")}
    </ul>` : `<p class="text-secondary">${tracked ? "No orders or rulings have reached CourtListener's archive yet." : "Not checked yet."}</p>`}
    <p class="text-secondary docket-activity-note">Orders, judgments, dismissals and closings from the docket via CourtListener${tracked ? `, checked ${esc(shortDate(d.checkedAt))}` : ""}. CREdocket checks each case daily for its first 30 days, and for as long as anyone follows it. Entries reach CourtListener with some delay, and not every entry does.</p>

    <div class="matter-cta-row">
      ${follow ? `<div class="card matter-cta" data-follow-box data-follow="${esc(JSON.stringify(follow))}">
        <div class="eyebrow">Alerts</div>
        <h2 class="matter-h2">Email me when the court rules in this case</h2>
        <p class="text-secondary">One email when an order, judgment, dismissal or closing appears on this docket. Free account; stop any time.</p>
        <form class="gate-form" data-follow-form novalidate>
          <label class="sr-only" for="follow-email">Email address</label>
          <input type="email" id="follow-email" autocomplete="email" placeholder="you@company.com" />
          <button type="submit" class="btn btn-primary btn-sm">Follow this case</button>
        </form>
        <p class="gate-form-status" data-follow-status role="status"></p>
      </div>` : ""}
      <div class="card matter-cta">
        <div class="eyebrow">Case Value Calculator · free beta</div>
        <h2 class="matter-h2">Facing a dispute like this one?</h2>
        <p class="text-secondary">Get a damages range for your own facts, with the reasoning and the cases behind it.</p>
        <a class="btn btn-ghost btn-sm" href="/case-valuation.html">Estimate your case</a>
      </div>
    </div>

    ${stateWriteups.length ? `<h2 class="matter-h2" style="margin-top:32px;">CREdocket write-ups on ${esc(stateLabel)} commercial real estate cases</h2>
    <ul class="matter-related">${stateWriteups.map((c) => `
      <li><a href="/matters/${esc(c.id)}.html">${esc(plainTitle(c.title))}</a><span>${esc(shortDate(c.date))}${c.brief ? ` · ${esc(clipText(plainTitle(c.brief), 110))}` : ""}</span></li>`).join("")}
    </ul>
    <p class="matter-entity-link"><a href="/litigation.html?state=${esc(code)}">Every ${esc(stateLabel)} matter on the Litigation Tracker →</a></p>` : ""}

    <div class="matter-share">
      <span class="label">Share</span>
      <button type="button" class="btn btn-ghost btn-sm" id="matter-copy" data-url="${esc(pageUrl(k, r))}">Copy link</button>
      <a class="btn btn-ghost btn-sm" href="https://www.linkedin.com/sharing/share-offsite/?url=${share}" target="_blank" rel="noopener">LinkedIn</a>
      <a class="btn btn-ghost btn-sm" href="mailto:?subject=${encodeURIComponent(w.mailSubject)}&amp;body=${share}">Email</a>
    </div>

    ${related.length ? `<h2 class="matter-h2" style="margin-top:40px;">Other filings naming ${k === "ch11" ? "this debtor" : "these parties"}</h2>
    <ul class="matter-related">${list(related.slice(0, 10))}
    </ul>` : ""}
    ${sameCourt.length ? `<h2 class="matter-h2" style="margin-top:32px;">Other recent ${KINDS[k].noun} in the ${esc(crumb)}</h2>
    <ul class="matter-related">${list(sameCourt)}
    </ul>` : ""}
    <h2 class="matter-h2" style="margin-top:32px;">Recent on ${KINDS[k].listName}</h2>
    <ul class="matter-related">${list(recent)}
    </ul>
    <p class="text-muted matter-foot">From the federal court record via CourtListener and the RECAP Archive, a project of the nonprofit Free Law Project. ${w.foot} Not legal advice. Something wrong here? <a href="/contact.html?matter=${encodeURIComponent(w.contact)}">Tell us</a> and we will correct it.</p>
  </div>
</section>

</main>`;
}

// The list page: every record and its link, baked into the HTML so search
// engines and readers without JavaScript see it all.
function listHtml(k: Kind): string {
  let last = "";
  return data[k].slice().sort(byDate).map((r) => {
    const headRow = r.dateFiled !== last ? `<div class="ch11-day mono">${esc(longDay(r.dateFiled))}</div>\n` : "";
    last = r.dateFiled;
    const d = docketOf(k, r);
    const latest = (d.entries || [])[0];
    const court = k === "ch11" ? bankruptcyCourt(r.court) : civilCourt(r);
    return `${headRow}<div class="ch11-row" data-ch11-row data-search="${esc((r.caseName + " " + r.court + " " + r.docketNumber).toLowerCase())}">
  <div style="min-width:0;">
    <a class="ch11-name" href="${KINDS[k].dir}/${esc(r.slug)}.html">${esc(r.caseName)}</a>
    <div class="ch11-court">${esc(court)} · No. ${esc(r.docketNumber)}${d.dateTerminated ? ` · <strong>closed ${esc(shortDate(d.dateTerminated))}</strong>` : latest && latest.ruling ? ` · latest: ${esc(latest.text.slice(0, 70))}${latest.text.length > 70 ? "…" : ""}` : ""}</div>
  </div>
  ${isCourtListener(r.docketUrl) ? `<a href="${esc(r.docketUrl)}" target="_blank" rel="noopener noreferrer" class="ch11-docket">Docket</a>` : ""}
</div>`;
  }).join("\n");
}

for (const k of Object.keys(KINDS) as Kind[]) {
  const cfg = KINDS[k];
  await Deno.mkdir(cfg.dir, { recursive: true });
  const keep = new Set<string>();
  for (const r of data[k]) {
    const file = `${cfg.dir}/${r.slug}.html`;
    keep.add(file);
    await Deno.writeTextFile(file, headFor(k, r) + mainFor(k, r) + tail);
  }
  let removed = 0;
  for await (const e of Deno.readDir(cfg.dir)) {
    const file = `${cfg.dir}/${e.name}`;
    if (e.isFile && e.name.endsWith(".html") && !keep.has(file)) { await Deno.remove(file); removed++; }
  }
  const page = await Deno.readTextFile(cfg.listPage);
  const start = `<!-- ${cfg.marker}:list:start -->`, end = `<!-- ${cfg.marker}:list:end -->`;
  if (!page.includes(start) || !page.includes(end)) throw new Error(`${cfg.listPage} is missing the ${cfg.marker}:list markers`);
  const earliest = data[k].map((r) => r.dateFiled).sort()[0];
  const updated = page
    .replace(new RegExp(`${start}[\\s\\S]*?${end}`), `${start}\n${data[k].length ? listHtml(k) : `<p class="text-secondary" style="padding:24px;">No ${cfg.noun} listed yet.</p>`}\n${end}`)
    .replace(new RegExp(`<span id="${cfg.marker}-count">[^<]*</span>`), `<span id="${cfg.marker}-count">${data[k].length.toLocaleString("en-US")}</span>`)
    .replace(new RegExp(`<span id="${cfg.marker}-range">[^<]*</span>`), `<span id="${cfg.marker}-range">${earliest ? "since " + esc(fmtDate(earliest)) : ""}</span>`);
  await Deno.writeTextFile(cfg.listPage, updated);
  console.log(`${cfg.dir}: ${keep.size} pages written, ${removed} removed; ${cfg.listPage} lists ${data[k].length}`);
}

// Supreme Court dockets (2026-12-22). A docket there is a petition or
// application in a case that began in a lower court, never a new lawsuit, so
// these rows are kept out of the lawsuit list, its count and the
// federal-cases/ pages: they get a short list of their own on Federal Lawsuit
// Watch that says what they are. dateFiled is the day the Court docketed the
// matter. scripts/ingest_court_filings.py (is_cre_scotus_case) decides which
// dockets are listed; with none, the block is left out entirely.
{
  type ScotusRec = { caseName: string; docketNumber: string; dateFiled: string; docketUrl: string; type: string };
  const SCOTUS_TYPES = new Set(["Supreme Court case", "Supreme Court application"]);
  const rows = (await readJson<{ filings: ScotusRec[] }>("ops/scotus-cases.json", { filings: [] })).filings
    .filter((r) => r.caseName && SCOTUS_TYPES.has(r.type) && /^\d{4}-\d{2}-\d{2}$/.test(r.dateFiled || "") &&
      /^https:\/\/www\.courtlistener\.com\/docket\/\d+\//.test(r.docketUrl || ""))
    .sort((a, b) => (b.dateFiled > a.dateFiled ? 1 : b.dateFiled < a.dateFiled ? -1 : a.caseName.localeCompare(b.caseName)));
  const earliest = rows.map((r) => r.dateFiled).sort()[0];
  const block = rows.length ? `    <div class="section-head">
      <div>
        <div class="eyebrow">At the Supreme Court</div>
        <h2 style="font-size:clamp(1.3rem,2.1vw,1.7rem);">${rows.length} commercial real estate ${rows.length === 1 ? "matter" : "matters"} docketed at the Supreme Court since ${esc(fmtDate(earliest))}</h2>
      </div>
      <p class="text-muted" style="max-width:420px; font-size:13.5px;">These are not new lawsuits. Each is a petition or application asking the Supreme Court of the United States to act in a case that began in a lower court, listed when both sides are businesses or governments. The date is the day the Court docketed it; the docket shows where it stands.</p>
    </div>
    <div class="card" style="padding:8px 0; margin-bottom:48px;">
${rows.map((r) => `<div class="ch11-row" data-ch11-row data-search="${esc((r.caseName + " supreme court of the united states " + r.docketNumber).toLowerCase())}">
  <div style="min-width:0;">
    <a class="ch11-name" href="${esc(r.docketUrl)}" target="_blank" rel="noopener noreferrer">${esc(r.caseName)}</a>
    <div class="ch11-court">${esc(r.type)} · No. ${esc(r.docketNumber)} · docketed ${esc(shortDate(r.dateFiled))}</div>
  </div>
  <a href="${esc(r.docketUrl)}" target="_blank" rel="noopener noreferrer" class="ch11-docket">Docket</a>
</div>`).join("\n")}
    </div>\n` : "";
  const listPage = KINDS.suit.listPage;
  const page = await Deno.readTextFile(listPage);
  const start = "<!-- scotus:list:start -->", end = "<!-- scotus:list:end -->";
  if (!page.includes(start) || !page.includes(end)) throw new Error(`${listPage} is missing the scotus:list markers`);
  await Deno.writeTextFile(listPage, page.replace(new RegExp(`${start}[\\s\\S]*?${end}`), () => `${start}\n${block}${end}`));
  console.log(`${listPage}: ${rows.length} Supreme Court docket(s) listed`);
}
