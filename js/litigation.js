/* =========================================================
   CREdocket — Litigation index page: filter, search, sort, render
   ========================================================= */

(function () {
  "use strict";
  if (typeof RELAW_DATA === "undefined") return;

  const state = {
    query: "",
    categories: new Set(),
    status: "all",
    stateFilter: "all",
    sort: "newest",
    since: null // ?since=YYYY-MM-DD: only matters added after that date (returning-visitor banner)
  };

  const grid = document.getElementById("case-grid");
  const resultsCount = document.getElementById("results-count");
  const searchInput = document.getElementById("search-input");
  const statusSelect = document.getElementById("status-select");
  const stateSelect = document.getElementById("state-select");
  const sortSelect = document.getElementById("sort-select");
  const chipRow = document.getElementById("category-chips");
  const clearBtn = document.getElementById("clear-filters");
  const statePillList = document.getElementById("state-pills");
  const exportDropdown = document.getElementById("export-dropdown");
  const exportToggle = document.getElementById("export-toggle");
  const exportCsvBtn = document.getElementById("export-csv");
  const exportPdfBtn = document.getElementById("export-pdf");

  if (!grid) return;

  /* Header stats -- same "tight, at-a-glance" telemetry treatment the
     homepage hero uses, applied here since this is the site's other
     highest-traffic page. Real counts only: total tracked matters,
     distinct states with at least one matter, and practice areas. */
  const statMatters = document.getElementById("stat-tracker-matters");
  const statStates = document.getElementById("stat-tracker-states");
  const statCategories = document.getElementById("stat-tracker-categories");
  if (statMatters && statStates && statCategories) {
    // The HTML already carries these numbers (scripts/prerender.ts); this
    // only refreshes them from the loaded data, without a count-up from 0
    // (a slow or interrupted animation left visitors looking at zeros).
    // D.C. is counted separately from the states, as everywhere else.
    const statesWithMatters = new Set(RELAW_DATA.cases.map((c) => c.state).filter(Boolean));
    const hasDC = statesWithMatters.has("DC");
    statMatters.textContent = RELAW_DATA.cases.length;
    // Not states: D.C., Puerto Rico and the other territories.
    statStates.textContent = [...statesWithMatters].filter((s) => !["DC", "PR", "GU", "VI", "AS", "MP"].includes(s)).length;
    statCategories.textContent = RELAW_DATA.categories.length;
    const statesLabel = document.getElementById("stat-tracker-states-label");
    if (statesLabel) statesLabel.textContent = hasDC ? "States + D.C." : "States";
  }

  /* Build category chips */
  RELAW_DATA.categories.forEach((cat) => {
    const chip = document.createElement("button");
    chip.className = "chip";
    chip.type = "button";
    chip.style.color = "var(--text-secondary)";
    chip.innerHTML = `<span class="dot" style="background:${cat.color}"></span>${cat.label}`;
    chip.addEventListener("click", () => {
      if (state.categories.has(cat.id)) {
        state.categories.delete(cat.id);
        chip.classList.remove("active");
        chip.style.color = "var(--text-secondary)";
      } else {
        state.categories.add(cat.id);
        chip.classList.add("active");
        chip.style.color = cat.color;
      }
      render();
    });
    chipRow.appendChild(chip);
  });

  /* Build status options */
  RELAW_DATA.statuses.forEach((s) => {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = s.label;
    statusSelect.appendChild(opt);
  });

  /* Build state (jurisdiction) options, only for states actually represented */
  const stateCounts = {};
  RELAW_DATA.cases.forEach((c) => {
    /* A matter whose state code is not in the states list (e.g. PR) stays in
       the tracker list but gets no state filter entry; without this guard the
       sort below threw and stopped the rest of the page's setup. */
    if (!c.state || !RELAW_DATA.states[c.state]) return;
    stateCounts[c.state] = (stateCounts[c.state] || 0) + 1;
  });
  const representedStates = Object.keys(stateCounts).sort((a, b) =>
    RELAW_DATA.states[a].localeCompare(RELAW_DATA.states[b])
  );
  if (stateSelect) {
    representedStates.forEach((code) => {
      const opt = document.createElement("option");
      opt.value = code;
      opt.textContent = `${RELAW_DATA.states[code]} (${stateCounts[code]})`;
      stateSelect.appendChild(opt);
    });
  }

  function getFiltered() {
    let list = RELAW_DATA.cases.filter((c) => {
      if (state.categories.size && !state.categories.has(c.category)) return false;
      if (state.status !== "all" && c.status !== state.status) return false;
      if (state.stateFilter !== "all" && c.state !== state.stateFilter) return false;
      if (state.since && !(c.addedDate && c.addedDate > state.since)) return false;
      if (state.query) {
        const q = state.query.toLowerCase();
        const stateName = c.state ? RELAW_DATA.states[c.state] || "" : "";
        const bodyText = c.body ? c.body.join(" ") : (c.bodyText || "");
        const hay = (
          c.title + " " + c.summary + " " + c.significance + " " + bodyText + " " +
          c.tags.join(" ") + " " + c.jurisdiction + " " + stateName
        ).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // Sort by the underlying legal event's own date, not addedDate (when we
    // added the matter to the tracker). This used to be the other way
    // around, on the theory that a matter added today should read as
    // "newest" even if the event itself happened weeks ago -- that held up
    // while the gap was days or weeks, but backfilling older state-court
    // matters to close Coverage Map gaps broke it: a 2024 filing added
    // today is not "newest" by any reading a visitor would expect from a
    // "Newest first" sort.
    const sortDate = (c) => new Date(c.date);
    if (state.sort === "category") {
      // Group by category in the site's own deliberate category order
      // (RELAW_DATA.categories), newest-first within each group.
      const categoryIndex = Object.fromEntries(RELAW_DATA.categories.map((cat, i) => [cat.id, i]));
      list.sort((a, b) => {
        const catDiff = (categoryIndex[a.category] ?? 99) - (categoryIndex[b.category] ?? 99);
        return catDiff !== 0 ? catDiff : sortDate(b) - sortDate(a);
      });
    } else {
      list.sort((a, b) => (state.sort === "newest" ? sortDate(b) - sortDate(a) : sortDate(a) - sortDate(b)));
    }
    return list;
  }

  function render() {
    const filtered = getFiltered();
    if (state.since) {
      const sinceLabel = new Date(state.since + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      resultsCount.innerHTML = `${filtered.length} matter${filtered.length === 1 ? "" : "s"} added since ${sinceLabel} · <button type="button" class="link-button" id="clear-since">Show all matters</button>`;
      document.getElementById("clear-since").addEventListener("click", clearSince);
    } else {
      resultsCount.textContent = `${filtered.length} matter${filtered.length === 1 ? "" : "s"}`;
    }

    if (!filtered.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <svg viewBox="0 0 24 24" fill="none"><path d="M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          <p>No matters match these filters. Try widening your search.</p>
        </div>`;
    } else {
      grid.innerHTML = filtered.map((c) => window.RELAW_UTILS.caseCardHtml(c)).join("");
      grid.querySelectorAll(".reveal").forEach((el) => el.classList.add("in-view"));
    }

    if (statePillList) {
      statePillList.querySelectorAll(".state-pill").forEach((pill) => {
        pill.classList.toggle("active", pill.getAttribute("data-state") === state.stateFilter);
      });
    }
  }

  const spotlight = document.getElementById("city-spotlight");
  const spotlightCount = document.getElementById("city-spotlight-count");

  function selectState(code, opts) {
    state.stateFilter = code;
    if (stateSelect) stateSelect.value = code;
    render();

    if (spotlight) {
      if (code !== "all" && window.RELAW_UTILS.renderCityscape) {
        window.RELAW_UTILS.renderCityscape("city-spotlight-svg", code);
        if (spotlightCount) {
          const n = stateCounts[code] || 0;
          spotlightCount.textContent = `${n} tracked matter${n === 1 ? "" : "s"} in ${RELAW_DATA.states[code]}`;
        }
        spotlight.classList.add("open");
      } else {
        spotlight.classList.remove("open");
      }
    }

    if (!opts || opts.scroll !== false) {
      const target = document.getElementById("filters-anchor") || grid;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
  window.RELAW_UTILS = window.RELAW_UTILS || {};
  window.RELAW_UTILS.selectState = selectState;

  /* Jurisdiction map + browse-by-state pill list */
  if (window.RELAW_UTILS.renderUsMap) {
    window.RELAW_UTILS.renderUsMap("usmap-host", (code) => selectState(code));
  }
  if (statePillList) {
    statePillList.innerHTML = representedStates
      .map(
        (code) =>
          `<button type="button" class="state-pill" data-state="${code}">${RELAW_DATA.states[code]} <span class="count">${stateCounts[code]}</span></button>`
      )
      .join("");
    statePillList.querySelectorAll(".state-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const code = pill.getAttribute("data-state");
        selectState(state.stateFilter === code ? "all" : code, { scroll: false });
      });
    });
  }

  let debounceTimer, searchLogTimer;
  searchInput.addEventListener("input", (e) => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      state.query = e.target.value.trim();
      render();
      clearTimeout(searchLogTimer);
      if (state.query.length >= 3 && window.RELAW_TRACK) {
        // Count only, never the words typed; logged once typing pauses.
        searchLogTimer = setTimeout(() => window.RELAW_TRACK("search", { detail: `tracker: ${getFiltered().length} results` }), 1500);
      }
    }, 160);
    if (window.RELAW_UTILS.loadMatterText) window.RELAW_UTILS.loadMatterText();
  });
  // Write-up text loads on the first search; re-filter when it arrives.
  document.addEventListener("relaw:matter-text", () => { if (state.query) render(); });
  statusSelect.addEventListener("change", (e) => { state.status = e.target.value; render(); });
  if (stateSelect) stateSelect.addEventListener("change", (e) => { state.stateFilter = e.target.value; render(); });
  sortSelect.addEventListener("change", (e) => { state.sort = e.target.value; render(); });
  function clearSince() {
    state.since = null;
    const url = new URL(window.location.href);
    url.searchParams.delete("since");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
    render();
  }

  clearBtn.addEventListener("click", () => {
    state.query = ""; state.status = "all"; state.stateFilter = "all"; state.sort = "newest"; state.categories.clear();
    if (state.since) { clearSince(); return; }
    searchInput.value = ""; statusSelect.value = "all"; sortSelect.value = "newest";
    if (stateSelect) stateSelect.value = "all";
    chipRow.querySelectorAll(".chip").forEach((c) => { c.classList.remove("active"); c.style.color = "var(--text-secondary)"; });
    render();
  });

  /* Export -- CSV/PDF of whatever the current filters are showing right
     now (re-runs getFiltered() at click time, not a stale snapshot from
     the last render). A short human-readable description of the active
     filters becomes both the PDF subtitle and the downloaded filename,
     so "export what I'm looking at" stays true after the file leaves
     the browser tab too. */
  function describeActiveFilters() {
    const parts = [];
    if (state.categories.size) {
      parts.push(RELAW_DATA.categories.filter((c) => state.categories.has(c.id)).map((c) => c.label).join(", "));
    }
    if (state.status !== "all") {
      const s = RELAW_DATA.statuses.find((s) => s.id === state.status);
      if (s) parts.push(s.label);
    }
    if (state.stateFilter !== "all" && RELAW_DATA.states[state.stateFilter]) {
      parts.push(RELAW_DATA.states[state.stateFilter]);
    }
    if (state.query) parts.push(`"${state.query}"`);
    if (state.since) parts.push(`added since ${state.since}`);
    return parts.length ? parts.join(" · ") : "All tracked matters";
  }
  function exportFilename(ext) {
    const safe = describeActiveFilters().replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 60);
    return `CREdocket_${safe || "Export"}_${new Date().toISOString().slice(0, 10)}.${ext}`;
  }
  // Bulk export of the whole hand-curated, individually-sourced tracker was
  // previously ungated -- anonymous, unauthenticated visitors could pull
  // the entire proprietary dataset. Gated to a free account (2026-09-13,
  // per the 10-agent premium-readiness review's data-asset finding) --
  // same "free account, no card required" bar every other gated feature
  // on the site (watchlists, full write-ups) already uses, not a paywall.
  function requireSignInForExport() {
    const session = window.RELAW_AUTH && window.RELAW_AUTH.getSession();
    if (session && session.user) return true;
    window.RELAW_UTILS.showToast("Sign in (free, no card required) to export matters.", { error: true });
    if (window.RELAW_AUTH) window.RELAW_AUTH.openSignInModal();
    return false;
  }
  if (exportDropdown && exportToggle) {
    exportToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      exportDropdown.classList.toggle("open");
    });
    document.addEventListener("click", (e) => {
      if (!exportDropdown.contains(e.target)) exportDropdown.classList.remove("open");
    });
    exportCsvBtn.addEventListener("click", () => {
      exportDropdown.classList.remove("open");
      if (!requireSignInForExport()) return;
      const filtered = getFiltered();
      if (!filtered.length) { window.RELAW_UTILS.showToast("No matters match the current filters — nothing to export.", { error: true }); return; }
      window.RELAW_UTILS.downloadTextFile(
        window.RELAW_UTILS.casesToCsv(filtered),
        exportFilename("csv"),
        "text/csv;charset=utf-8;"
      );
    });
    exportPdfBtn.addEventListener("click", () => {
      exportDropdown.classList.remove("open");
      if (!requireSignInForExport()) return;
      const filtered = getFiltered();
      if (!filtered.length) { window.RELAW_UTILS.showToast("No matters match the current filters — nothing to export.", { error: true }); return; }
      window.RELAW_UTILS.exportCasesToPdf(filtered, {
        title: "CREdocket — Litigation Tracker Export",
        subtitle: describeActiveFilters(),
        filename: exportFilename("pdf"),
      });
    });
  }

  /* Deep-link support: ?category=zoning-land-use and/or ?state=NY */
  const params = new URLSearchParams(window.location.search);
  const catParam = params.get("category");
  if (catParam && RELAW_DATA.categories.some((c) => c.id === catParam)) {
    state.categories.add(catParam);
    const idx = RELAW_DATA.categories.findIndex((c) => c.id === catParam);
    const chip = chipRow.children[idx];
    chip.classList.add("active");
    chip.style.color = RELAW_DATA.categories[idx].color;
  }
  const stateParam = params.get("state");
  if (stateParam && RELAW_DATA.states[stateParam]) {
    state.stateFilter = stateParam;
    if (stateSelect) stateSelect.value = stateParam;
  }
  const sinceParam = params.get("since");
  if (sinceParam && /^\d{4}-\d{2}-\d{2}$/.test(sinceParam)) state.since = sinceParam;
  const qParam = params.get("q");
  if (qParam) {
    state.query = qParam;
    searchInput.value = qParam;
    if (window.RELAW_UTILS.loadMatterText) window.RELAW_UTILS.loadMatterText();
    // Landing here sets .value directly, which never dispatches "input", so
    // the debounced tracker above never fires for a ?q= link (the matter-page
    // search box, or the global search overlay's "view all"). Log it here
    // once instead, same length floor as the typed path.
    if (qParam.trim().length >= 3 && window.RELAW_TRACK) {
      window.RELAW_TRACK("search", { detail: "tracker: landed via ?q=" });
    }
  }
  // ?case=<id> -- opens a specific matter's detail panel directly, e.g.
  // from a watchlist alert email, without the reader having to search
  // for it themselves.
  const caseParam = params.get("case");
  if (caseParam && window.RELAW_UTILS && window.RELAW_UTILS.openCaseDetail) {
    window.RELAW_UTILS.openCaseDetail(caseParam);
  }

  render();

  // The filter bar (#filters-anchor) sits below content this script renders
  // asynchronously (timeline, city spotlight, case grid), so the browser's
  // native on-load anchor scroll fires before the page has its final height
  // and lands short. Re-run the scroll once render() above has settled.
  if (window.location.hash === "#filters-anchor") {
    requestAnimationFrame(() => {
      document.getElementById("filters-anchor")?.scrollIntoView({ block: "start" });
    });
  }
})();
