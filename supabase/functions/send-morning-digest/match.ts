// Matching rules for the personal digest (2026-12-08). Kept identical to
// js/alert-setup.js's matches()/nameHit(), which shows a reader what their
// settings catch at the moment they save them.

export type Watchlist = {
  id?: string; user_id?: string; name?: string; states?: string[] | null; categories?: string[] | null;
  keyword?: string | null; kinds?: string[] | null; property_types?: string[] | null;
};
export type Case = { id?: string; title?: string; summary?: string; category?: string; state?: string };
export type RadarRec = {
  id: string; kind: string; date: string; seen?: string; title: string; detail?: string; city?: string; state: string;
  propertyType?: string; amount?: number | null; url: string; names?: string[];
};

const list = (v: string[] | null | undefined) => (Array.isArray(v) ? v : []);

// Tracker matters ("write-ups"). A watchlist whose kinds leave out "matter"
// never matches one. An empty watchlist (no states, categories, keyword)
// matches nothing here, as before; "nationwide" alert settings say so with
// kinds, and get write-ups through the digest's general list.
export function caseMatches(w: Watchlist, c: Case): boolean {
  const kinds = list(w.kinds);
  if (kinds.length && !kinds.includes("matter")) return false;
  const states = list(w.states), cats = list(w.categories);
  if (states.length && !states.includes(c.state || "")) return false;
  if (cats.length && !cats.includes(c.category || "")) return false;
  if (w.keyword) {
    const kw = w.keyword.toLowerCase();
    if (!`${c.title || ""} ${c.summary || ""}`.toLowerCase().includes(kw)) return false;
  }
  return !!(states.length || cats.length || w.keyword || kinds.length);
}

// Distress Radar records. Only watchlists made with record types (the alert
// setup) or with no practice-area filter take part: practice areas describe
// tracker write-ups, so a "Lending & Foreclosure" watchlist made before
// 2026-12-08 keeps meaning write-ups only. Records that name no property
// type are kept even when property types are chosen (most court records
// don't say).
export function radarMatches(w: Watchlist, r: RadarRec): boolean {
  const kinds = list(w.kinds), states = list(w.states), types = list(w.property_types);
  if (!kinds.length && list(w.categories).length) return false;
  if (!kinds.length && !states.length && !w.keyword) return false;
  const kind = r.kind === "litigation" ? "matter" : r.kind;
  if (kinds.length && !kinds.includes(kind)) return false;
  if (states.length && !states.includes(r.state)) return false;
  if (types.length && r.propertyType && !types.includes(r.propertyType)) return false;
  if (w.keyword && !r.title.toLowerCase().includes(w.keyword.toLowerCase())) return false;
  return true;
}

export function normName(s: string): string {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(llc|l l c|inc|lp|l p|corp|co|ltd|the)\b/g, " ").replace(/\s+/g, " ").trim();
}

// A flagged name hits when it appears as whole words in the title. Names
// shorter than 4 characters after normalizing are ignored (too many false hits).
export function nameHit(names: string[], title: string): string | null {
  const t = ` ${normName(title)} `;
  for (const n of names) {
    const k = normName(n);
    if (k.length >= 4 && t.includes(` ${k} `)) return n;
  }
  return null;
}

// A radar record hits on its title or on any party it names (owner, lender,
// debtor, plaintiff, defendant, buyer: js/radar-data.json `names`).
export function recordNameHit(flagged: string[], r: { title: string; names?: string[] }): string | null {
  if (!flagged.length) return null;
  for (const text of [r.title, ...(r.names || [])]) {
    const hit = nameHit(flagged, text);
    if (hit) return hit;
  }
  return null;
}
