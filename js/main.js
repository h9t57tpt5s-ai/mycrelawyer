/* =========================================================
   CREdocket — Shared site behavior
   Nav state, mobile menu, scroll reveals, count-up stats
   ========================================================= */

(function () {
  "use strict";

  /* ---------- Nav scroll state ---------- */
  const nav = document.querySelector(".nav");
  if (nav) {
    const onScroll = () => {
      nav.classList.toggle("is-scrolled", window.scrollY > 12);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ---------- Mobile nav toggle ---------- */
  const navToggle = document.querySelector(".nav-toggle");
  const navLinks = document.querySelector(".nav-links");
  const navScrim = document.querySelector(".nav-scrim");
  if (navToggle && navLinks) {
    const closeMenu = () => {
      navToggle.classList.remove("open");
      navLinks.classList.remove("open");
      if (navScrim) navScrim.classList.remove("open");
      document.body.style.overflow = "";
    };
    const openMenu = () => {
      navToggle.classList.add("open");
      navLinks.classList.add("open");
      if (navScrim) navScrim.classList.add("open");
      document.body.style.overflow = "hidden";
    };
    navToggle.addEventListener("click", () => {
      navToggle.classList.contains("open") ? closeMenu() : openMenu();
    });
    if (navScrim) navScrim.addEventListener("click", closeMenu);
    // Excludes the dropdown parent labels ("Tracker", "Guides &
    // Calculators", etc.) -- those no longer navigate (see the dropdown
    // section below), they toggle their submenu, and this listener used to
    // fire first and close the whole mobile panel out from under that
    // toggle before the user ever saw the submenu open.
    navLinks.querySelectorAll("a").forEach((a) => {
      if (a.parentElement.classList.contains("has-dropdown")) return;
      a.addEventListener("click", closeMenu);
    });
  }

  /* ---------- Nav dropdown ---------- */
  function closeAllDropdowns(except) {
    document.querySelectorAll(".nav-item.has-dropdown.open").forEach((item) => {
      if (item === except) return;
      item.classList.remove("open");
      const btn = item.querySelector(".nav-caret-btn");
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
  }
  function toggleDropdown(item, btn) {
    const isOpen = item.classList.toggle("open");
    btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    closeAllDropdowns(item);
  }
  document.querySelectorAll(".nav-item.has-dropdown").forEach((item) => {
    const btn = item.querySelector(".nav-caret-btn");
    if (!btn) return;
    // Every page bakes .active onto the ONE matching child link inside the
    // dropdown (e.g. "Judges & Courts" on judges.html) -- but the parent
    // label itself ("Research") never got any visual cue that the current
    // page lives in its section, so nothing in the top bar showed you were
    // even inside that part of the site. Reuses the existing a.active CSS
    // (color + underline) already defined for exact-match links -- no new
    // styles needed, just extending which element qualifies.
    const label = item.querySelector(":scope > a");
    if (label && item.querySelector(".nav-dropdown a.active")) label.classList.add("active");
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleDropdown(item, btn);
    });
    // The parent label itself (e.g. "Tracker", "Guides & Calculators") is a
    // real <a href> pointing at whichever child page happened to be listed
    // first -- an implementation accident, not a deliberate landing page,
    // and clicking it used to silently navigate there instead of doing what
    // every visual cue around it implies (revealing the submenu, same as
    // the caret). A plain left-click now toggles the submenu instead;
    // modified clicks (cmd/ctrl/middle-click -- "open in a new tab") are
    // left alone so that real, if incidental, affordance still works.
    if (label) {
      label.addEventListener("click", (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        toggleDropdown(item, btn);
      });
    }
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".nav-item.has-dropdown")) closeAllDropdowns();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllDropdowns();
  });

  /* ---------- Scroll reveal ---------- */
  const revealEls = document.querySelectorAll(".reveal, .reveal-stagger");
  if (revealEls.length && "IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.14, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("in-view"));
  }

  /* ---------- Stats ---------- */
  // No count-up from 0 any more (2026-12-19): a crawler or screenshot taken
  // mid-animation recorded a partial number (Google's summary of the site
  // said "73 tracked matters" when there were 431). The final number is
  // shown at once.
  function animateCount(el) {
    const target = parseFloat(el.getAttribute("data-count"));
    const suffix = el.getAttribute("data-suffix") || "";
    if (!Number.isFinite(target)) return;
    el.textContent = (Number.isInteger(target) ? target : target.toFixed(1)) + suffix;
  }

  const countEls = document.querySelectorAll("[data-count]");
  if (countEls.length && "IntersectionObserver" in window) {
    const countIo = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            animateCount(entry.target);
            countIo.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.6 }
    );
    countEls.forEach((el) => countIo.observe(el));
  }

  /* ---------- Footer year ---------- */
  document.querySelectorAll("[data-year]").forEach((el) => {
    el.textContent = new Date().getFullYear();
  });

  /* ---------- Hero headline rotation (homepage only) ----------
     User liked more than one draft tagline and asked for a rotating
     set "to keep the site fresh" -- picks one at random per page load.
     The hardcoded HTML text stays as the no-JS/SEO fallback. */
  const heroHeadline = document.getElementById("hero-headline");
  if (heroHeadline) {
    const HERO_TAGLINES = [
      "Where commercial real estate meets the courtroom.",
      "Litigation risk, tracked in real time.",
      "Every CRE lawsuit that matters, in one place.",
      "Commercial real estate litigation, mapped and tracked.",
      "The legal risk behind every deal, tracked live.",
      "Built for anyone who can't afford to miss a lawsuit that touches their deal.",
      "The litigation tracker for owners, developers, managers, and REITs.",
    ];
    heroHeadline.textContent = HERO_TAGLINES[Math.floor(Math.random() * HERO_TAGLINES.length)];
  }

  /* ---------- Hero live tracking map + feed (homepage only) ----------
     v1 was a decorative schematic-skyline SVG. v2: 3 real matters
     fanned like a stack of papers -- read as a rendering bug, not a
     deliberate look ("looks like a programming error"), per direct
     feedback. v3 was an all-dark "mission control" feed panel -- liked
     the precision/register, not the black ("still prefer a lighter
     color palette... still need slick graphics"). v4: the real
     jurisdiction map (same one on litigation.html) as the actual
     graphic, light palette, plus 3 of the most recent real matters
     below it, flat and grid-aligned, next to the headline as before
     (user: "I like having the stack next to the tagline"). */
  const heroMapHost = document.getElementById("hero-usmap-host");
  const heroMapSub = document.getElementById("hero-map-sub");
  const feedList = document.getElementById("hero-feed-list");
  const statStates = document.getElementById("hero-stat-states");
  const statCategories = document.getElementById("hero-stat-categories");
  if (feedList && typeof RELAW_DATA !== "undefined") {
    const catMap = Object.fromEntries(RELAW_DATA.categories.map((c) => [c.id, c]));
    const statusMap = Object.fromEntries(RELAW_DATA.statuses.map((s) => [s.id, s]));

    // The digest's chosen "flagship" story for its most recent run (the one
    // it wrote a full article for -- see scripts/re-legal-news-digest-
    // prompt.md) is marked `featured: true` on exactly one case per run.
    // Its own `date` (the underlying legal event) is often weeks/months old
    // even on the day it's added, so a plain "3 most recent by event date"
    // sort can and does leave it out entirely -- pin the most recently-
    // added featured case into the first slot instead of leaving that to
    // chance, then fill the rest with the usual recency sort.
    //
    // Two limits (Jeff, 2026-09-26: "why are there two today's top stories
    // and both have dates that are months old?"): every digest run flags its
    // flagship and never clears earlier flags, so only the ONE pinned case
    // gets the badge; and a flagship whose underlying event is more than 30
    // days old (news coverage sometimes lags a filing by months) is not
    // presented as a top story at all.
    //
    // 2026-10-14 (Jeff: an Oct. 8 foreclosure stayed "Top Story" while
    // rulings from Oct. 13 and that day's additions sat below it, because
    // only the cloud digest sets `featured`): the top story is now the latest
    // development -- the newest event among matters added in the last three
    // days (event within 14 days), with the digest's flag only breaking ties.
    // Nothing recent enough: no badge, just the newest events.
    const DAY_MS = 86400000;
    const newest = RELAW_DATA.cases.map((c) => c.addedDate || "").sort().at(-1) || "";
    const featuredCase = [...RELAW_DATA.cases]
      .filter((c) => c.addedDate && (new Date(newest) - new Date(c.addedDate)) <= 3 * DAY_MS &&
        (Date.now() - new Date(c.date + "T00:00:00")) <= 14 * DAY_MS)
      .sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : 0) ||
        ((b.featured ? 1 : 0) - (a.featured ? 1 : 0)) ||
        ((b.amountUsd || 0) - (a.amountUsd || 0)))[0];
    const addedToday = featuredCase && featuredCase.addedDate &&
      featuredCase.addedDate === new Date().toISOString().slice(0, 10);

    const byRecentEvent = [...RELAW_DATA.cases]
      .filter((c) => !featuredCase || c.id !== featuredCase.id)
      .sort((a, b) => new Date(b.date) - new Date(a.date));

    const recent = featuredCase
      ? [featuredCase, ...byRecentEvent].slice(0, 3)
      : byRecentEvent.slice(0, 3);

    // Same computation state-guides.html uses for its own "N states with
    // tracked matters" count -- states with at least one real matter,
    // not all 51 (several tools cover all 51; the tracker itself only
    // has real matters in a subset).
    const statesWithMatters = new Set(RELAW_DATA.cases.map((c) => c.state).filter(Boolean));
    if (statCategories) statCategories.textContent = RELAW_DATA.categories.length;
    // D.C. is not a state; count it separately (it had made "51 states").
    // Nor are Puerto Rico and the other territories (PR made "49 states").
    const NOT_STATES = ["DC", "PR", "GU", "VI", "AS", "MP"];
    const stateCount = [...statesWithMatters].filter((s) => !NOT_STATES.includes(s)).length;
    const hasPR = statesWithMatters.has("PR");
    const hasDC = statesWithMatters.has("DC");
    if (statStates) statStates.textContent = stateCount;
    const statStatesLabel = document.getElementById("hero-stat-states-label");
    if (statStatesLabel) statStatesLabel.textContent = hasDC ? "States + D.C." : "States";
    if (heroMapSub) heroMapSub.textContent = `Matters in ${stateCount} state${stateCount === 1 ? "" : "s"}${hasDC && hasPR ? ", D.C. and Puerto Rico" : hasDC ? " and D.C." : hasPR ? " and Puerto Rico" : ""}`;

    if (heroMapHost && window.RELAW_UTILS.renderUsMap) {
      window.RELAW_UTILS.renderUsMap("hero-usmap-host", (code) => {
        window.location.href = `litigation.html?state=${code}`;
      });
    }

    feedList.innerHTML = recent.map((c) => {
      // A matter may have no category (category: null).
      const cat = catMap[c.category] || { label: "", color: "var(--text-muted)" };
      const status = statusMap[c.status];
      return `
        <div class="hero-feed-row" data-case-id="${c.id}">
          <span class="hero-feed-row-no"><span class="dot" style="background:${status.color}"></span></span>
          <span class="hero-feed-row-title">${featuredCase && c.id === featuredCase.id ? `<span class="badge badge-live" style="margin-right:8px;">${addedToday ? "Today's Top Story" : "Top Story"}</span>` : ""}${c.title}<span>${[cat.label, status.label].filter(Boolean).join(" · ")}</span></span>
          <span class="hero-feed-row-date">${formatDate(c.date)}</span>
        </div>`;
    }).join("");
  }

  function formatDate(iso) {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  /* ---------- Returning-visitor banner ----------
     Client-side only (localStorage), no account or backend needed. Counts
     matters added since the visitor's last recorded visit to this page and
     offers a way back in. A first-ever visit just records today's date;
     a same-day repeat visit doesn't re-show the banner. */
  const returningBanner = document.getElementById("returning-visitor-banner");
  if (returningBanner && typeof RELAW_DATA !== "undefined") {
    const LAST_VISIT_KEY = "credocket_last_visit";
    const todayIso = new Date().toISOString().slice(0, 10);
    let lastVisit = null;
    try { lastVisit = localStorage.getItem(LAST_VISIT_KEY); } catch (e) { /* private window */ }
    if (lastVisit && lastVisit < todayIso) {
      const newCount = RELAW_DATA.cases.filter((c) => c.addedDate && c.addedDate > lastVisit).length;
      if (newCount > 0) {
        // The link opens the tracker filtered to exactly these matters
        // (Jeff, 2026-10-22: "I can't click on anything to get to the new
        // items since my last visit").
        const link = `litigation.html?since=${lastVisit}#filters-anchor`;
        returningBanner.innerHTML = `<strong>${newCount} new matter${newCount === 1 ? "" : "s"}</strong> tracked since your last visit (${formatDate(lastVisit)}) — <a href="${link}">see what's new &rarr;</a>`;
        returningBanner.hidden = false;
        // The nav is position:fixed over the top of <main>, so the banner
        // sat under it and the nav swallowed every click on the link. Drop
        // the banner below the nav and take the same height out of the
        // header below it, so the page doesn't shift down.
        const navEl = document.querySelector(".nav");
        if (navEl) {
          const navH = navEl.offsetHeight + (navEl.classList.contains("is-scrolled") ? 12 : 0);
          returningBanner.style.marginTop = navH + "px";
          const next = returningBanner.nextElementSibling;
          if (next) {
            const pad = parseFloat(getComputedStyle(next).paddingTop) || 0;
            if (pad > navH) next.style.paddingTop = Math.max(24, pad - navH) + "px";
          }
        }
      }
    }
    try { localStorage.setItem(LAST_VISIT_KEY, todayIso); } catch (e) { /* private window */ }
  }

  /* ---------- Newsletter band: real weekly count ----------
     The "The CRE Distress Brief, every Monday" sign-up band's description
     defaults to generic copy (what is in the no-JS/crawler markup). Where
     RELAW_DATA has loaded, swap in the real trailing-7-day new-matter
     count, same window prerender.ts's own freshness figures use. Never
     hand-typed, and never shown as "0 new" -- the generic sentence stays
     if the week had none. */
  const nlLede = document.querySelector("[data-nl-lede]");
  if (nlLede && typeof RELAW_DATA !== "undefined") {
    const cutoff = Date.now() - 7 * 86_400_000;
    const weekCount = RELAW_DATA.cases.filter((c) => c.addedDate && new Date(c.addedDate + "T00:00:00Z").getTime() > cutoff).length;
    if (weekCount > 0) {
      nlLede.textContent = `This week: ${weekCount} new commercial real estate ${weekCount === 1 ? "lawsuit" : "lawsuits"}, plus the week's bankruptcies, CMBS defaults and foreclosure postings, charted.`;
    }
  }

  /* ---------- Shared render helpers ---------- */
  function categoryById(id) {
    return RELAW_DATA.categories.find((c) => c.id === id);
  }
  function statusById(id) {
    return RELAW_DATA.statuses.find((s) => s.id === id);
  }

  function caseCardHtml(c) {
    const cat = categoryById(c.category);
    const status = statusById(c.status);
    const isLive = c.source === "live";
    // Always the underlying legal event's own date -- never addedDate.
    // A "when we added it" date used to double as a rough proxy for "how
    // current is this" (dateField: "added", previously used by the
    // Litigation Tracker and homepage featured cards), which worked while
    // the gap between an event and when we tracked it was days or weeks.
    // Backfilling older state-court matters to close Coverage Map gaps
    // broke that assumption -- a 2024 filing added to the tracker today
    // is not "recent" by any reasonable reading, so recency now only ever
    // means the event's own date, everywhere a date is shown as such.
    const dateTitleAttr = c.addedDate && c.addedDate !== c.date
      ? ` title="Added to tracker: ${formatDate(c.addedDate)}"`
      : "";
    return `
      <article class="card case-card reveal" data-case-id="${c.id}">
        <div class="case-card-top">
          ${cat ? `<span class="badge" style="background:color-mix(in srgb, ${cat.color} 16%, transparent); color:${cat.color}; border:1px solid color-mix(in srgb, ${cat.color} 35%, transparent);">
            <span class="badge-dot" style="background:${cat.color}"></span>${cat.label}
          </span>` : ""}
          ${isLive ? `<span class="badge badge-live">Verified Update</span>` : ""}
          <span class="status-pill" style="color:${status.color}">
            <span class="dot" style="background:${status.color}"></span>${status.label}
          </span>
        </div>
        <h3><a class="case-link" href="/matters/${c.id}.html">${c.title}</a></h3>
        ${c.brief ? `<p class="case-brief">${c.brief}</p>` : ""}
        <p class="summary${c.brief ? " summary-sub" : ""}">${c.summary}</p>
        ${c.amount ? `<div class="detail-tag" style="display:inline-block; margin-bottom:14px;">${c.amount}</div>` : ""}
        <div class="case-card-meta">
          <span${dateTitleAttr}>${formatDate(c.date)}</span>
          <span>${c.jurisdiction}</span>
        </div>
      </article>`;
  }

  // A single matter, referenced from somewhere that ISN'T the tracker grid
  // (a judge's or company's "matters" list, a court's docket) -- these used
  // to degrade to a bare, colorless <span>Title ↗</span> with no category,
  // no status, no date, so a user drilling from "which judge handles the
  // most matters" into that judge's own case list lost every visual signal
  // the tracker invests in everywhere else. One compact row instead: the
  // same category/status colors as caseCardHtml above, just single-line.
  // opts.suffix appends extra text after the title (e.g. courts.html's
  // " · Judge Name"); opts.className lets a call site add its own spacing.
  function caseChipHtml(c, opts) {
    opts = opts || {};
    const cat = categoryById(c.category);
    const status = statusById(c.status);
    return `<span class="case-chip${opts.className ? " " + opts.className : ""}" data-case-id="${c.id}">
        <span class="case-chip-dot" style="background:${cat ? cat.color : "var(--text-muted)"}" title="${cat ? cat.label : ""}"></span>
        <span class="case-chip-dot" style="background:${status ? status.color : "var(--text-muted)"}" title="${status ? status.label : ""}"></span>
        <span class="case-chip-title">${c.title}${opts.suffix || ""}</span>
        <span class="case-chip-date">${formatDate(c.date)}</span>
      </span>`;
  }

  /* Settlement-rate aggregate for a judge's matters, shared by every
     judge-<slug>.html profile page (via the DOMContentLoaded block near
     the bottom of this file) and by judges.html's directory card. Single
     source of truth for both the "resolved" definition (settled or ruling
     -- filed/pending/appeal haven't reached an outcome yet) and the
     minimum-sample-size bar, so the two call sites can't drift apart.
     Mirrors the minimum of 3 already used for the settlement-benchmarks
     aggregate on contribute-settlement.html -- same honesty discipline:
     don't show a rate computed from 1-2 data points. */
  function judgeSettlementStats(matters, minSample) {
    // 5, not 3: a judge with three appellate rulings showed "0% settlement
    // rate", which says nothing about that judge (2026-12-19).
    minSample = minSample || 5;
    const RESOLVED_STATUSES = ["settled", "ruling"];
    const resolved = (matters || []).filter((c) => RESOLVED_STATUSES.indexOf(c.status) !== -1);
    const settledCount = resolved.filter((c) => c.status === "settled").length;
    return {
      resolvedCount: resolved.length,
      settledCount: settledCount,
      minSample: minSample,
      sufficientSample: resolved.length >= minSample,
      rate: resolved.length ? Math.round((settledCount / resolved.length) * 100) : null,
    };
  }

  window.RELAW_UTILS = window.RELAW_UTILS || {};
  window.RELAW_UTILS.formatDate = formatDate;
  window.RELAW_UTILS.categoryById = typeof RELAW_DATA !== "undefined" ? categoryById : null;
  window.RELAW_UTILS.statusById = typeof RELAW_DATA !== "undefined" ? statusById : null;
  window.RELAW_UTILS.caseCardHtml = typeof RELAW_DATA !== "undefined" ? caseCardHtml : null;
  window.RELAW_UTILS.caseChipHtml = typeof RELAW_DATA !== "undefined" ? caseChipHtml : null;
  window.RELAW_UTILS.judgeSettlementStats = judgeSettlementStats;

  /* Renders the byline row shown under every case's headline in the detail
     panel. Single source of truth is RELAW_DATA.author (js/data.js) — this
     applies uniformly to every case, past and future, including ones added
     by the automated digest, without touching individual case records. */
  function bylineHtml() {
    if (typeof RELAW_DATA === "undefined" || !RELAW_DATA.author) return "";
    const a = RELAW_DATA.author;
    return `<div class="byline-row">
      <div class="byline-avatar">${a.initials}</div>
      <div class="byline-text">By <a href="${/^(https?:)?\/\//.test(a.bioUrl) || a.bioUrl.startsWith("/") ? a.bioUrl : "/" + a.bioUrl}">${a.name}</a>, ${a.title}</div>
    </div>`;
  }
  window.RELAW_UTILS.bylineHtml = typeof RELAW_DATA !== "undefined" ? bylineHtml : null;

  /* Shared toast helper -- replaces the native alert() popups that were
     still handling PDF/report-generation errors in case-valuation-report.js,
     eviction-guide-report.js, and premises-liability-report.js. A blocking
     OS-chrome dialog looked out of place next to this site's fully custom
     gate-card/status-line error components everywhere else. One shared,
     dismissible, auto-expiring toast instead, used from any page that
     loads this file. */
  function showToast(message, opts) {
    opts = opts || {};
    let host = document.getElementById("relaw-toast-host");
    if (!host) {
      host = document.createElement("div");
      host.id = "relaw-toast-host";
      host.className = "toast-host";
      document.body.appendChild(host);
    }
    const toast = document.createElement("div");
    toast.className = "toast" + (opts.error ? " is-error" : "");
    toast.setAttribute("role", "status");
    toast.textContent = message;
    host.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("in-view"));
    const dismiss = () => {
      toast.classList.remove("in-view");
      setTimeout(() => toast.remove(), 250);
    };
    toast.addEventListener("click", dismiss);
    setTimeout(dismiss, opts.duration || 5000);
  }
  window.RELAW_UTILS.showToast = showToast;

  /* ---------- Export: filtered case list to CSV / PDF ----------
     Shared by litigation.html's filter bar (the primary use case: export
     whatever the current category/status/state/search filters are
     currently showing) and reusable anywhere else a page has an array of
     real case objects on hand. No backend involved -- everything here
     runs client-side against RELAW_DATA.cases (or a filtered subset of
     it) already in memory. */
  function csvCell(v) {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function casesToCsv(cases) {
    // Structured columns (parties, judge, amount in USD, docket) are what an
    // institution filters and joins on; the prose columns stay for reading.
    const headers = ["ID", "Title", "Category", "Status", "Date", "Jurisdiction", "State", "Parties", "Judge", "Amount (USD)", "Amount basis", "Amount", "Property type", "Summary", "Source URL", "Docket URL", "Added"];
    const rows = cases.map((c) => {
      const cat = categoryById(c.category);
      const status = statusById(c.status);
      const stateName = (c.state && RELAW_DATA.states && RELAW_DATA.states[c.state]) || c.state || "";
      return [
        c.id, c.title, cat ? cat.label : (c.category || ""), status ? status.label : c.status,
        c.date || "", c.jurisdiction, stateName,
        (c.parties || []).map((p) => (p.role ? p.role + ": " : "") + p.name).join("; "),
        c.judge || "", typeof c.amountUsd === "number" ? c.amountUsd : "", c.amountUsd ? (c.amountBasis || "") : "",
        c.amount || "", c.propertyType || "", c.summary, c.sourceUrl || "", c.docketUrl || "", c.addedDate || "",
      ].map(csvCell).join(",");
    });
    // Leading BOM so Excel (which guesses encoding from the byte order
    // mark, not a declared charset the way a browser would) opens this as
    // UTF-8 instead of mis-rendering an em dash or a party name's accented
    // character -- both of which show up in real matter titles/summaries.
    return "﻿" + [headers.map(csvCell).join(","), ...rows].join("\r\n");
  }
  function downloadTextFile(text, filename, mimeType) {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // Hand-rolled instead of a table plugin -- jsPDF 2.5.1 (already loaded
  // on case-valuation.html/eviction-guide.html/premises-liability-guide.html
  // for their own report downloads) has no bundled table renderer, and one
  // more compact row per matter (bold title + a muted meta line) reads
  // better for a docket export than a cramped grid would anyway.
  function exportCasesToPdf(cases, opts) {
    opts = opts || {};
    if (typeof window.jspdf === "undefined") {
      showToast("PDF export isn't available on this page yet — try again in a moment, or use Export CSV instead.", { error: true });
      return;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "letter" });
    const marginX = 48;
    let y = 56;
    const pageHeight = doc.internal.pageSize.getHeight();
    const pageWidth = doc.internal.pageSize.getWidth();
    const contentWidth = pageWidth - marginX * 2;
    function addPageIfNeeded(need) {
      if (y + need > pageHeight - 48) {
        doc.addPage();
        y = 56;
      }
    }
    doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(20, 24, 33);
    doc.text(opts.title || "CREdocket — Litigation Tracker Export", marginX, y); y += 20;
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(100, 106, 120);
    const subtitle = (opts.subtitle ? opts.subtitle + " — " : "") +
      `${cases.length} matter${cases.length === 1 ? "" : "s"} — generated ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
    doc.text(subtitle, marginX, y); y += 10;
    doc.setDrawColor(210, 213, 219);
    doc.line(marginX, y, pageWidth - marginX, y); y += 22;

    cases.forEach((c) => {
      const cat = categoryById(c.category);
      const status = statusById(c.status);
      addPageIfNeeded(50);
      doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(20, 24, 33);
      const titleLines = doc.splitTextToSize(c.title, contentWidth);
      doc.text(titleLines, marginX, y); y += titleLines.length * 13 + 3;
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(100, 106, 120);
      const stateName = (c.state && RELAW_DATA.states && RELAW_DATA.states[c.state]) || c.state || "";
      const metaLine = [
        cat ? cat.label : null,
        status ? status.label : null,
        formatDate(c.date),
        c.jurisdiction,
        c.amount || null,
      ].filter(Boolean).join("  |  ");
      const metaLines = doc.splitTextToSize(metaLine, contentWidth);
      addPageIfNeeded(metaLines.length * 11 + 14);
      doc.text(metaLines, marginX, y); y += metaLines.length * 11 + 10;
      doc.setDrawColor(232, 234, 238);
      doc.line(marginX, y, pageWidth - marginX, y); y += 14;
    });

    doc.save(opts.filename || `CREdocket_Export_${new Date().toISOString().slice(0, 10)}.pdf`);
  }
  window.RELAW_UTILS.casesToCsv = typeof RELAW_DATA !== "undefined" ? casesToCsv : null;
  window.RELAW_UTILS.downloadTextFile = downloadTextFile;
  window.RELAW_UTILS.exportCasesToPdf = typeof RELAW_DATA !== "undefined" ? exportCasesToPdf : null;

  // ---- Post-free-tool watchlist CTA ----
  // Added 2026-09-13 (10-agent premium-readiness review, UX finding): the
  // free rule-based tools (Mechanic's Lien Calculator, ADA Risk Flagging,
  // Premises Liability Checklist) each deliver a real, useful answer and
  // then dead-end -- nothing on the page connects that moment (a visitor
  // has just proven real intent, for a specific state/category) to the
  // one thing on the site that would keep them coming back: a free
  // watchlist. This is that connective tissue, reused across all three.
  // account.html's own ?state=/?category= query-param prefill is wired
  // in js/watchlists.js.
  function stateCodeByName(name) {
    if (typeof RELAW_DATA === "undefined" || !RELAW_DATA.states || !name) return null;
    const entry = Object.entries(RELAW_DATA.states).find(([, n]) => n === name);
    return entry ? entry[0] : null;
  }
  function watchlistCtaHtml(opts) {
    opts = opts || {};
    const params = new URLSearchParams();
    if (opts.stateCode) params.set("state", opts.stateCode);
    if (opts.categoryId) params.set("category", opts.categoryId);
    const qs = params.toString();
    return `<div class="card" style="padding:20px; margin-top:16px; border-style:dashed;">
      <div class="eyebrow" style="margin-bottom:8px;">Stay Ahead Of This</div>
      <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:14px;">${opts.message || "Get a free email alert the moment a new matter like this is added to the tracker — no card required."}</p>
      <a href="account.html${qs ? "?" + qs : ""}" class="btn btn-primary btn-sm">Create a free watchlist</a>
    </div>`;
  }
  window.RELAW_UTILS.stateCodeByName = stateCodeByName;
  window.RELAW_UTILS.watchlistCtaHtml = watchlistCtaHtml;

  /* Shared empty-state component -- litigation.js already had a real one
     (icon + message, centered) but three other "nothing here yet" states
     (watchlists, timeline, contribute-a-settlement) were bare <p> tags
     with no box and no icon, and none of the four ever offered an actual
     action -- just prose telling the user to look "above" for the thing
     that would fix it. One shared builder, reused everywhere, with a real
     optional button instead of a pointer. */
  function emptyStateHtml(opts) {
    opts = opts || {};
    const icon = opts.icon || '<svg viewBox="0 0 24 24" fill="none"><path d="M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    const actionHtml = (opts.actionLabel && opts.actionId)
      ? `<button type="button" class="btn btn-ghost btn-sm" id="${opts.actionId}" style="margin-top:16px;">${opts.actionLabel}</button>`
      : "";
    return `<div class="empty-state"${opts.gridSpan ? ` style="grid-column: 1 / -1;"` : ""}>
      ${icon}
      <p>${opts.message}</p>
      ${actionHtml}
    </div>`;
  }
  window.RELAW_UTILS.emptyStateHtml = emptyStateHtml;

  /* Injects/updates a single JSON-LD block describing the currently open
     case's authorship, mirroring the visible byline above so the two never
     drift out of sync. Removed on close since it only describes whichever
     case is currently open. */
  function setCaseAuthorshipSchema(c) {
    if (typeof RELAW_DATA === "undefined" || !RELAW_DATA.author) return;
    const a = RELAW_DATA.author;
    let tag = document.getElementById("case-authorship-schema");
    if (!tag) {
      tag = document.createElement("script");
      tag.type = "application/ld+json";
      tag.id = "case-authorship-schema";
      document.head.appendChild(tag);
    }
    tag.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "LegalUpdate",
      headline: c.title,
      datePublished: c.addedDate || c.date,
      about: c.tags || [],
      author: {
        "@type": "Person",
        name: a.name,
        jobTitle: a.title,
        url: a.bioUrl ? `https://credocket.com/${a.bioUrl}` : undefined,
        sameAs: [a.linkedin]
      },
      publisher: { "@type": "Organization", name: "CREdocket" }
    });
  }
  function clearCaseAuthorshipSchema() {
    const tag = document.getElementById("case-authorship-schema");
    if (tag) tag.remove();
  }

  /* ---------- Court activity on a matter ----------
     ops/docket-activity.json is written daily by scripts/track_dockets.py
     from CourtListener for every matter with a CourtListener docket: the
     court's own short entry text, entry dates and the termination date.
     Public court record, so shown outside the sign-in gate. */
  let docketActivityPromise = null;
  function loadDocketActivity() {
    if (!docketActivityPromise) {
      docketActivityPromise = fetch("ops/docket-activity.json", { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    return docketActivityPromise;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function renderDocketActivity(c) {
    const m = /courtlistener\.com\/docket\/(\d+)\//.exec(c.docketUrl || "");
    if (!m) return;
    loadDocketActivity().then((data) => {
      const slot = document.getElementById("detail-docket-activity");
      const d = data && data.dockets && data.dockets[m[1]];
      // The panel may have moved on to another matter while this loaded.
      if (!slot || !d || (d.caseIds && d.caseIds.indexOf(c.id) === -1)) return;
      const entries = (d.entries || []).slice(0, 5);
      if (!entries.length && !d.dateTerminated) return;
      const checked = data.updatedAt ? formatDate(data.updatedAt.slice(0, 10)) : "";
      slot.innerHTML = `
        <div class="rule mt-24" style="margin-bottom:24px;"></div>
        <h3 style="margin-bottom:6px;">Latest court activity</h3>
        <p class="text-secondary docket-activity-note">From the ${escapeHtml(d.court || "federal")} docket${d.docketNumber ? " (No. " + escapeHtml(d.docketNumber) + ")" : ""} via CourtListener, checked ${checked}. Entries reach CourtListener with some delay, and not every entry does.</p>
        ${d.dateTerminated ? `<p class="docket-activity-closed">The docket shows this case closed on ${formatDate(d.dateTerminated)}.</p>` : ""}
        <ul class="docket-activity-list">
          ${entries.map((e) => `
            <li>
              <span class="docket-activity-date">${e.date ? formatDate(e.date) : ""}</span>
              <span class="docket-activity-text">${e.ruling ? '<span class="docket-activity-flag">Ruling</span>' : ""}${e.url ? `<a href="${escapeHtml(e.url)}" target="_blank" rel="noopener">${escapeHtml(e.text || "Docket entry")}</a>` : escapeHtml(e.text || "Docket entry")}${e.number ? ` <span class="docket-activity-no">No. ${escapeHtml(e.number)}</span>` : ""}</span>
            </li>`).join("")}
        </ul>`;
    });
  }

  /* ---------- Keep reading: related, new this week, one-field alerts ----------
     Shown under every matter in the panel (2026-10-06: 11 of ~460 visits
     looked at a second page). Matter pages build the same lists at build
     time (scripts/build_matter_pages.ts). */
  // Same rule as scripts/build_matter_pages.ts partyKey: case, punctuation,
  // "The" and corporate suffixes ignored; parties in 2+ matters are linked.
  function partyKey(name) {
    let s = String(name || "").toLowerCase().replace(/&/g, "and").replace(/\(.*?\)/g, "").replace(/[.,']/g, "").replace(/\s+/g, " ").trim();
    let prev = "";
    while (prev !== s) {
      prev = s;
      s = s.replace(/\s+(llc|inc|incorporated|corp|corporation|co|company|lp|llp|ltd|na|national association|plc)$/, "").trim();
    }
    return s.replace(/^the\s+/, "");
  }
  let partyIndex = null;
  function sharedParties(c) {
    if (!partyIndex) {
      partyIndex = new Map();
      RELAW_DATA.cases.forEach((x) => (x.parties || []).forEach((p) => {
        const k = partyKey(p.name);
        if (k.length < 4) return;
        const e = partyIndex.get(k) || { names: new Map(), ids: new Set() };
        e.names.set(p.name, (e.names.get(p.name) || 0) + 1);
        e.ids.add(x.id);
        partyIndex.set(k, e);
      }));
    }
    const seen = new Set(), out = [];
    (c.parties || []).forEach((p) => {
      const k = partyKey(p.name), e = partyIndex.get(k);
      if (!e || seen.has(k) || e.ids.size < 2) return;
      seen.add(k);
      const name = [...e.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const others = RELAW_DATA.cases.filter((x) => x.id !== c.id && e.ids.has(x.id)).sort((a, b) => (b.date > a.date ? 1 : -1)).slice(0, 5);
      out.push({ name, others });
    });
    return out;
  }
  function relatedMatters(c, n) {
    const same = RELAW_DATA.cases.filter((x) => x.id !== c.id && x.category === c.category);
    const byDate = (a, b) => (b.date > a.date ? 1 : -1);
    const local = same.filter((x) => c.state && x.state === c.state).sort(byDate);
    const rest = same.filter((x) => !local.includes(x)).sort(byDate);
    return [...local, ...rest].slice(0, n);
  }
  function newThisWeek(c, n) {
    return RELAW_DATA.cases.filter((x) => x.id !== c.id)
      .sort((a, b) => ((b.addedDate || b.date) > (a.addedDate || a.date) ? 1 : -1)).slice(0, n);
  }
  function chipList(list) {
    return `<ul class="keep-list">${list.map((x) => `<li><a class="case-link" href="/matters/${x.id}.html" data-case-id="${x.id}">${x.title}</a><span>${formatDate(x.date)}</span></li>`).join("")}</ul>`;
  }
  function alertTarget(c) {
    const cat = categoryById(c.category);
    const stateName = c.state && RELAW_DATA.states ? RELAW_DATA.states[c.state] : "";
    return {
      label: `${cat ? cat.label : "these"} matters${stateName ? ` in ${stateName}` : ""}`,
      watchlist: { name: [cat ? cat.label : c.category, stateName].filter(Boolean).join(" — ") || "All matters", categories: c.category ? [c.category] : [], states: c.state ? [c.state] : [] },
    };
  }
  // Matters with a CourtListener docket can be followed (same box as the
  // matter pages, js/matter-page.js): the daily docket job emails each new
  // ruling or closing.
  function followTarget(c) {
    const m = /courtlistener\.com\/docket\/(\d+)\//.exec(c.docketUrl || "");
    if (!m) return null;
    const label = String(c.title || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").slice(0, 200);
    return { docketId: Number(m[1]), label, path: `/matters/${c.id}.html` };
  }
  function keepReadingHtml(c) {
    const t = alertTarget(c);
    const f = followTarget(c);
    return `
        <div class="keep-reading">
          ${f ? `<div class="alert-box" data-follow-box>
            <div class="eyebrow">Alerts</div>
            <h3>Email me when the court rules in this case</h3>
            <form class="gate-form" data-follow-form novalidate>
              <label class="sr-only" for="follow-email-${c.id}">Email address</label>
              <input type="email" id="follow-email-${c.id}" autocomplete="email" placeholder="you@company.com" />
              <button type="submit" class="btn btn-primary btn-sm">Follow this case</button>
            </form>
            <p class="gate-form-status" data-follow-status role="status"></p>
          </div>` : ""}
          <div class="alert-box" data-alert-box>
            <div class="eyebrow">Alerts</div>
            <h3>Get an email when new ${escapeHtml(t.label)} are filed</h3>
            <form class="gate-form" data-alert-form novalidate>
              <label class="sr-only" for="alert-email-${c.id}">Email address</label>
              <input type="email" id="alert-email-${c.id}" autocomplete="email" placeholder="you@company.com" />
              <button type="submit" class="btn btn-ghost btn-sm">Create alert</button>
            </form>
            <p class="gate-form-status" data-alert-status role="status"></p>
          </div>
          ${sharedParties(c).map((p) => `<h3>Other matters involving ${escapeHtml(p.name)}</h3>
          ${chipList(p.others)}`).join("")}
          <h3>Related matters</h3>
          ${chipList(relatedMatters(c, 4))}
          <h3>Recently added</h3>
          ${chipList(newThisWeek(c, 4))}
        </div>`;
  }
  // Signed in: one click creates the watchlist. Signed out: the email gets a
  // sign-in link, and the watchlist is created when they come back.
  function wireAlertBox(root, c) {
    const box = root.querySelector("[data-alert-box]");
    if (!box || !window.RELAW_AUTH) return;
    const t = alertTarget(c);
    const form = box.querySelector("[data-alert-form]");
    const input = form.querySelector("input");
    const status = box.querySelector("[data-alert-status]");
    const signedIn = !!window.RELAW_AUTH.getSession();
    if (signedIn) { input.hidden = true; form.querySelector("button").textContent = "Create this alert"; }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      status.className = "gate-form-status"; status.textContent = "Saving…";
      if (window.RELAW_AUTH.getSession()) {
        const res = await window.RELAW_AUTH.createWatchlist(t.watchlist);
        status.textContent = res.ok ? (res.existed ? "You already have this alert." : "Alert created. Manage it on your account page.") : res.error;
      } else {
        if (window.RELAW_TRACK) window.RELAW_TRACK("watchlist_cta", { caseId: c.id, detail: "email" });
        const res = await window.RELAW_AUTH.sendMagicLink(input.value, { watchlist: t.watchlist });
        status.textContent = res.ok ? "Check your inbox. Your alert is created when you click the sign-in link." : res.error;
        status.className = "gate-form-status " + (res.ok ? "is-success" : "is-error");
        return;
      }
      status.className = "gate-form-status is-success";
    });
  }

  function wireFollowBox(root, c) {
    const box = root.querySelector("[data-follow-box]");
    const f = followTarget(c);
    if (!box || !f || !window.RELAW_AUTH) return;
    const auth = window.RELAW_AUTH;
    const form = box.querySelector("[data-follow-form]");
    const input = form.querySelector("input");
    const btn = form.querySelector("button");
    const status = box.querySelector("[data-follow-status]");
    let following = false;
    const say = (text, kind) => { status.textContent = text; status.className = "gate-form-status" + (kind ? " is-" + kind : ""); };
    const show = () => {
      input.hidden = !!auth.getSession();
      btn.textContent = following ? "Stop following" : "Follow this case";
      btn.className = following ? "btn btn-ghost btn-sm" : "btn btn-primary btn-sm";
    };
    show();
    if (auth.getSession()) auth.isFollowing(f.docketId).then((yes) => { following = yes; show(); if (yes) say("You're following this case. We'll email you when the court rules.", "success"); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      btn.disabled = true;
      if (auth.getSession()) {
        const res = following ? await auth.unfollowDocket(f.docketId) : await auth.followDocket(f);
        if (res.ok) { following = !following; say(following ? "You're following this case. We'll email you when the court rules." : "You've stopped following this case.", "success"); }
        else say(res.error, "error");
        show();
      } else {
        say("Sending…");
        const res = await auth.sendMagicLink(input.value, { follow: f, caseId: c.id, redirectTo: location.origin + "/litigation.html?case=" + encodeURIComponent(c.id) });
        say(res.ok ? "Check your inbox. You'll be following this case once you click the sign-in link." : res.error, res.ok ? "success" : "error");
      }
      btn.disabled = false;
    });
  }

  /* ---------- Write-up text for search ----------
     js/matter-text.json ({id: text}) is fetched the first time someone
     searches, so search and the tracker filter still match words that
     appear only in a write-up. Fires "relaw:matter-text" when ready. */
  let matterTextPromise = null;
  window.RELAW_UTILS.loadMatterText = function () {
    if (typeof RELAW_DATA === "undefined") return Promise.resolve(false);
    if (!matterTextPromise) {
      matterTextPromise = fetch("/js/matter-text.json")
        .then((r) => (r.ok ? r.json() : {}))
        .then((text) => {
          RELAW_DATA.cases.forEach((c) => { if (text[c.id]) c.bodyText = text[c.id]; });
          document.dispatchEvent(new Event("relaw:matter-text"));
          return true;
        })
        .catch(() => { matterTextPromise = null; return false; });
    }
    return matterTextPromise;
  };

  /* ---------- Corrections on a matter ----------
     js/corrections.json is the public corrections log (corrections.html).
     A corrected matter shows what changed, under its summary. */
  let correctionsPromise = null;
  function renderCorrections(c) {
    if (!correctionsPromise) {
      correctionsPromise = fetch("js/corrections.json", { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    correctionsPromise.then((log) => {
      const slot = document.getElementById("detail-corrections");
      const mine = ((log && log.entries) || []).filter((e) => e.caseId === c.id);
      // The panel may have moved on to another matter while this loaded.
      const panelEl = document.getElementById("detail-panel");
      if (!slot || !mine.length || !panelEl || panelEl.dataset.caseId !== c.id) return;
      slot.innerHTML = mine.map((e) => `
        <p class="detail-correction"><strong>Corrected ${formatDate(e.date)}.</strong> ${escapeHtml(e.now)} <a href="corrections.html">Corrections log</a></p>`).join("");
    });
  }

  /* ---------- Detail panel (shared across pages) ---------- */
  function buildDetailPanel() {
    if (document.getElementById("detail-panel")) return;
    const overlay = document.createElement("div");
    overlay.className = "overlay";
    overlay.id = "detail-overlay";
    const panel = document.createElement("div");
    panel.className = "detail-panel";
    panel.id = "detail-panel";
    document.body.appendChild(overlay);
    document.body.appendChild(panel);

    function close() {
      overlay.classList.remove("open");
      panel.classList.remove("open");
      document.body.style.overflow = "";
      clearCaseAuthorshipSchema();
    }
    overlay.addEventListener("click", close);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
    });

    window.RELAW_UTILS.openCaseDetail = function (caseId) {
      const c = RELAW_DATA.cases.find((x) => x.id === caseId);
      if (!c) return;
      if (window.RELAW_UTILS.recordCaseClick) window.RELAW_UTILS.recordCaseClick(caseId);
      setCaseAuthorshipSchema(c);
      const cat = categoryById(c.category);
      const status = statusById(c.status);
      const isLive = c.source === "live";
      const stateName = (c.state && RELAW_DATA.states[c.state]) || c.state || "—";

      const primarySourceHtml = c.documentUrl
        ? `<div class="primary-source-link">
            <svg viewBox="0 0 24 24" fill="none" width="15" height="15"><path d="M14 3v5h5M6 3h8l5 5v13H6V3z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
            <a href="${c.documentUrl}" target="_blank" rel="noopener">${c.documentLabel || "Read the primary document"} ↗</a>
          </div>`
        : "";

      // Distinct from primarySourceHtml above: a link to the case's actual
      // docket/tracking record (CourtListener, NYSCEF, re:SearchTX, a county
      // clerk system), not the document text itself. Only ever populated when
      // a specific, verified, case-matching docket was found -- see the
      // verification rules in scripts/re-legal-news-digest-prompt.md. Most
      // cases won't have one; that's expected, not a gap to fill.
      const docketLinkHtml = c.docketUrl
        ? `<div class="primary-source-link">
            <svg viewBox="0 0 24 24" fill="none" width="15" height="15"><path d="M4 4h16v16H4V4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 9h8M8 13h8M8 17h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            <a href="${c.docketUrl}" target="_blank" rel="noopener">${c.docketLabel || "View docket"} ↗</a>
          </div>`
        : "";

      // Pages load js/data-lite.js, which leaves out write-ups and
      // timelines (hasFull marks a matter that has them); they are
      // fetched from matters/data/<id>.json only when about to be shown.
      const hasGatedContent = !!(c.hasFull || (c.body && c.body.length) || (c.timeline && c.timeline.length));
      function withFull(render) {
        if (!c.hasFull || c.body || c.timeline) { render(); return; }
        fetch(`/matters/data/${encodeURIComponent(c.id)}.json`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
          .then((full) => { c.body = full.body || []; c.timeline = full.timeline || []; })
          .catch(() => { c.body = null; c.timeline = null; c.fullFailed = true; })
          .then(() => { if (panel.dataset.caseId === c.id) render(); });
      }

      function fullArticleInnerHtml() {
        let articleHtml;
        if (c.body && c.body.length) {
          articleHtml = c.body.map((p) => `<p class="body-text">${p}</p>`).join("");
          if (isLive && c.sourceUrl) {
            articleHtml += `<p class="body-text"><a href="${c.sourceUrl}" target="_blank" rel="noopener">Original source ↗</a></p>`;
          }
          articleHtml = primarySourceHtml + docketLinkHtml + articleHtml;
        } else if (c.fullFailed) {
          articleHtml = `<p class="body-text">The full write-up couldn't be loaded. Check your connection and reopen this matter.</p>`;
          c.fullFailed = false; // try again next time it is opened
        } else if (isLive) {
          articleHtml = `
            <div class="article-pending">
              <p class="body-text" style="margin-bottom:14px;">The full digest write-up for this update hasn't synced from the research feed yet — only the summary above is available right now.</p>
              ${c.sourceUrl ? `<a href="${c.sourceUrl}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">Read the original reporting ↗</a>` : ""}
            </div>`;
        } else {
          articleHtml = `<p class="body-text">Full write-up not available for this entry.</p>`;
        }
        return `
          ${c.timeline && c.timeline.length ? `
          <h3 style="margin-bottom:14px;">Case Timeline</h3>
          <div class="case-timeline">
            ${c.timeline.map((ev) => `
              <div class="timeline-event${ev.current ? " is-current" : ""}${ev.upcoming ? " is-upcoming" : ""}">
                <div class="timeline-event-dot"></div>
                <div class="timeline-event-body">
                  <div class="timeline-event-when">${ev.when}${ev.upcoming ? '<span class="timeline-upcoming-tag">Scheduled</span>' : ""}</div>
                  <div class="timeline-event-label">${ev.label}</div>
                </div>
              </div>`).join("")}
          </div>
          <div class="rule mt-24" style="margin-bottom:24px;"></div>` : ""}
          <h3 style="margin-bottom:14px;">Full Article</h3>
          ${articleHtml}`;
      }

      // End of a full write-up, for readers without an account: the weekly
      // email is the one-field way to keep getting rulings like this one.
      // End of a full write-up, for every reader (2026-10-17): the moment a
      // reader thinks about their own dispute is the time to offer the
      // calculator. It never values this matter (one-sided facts).
      function calculatorEndHtml() {
        // business-disputes and title-property-rights have no calculator category of their own.
        const cat = c.category === "landlord-tenant" ? "lease-disputes" : (["business-disputes", "title-property-rights"].includes(c.category) ? "" : c.category);
        return `
          <p class="body-text" style="margin-top:20px;"><strong>Facing a dispute like this one?</strong> <a href="/case-valuation.html${cat ? `?category=${cat}` : ""}#cv-form">Get a free damages range for your own facts &rarr;</a></p>`;
      }

      function newsletterEndHtml() {
        return `
          <div class="card matter-cta panel-newsletter">
            <div class="eyebrow">Free weekly email</div>
            <h3 style="margin-bottom:8px;">Rulings like this, every Monday</h3>
            <p class="text-secondary" style="margin-bottom:12px;">The week's new commercial real estate lawsuits, foreclosures and court rulings, in one short email. No account needed; unsubscribe in one click. <a href="/newsletter.html" class="text-accent" style="display:inline;">See what's inside</a>.</p>
            <form class="gate-form" data-newsletter-form data-newsletter-source="panel-end:${c.id}" data-case-id="${c.id}" novalidate>
              <label class="sr-only" for="panel-nl-email">Email address</label>
              <input type="email" id="panel-nl-email" autocomplete="email" placeholder="you@company.com" />
              <button type="submit" class="btn btn-primary btn-sm">Subscribe</button>
            </form>
            <p class="gate-form-status" data-newsletter-status role="status"></p>
          </div>`;
      }

      function gateStateHtml(state) {
        if (state.status === "not-logged-in") {
          // A preview of what the account unlocks: the write-up's first
          // paragraph and the timeline's latest entry (2026-10-06; the old
          // bare prompt converted ~3% of the readers who reached it).
          const first = c.body && c.body.length ? c.body[0] : "";
          const tl = c.timeline && c.timeline.length ? c.timeline : null;
          const latest = tl ? (tl.find((ev) => ev.current) || tl[tl.length - 1]) : null;
          return `${first ? `<div class="gate-teaser"><p class="body-text">${first}</p></div>` : ""}
          ${latest ? `<p class="gate-timeline-peek"><span>Case timeline · ${tl.length} ${tl.length === 1 ? "entry" : "entries"}</span> Latest: ${latest.when} — ${latest.label}</p>` : ""}
          <div class="gate-card">
            <div class="eyebrow" style="margin-bottom:8px;">${state.reason === "free-reads-used" ? `You've used your ${state.limit} free reads this month` : "Free account · no password needed"}</div>
            <h3 style="margin-bottom:8px;">Keep reading</h3>
            <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:14px;">A free account unlocks every full write-up and case timeline on CREdocket, plus email alerts when matters like this are filed.${window.RELAW_AUTH.ENFORCE_MONTHLY_LIMIT ? ` ${window.RELAW_AUTH.MONTHLY_LIMIT} full write-ups a month are free.` : ""}</p>
            <form class="gate-form" id="gate-email-form" novalidate>
              <label for="gate-email" class="sr-only">Email address</label>
              <input type="email" id="gate-email" autocomplete="email" placeholder="you@company.com" required />
              <button type="submit" class="btn btn-primary btn-sm">Email me a sign-in link</button>
            </form>
            <p class="gate-form-status" id="gate-email-status" role="status"></p>
            <p class="gate-alt">Have a password? <button type="button" class="link-btn" id="gate-signin-btn">Sign in</button></p>
          </div>`;
        }
        if (state.status === "limit-reached") {
          return `<div class="gate-card">
            <div class="eyebrow" style="margin-bottom:8px;">Monthly limit reached</div>
            <h3 style="margin-bottom:8px;">You've read your ${state.limit} free full write-ups this month</h3>
            <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:16px;">Your free reads reset on ${state.resetLabel}. Need access to this matter sooner? <a href="contact.html?matter=${encodeURIComponent(c.title)}">Reach out</a> and we'll help.</p>
          </div>`;
        }
        return `<div class="gate-card">
          <div class="eyebrow" style="margin-bottom:8px;">Something went wrong</div>
          <p class="text-secondary" style="font-size:13.5px;">${state.message || "Couldn't check access — try reopening this matter."}</p>
        </div>`;
      }

      panel.innerHTML = `
        <div class="top-row">
          ${isLive ? `<span class="badge badge-live">Verified Update</span>` : ""}
          <button class="detail-close" aria-label="Close" id="detail-close-btn">
            <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </button>
        </div>
        ${cat ? `<span class="badge" style="background:color-mix(in srgb, ${cat.color} 16%, transparent); color:${cat.color}; border:1px solid color-mix(in srgb, ${cat.color} 35%, transparent);">
          <span class="badge-dot" style="background:${cat.color}"></span>${cat.label}
        </span>` : ""}
        <h2>${c.title}</h2>
        <a class="detail-permalink" href="/matters/${c.id}.html">Matter page and share link &#8599;</a>
        <!-- Visible byline intentionally not rendered yet — the invisible
             JSON-LD authorship schema below ships first; bylineHtml() stays
             defined in RELAW_UTILS, ready to wire in here later. -->
        <span class="status-pill" style="color:${status.color}"><span class="dot" style="background:${status.color}"></span>${status.label}</span>
        <div class="detail-meta-grid">
          <div><div class="label">Date</div><div class="value">${formatDate(c.date)}</div></div>
          <div><div class="label">State</div><div class="value">${stateName}</div></div>
          <div style="grid-column:1 / -1;"><div class="label">Jurisdiction</div><div class="value">${c.jurisdiction}</div></div>
          ${(c.parties && c.parties.length) ? `<div style="grid-column:1 / -1;"><div class="label">Parties</div><div class="value" style="display:flex; flex-wrap:wrap; gap:6px; margin-top:4px;">${c.parties.map((p) => `<span class="detail-tag">${p.role ? p.role + ": " : ""}${p.name}</span>`).join("")}</div></div>` : ""}
          ${c.judge ? `<div style="grid-column:1 / -1;"><div class="label">Presiding Judge</div><div class="value">${c.judge}</div></div>` : ""}
          ${c.propertyType ? `<div><div class="label">Property Type</div><div class="value">${c.propertyType}</div></div>` : ""}
          <div><div class="label">Amount / Scale</div><div class="value">${c.amount}</div></div>
          <div><div class="label">Status</div><div class="value">${status.label}</div></div>
        </div>
        <div id="detail-summary-block">
          ${c.brief ? `<p class="case-brief case-brief-lg">${c.brief}</p>` : ""}
          <p class="body-text">${c.summary}</p>
          <h3 style="margin-bottom:10px;">Why it matters</h3>
          <p class="body-text">${c.significance}</p>
          <div id="detail-corrections"></div>
        </div>
        <div id="detail-docket-activity"></div>
        <div class="rule mt-24" style="margin-bottom:24px;"></div>
        <div id="detail-gated-content"></div>
        <div class="tag-row">${c.tags.map((t) => `<span class="detail-tag">${t}</span>`).join("")}</div>
        ${keepReadingHtml(c)}
        <div class="detail-cta">
          <div class="detail-cta-text">
            <strong>Facing something similar?</strong>
            <span>Discuss this matter, or one like it in your portfolio, with counsel.</span>
          </div>
          <a href="contact.html?matter=${encodeURIComponent(c.title)}&jurisdiction=${encodeURIComponent(c.jurisdiction)}" class="btn btn-primary btn-sm">
            Discuss This Matter
            <svg viewBox="0 0 24 24" fill="none"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </a>
        </div>
      `;
      document.getElementById("detail-close-btn").addEventListener("click", close);
      wireAlertBox(panel, c);
      wireFollowBox(panel, c);
      panel.dataset.caseId = c.id;
      if (window.RELAW_TRACK) window.RELAW_TRACK("panel_open", { caseId: c.id });
      const permalink = panel.querySelector(".detail-permalink");
      if (permalink) permalink.addEventListener("click", () => { if (window.RELAW_TRACK) window.RELAW_TRACK("permalink", { caseId: c.id }); });
      renderDocketActivity(c);
      renderCorrections(c);
      overlay.classList.add("open");
      panel.classList.add("open");
      document.body.style.overflow = "hidden";
      if (window.RELAW_UTILS.linkifyGlossaryTerms) window.RELAW_UTILS.linkifyGlossaryTerms(document.getElementById("detail-summary-block"));

      const gatedSlot = document.getElementById("detail-gated-content");
      function renderGated(html) {
        gatedSlot.innerHTML = html;
        if (window.RELAW_UTILS.linkifyGlossaryTerms) window.RELAW_UTILS.linkifyGlossaryTerms(gatedSlot);
      }
      if (!hasGatedContent) {
        renderGated(fullArticleInnerHtml());
      } else if (!window.RELAW_AUTH) {
        // Auth system didn't load — fail open rather than block content.
        withFull(() => { renderGated(fullArticleInnerHtml()); if (window.RELAW_TRACK) window.RELAW_TRACK("full_read", { caseId: c.id }); });
      } else {
        gatedSlot.innerHTML = `<div class="gate-card is-loading">Checking access…</div>`;
        window.RELAW_AUTH.checkGate(c.id).then((state) => {
          // Panel may have moved on to a different case by the time this resolves.
          if (!panel.classList.contains("open") || document.getElementById("detail-gated-content") !== gatedSlot) return;
          if (state.status === "ok") {
            withFull(() => {
              const note = state.anonymous ? `<div class="free-read-note"><span>${state.used} of ${state.limit} free reads used this month.</span> <button type="button" class="link-btn" id="free-read-signup">Create a free account</button> for unlimited reading and email alerts.</div>` : "";
              renderGated(note + fullArticleInnerHtml() + calculatorEndHtml() + (state.anonymous ? newsletterEndHtml() : ""));
              if (state.anonymous && window.RELAW_NEWSLETTER) window.RELAW_NEWSLETTER.wire(gatedSlot);
              const su = document.getElementById("free-read-signup");
              if (su) su.addEventListener("click", () => window.RELAW_AUTH.openSignInModal(c.id));
              if (window.RELAW_TRACK) window.RELAW_TRACK("full_read", { caseId: c.id, detail: state.anonymous ? `free ${state.used}/${state.limit}` : "account" });
            });
          } else {
            withFull(() => {
              gatedSlot.innerHTML = gateStateHtml(state);
              if (window.RELAW_TRACK) window.RELAW_TRACK("gate_shown", { caseId: c.id, detail: state.reason || state.status });
              const signInBtn = document.getElementById("gate-signin-btn");
              if (signInBtn) signInBtn.addEventListener("click", () => window.RELAW_AUTH.openSignInModal(c.id));
              const form = document.getElementById("gate-email-form");
              if (form) form.addEventListener("submit", async (e) => {
                e.preventDefault();
                const status = document.getElementById("gate-email-status");
                const btn = form.querySelector("button");
                btn.disabled = true; status.textContent = "Sending…"; status.className = "gate-form-status";
                const res = await window.RELAW_AUTH.sendMagicLink(document.getElementById("gate-email").value, { caseId: c.id });
                btn.disabled = false;
                status.textContent = res.ok ? "Check your inbox. The link brings you straight back to this matter." : res.error;
                status.className = "gate-form-status " + (res.ok ? "is-success" : "is-error");
              });
            });
          }
        });
      }
    };
  }

  if (typeof RELAW_DATA !== "undefined") {
    buildDetailPanel();
    document.addEventListener("click", (e) => {
      // Card titles are real links to matters/<id>.html (for search
      // engines and new tabs); a plain click still opens the panel here.
      const link = e.target.closest("a.case-link");
      if (link && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) return;
      if (link) e.preventDefault();
      const cardEl = e.target.closest("[data-case-id]");
      if (cardEl) window.RELAW_UTILS.openCaseDetail(cardEl.getAttribute("data-case-id"));
    });
  }

  /* ---------- Judge profile: settlement-rate stat card ----------
     Adds a "Settlement Rate" card to the #jp-stats grid that every
     judge-<slug>.html page's own inline script already builds (practice
     areas / case status / coverage window). Living here instead of being
     hand-added to all 37 existing judge-*.html files means one edit
     covers every current and future profile page automatically.

     Runs on DOMContentLoaded rather than immediately: this file loads and
     executes near the top of </body>, well before each judge page's own
     inline script (the last script tag on the page, which fills in
     #jp-stats via a wholesale statsGrid.innerHTML = ...). Appending here
     immediately would either find an empty grid or get clobbered by that
     later overwrite. DOMContentLoaded fires only after the document is
     fully parsed -- which, since scripts execute in source order as the
     parser reaches them, means every synchronous <script> before it
     (including that page's own trailing inline block) has already run.

     A judge's real average time from filing to resolution was considered
     for this same card (per the Phase 3 roadmap ask) but isn't buildable
     from real data: RELAW_DATA.cases carries exactly one `date` field per
     matter ("date of the ruling/filing/development, not today" -- see
     scripts/re-legal-news-digest-prompt.md), a single point-in-time
     snapshot, not a filed/resolved date pair. Fabricating one isn't an
     option (see CLAUDE.md's "never fabricate content"), so this only
     ships the settlement-rate half. */
  document.addEventListener("DOMContentLoaded", () => {
    if (typeof RELAW_DATA === "undefined" || !RELAW_DATA.cases || !RELAW_DATA.judges) return;
    const statsGrid = document.getElementById("jp-stats");
    if (!statsGrid) return; // not a judge profile page

    const slugMatch = location.pathname.match(/judge-([a-z0-9-]+)\.html$/i);
    if (!slugMatch) return;
    const judge = RELAW_DATA.judges.find((j) => j.slug === slugMatch[1]);
    if (!judge) return;

    const matters = RELAW_DATA.cases.filter((c) => c.judge === judge.name);
    const stats = window.RELAW_UTILS.judgeSettlementStats(matters);

    const cardHtml = stats.sufficientSample
      ? `<div class="card reveal in-view" style="padding:24px;">
          <div class="text-muted" style="font-size:12px; text-transform:uppercase; letter-spacing:0.04em; margin-bottom:6px;">Settlement Rate</div>
          <div class="mono" style="font-size:2rem; font-weight:600; color:var(--accent);">${stats.rate}%</div>
          <div class="text-muted" style="font-size:12px; margin-top:6px;">${stats.settledCount} of ${stats.resolvedCount} resolved matters settled; the rest ended in a ruling</div>
        </div>`
      : `<div class="card reveal in-view" style="padding:24px;">
          <div class="text-muted" style="font-size:12px; text-transform:uppercase; letter-spacing:0.04em; margin-bottom:6px;">Settlement Rate</div>
          <div class="text-secondary" style="font-size:13px; line-height:1.6;">Not enough resolved matters yet to compute a rate (${stats.resolvedCount} of ${stats.minSample} needed).</div>
        </div>`;

    statsGrid.insertAdjacentHTML("beforeend", cardHtml);
  });
})();
