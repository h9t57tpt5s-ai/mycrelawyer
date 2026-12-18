/* Engagement events -> public.site_events (supabase/migrations/
   20261003_site_events.sql). No cookies, IP, user id, names or search
   text: a random per-tab session id, the page path, the referring domain,
   and for some events a matter id or a short detail word. Also forwarded
   to Vercel Analytics custom events when the plan supports them.

   window.RELAW_TRACK(event, {caseId, detail}). A page_view is sent once
   per page load. Bots that announce themselves and local previews are
   skipped.

   Human-only counting (2026-11-03): events wait in a queue until the
   visitor does something a person does -- scrolls, clicks or taps, presses
   a key, or moves the mouse -- and are dropped if the page closes first.
   Automated traffic was loading /contact.html in bursts (213 views on
   2026-10-29, 118 on 11-01, zero messages sent), tripling "visits" and
   hiding whether anything changed real readers' behaviour. Once a tab has
   shown a human action, its later pages send at once. */
(function () {
  const ENDPOINT = "https://ribmcdyoydhmafnyfhpp.supabase.co/rest/v1/site_events";
  const KEY = "sb_publishable_77xSJub0DOpnTSM4nzhVaQ_aztB5p3f";
  // Crawlers that render pages but do not say "bot" (Google's inspection
  // and sitemap tools inflated the first days' counts, 2026-10-03).
  const off = navigator.webdriver || /bot|crawl|spider|slurp|headless|google-|googleother|inspectiontool|lighthouse|pagespeed|preview|facebookexternalhit|embedly|quora link|vercel|screenshot|prerender/i.test(navigator.userAgent) ||
    !/(^|\.)credocket\.com$/.test(location.hostname);

  let session = "", freshTab = false;
  try {
    session = sessionStorage.getItem("credocket_session") || "";
    if (!session) { freshTab = true; session = Math.random().toString(36).slice(2, 12) + Date.now().toString(36); sessionStorage.setItem("credocket_session", session); }
  } catch (e) { session = Math.random().toString(36).slice(2, 12); freshTab = true; }

  // Returning readers (2026-12-17), for daily active users: the browser
  // keeps only the date of its last visit, never an identifier. A tab's
  // first page says "new" or "return"; nothing is sent from storage.
  let visitor = null;
  if (freshTab) {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const last = localStorage.getItem("credocket_last_visit");
      visitor = last ? (last === today ? "return-same-day" : "return") : "new";
      // "New since your last visit" (js/since-last-visit.js) compares
      // against the last day before today; it never leaves the browser.
      if (last && last !== today) localStorage.setItem("credocket_prev_visit", last);
      localStorage.setItem("credocket_last_visit", today);
    } catch (e) { /* storage blocked */ }
  }

  let referrer = null;
  try {
    const utm = new URLSearchParams(location.search).get("utm_source");
    const host = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : "";
    if (utm) referrer = ("utm:" + utm).slice(0, 100);
    else if (host && !/(^|\.)credocket\.com$/.test(host)) referrer = host.slice(0, 100);
    // A link opened in a new tab starts a new tab session; mark it so it
    // counts as a continuation, not a one-page visit from nowhere.
    else if (host && freshTab) referrer = "internal";
  } catch (e) { /* no referrer */ }

  function signedIn() {
    try { return !!(window.RELAW_AUTH && window.RELAW_AUTH.getSession && window.RELAW_AUTH.getSession()); } catch (e) { return null; }
  }

  let human = false;
  try { human = sessionStorage.getItem("credocket_human") === "1"; } catch (e) { /* private window */ }
  const queue = [];

  function track(event, opts) {
    opts = opts || {};
    if (window.va) { try { window.va("event", { name: event, data: { page: location.pathname, detail: opts.detail || "" } }); } catch (e) { /* plan without custom events */ } }
    if (off) return;
    if (!human) { queue.push([event, opts]); return; }
    send(event, opts);
  }

  function send(event, opts) {
    const row = {
      event,
      page: location.pathname.slice(0, 200),
      case_id: opts.caseId ? String(opts.caseId).slice(0, 40) : null,
      detail: opts.detail ? String(opts.detail).slice(0, 60) : null,
      referrer,
      session,
      signed_in: signedIn(),
    };
    try {
      fetch(ENDPOINT, {
        method: "POST",
        headers: { "apikey": KEY, "Authorization": "Bearer " + KEY, "Content-Type": "application/json", "Prefer": "return=minimal" },
        body: JSON.stringify(row),
        keepalive: true,
      }).catch(function () {});
    } catch (e) { /* never let tracking break the page */ }
  }

  // The first human action sends whatever this page queued. A mouse must
  // actually travel (several moves), so one synthetic event does not count.
  let moves = 0;
  function markHuman(e) {
    if (human) return;
    if (e.type === "mousemove" && ++moves < 3) return;
    if (e.type === "scroll" && window.scrollY < 40) return;
    human = true;
    try { sessionStorage.setItem("credocket_human", "1"); } catch (err) { /* private window */ }
    ["scroll", "pointerdown", "keydown", "touchstart", "mousemove", "wheel"].forEach(function (t) { window.removeEventListener(t, markHuman, true); });
    while (queue.length) { const q = queue.shift(); send(q[0], q[1]); }
  }
  if (!off && !human) {
    ["scroll", "pointerdown", "keydown", "touchstart", "mousemove", "wheel"].forEach(function (t) { window.addEventListener(t, markHuman, { capture: true, passive: true }); });
  }

  window.RELAW_TRACK = track;
  const m = /^\/matters\/(live-\d+)\.html$/.exec(location.pathname);
  track(m ? "matter_page_view" : "page_view", m ? { caseId: m[1], detail: visitor } : { detail: visitor });

  // Reached the end of the main content (2026-12-17): tells a reader who
  // finished and left from one who left at once.
  try {
    const end = document.querySelector(".matter-full, .matter-one-cta, main .matter-cta-row, main");
    if (end && "IntersectionObserver" in window) {
      const sentinel = document.createElement("span");
      sentinel.setAttribute("aria-hidden", "true");
      end.appendChild(sentinel);
      const io = new IntersectionObserver(function (es) {
        if (es.some(function (x) { return x.isIntersecting; })) { io.disconnect(); track("read_end", m ? { caseId: m[1] } : {}); }
      });
      io.observe(sentinel);
    }
  } catch (e) { /* never let tracking break the page */ }

  // Outbound clicks on sources and dockets, anywhere on the site.
  document.addEventListener("click", function (e) {
    const a = e.target.closest && e.target.closest("a[href^='http']");
    if (!a || /credocket\.com/.test(a.hostname)) return;
    if (a.closest(".matter-sources, .primary-source-link")) track("source_click", { detail: a.hostname.replace(/^www\./, "").slice(0, 60) });
  });
  // Clicks on in-site links marked data-track-click="<event>:<detail>",
  // e.g. the calculator cue on write-ups (calc_cue).
  document.addEventListener("click", function (e) {
    const el = e.target.closest && e.target.closest("[data-track-click]");
    if (!el) return;
    const [ev, detail] = el.getAttribute("data-track-click").split(":");
    track(ev, { detail: (detail || "").slice(0, 60) });
  });
})();
