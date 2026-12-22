// Bakes the calibration scorecard into case-valuation-calibration.html.
//
// The page used to draw its scorecard only in the browser, from
// js/backtest-results-data.js, so a crawler or a reader without JavaScript
// saw an empty page (build brief, 2026-12-20). This runs the page's own
// drawing script against that data file and writes the result between the
// <!--prerender:cal-*--> markers. The browser still runs the same script on
// load and draws the same thing, so the two cannot drift apart.
//
//   deno run --allow-read --allow-write scripts/build_calibration_page.ts

const PAGE = "case-valuation-calibration.html";
let html = await Deno.readTextFile(PAGE);

// The page's own drawing script: the last inline <script> that mentions cal-host.
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.includes('getElementById("cal-host")'));
if (scripts.length !== 1) throw new Error(`expected one scorecard script in ${PAGE}, found ${scripts.length}`);

// deno-lint-ignore no-explicit-any
const win: any = {};
new Function("window", await Deno.readTextFile("js/backtest-results-data.js"))(win);
if (!win.BACKTEST_RESULTS?.versions) throw new Error("js/backtest-results-data.js did not define BACKTEST_RESULTS.versions");

const made: Record<string, { innerHTML: string; textContent: string; querySelectorAll: () => never[] }> = {};
const doc = {
  getElementById(id: string) {
    return (made[id] ??= { innerHTML: "", textContent: "", querySelectorAll: () => [] });
  },
};
new Function("window", "document", scripts[0])(win, doc);

const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const parts: Record<string, string> = {
  "cal-summary": made["cal-summary"]?.innerHTML ?? "",
  // Cards fade in when scrolled to; baked cards must be visible without the script.
  "cal-host": (made["cal-host"]?.innerHTML ?? "").replaceAll('class="card reveal"', 'class="card reveal in-view"'),
  "cal-generated": escText(made["cal-generated"]?.textContent ?? ""),
};
for (const [name, content] of Object.entries(parts)) {
  if (!content.trim()) throw new Error(`the scorecard script produced nothing for ${name}`);
  const re = new RegExp(`(<!--prerender:${name}-->)[\\s\\S]*?(<!--/prerender:${name}-->)`);
  if (!re.test(html)) throw new Error(`marker for ${name} not found in ${PAGE}`);
  html = html.replace(re, (_m, a, b) => `${a}${content}${b}`);
}
await Deno.writeTextFile(PAGE, html);
const versions = Object.keys(win.BACKTEST_RESULTS.versions);
console.log(`${PAGE}: scorecard baked in (${versions.join(", ")}; ${(parts["cal-host"].match(/class="card reveal in-view"/g) ?? []).length} case cards)`);
