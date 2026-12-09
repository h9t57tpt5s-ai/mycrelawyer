/* =========================================================
   CREdocket — "Set up your alerts" (2026-12-08)
   A signed-in reader picks markets, record types, property types and any
   companies or properties to flag, and how often to be emailed. Saving
   writes one watchlist named "My alerts" (states + kinds + property_types),
   portfolio_entities rows for the names, and user_metadata.digest_frequency,
   then shows what already matches from the last 30 days.

   Why: by 2026-12-08, 28 accounts (lenders, brokers, debt funds, a law
   firm, two newsrooms) had signed up and none had a watchlist; only one
   came back after day one. The daily email they got was the same for
   everyone. This makes the first minute after sign-up produce alerts.

   Loaded by js/auth.js for signed-in readers with no watchlist and no
   portfolio names (as a modal right after a sign-in link, otherwise a
   small card), and on account.html into #alert-setup-inline.
   The daily email that uses these settings: supabase/functions/
   send-morning-digest (match.ts keeps the same matching rules).
   ========================================================= */
(function () {
  "use strict";
  if (window.RELAW_ALERT_SETUP) return;
  const sb = window.RELAW_SUPABASE;
  if (!sb) return;

  const WL_NAME = "My alerts";
  const KINDS = [
    { id: "matter", label: "CREdocket write-ups", hint: "Lawsuits and rulings we research and explain", radar: "litigation" },
    { id: "bankruptcy", label: "Chapter 11 filings", hint: "Property-owning debtors, from the court record", radar: "bankruptcy" },
    { id: "lawsuit", label: "Federal lawsuits", hint: "New commercial real estate suits in federal court", radar: "lawsuit" },
    { id: "foreclosure", label: "Foreclosure postings", hint: "Texas county trustee-sale notices", radar: "foreclosure" },
    { id: "cmbs", label: "CMBS servicer reports", hint: "Loans reported delinquent or in special servicing", radar: "cmbs" },
    { id: "nyc", label: "NYC referee's deeds", hint: "Completed foreclosure transfers in New York City", radar: "nyc" },
  ];
  const TYPES = ["Office", "Multifamily", "Retail", "Industrial", "Hospitality", "Mixed-Use", "Land/Development",
    "Medical Office", "Data Center", "Life Sciences", "Senior Living", "Self-Storage"];
  const STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
    DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana",
    IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
    MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
    NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
    OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas",
    UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };
  const KIND_LABEL = { litigation: "Write-up", bankruptcy: "Chapter 11", lawsuit: "Federal suit", foreclosure: "Foreclosure posting",
    cmbs: "CMBS loan", nyc: "NYC record", matter: "Write-up" };

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const track = (detail) => { if (window.RELAW_TRACK) window.RELAW_TRACK("watchlist_cta", { detail }); };
  const session = () => (window.RELAW_AUTH && window.RELAW_AUTH.getSession()) || null;

  let radarPromise = null;
  function radarRecords() {
    if (!radarPromise) {
      radarPromise = fetch("/js/radar-data.json", { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : { records: [] }))
        .then((d) => d.records || [])
        .catch(() => []);
    }
    return radarPromise;
  }

  // Same rules as supabase/functions/send-morning-digest/match.ts.
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(llc|l l c|inc|lp|l p|corp|co|ltd|the)\b/g, " ").replace(/\s+/g, " ").trim();
  function matches(prefs, rec) {
    const kind = rec.kind === "litigation" ? "matter" : rec.kind;
    if (prefs.kinds.length && !prefs.kinds.includes(kind)) return false;
    if (prefs.states.length && !prefs.states.includes(rec.state)) return false;
    if (prefs.types.length && rec.propertyType && !prefs.types.includes(rec.propertyType)) return false;
    return true;
  }
  // Title or any party the record names (radar-data.json `names`).
  function nameHit(names, rec) {
    const texts = [rec.title].concat(rec.names || []).map((x) => " " + norm(x) + " ");
    return names.find((n) => { const k = norm(n); return k.length >= 4 && texts.some((t) => t.includes(" " + k + " ")); }) || null;
  }

  /* ---------- styles (scoped, theme tokens from css/styles.css) ---------- */
  function injectStyles() {
    if (document.getElementById("alert-setup-css")) return;
    const st = document.createElement("style");
    st.id = "alert-setup-css";
    st.textContent = `
.as-modal{max-width:600px;max-height:calc(100vh - 40px);overflow-y:auto;padding:30px 30px 26px}
.as-wrap h3{margin-bottom:6px}
.as-lede{font-size:13.5px;line-height:1.6;color:var(--text-secondary);margin-bottom:6px}
.as-step{margin-top:20px}
.as-step-label{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--text-muted);margin-bottom:9px;display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.as-step-label small{font-weight:500;letter-spacing:0;text-transform:none;font-size:12px}
.as-chips{display:flex;flex-wrap:wrap;gap:7px}
.as-chip{font:600 12.5px/1 var(--font-body);padding:8px 11px;border-radius:999px;border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);cursor:pointer;transition:border-color .15s,background .15s,color .15s}
.as-chip:hover{border-color:var(--accent);color:var(--text-primary)}
.as-chip[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:#fff}
.as-chip:focus-visible,.as-kind:focus-within{outline:2px solid var(--accent);outline-offset:2px}
.as-chip .as-n{font-weight:500;opacity:.7;margin-left:4px;font-variant-numeric:tabular-nums}
.as-more{margin-top:8px;font-size:13px;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text-primary);max-width:100%}
.as-kinds{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px}
.as-kind{display:flex;gap:9px;align-items:flex-start;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface);cursor:pointer}
.as-kind input{margin-top:2px;accent-color:var(--accent)}
.as-kind b{display:block;font-size:13.5px;color:var(--text-primary)}
.as-kind span{display:block;font-size:12px;line-height:1.45;color:var(--text-muted);margin-top:2px}
.as-names{width:100%;min-height:74px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text-primary);font:13.5px/1.5 var(--font-body);resize:vertical}
.as-freq{display:flex;flex-wrap:wrap;gap:7px}
.as-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:22px}
.as-note{font-size:12px;line-height:1.55;color:var(--text-muted);margin-top:14px}
.as-results h3{margin-bottom:4px}
.as-list{list-style:none;padding:0;margin:14px 0 0}
.as-list li{padding:11px 0;border-top:1px solid var(--border);display:grid;grid-template-columns:auto 1fr;gap:4px 10px;align-items:baseline}
.as-badge{font:700 10px/1 var(--font-body);letter-spacing:.05em;text-transform:uppercase;padding:4px 6px;border-radius:4px;background:var(--accent-wash);color:var(--accent);white-space:nowrap}
.as-badge.is-name{background:var(--ui-danger,#b3261e);color:#fff}
.as-list a{font-weight:600;color:var(--text-primary);text-decoration:none;line-height:1.35}
.as-list a:hover{color:var(--accent)}
.as-meta{grid-column:2;font-size:12px;color:var(--text-muted)}
.as-nudge{position:fixed;right:18px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:250;max-width:340px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow-md);padding:16px 18px;transform:translateY(12px);opacity:0;transition:opacity .25s,transform .25s}
.as-nudge.open{opacity:1;transform:none}
.as-nudge p{font-size:13px;line-height:1.5;color:var(--text-secondary);margin:4px 0 12px}
.as-nudge .as-actions{margin-top:0}
@media (max-width:480px){.as-modal{padding:24px 18px}.as-nudge{left:12px;right:12px;max-width:none}}
@media (prefers-reduced-motion:reduce){.as-nudge,.as-chip{transition:none}}`;
    document.head.appendChild(st);
  }

  /* ---------- the form ---------- */
  function chip(value, label, pressed, extra) {
    return `<button type="button" class="as-chip" data-v="${esc(value)}" aria-pressed="${pressed ? "true" : "false"}">${esc(label)}${extra || ""}</button>`;
  }

  async function currentSettings(user) {
    const out = { states: [], kinds: [], types: [], names: [], freq: (user.user_metadata && user.user_metadata.digest_frequency) || "", wlId: null };
    const [{ data: wl }, { data: pe }] = await Promise.all([
      sb.from("watchlists").select("*").eq("name", WL_NAME).limit(1),
      sb.from("portfolio_entities").select("entity_name").order("created_at", { ascending: true }).limit(200),
    ]);
    if (wl && wl[0]) {
      out.wlId = wl[0].id; out.states = wl[0].states || []; out.kinds = wl[0].kinds || []; out.types = wl[0].property_types || [];
    }
    out.names = (pe || []).map((r) => r.entity_name);
    return out;
  }

  function contextState() {
    const p = new URLSearchParams(location.search);
    const q = (p.get("state") || "").toUpperCase();
    if (STATES[q]) return q;
    // Matter pages carry their state in the alert box's data-watchlist.
    const box = document.querySelector("[data-watchlist]");
    if (box) {
      try { const w = JSON.parse(box.getAttribute("data-watchlist")); if (w.states && STATES[w.states[0]]) return w.states[0]; } catch (e) { /* no context */ }
    }
    return "";
  }

  async function renderForm(host, opts) {
    injectStyles();
    const s = session();
    if (!s || !s.user) return;
    host.innerHTML = `<p class="as-lede">Loading your settings…</p>`;
    const [cur, recs, ctx] = await Promise.all([currentSettings(s.user), radarRecords(), contextState()]);
    const states = new Set(cur.states.length ? cur.states : ctx ? [ctx] : []);
    const nationwide = !!cur.wlId && !cur.states.length;
    const kinds = new Set(cur.kinds.length ? cur.kinds : KINDS.map((k) => k.id));
    const types = new Set(cur.types);
    const existingNames = new Set(cur.names.map((n) => n.toLowerCase()));

    // Busiest states first, by records on the radar.
    const counts = {};
    recs.forEach((r) => { if (STATES[r.state]) counts[r.state] = (counts[r.state] || 0) + 1; });
    const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 12);
    states.forEach((st) => { if (!top.includes(st)) top.push(st); });
    const freq = ["daily", "weekly", "both"].includes(cur.freq) ? cur.freq : (cur.freq === "none" ? "none" : "daily");

    host.innerHTML = `
      <div class="as-wrap">
        ${opts.inline ? "" : `<div class="eyebrow" style="margin-bottom:10px;">Takes about 20 seconds</div>`}
        <h3>${cur.wlId ? "Your alerts" : "Get alerts for your markets"}</h3>
        <p class="as-lede">Pick what you cover. We'll email you new filings, postings and write-ups that match, and show you what matches right now.</p>

        <div class="as-step">
          <div class="as-step-label">Markets <small class="text-muted">${states.size ? "" : "Pick one or more, or nationwide"}</small></div>
          <div class="as-chips" data-group="states">
            ${chip("ALL", "Nationwide", nationwide)}
            ${top.map((st) => chip(st, STATES[st], states.has(st) && !nationwide, counts[st] ? `<span class="as-n">${counts[st]}</span>` : "")).join("")}
          </div>
          <select class="as-more" aria-label="Add another state"><option value="">Add another state…</option>
            ${Object.keys(STATES).filter((st) => !top.includes(st)).sort((a, b) => STATES[a].localeCompare(STATES[b])).map((st) => `<option value="${st}">${esc(STATES[st])}</option>`).join("")}
          </select>
        </div>

        <div class="as-step">
          <div class="as-step-label">What to watch</div>
          <div class="as-kinds">
            ${KINDS.map((k) => `<label class="as-kind"><input type="checkbox" value="${k.id}" ${kinds.has(k.id) ? "checked" : ""}/><span><b>${esc(k.label)}</b><span>${esc(k.hint)}</span></span></label>`).join("")}
          </div>
        </div>

        <div class="as-step">
          <div class="as-step-label">Property types <small class="text-muted">Optional. None picked = all</small></div>
          <div class="as-chips" data-group="types">${TYPES.map((t) => chip(t, t, types.has(t))).join("")}</div>
        </div>

        <div class="as-step">
          <div class="as-step-label">Companies or properties to flag <small class="text-muted">Optional, one per line</small></div>
          <textarea class="as-names" placeholder="A borrower, tenant, sponsor, lender or property owner you want flagged the moment it shows up in a filing" aria-label="Companies or properties to flag"></textarea>
          ${cur.names.length ? `<p class="as-note" style="margin-top:6px;">Already flagged: ${esc(cur.names.slice(0, 8).join(", "))}${cur.names.length > 8 ? ` and ${cur.names.length - 8} more` : ""}. <a href="/account.html#portfolio">Manage</a></p>` : ""}
        </div>

        <div class="as-step">
          <div class="as-step-label">Email me</div>
          <div class="as-chips as-freq" data-group="freq">
            ${chip("daily", "Every morning", freq === "daily")}${chip("weekly", "Mondays only", freq === "weekly")}${chip("both", "Both", freq === "both")}${chip("none", "Don't email me", freq === "none")}
          </div>
        </div>

        <div class="as-actions">
          <button type="button" class="btn btn-primary btn-sm as-save">${cur.wlId ? "Save changes" : "Save and show matches"}</button>
          ${opts.inline ? "" : `<button type="button" class="auth-modal-link as-later">Not now</button>`}
        </div>
        <div class="auth-modal-status as-status" role="status"></div>
        <p class="as-note">A listing reflects a public filing, notice or report. It is not a finding that any party did anything wrong or cannot pay its debts. Names you flag are private to your account.</p>
      </div>`;

    const group = (g) => host.querySelector(`[data-group="${g}"]`);
    group("states").addEventListener("click", (e) => {
      const b = e.target.closest(".as-chip"); if (!b) return;
      const all = group("states").querySelector('[data-v="ALL"]');
      if (b === all) {
        const on = b.getAttribute("aria-pressed") !== "true";
        group("states").querySelectorAll(".as-chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
        b.setAttribute("aria-pressed", on ? "true" : "false");
      } else {
        all.setAttribute("aria-pressed", "false");
        b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
      }
    });
    host.querySelector(".as-more").addEventListener("change", (e) => {
      const st = e.target.value; if (!st) return;
      const opt = e.target.querySelector(`option[value="${st}"]`); if (opt) opt.remove();
      group("states").querySelector('[data-v="ALL"]').setAttribute("aria-pressed", "false");
      group("states").insertAdjacentHTML("beforeend", chip(st, STATES[st], true));
      e.target.value = "";
    });
    group("types").addEventListener("click", (e) => {
      const b = e.target.closest(".as-chip"); if (!b) return;
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
    });
    group("freq").addEventListener("click", (e) => {
      const b = e.target.closest(".as-chip"); if (!b) return;
      group("freq").querySelectorAll(".as-chip").forEach((c) => c.setAttribute("aria-pressed", c === b ? "true" : "false"));
    });
    const later = host.querySelector(".as-later");
    if (later) later.addEventListener("click", () => { snooze(3); track("setup_later"); if (opts.onClose) opts.onClose(); });

    host.querySelector(".as-save").addEventListener("click", async () => {
      const status = host.querySelector(".as-status");
      const pressed = (g) => [...group(g).querySelectorAll('.as-chip[aria-pressed="true"]')].map((b) => b.getAttribute("data-v"));
      const pickedStates = pressed("states");
      const isNationwide = pickedStates.includes("ALL");
      const prefs = {
        states: isNationwide ? [] : pickedStates,
        kinds: [...host.querySelectorAll(".as-kinds input:checked")].map((i) => i.value),
        types: pressed("types"),
      };
      if (!isNationwide && !prefs.states.length) { status.textContent = "Pick at least one market, or Nationwide."; status.className = "auth-modal-status as-status is-error"; return; }
      if (!prefs.kinds.length) { status.textContent = "Pick at least one kind of record to watch."; status.className = "auth-modal-status as-status is-error"; return; }
      const names = host.querySelector(".as-names").value.split(/\n|;/).map((n) => n.trim().replace(/\s+/g, " ")).filter((n) => n.length >= 3 && n.length <= 160)
        .filter((n, i, a) => a.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i && !existingNames.has(n.toLowerCase())).slice(0, 50);
      const frequency = pressed("freq")[0] || "daily";
      const btn = host.querySelector(".as-save");
      btn.disabled = true; status.textContent = "Saving…"; status.className = "auth-modal-status as-status";
      const s2 = session();
      if (!s2 || !s2.user) { status.textContent = "Your sign-in expired. Sign in again to save."; status.className = "auth-modal-status as-status is-error"; btn.disabled = false; return; }
      const row = { name: WL_NAME, states: prefs.states, categories: [], keyword: null, kinds: prefs.kinds, property_types: prefs.types };
      const wlRes = cur.wlId
        ? await sb.from("watchlists").update(row).eq("id", cur.wlId)
        : await sb.from("watchlists").insert({ ...row, user_id: s2.user.id });
      if (wlRes.error) { status.textContent = "Couldn't save. Try again in a moment."; status.className = "auth-modal-status as-status is-error"; btn.disabled = false; return; }
      if (names.length) {
        const peRes = await sb.from("portfolio_entities").insert(names.map((n) => ({ user_id: s2.user.id, entity_name: n, entity_type: "counterparty" })));
        if (peRes.error) { status.textContent = "Your markets were saved, but the names were not. Add them again on your account page."; status.className = "auth-modal-status as-status is-error"; }
      }
      try { await sb.auth.updateUser({ data: { digest_frequency: frequency, alert_setup: "done" } }); } catch (e) { /* the watchlist is what matters */ }
      markDone(s2.user.id);
      track(cur.wlId ? "setup_updated" : "setup_saved");
      await renderResults(host, prefs, cur.names.concat(names), frequency, opts);
      document.dispatchEvent(new CustomEvent("relaw:alerts-changed"));
    });
  }

  async function renderResults(host, prefs, names, frequency, opts) {
    const recs = await radarRecords();
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const recent = recs.filter((r) => (r.date || "") >= since || (r.seen || "") >= since);
    const byName = names.length ? recent.map((r) => ({ r, hit: nameHit(names, r) })).filter((x) => x.hit) : [];
    const hits = recent.filter((r) => matches(prefs, r)).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const list = byName.map((x) => ({ ...x.r, flagged: x.hit })).concat(hits.filter((r) => !byName.some((x) => x.r.id === r.id))).slice(0, 8);
    const where = prefs.states.length ? prefs.states.map((s) => STATES[s] || s).join(", ") : "nationwide";
    const q = new URLSearchParams();
    if (prefs.kinds.length && prefs.kinds.length < KINDS.length) q.set("kind", prefs.kinds.map((k) => KINDS.find((x) => x.id === k).radar).join(","));
    if (prefs.states.length === 1) q.set("state", prefs.states[0]);
    // No type= here: the radar page drops records that name no property
    // type, which would hide most court records these settings include.
    q.set("days", "30");
    const when = { daily: "every morning", weekly: "on Mondays", both: "every morning and on Mondays", none: "" }[frequency];
    host.innerHTML = `
      <div class="as-wrap as-results">
        <div class="eyebrow" style="margin-bottom:10px;">Alerts saved</div>
        <h3>${hits.length + byName.length ? `${hits.length} record${hits.length === 1 ? "" : "s"} from the last 30 days match` : "Nothing in the last 30 days matches yet"}</h3>
        <p class="as-lede">${esc(where)}${prefs.types.length ? ` · ${esc(prefs.types.join(", "))}` : ""}. ${when ? `We'll email new matches ${when}.` : "You chose no email; your matches stay on the radar page."}${byName.length ? ` <strong>${byName.length} mention${byName.length === 1 ? "" : "s"} a name you flagged.</strong>` : ""}</p>
        ${list.length ? `<ul class="as-list">${list.map((r) => `<li><span class="as-badge${r.flagged ? " is-name" : ""}">${esc(r.flagged ? "Your name" : KIND_LABEL[r.kind] || r.kind)}</span><a href="${esc(r.url)}">${esc(r.title)}</a><span class="as-meta">${esc([[r.city, r.state].filter(Boolean).join(", "), r.propertyType, r.date].filter(Boolean).join(" · "))}</span></li>`).join("")}</ul>` : ""}
        <div class="as-actions">
          <a class="btn btn-primary btn-sm" href="/distress-radar.html?${q.toString()}">See all on the Distress Radar</a>
          ${opts.inline ? `<button type="button" class="auth-modal-link as-edit">Edit alerts</button>` : `<a class="auth-modal-link" href="/account.html#alerts">Manage alerts</a>`}
        </div>
      </div>`;
    const edit = host.querySelector(".as-edit");
    if (edit) edit.addEventListener("click", () => renderForm(host, opts));
  }

  /* ---------- when to offer it ---------- */
  const key = (uid) => `credocket_alert_setup:${uid}`;
  function markDone(uid) { try { localStorage.setItem(key(uid), "done"); } catch (e) { /* ignore */ } }
  function snooze(days) {
    const s = session(); if (!s) return;
    try { localStorage.setItem(key(s.user.id), String(Date.now() + days * 864e5)); } catch (e) { /* ignore */ }
  }

  let overlay = null;
  function closeModal() {
    if (!overlay) return;
    overlay.classList.remove("open");
    document.body.style.overflow = "";
  }
  function openModal() {
    injectStyles();
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "auth-modal-overlay";
      overlay.innerHTML = `<div class="auth-modal as-modal" role="dialog" aria-modal="true" aria-label="Set up your alerts">
        <button type="button" class="auth-modal-close" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
        <div class="as-host"></div></div>`;
      document.body.appendChild(overlay);
      const dismiss = () => { if (!overlay.querySelector(".as-results")) snooze(3); closeModal(); };
      overlay.addEventListener("click", (e) => { if (e.target === overlay) dismiss(); });
      overlay.querySelector(".auth-modal-close").addEventListener("click", dismiss);
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay.classList.contains("open")) dismiss(); });
    }
    renderForm(overlay.querySelector(".as-host"), { inline: false, onClose: closeModal });
    overlay.classList.add("open");
    document.body.style.overflow = "hidden";
    track("setup_shown");
  }

  function showNudge() {
    injectStyles();
    if (document.querySelector(".as-nudge")) return;
    const n = document.createElement("div");
    n.className = "as-nudge";
    n.setAttribute("role", "region");
    n.setAttribute("aria-label", "Set up alerts");
    n.innerHTML = `<strong style="font-size:14px;">Get alerts for your markets</strong>
      <p>New Chapter 11 filings, lawsuits, foreclosure postings and CMBS reports in the places you cover, by email. Takes 20 seconds.</p>
      <div class="as-actions"><button type="button" class="btn btn-primary btn-sm as-go">Set up alerts</button><button type="button" class="auth-modal-link as-no">Not now</button></div>`;
    document.body.appendChild(n);
    requestAnimationFrame(() => n.classList.add("open"));
    n.querySelector(".as-go").addEventListener("click", () => { n.remove(); openModal(); });
    n.querySelector(".as-no").addEventListener("click", () => { snooze(7); track("nudge_later"); n.remove(); });
    track("nudge_shown");
  }

  // Called by js/auth.js once a session is known.
  async function offer(opts) {
    const s = session();
    if (!s || !s.user || /\/account(\.html)?$/.test(location.pathname)) return;
    const meta = s.user.user_metadata || {};
    if (meta.alert_setup === "done") { markDone(s.user.id); return; }
    let saved = null;
    try { saved = localStorage.getItem(key(s.user.id)); } catch (e) { /* ignore */ }
    if (saved === "done" || (saved && +saved > Date.now())) return;
    const [{ count: w }, { count: p }] = await Promise.all([
      sb.from("watchlists").select("id", { count: "exact", head: true }),
      sb.from("portfolio_entities").select("id", { count: "exact", head: true }),
    ]);
    if ((w || 0) + (p || 0) > 0) { markDone(s.user.id); return; }
    if (opts && opts.justSignedIn) openModal(); else setTimeout(showNudge, 4000);
  }

  function mountInline() {
    const host = document.getElementById("alert-setup-inline");
    if (!host) return;
    let done = false;
    const go = () => { if (done || !session()) return; done = true; renderForm(host, { inline: true }); };
    if (session()) go();
    sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" || ev === "INITIAL_SESSION") setTimeout(go, 0); });
  }

  window.RELAW_ALERT_SETUP = { offer, open: openModal, mountInline };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountInline); else mountInline();
})();
