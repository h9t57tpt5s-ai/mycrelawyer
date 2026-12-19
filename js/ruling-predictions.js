/* Ruling predictions scoreboard (ruling-predictions.html, 2026-12-18).
   Reads js/motion-predictions.json, written by
   scripts/add_motion_predictions.py and scored by
   scripts/score_motion_predictions.py. */
(function () {
  "use strict";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const day = (iso) => (iso ? new Date(iso.length > 10 ? iso : iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
  const CALL = { granted: "Granted", "granted-in-part": "Granted in part", denied: "Denied" };
  const OUTCOME = { granted: "Granted", "granted-in-part": "Granted in part", denied: "Denied", void: "Withdrawn or moot (not scored)" };
  const pct = (p) => Math.round(p * 100) + "%";

  function card(p) {
    const r = p.resolved;
    const title = p.page ? `<a href="${esc(p.page)}">${esc(p.title)}</a>` : esc(p.title);
    const verdict = r
      ? `<div class="rp-result ${r.hit === true ? "is-hit" : r.hit === false ? "is-miss" : ""}"><strong>${r.hit === true ? "Hit" : r.hit === false ? "Miss" : "Not scored"}.</strong> The court: ${esc(OUTCOME[r.outcome] || r.outcome)}, ${esc(day(r.date))}${r.order && r.order.url ? ` (<a href="${esc(r.order.url)}" rel="noopener">order</a>)` : ""}.</div>`
      : "";
    return `<article class="card rp-card">
      <div class="rp-meta">${esc(p.motionLabel)} · ${esc(p.court || "")}${p.docketNumber ? " · " + esc(p.docketNumber) : ""}</div>
      <h3 class="rp-title">${title}</h3>
      <div class="rp-call"><span class="rp-call-label">Our call: ${esc(CALL[p.call] || p.call)}</span> <span class="rp-p">${pct(p.pGranted)} chance it is granted at least in part</span></div>
      <p class="rp-summary">${esc(p.summary)}</p>
      <ul class="rp-points">${(p.points || []).map((x) => `<li><span class="rp-side">${esc(x.side)}</span> ${esc(x.point)}</li>`).join("")}</ul>
      <div class="rp-foot">Called ${esc(day(p.predictedAt))}, after the <a href="${esc(p.opposition && p.opposition.url)}" rel="noopener">opposition</a>${p.reply ? ` and <a href="${esc(p.reply.url)}" rel="noopener">reply</a>` : ""} on the <a href="${esc(p.motion && p.motion.url)}" rel="noopener">motion</a>.</div>
      ${verdict}
    </article>`;
  }

  fetch("/js/motion-predictions.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : { predictions: [] })).catch(() => ({ predictions: [] })).then((d) => {
    const all = (d.predictions || []).slice().sort((a, b) => (b.predictedAt > a.predictedAt ? 1 : -1));
    const open = all.filter((p) => !p.resolved);
    const scored = all.filter((p) => p.resolved);
    const s = d.summary || {};
    const stats = document.getElementById("rp-stats");
    if (stats && all.length) { // no row of zeros before the first call
      stats.innerHTML = [
        [all.length, "calls made"],
        [open.length, "waiting on the court"],
        [s.scored ? `${s.hits} of ${s.scored}` : "None yet", "scored calls right"],
        [s.brier != null ? s.brier.toFixed(3) : "—", "Brier score (lower is better)"],
      ].map(([v, l]) => `<div><div class="rp-stat-v">${esc(v)}</div><div class="rp-stat-l">${esc(l)}</div></div>`).join("");
    }
    document.getElementById("rp-open").innerHTML = open.length ? open.map(card).join("")
      : `<p class="text-secondary">The first calls are being made from briefs filed in the federal cases we follow. Each one appears here with its date, before the court rules.</p>`;
    document.getElementById("rp-scored").innerHTML = scored.length ? scored.map(card).join("")
      : `<p class="text-secondary">No call has been scored yet. Motions are usually decided within weeks of the last brief.</p>`;
  });
})();
