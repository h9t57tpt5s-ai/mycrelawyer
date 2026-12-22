// Bakes the settlement and verdict benchmark COUNTS into
// settlement-benchmarks.html, so the page states real numbers without
// JavaScript (build brief, 2026-12-20).
//
// Counts only: the total and the count per calculator category, read from
// the public settlement-benchmarks-search function exactly as a signed-out
// visitor's browser reads it. No case name, amount or source is written to
// the repo; the records themselves stay in the private database.
//
// If the function cannot be reached, the page is left as it is. The block is
// rewritten only when a count changes, so the "counted on" date is the day
// the numbers last moved.
//
//   deno run --allow-read --allow-write --allow-net scripts/build_benchmarks_summary.ts

const PAGE = "settlement-benchmarks.html";
const FN = "https://ribmcdyoydhmafnyfhpp.supabase.co/functions/v1/settlement-benchmarks-search";
const KEY = "sb_publishable_77xSJub0DOpnTSM4nzhVaQ_aztB5p3f"; // the site's public browser key

// deno-lint-ignore no-explicit-any
const scope: any = {};
new Function("scope", (await Deno.readTextFile("js/case-valuation-data.js")) + "\nscope.data = CASE_VALUATION_DATA;")(scope);
const categories = Object.entries(scope.data.spec.categories as Record<string, { label?: string }>);

async function total(category?: string): Promise<number> {
  const resp = await fetch(FN, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: KEY },
    body: JSON.stringify(category ? { category } : {}),
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const json = await resp.json();
  if (typeof json.total !== "number") throw new Error("no total in the response");
  return json.total;
}

let all: number, perCategory: [string, number][];
try {
  all = await total();
  perCategory = [];
  for (const [slug, cat] of categories) perCategory.push([cat.label || slug, await total(slug)]);
} catch (err) {
  console.log(`${PAGE}: counts not updated (${(err as Error).message}); page left as it is`);
  Deno.exit(0);
}
if (!all) {
  console.log(`${PAGE}: the function returned no records; page left as it is`);
  Deno.exit(0);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const signature = `${all}|${perCategory.map(([, n]) => n).join(",")}`;
let html = await Deno.readTextFile(PAGE);
const re = /(<!--prerender:sb-summary-->)[\s\S]*?(<!--\/prerender:sb-summary-->)/;
if (!re.test(html)) throw new Error(`marker not found in ${PAGE}`);
if (html.includes(`data-counts="${signature}"`)) {
  console.log(`${PAGE}: counts unchanged (${all} records)`);
  Deno.exit(0);
}
const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
const rows = perCategory.filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
const block = `
    <div class="card" style="padding:20px; margin-bottom:16px;" data-counts="${signature}">
      <p class="text-secondary" style="font-size:14px; line-height:1.6; margin:0 0 10px;"><strong>${all.toLocaleString("en-US")} settlement and verdict records</strong> are in the database this page searches, each tied to a published source. Counted on ${today}.</p>
      <table style="border-collapse:collapse; font-size:13.5px; font-variant-numeric:tabular-nums;">
        <thead><tr><th style="text-align:left; padding:4px 24px 4px 0; border-bottom:1px solid var(--border);">Category</th><th style="text-align:right; padding:4px 0; border-bottom:1px solid var(--border);">Records</th></tr></thead>
        <tbody>${rows.map(([label, n]) => `
          <tr><td style="padding:4px 24px 4px 0;">${esc(label)}</td><td style="text-align:right; padding:4px 0;">${n.toLocaleString("en-US")}</td></tr>`).join("")}
        </tbody>
      </table>
    </div>
    `;
html = html.replace(re, (_m, a, b) => `${a}${block}${b}`);
await Deno.writeTextFile(PAGE, html);
console.log(`${PAGE}: ${all} records; ${rows.map(([l, n]) => `${l} ${n}`).join(", ")}`);
