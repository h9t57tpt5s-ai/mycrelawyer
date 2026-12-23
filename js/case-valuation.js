/* =========================================================
   CREdocket — Case Value Calculator page logic
   -----------------------------------------------------------
   One unified, AI-first interface: the user describes their case in a
   single freeform text bar and/or drops in documents. There's no more
   category or side dropdown, and no more per-category manual-field
   questionnaire -- the litigation category is classified server-side
   (from the description + any document text combined), so every
   estimate now runs through the AI backend and is gated on purchased
   analysis credits.

   Document text extraction happens entirely client-side (PDF via
   pdf.js, .docx via mammoth.js, .txt via FileReader) -- the raw file
   is never uploaded; only the extracted text is sent to the
   case-valuation-analyze Edge Function. Since 2026-12-22 that function
   saves each completed run (description, document text, form answers
   and result, encrypted) to the user's account; the user deletes saved
   runs on the account page (js/saved-runs.js). The function also
   enforces the credit balance and rate limit server-side. Until an
   ANTHROPIC_API_KEY secret is set on that function, a real submission
   comes back as HTTP 501 "not_configured" -- that's the correct, safe
   behavior, not a bug in this file.
   ========================================================= */

(function () {
  "use strict";
  // The client-side rules engine (js/case-valuation-engine.js) and its
  // shared case-law data file (js/case-valuation-data.js) were both
  // removed from this page along with the manual-entry form they served
  // -- the litigation category, facts, and every dollar figure now come
  // back from the AI backend's response instead of being computed here.
  // These three tiny formatting helpers are all that's left of what used
  // to be `window.RELAW_VALUATION`'s exports; kept as plain local
  // functions rather than reviving a dependency on either deleted file.
  const V = {
    fmt: (n) => (n < 0 ? "-$" + Math.round(-n).toLocaleString("en-US") : "$" + Math.round(n).toLocaleString("en-US")),
    fmtRange: (lo, hi) => (Math.round(lo) === Math.round(hi) ? V.fmt(lo) : `${V.fmt(lo)} – ${V.fmt(hi)}`),
    pct: (r) => `${Math.round(r[0] * 100)}–${Math.round(r[1] * 100)}%`,
  };

  // ---- COURT OUTCOMES (2026-11-16) -------------------------------------
  // "How cases like this ended": totals from written court opinions
  // (js/opinion-outcomes.json, scripts/aggregate_opinion_outcomes.py),
  // shown beside the estimate as a reference point. They never feed into
  // the estimate itself. Loaded at page start, since an analysis takes
  // 30-90 seconds; if it has not arrived, the card is simply left out.
  let cvOutcomes = null;
  fetch("/js/opinion-outcomes.json").then((r) => (r.ok ? r.json() : null)).then((j) => { cvOutcomes = j; }).catch(() => {});
  const OUTCOME_TYPES = {
    "lease-disputes": { slug: "commercial-lease-disputes", noun: "commercial lease disputes", sides: { landlord: "Landlords' claims", tenant: "Tenants' claims" } },
    "lending-foreclosure": { slug: "commercial-loan-and-foreclosure-cases", noun: "commercial loan and foreclosure cases", sides: { lender: "Lenders' claims", borrower: "Borrowers' and guarantors' claims" } },
    "eminent-domain": { slug: "condemnation-cases", noun: "commercial condemnation cases", sides: { owner: "Property owners' compensation claims" } },
    "zoning-land-use": { slug: "zoning-and-land-use-cases", noun: "commercial zoning and land-use cases", sides: { owner: "Owners' and developers' claims" } },
    "construction-defect": { slug: "construction-defect-cases", noun: "commercial construction cases", sides: { owner: "Owners' defect claims", contractor: "Contractors' payment claims" } },
    "premises-liability": { slug: "premises-liability-cases", noun: "commercial premises liability cases", sides: { injured: "Injured people's claims" } },
    "environmental": { slug: "contamination-cases", noun: "commercial property contamination cases", sides: { owner: "Property owners' claims" } },
  };
  function outcomeFigures(s) {
    const out = [];
    if (s.awardToClaim) out.push(`awarded a median <strong>${Math.round(s.awardToClaim.median * 100)}%</strong> of the amount claimed (middle half ${Math.round(s.awardToClaim.p25 * 100)}–${Math.round(s.awardToClaim.p75 * 100)}%, ${s.awardToClaim.n.toLocaleString("en-US")} claims)`);
    if (s.medianAward) out.push(`median award <strong>${V.fmt(s.medianAward)}</strong>`);
    if (s.affirmedPct != null) out.push(`<strong>${s.affirmedPct}%</strong> of appealed results affirmed`);
    return out;
  }
  function outcomesCardHtml(category, state) {
    const type = OUTCOME_TYPES[category];
    const cat = cvOutcomes && cvOutcomes.categories && cvOutcomes.categories[category];
    if (!type || !cat) return "";
    const names = (typeof RELAW_DATA !== "undefined" && RELAW_DATA.states) || {};
    const st = state && cat.states && cat.states[state];
    // The state's own figures when it has any to show; else the national ones.
    const hasFig = (sl) => sl && Object.keys(type.sides).some((k) => sl.sides[k] && outcomeFigures(sl.sides[k]).length);
    const useState = hasFig(st);
    const slice = useState ? st : cat;
    const where = useState ? (names[state] || state) : "all states";
    const rows = Object.entries(type.sides).map(([k, label]) => {
      const figs = slice.sides[k] ? outcomeFigures(slice.sides[k]) : [];
      return figs.length ? `<li><strong>${label}:</strong> ${figs.join("; ")}.</li>` : "";
    }).filter(Boolean);
    if (!rows.length) return "";
    const pageName = names[state] ? names[state].toLowerCase().replace(/[^a-z]+/g, "-") : "";
    const statePage = useState && st.cases >= 40 && Object.values(st.sides).some((v) => v.awardToClaim || v.medianAward) && pageName
      ? `/outcomes/${type.slug}-${pageName}.html` : "/outcomes.html";
    return `<div class="card" style="padding:20px; margin-top:16px;">
      <div class="eyebrow" style="margin-bottom:8px;">How cases like this have ended in court</div>
      <p class="text-secondary" style="font-size:14px; line-height:1.6;">In ${slice.cases.toLocaleString("en-US")} written court opinions in ${type.noun} (${where}, ${slice.years ? slice.years[0] + "–" + slice.years[1] : "2000–2026"}):</p>
      <ul style="margin:8px 0 0; padding-left:18px; font-size:14px; line-height:1.7;" class="text-secondary">${rows.join("")}</ul>
      <p class="text-muted" style="font-size:12px; line-height:1.55; margin-top:10px;">A reference point from other contested cases, not part of the estimate above. Most disputes settle without a written opinion. <a href="${statePage}">See the full figures &rarr;</a></p>
    </div>`;
  }

  // ---- CONFIG ---------------------------------------------------------
  const STRIPE_PAYMENT_LINK_URL = "https://buy.stripe.com/dRm9AL34yaOSeLJetz1B601";
  const PRICE_DISPLAY = "$49 one-time — 10 analysis credits";
  const SUPABASE_URL = "https://ribmcdyoydhmafnyfhpp.supabase.co";
  // Same publishable key as js/supabase-client.js -- safe to ship
  // client-side by design (Supabase governs access via RLS).
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_77xSJub0DOpnTSM4nzhVaQ_aztB5p3f";
  const ANALYZE_FN_URL = SUPABASE_URL + "/functions/v1/case-valuation-analyze";
  // 150,000 characters is about 75 pages of court-format text. Raised from
  // 18,000 on 2026-12-23. The 18,000 cap dated from the free hosting plan's
  // 150-second limit; the project has been on the 400-second plan since
  // 2026-09-24. Timed on 2026-12-23 with the calculator's own instructions:
  // a real 49-page opinion (about 102,000 characters) finished in 117 to 142
  // seconds on either analysis model, and about 197,000 characters in 141
  // seconds. Run time follows how much the model writes, not how much it
  // reads. Kept under 200,000 so the fact-extraction model, which reads the
  // whole text in one pass, stays inside its input limit on dense documents.
  // Must match MAX_DOC_CHARS in supabase/functions/case-valuation-analyze/index.ts.
  const MAX_DOC_CHARS = 150000;
  // --------------------------------------------------------------------

  const sb = window.RELAW_SUPABASE;

  // FREE_MODE (2026-09-14): pricing is paused while the product gets
  // built out further -- must match the backend's own FREE_MODE flag in
  // supabase/functions/case-valuation-analyze/index.ts (that function
  // enforces this for real; this one exists only so a signed-in user
  // sees the upload form immediately instead of a stale "no credits"
  // paywall this page would otherwise show before ever calling it).
  // Flip both back to false together when pricing returns.
  const FREE_MODE = true;

  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }

  const uploadHost = document.getElementById("cv-upload-host");
  const resultsHost = document.getElementById("cv-results-host");
  const form = document.getElementById("cv-form");
  if (!uploadHost || !resultsHost || !form) return;

  /* ---------- entitlement checks ----------------------------------
     getCreditBalance(): live remaining-credit count -- gates the whole
     "describe your case / upload documents" analysis flow, since every
     analysis now runs through the AI backend (which also classifies the
     litigation category from the description + document text -- there's
     no more client-side category dropdown to key a free deterministic
     estimate off of). Every purchase adds credits; they're consumed one
     per analysis and never expire. */
  // Fixed 2026-09-16 (was: only ever checked case_valuation_purchases, so
  // a real subscriber with room left in their monthly plan would still be
  // shown the "purchase credits" paywall here and never reach the analyze
  // button, even though the backend would have happily served them).
  // Mirrors case-valuation-analyze/index.ts's own priority order exactly:
  // an active subscription's monthly allotment first, falling through to
  // the one-time pack as overage once that period's allotment is used up.
  async function getCreditBalance() {
    const { data: subscription, error: subError } = await sb
      .from("case_valuation_subscriptions")
      .select("monthly_credit_allotment, current_period_start, current_period_end")
      .eq("status", "active")
      .gt("current_period_end", new Date().toISOString())
      .maybeSingle();
    if (subError) return null;

    if (subscription) {
      const { count: periodUsed, error: periodErr } = await sb
        .from("case_valuation_analyses")
        .select("id", { count: "exact", head: true })
        .eq("credit_source", "subscription")
        .gte("created_at", subscription.current_period_start);
      if (periodErr) return null;
      const remaining = subscription.monthly_credit_allotment - (periodUsed || 0);
      if (remaining > 0) {
        return { source: "subscription", total: subscription.monthly_credit_allotment, used: periodUsed || 0, remaining };
      }
      // This period's allotment is used up -- fall through to the
      // one-time pool as overage, exactly like the backend does.
    }

    const [{ data: purchases, error: pErr }, { count: usedCount, error: uErr }] = await Promise.all([
      sb.from("case_valuation_purchases").select("credits_granted"),
      sb.from("case_valuation_analyses").select("id", { count: "exact", head: true }).eq("credit_source", "one_time")
    ]);
    if (pErr || uErr) return null;
    const total = (purchases || []).reduce((s, p) => s + (p.credits_granted || 0), 0);
    const used = usedCount || 0;
    return { source: subscription ? "subscription_exhausted" : "one_time", total, used, remaining: total - used };
  }

  // Shared by claimResultHtml and issueResultHtml below. Fixed 2026-09-13
  // (10-agent premium-readiness review, litigation-partner finding): this
  // read cit.url, but the real citation bench's field is sourceUrl on
  // ~91% of entries (url only survives on a small legacy minority) --
  // TypeScript's own type annotation on the backend's resolveCitations()
  // claimed `url` and was never actually checked at runtime, so the
  // "Grounded in real cases" link was silently non-clickable for the
  // large majority of citations shown to users. Also now surfaces
  // confidence ("high"/"medium"/"low", already present on every citation
  // but never previously rendered anywhere) so a thinly-supported cite
  // doesn't look identical to a well-corroborated one.
  const CONFIDENCE_COLOR = { high: "var(--ui-success)", medium: "var(--ui-warning)", low: "var(--ui-danger)" };

  // Coverage tier badge (2026-09-15) -- how many independently verified
  // real citations exist for the WHOLE category, not any one claim's
  // confidence. A thin category (few real comparables yet) should read
  // as thin, not silently look as authoritative as a well-covered one.
  // Tiers/thresholds come straight from the backend's citationCoverage
  // field (see citationCoverageTier() in case-valuation-analyze/index.ts)
  // -- keep these two label maps in sync with that function's cuts.
  const COVERAGE_LABEL = { strong: "Strong case-law coverage", developing: "Developing case-law coverage", limited: "Limited case-law coverage", none: "No verified citations yet" };
  const COVERAGE_COLOR = { strong: "var(--ui-success)", developing: "var(--status-pending)", limited: "var(--ui-warning)", none: "var(--ui-danger)" };
  function coverageBadgeHtml(coverage) {
    if (!coverage || !coverage.tier) return "";
    const label = COVERAGE_LABEL[coverage.tier] || coverage.tier;
    const color = COVERAGE_COLOR[coverage.tier] || "var(--text-muted)";
    const n = coverage.count || 0;
    return `<span class="detail-tag" style="color:${color}; border-color:${color};" title="${n} independently verified real case${n === 1 ? "" : "s"} currently back this category — grows daily as new citations are verified">${label} (${n} verified case${n === 1 ? "" : "s"})</span>`;
  }

  // Reserve & Settlement Guidance (2026-09-16) -- a pure function, no DOM,
  // so js/case-valuation-report.js's PDF version can reuse the identical
  // math without importing this file. Takes a SIGNED [lo, hi] range and a
  // signed point estimate using the SAME convention as costData.netAfterCosts
  // and analysis.damagesRange/bestGuessValue: positive is good for the
  // represented side (money received, or a cost avoided), negative is a
  // net cost to them (see computeCostData's own comment in the Edge
  // Function for why -- this doesn't invert or reinterpret that
  // convention, just reads it).
  //
  // "exposure" (hi <= 0, even the best case costs money): ASC 450-20-30-1
  // says that absent a single better estimate, accrue the MINIMUM of a
  // probable, reasonably-estimable loss range -- here, that's the
  // smallest cost, i.e. -hi (hi sits closest to zero). The settlement
  // walk-away is the mirror image of that same logic applied to
  // negotiation instead of accounting: never pay more in settlement than
  // your worst-case litigated cost (-lo).
  //
  // "recovery" (lo >= 0, even the worst case is a net gain): ASC 450-30
  // generally bars recognizing a contingent GAIN until it's realized or
  // realization is assured, so there's no accrual figure to offer here --
  // only the settlement mirror (never accept less than your worst-case
  // litigated recovery).
  //
  // "mixed" (straddles zero): whether a loss is even probable -- the
  // accrual threshold itself -- is part of what's unresolved, so this
  // deliberately returns no accrual/walk-away figures, only the range.
  function computeReserveGuidance(range, bestGuess) {
    const lo = range[0], hi = range[1];
    if (hi <= 0) {
      return {
        mode: "exposure",
        recommendedAccrual: -hi,
        bestEstimateAccrual: -bestGuess,
        discloseLow: -hi,
        discloseHigh: -lo,
        openingOffer: -hi,
        target: -bestGuess,
        walkAway: -lo,
      };
    }
    if (lo >= 0) {
      return {
        mode: "recovery",
        openingOffer: hi,
        target: bestGuess,
        walkAway: lo,
      };
    }
    return { mode: "mixed", lo, hi, bestGuess };
  }
  window.RELAW_CV_RESERVE = window.RELAW_CV_RESERVE || {};
  window.RELAW_CV_RESERVE.computeReserveGuidance = computeReserveGuidance;

  function reserveSettlementHtml(a, costData) {
    if (!a.damagesRange || typeof a.bestGuessValue !== "number") return "";
    const range = (costData && costData.netAfterCosts) ? costData.netAfterCosts : a.damagesRange;
    const g = computeReserveGuidance(range, a.bestGuessValue);
    const side = a.roleLabel || "your side";

    if (g.mode === "exposure") {
      return `<div class="card" style="padding:20px; margin-top:16px;">
        <div class="eyebrow" style="margin-bottom:10px;">Reserve &amp; Settlement Guidance</div>
        <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:14px;">Even in the best case here, this analysis nets out to a cost for ${side} — the kind of contingency accountants treat as a probable, reasonably estimable loss.</p>
        <div class="rsg-row">
          <div class="rsg-cell"><div class="rsg-label">Reserve — range minimum</div><div class="rsg-value">${V.fmt(g.recommendedAccrual)}</div><div class="rsg-note">Under ASC 450, the standard accrual absent a more specific single estimate.</div></div>
          <div class="rsg-cell"><div class="rsg-label">Reserve — this case's estimate</div><div class="rsg-value">${V.fmt(g.bestEstimateAccrual)}</div><div class="rsg-note">If your own facts make one figure a better estimate than the range minimum.</div></div>
        </div>
        <p class="text-muted" style="font-size:12px; margin-top:12px;">Full range to disclose: ${V.fmt(g.discloseLow)} – ${V.fmt(g.discloseHigh)}.</p>
        <div class="eyebrow" style="margin:18px 0 10px;">Settlement Position</div>
        <div class="rsg-row">
          <div class="rsg-cell"><div class="rsg-label">Opening offer</div><div class="rsg-value">${V.fmt(g.openingOffer)}</div><div class="rsg-note">Your best-case litigated cost.</div></div>
          <div class="rsg-cell"><div class="rsg-label">Target</div><div class="rsg-value">${V.fmt(g.target)}</div><div class="rsg-note">Economically equivalent to litigating it out.</div></div>
          <div class="rsg-cell"><div class="rsg-label">Walk-away</div><div class="rsg-value">${V.fmt(g.walkAway)}</div><div class="rsg-note">Never pay more than your worst-case litigated cost.</div></div>
        </div>
        <p class="text-muted" style="font-size:11.5px; line-height:1.5; margin-top:12px;">Not accounting or legal advice — a starting framework for your own auditors and counsel, derived from the probability-weighted estimate above.</p>
      </div>`;
    }
    if (g.mode === "recovery") {
      return `<div class="card" style="padding:20px; margin-top:16px;">
        <div class="eyebrow" style="margin-bottom:10px;">Reserve &amp; Settlement Guidance</div>
        <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:14px;">Even in the worst case here, this analysis nets out to a gain for ${side} — a contingent recovery, not an exposure. Under ASC 450-30, a contingent gain like this is generally not booked as a receivable until it's realized or realization is assured, however likely it looks here.</p>
        <div class="eyebrow" style="margin-bottom:10px;">Settlement Position</div>
        <div class="rsg-row">
          <div class="rsg-cell"><div class="rsg-label">Opening ask</div><div class="rsg-value">${V.fmt(g.openingOffer)}</div><div class="rsg-note">Your best-case litigated recovery.</div></div>
          <div class="rsg-cell"><div class="rsg-label">Target</div><div class="rsg-value">${V.fmt(g.target)}</div><div class="rsg-note">Economically equivalent to litigating it out.</div></div>
          <div class="rsg-cell"><div class="rsg-label">Walk-away</div><div class="rsg-value">${V.fmt(g.walkAway)}</div><div class="rsg-note">Never accept less than your worst-case litigated recovery.</div></div>
        </div>
        <p class="text-muted" style="font-size:11.5px; line-height:1.5; margin-top:12px;">Not accounting or legal advice — a starting framework for your own auditors and counsel, derived from the probability-weighted estimate above.</p>
      </div>`;
    }
    // mixed -- deliberately no accrual or anchor/walk-away figures; see
    // computeReserveGuidance's comment for why straddling zero means the
    // accrual threshold itself is unresolved, not just the amount.
    return `<div class="card" style="padding:20px; margin-top:16px; border-style:dashed;">
      <div class="eyebrow" style="margin-bottom:10px;">Reserve &amp; Settlement Guidance</div>
      <p class="text-secondary" style="font-size:13.5px; line-height:1.6;">This range spans both a net cost and a net gain for ${side} (${V.fmtRange(g.lo, g.hi)}), so whether a loss here is even "probable" — the threshold for a reserve at all — is itself part of what's unresolved. Treat this as a case for disclosure and monitoring, with ${V.fmt(g.bestGuess)} as a working planning figure, rather than a settled accrual or settlement position until the facts point more clearly one way or the other.</p>
    </div>`;
  }

  function citationHtml(cit) {
    const href = cit.sourceUrl || cit.url;
    return `
      <div class="cv-citation">
        ${href ? `<a href="${href}" target="_blank" rel="noopener">${cit.caseName}</a>` : cit.caseName}
        ${cit.year ? ` (${cit.year})` : ""}
        ${cit.dollarAmount ? ` — ${V.fmt(cit.dollarAmount)}` : ""}
        ${cit.confidence ? ` <span style="color:${CONFIDENCE_COLOR[cit.confidence] || "var(--text-muted)"}; font-size:11px; text-transform:uppercase; letter-spacing:0.03em;" title="How independently corroborated this citation is">${cit.confidence} confidence</span>` : ""}
      </div>`;
  }

  function claimResultHtml(c) {
    const evRange = c.expectedValueRange;
    return `
      <div class="cv-claim-card">
        <div class="cv-claim-top">
          <h4>${c.label}</h4>
          <span class="cv-prob">${V.pct ? V.pct(c.probability) : `${Math.round(c.probability[0] * 100)}–${Math.round(c.probability[1] * 100)}%`} likelihood</span>
        </div>
        ${c.damagesRange ? `<div class="cv-damages">Damages range: ${V.fmtRange(c.damagesRange[0], c.damagesRange[1])}</div>` : ""}
        ${evRange && !c.isBenchmark ? `<div class="cv-ev">Expected value: <strong>${V.fmtRange(evRange[0], evRange[1])}</strong></div>` : ""}
        ${c.note ? `<p class="cv-note">${c.note}</p>` : ""}
        ${(c.citations || []).length ? `<div class="cv-citations"><div class="cv-citations-label">Grounded in real cases:</div>${c.citations.map(citationHtml).join("")}</div>` : ""}
      </div>`;
  }

  function collectCostFacts() {
    const out = {};
    document.querySelectorAll("[data-cost-key]").forEach((el) => {
      const key = el.getAttribute("data-cost-key");
      const type = el.getAttribute("data-type");
      const raw = el.value;
      if (raw === "") return;
      if (type === "boolean") out[key] = raw === "true";
      else if (type === "string") out[key] = raw;
      else out[key] = parseFloat(raw);
    });
    return out;
  }

  // The user's side ("sideA"/"sideB") relative to whatever category the
  // backend classifies -- captured via the lightweight two-button toggle
  // inside the case-description card (see uploadZoneHtml()/wireUploadZone()
  // below), since there's no more category-specific role-labeled <select>
  // to key this off of: the category itself is now classified server-side
  // from the freeform description + document text combined, not chosen by
  // the user up front. cvUserSideChosen tracks whether the user
  // deliberately picked a side (vs. it being auto-filled from AI-extracted
  // facts in renderAiResult below).
  let cvUserSide = null;
  let cvUserSideChosen = false;

  // Auto-grows a textarea to fit its content, chat-bar style, instead of
  // showing an internal scrollbar.
  function autoGrowTextarea(el) {
    // Guards against measuring scrollHeight while the element (or an
    // ancestor) hasn't been laid out yet -- e.g. read synchronously right
    // after an innerHTML swap, before the browser has resolved a real
    // width for it -- which can otherwise wrap the placeholder text into
    // an enormous, wrong scrollHeight that then gets baked in as a fixed
    // inline height. If the box doesn't have a sane width yet, defer one
    // frame and try again instead of trusting a bogus reading now.
    if (el.offsetWidth < 40) {
      requestAnimationFrame(() => autoGrowTextarea(el));
      return;
    }
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 480) + "px";
  }

  // The form no longer has its own submit button -- the actual call to
  // action lives inside the async, credit-gated card rendered into
  // #cv-upload-host (see renderUploadZone() below), since every estimate
  // now runs through the AI backend. This is just a safety net so an
  // Enter keypress in one of the cost-section number fields can't trigger
  // a real page navigation/reload.
  form.addEventListener("submit", (e) => e.preventDefault());

  /* =========================================================
     Case description + document upload / AI analysis -- gated to users
     with remaining analysis credits. Extracts uploaded-document text
     client-side, sends it (together with the freeform case description)
     to the Edge Function -- which enforces credits + rate limit
     server-side regardless of what this UI shows, and classifies the
     litigation category itself from that combined text -- then uses the
     response to render the full result: net position, claim-by-claim
     breakdown with citations, and the AI-written narrative.
     ========================================================= */

  async function extractPdfText(file) {
    const buf = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    let text = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map((it) => it.str).join(" ") + "\n\n";
    }
    return text.trim();
  }

  async function extractDocxText(file) {
    const buf = await file.arrayBuffer();
    const result = await window.mammoth.extractRawText({ arrayBuffer: buf });
    return result.value.trim();
  }

  async function extractText(file) {
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (ext === "txt") return (await file.text()).trim();
    if (ext === "pdf") return await extractPdfText(file);
    if (ext === "docx") return await extractDocxText(file);
    throw new Error("Unsupported file type — upload a PDF, .docx, or .txt file, or paste the text directly below.");
  }

  function signInCardHtml() {
    return `
      <div class="gate-card">
        <div class="eyebrow" style="margin-bottom:8px;">Free account required</div>
        <h3 style="margin-bottom:8px;">Sign in to get an estimate</h3>
        <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:16px;">${FREE_MODE
          ? "The calculator is free during the beta. Sign in with just your email: we send you a link, no password and no payment. Your analysis stays tied to your account."
          : "Describing your case and/or uploading documents for AI-assisted analysis runs on purchased analysis credits tied to your account."}</p>
        <button type="button" class="btn btn-primary btn-sm" id="cv-ai-signin-btn">Sign in to continue</button>
      </div>`;
  }

  function noCreditsCardHtml(bal) {
    const usedNote = bal && bal.total > 0
      ? `<p class="text-muted" style="font-size:12px; margin-bottom:16px;">You've used ${bal.used} of ${bal.total} purchased credits.</p>`
      : "";
    return `
      <div class="gate-card eg-purchase-card">
        <div class="eyebrow" style="margin-bottom:8px;">Analysis Credits Required</div>
        <h3 style="margin-bottom:4px;">Describe your case or upload documents for AI-assisted analysis</h3>
        <div class="eg-purchase-price">${PRICE_DISPLAY}</div>
        <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:12px;">Each credit analyzes one matter and unlocks the full claim-by-claim breakdown, citations, and PDF report. Credits never expire and stack across purchases.</p>
        ${usedNote}
        <a href="${STRIPE_PAYMENT_LINK_URL}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">Purchase Credits</a>
        <p class="text-muted" style="font-size:12px; margin-top:12px;">Running through packs regularly? <a href="pricing.html" class="text-accent" style="display:inline;">See Practitioner/Firm plans</a> for monthly credits + unlimited full write-ups.</p>
      </div>`;
  }

  // Preserved analysis fragments across "Add More Information" follow-ups
  // (oldest first) -- each entry is the full result HTML from a prior
  // pass, kept so a follow-up analysis never erases what came before it.
  // Reset to [] whenever a genuinely new, independent analysis starts
  // (the main "Analyze Documents" button), since that's an unrelated case.
  let resultHistory = [];

  function historyHtml() {
    if (!resultHistory.length) return "";
    return resultHistory.map((html, i) => `
      <details class="cv-history-entry">
        <summary>Previous analysis${resultHistory.length > 1 ? ` #${i + 1}` : ""} (before additional information was added)</summary>
        <div class="cv-history-body">${html}</div>
      </details>`).join("");
  }

  function followupFormHtml() {
    return `
      <div class="card cv-followup-card" style="padding:20px; margin-top:16px; border-style:dashed;">
        <div class="eyebrow" style="margin-bottom:8px;">Add More Information</div>
        <p class="text-secondary" style="font-size:13px; line-height:1.6; margin-bottom:14px;">Have another document, a new ruling, or updated facts? Add it below for an updated analysis — everything above stays saved, not overwritten.</p>
        <div class="cv-ai-dropzone" id="cv-followup-dropzone">
          <input type="file" id="cv-followup-file" accept=".pdf,.docx,.txt" multiple style="display:none;" />
          <div class="cv-ai-dropzone-inner">
            <svg viewBox="0 0 24 24" fill="none" width="26" height="26"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <p><strong>Drop additional documents here</strong> or <button type="button" class="text-accent" id="cv-followup-browse-btn" style="background:none; border:none; padding:0; font:inherit; cursor:pointer; text-decoration:underline;">browse files</button></p>
            <p class="text-muted" style="font-size:12px;">PDF, .docx, or .txt</p>
          </div>
          <div class="cv-ai-filelist" id="cv-followup-filelist"></div>
        </div>
        <div class="cv-field">
          <label for="cv-followup-pastetext">Or paste additional text</label>
          <textarea id="cv-followup-pastetext" rows="3" placeholder="What's new — a ruling, a new document, updated settlement posture…"></textarea>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="cv-followup-analyze-btn">
          Update Analysis With New Information
          <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div id="cv-followup-status" class="cv-ai-status"></div>
      </div>`;
  }

  // The single unified "tell us about your case" card -- a large,
  // auto-growing freeform description bar (the AI-chat-style replacement
  // for the old category/side dropdowns and per-category manual-field
  // questionnaire) sitting directly above the existing document dropzone,
  // so the two read as one flow. The litigation category is no longer
  // picked here at all -- the backend classifies it from whatever
  // combination of description text and document text comes through.
  function uploadZoneHtml(bal) {
    return `
      <div class="card cv-upload-card" style="padding:20px; margin-bottom:20px;">
        <div class="cv-ai-balance">
          <span class="badge badge-live">${bal.freeMode ? "Free" : `${bal.remaining} of ${bal.total} analysis credits remaining`}</span>
        </div>
        <p class="text-secondary" style="font-size:13px; line-height:1.6; margin:10px 0 14px;">Tell us what happened, upload the original petition, an answer, a counterclaim — or both. The more detail you give, the better the estimate. Your file stays on your device; only its text is sent. That text, your description and the result are saved to your account, encrypted, so the estimate can be reproduced and reviewed. You can delete any saved run on your <a href="account.html#saved-runs">account page</a>. <a href="data-security.html">How your documents are handled</a>.</p>

        <div class="cv-field">
          <label for="cv-description">Describe your case</label>
          <textarea id="cv-description" class="cv-description-bar" rows="3" placeholder="Describe your case — e.g. &quot;I'm a commercial landlord in Texas, my tenant broke a 5-year lease with 2 years left and stopped paying rent...&quot;"></textarea>
        </div>

        <div class="cv-side-toggle-wrap">
          <span class="cv-side-toggle-label">Your side (optional)</span>
          <div class="cv-side-toggle" id="cv-side-toggle" role="group" aria-label="Your side">
            <button type="button" class="cv-side-toggle-btn" data-side="sideA">I'm bringing this claim</button>
            <button type="button" class="cv-side-toggle-btn" data-side="sideB">I'm responding to a claim</button>
          </div>
        </div>

        <div class="cv-ai-dropzone" id="cv-ai-dropzone">
          <input type="file" id="cv-ai-file" accept=".pdf,.docx,.txt" multiple style="display:none;" />
          <div class="cv-ai-dropzone-inner">
            <svg viewBox="0 0 24 24" fill="none" width="26" height="26"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <p><strong>Drop pleadings here</strong> or <button type="button" class="text-accent" id="cv-ai-browse-btn" style="background:none; border:none; padding:0; font:inherit; cursor:pointer; text-decoration:underline;">browse files</button></p>
            <p class="text-muted" style="font-size:12px;">PDF, .docx, or .txt</p>
          </div>
          <div class="cv-ai-filelist" id="cv-ai-filelist"></div>
        </div>
        <div class="cv-field">
          <label for="cv-ai-pastetext">Or paste document text directly (optional, adds to any files above)</label>
          <textarea id="cv-ai-pastetext" rows="3" placeholder="Paste document text here…"></textarea>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="cv-ai-analyze-btn">
          Estimate My Case
          <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div id="cv-ai-status" class="cv-ai-status"></div>
      </div>`;
  }

  function renderFileList(container, files) {
    if (!files.length) { container.innerHTML = ""; return; }
    container.innerHTML = files.map((f, i) => `
      <span class="cv-ai-file-chip">${f.name}<button type="button" class="cv-ai-file-remove" data-idx="${i}" aria-label="Remove ${f.name}">&times;</button></span>
    `).join("");
  }

  // A scannable at-a-glance table -- issue, likelihood, damages if
  // successful, expected value -- so someone can see how the case value
  // range (and the best-guess figure above it) was actually reached,
  // instead of reading through prose cards for it. Mirrors the same EV
  // formula used in the PDF download handler below (damages x
  // probability, taken range-wise).
  function summaryTableHtml(a) {
    const issues = a.issues || [];
    if (!issues.length) return "";
    const rows = issues.map((iss) => {
      const prob = iss.probabilityRange;
      const dmg = iss.damagesRange;
      const ev = dmg && prob ? [dmg[0] * prob[0], dmg[1] * prob[1]] : null;
      return `
        <tr>
          <td class="cv-summary-table-issue">${iss.label}</td>
          <td>${prob ? `${Math.round(prob[0] * 100)}–${Math.round(prob[1] * 100)}%` : "—"}</td>
          <td>${dmg ? V.fmtRange(dmg[0], dmg[1]) : "—"}</td>
          <td><strong>${ev ? V.fmtRange(ev[0], ev[1]) : "—"}</strong></td>
        </tr>`;
    }).join("");
    const bestGuessCell = typeof a.bestGuessValue === "number" ? ` <span class="text-muted">(best guess: ${V.fmt(a.bestGuessValue)})</span>` : "";
    const totalRow = a.damagesRange
      ? `<tr class="cv-summary-table-total"><td>Net position</td><td></td><td></td><td><strong>${V.fmtRange(a.damagesRange[0], a.damagesRange[1])}</strong>${bestGuessCell}</td></tr>`
      : "";
    return `
      <div class="cv-summary-table-wrap">
        <table class="cv-summary-table">
          <thead><tr><th>Claim</th><th>Likelihood</th><th>Damages if successful</th><th>Expected value</th></tr></thead>
          <tbody>${rows}${totalRow}</tbody>
        </table>
      </div>`;
  }

  // Renders the full AI-analysis result (net position, narrative, extracted
  // facts, claim-by-claim breakdown) into the shared results area, and
  // pre-fills the shared form fields so the user can review/tweak them.
  // An AI-identified issue isn't the same shape as a baseline-engine claim
  // (it has freeform analysis text and an optional, not-always-present
  // probability/damages range, since not every issue reduces to a dollar
  // figure) -- its own card, visually consistent with claimResultHtml.
  function issueResultHtml(iss) {
    return `
      <div class="cv-claim-card">
        <div class="cv-claim-top">
          <h4>${iss.label}</h4>
          ${iss.probabilityRange ? `<span class="cv-prob">${Math.round(iss.probabilityRange[0] * 100)}–${Math.round(iss.probabilityRange[1] * 100)}% likelihood</span>` : ""}
        </div>
        ${iss.damagesRange ? `<div class="cv-damages">Value range: ${V.fmtRange(iss.damagesRange[0], iss.damagesRange[1])}</div>` : ""}
        ${iss.analysis ? `<p class="cv-note">${iss.analysis}</p>` : ""}
        ${(iss.citations || []).length ? `<div class="cv-citations"><div class="cv-citations-label">Grounded in real cases:</div>${iss.citations.map(citationHtml).join("")}</div>` : ""}
      </div>`;
  }

  // Renders the AI's comprehensive analysis as distinct, titled sections
  // instead of one undifferentiated wall of prose -- the model already
  // organizes its reasoning this way (narrativeSections is an array of
  // {heading, body}), this just gives that structure real visual form.
  // Each section gets its own heading and, since a single section's body
  // can itself run several paragraphs, splits on blank lines so it never
  // collapses back into one dense block.
  function narrativeSectionsHtml(sections) {
    if (!Array.isArray(sections) || !sections.length) return "";
    return sections.map((s) => {
      const paragraphs = (s.body || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
      const bodyHtml = paragraphs.length
        ? paragraphs.map((p) => `<p>${p}</p>`).join("")
        : `<p>${s.body || ""}</p>`;
      return `<div class="cv-narrative-section">
        ${s.heading ? `<h4 class="cv-narrative-heading">${s.heading}</h4>` : ""}
        <div class="cv-narrative-body">${bodyHtml}</div>
      </div>`;
    }).join("");
  }

  // Holds just the most recent fresh analysis fragment (not the history
  // wrapper, not the follow-up form) so the NEXT render can archive it
  // into resultHistory before replacing it -- kept separate from
  // resultHistory itself so archiving never nests an old follow-up form
  // or an old history block inside a new history entry.
  let lastFreshFragmentHtml = "";

  // Version 5: the case state's interest, fee and deficiency rules, each
  // with its statute, from the calculator response. Reference only: the
  // figures are not added into the case value above.
  function jurisdictionRulesHtml(r) {
    if (!r || !r.state) return "";
    const e = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const clip = (v, n) => { const t = String(v || ""); return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + "…" : t; };
    const src = (cite, url) => cite
      ? `<div class="text-muted" style="font-size:12px; margin-top:4px;">${url ? `<a class="text-accent" href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(clip(cite, 160))}</a>` : e(clip(cite, 160))}</div>`
      : "";
    const row = (label, body, cite, url) => `<div style="padding:10px 0; border-bottom:1px solid var(--border-soft);"><div class="label" style="margin-bottom:4px;">${label}</div><div class="text-secondary" style="font-size:13.5px; line-height:1.55;">${body}</div>${src(cite, url)}</div>`;
    const pre = r.prejudgmentInterest || {}, post = r.postjudgmentInterest || {}, fees = r.attorneysFees || {}, def = r.deficiency;
    let rows = row("Prejudgment interest", e(pre.summary) + (pre.accrual ? `. <span class="text-muted">Runs: ${e(clip(pre.accrual, 220))}</span>` : ""), pre.citation, pre.url);
    if (post.summary) rows += row("Post-judgment interest", e(clip(post.summary, 240)), post.citation, post.url);
    rows += row("Attorney's fees", e(clip(fees.summary, 300)), fees.citation, fees.url);
    if (def) rows += row("Deficiency after foreclosure", [def.allowed, def.valueLimit, def.timeLimit].filter(Boolean).map((x) => e(clip(x, 220))).join(" "), def.citation, def.url);
    return `<div class="card" style="padding:20px; margin-top:16px;">
      <div class="eyebrow" style="margin-bottom:6px;">State rules that apply · ${e(r.state)}</div>
      <p class="text-muted" style="font-size:12.5px; line-height:1.5; margin:0 0 6px;">From the statutes for a commercial contract claim, verified ${e(r.verifiedAt || "Sept 2026")}. Shown for reference; interest and fees are not added into the value above.</p>
      ${rows}
    </div>`;
  }

  // Statutory prejudgment interest (2026-12-02): its own line under the
  // value, never added into it. Computed server-side from the state's
  // statute and the dates the materials state (statutory-interest.ts in
  // the analyze function); the model supplies no rate and no arithmetic.
  function statutoryInterestHtml(a) {
    const e = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const si = a.statutoryInterest;
    if (!si || !Array.isArray(si.range)) {
      return a.statutoryInterestNote ? `<p class="text-muted" style="font-size:12px; line-height:1.5; margin-top:10px;">${e(a.statutoryInterestNote)}</p>` : "";
    }
    const date = (iso) => { const d = new Date(iso + "T00:00:00Z"); return isNaN(d) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }); };
    const sign = si.best < 0 ? "Less" : "Plus";
    const amount = si.range[0] === si.range[1] ? V.fmt(Math.abs(si.best)) : `about ${V.fmt(Math.abs(si.best))} (range ${V.fmtRange(si.range[0], si.range[1])})`;
    const froms = [...new Set((si.issues || []).map((i) => i.from))].sort();
    const fromText = froms.length === 1 ? `from ${date(froms[0])}` : froms.length ? `from ${date(froms[0])}–${date(froms[froms.length - 1])}` : "";
    const cite = si.citation ? (si.url ? `<a class="text-accent" href="${e(si.url)}" target="_blank" rel="noopener noreferrer">${e(si.citation.length > 120 ? si.citation.slice(0, 120).replace(/\s+\S*$/, "") + "…" : si.citation)}</a>` : e(si.citation)) : "";
    const caveats = [
      si.discretionary ? "In this state the court decides whether to award it." : "",
      si.formula ? "The rate is the statute's 2026 rate; earlier years may differ." : "",
      si.contractRateControls ? "A rate set in the lease or note usually controls instead." : "",
      si.filedDate ? `Runs from the filing date (${date(si.filedDate)}), as the statute provides.` : "",
      typeof si.cappedByRequest === "number" ? `Limited so the value plus interest stays within the ${V.fmt(si.cappedByRequest)} requested, which already includes interest.` : "",
    ].filter(Boolean).join(" ");
    const skipped = (si.notComputed || []).length
      ? ` Not estimated for: ${si.notComputed.map((n) => `${e(n.label)} (${e(n.reason)})`).join("; ")}.`
      : "";
    return `<div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--border-soft);">
        <div style="font-size:14px; color:var(--text-primary);"><strong>${sign} statutory prejudgment interest ${amount}</strong></div>
        <p class="text-muted" style="font-size:12px; line-height:1.55; margin-top:4px;">Simple interest at ${e(si.ratePct)}% a year ${fromText} to ${date(si.valuationDate)}, on fixed-sum contract claims only, under ${cite || "the state's statute"}. Not included in the value above: courts add it on top of the award. ${caveats}${skipped}</p>
      </div>`;
  }

  // v6 outcome scenarios (2026-10-17): shown only when the analysis
  // includes them. Computed in code from the same per-claim ratings and
  // figures as the range above (valuation-v6.ts in the analyze function).
  function scenariosHtml(sc) {
    if (!sc || typeof sc.pAhead !== "number") return "";
    const pct = Math.round(sc.pAhead * 100);
    const cell = (label, value, note) => `
          <div style="min-width:160px; flex:1;">
            <div class="text-muted" style="font-size:11.5px; text-transform:uppercase; letter-spacing:0.05em;">${label}</div>
            <div style="font-family:var(--font-display); font-size:1.35rem; margin-top:4px;">${value}</div>
            ${note ? `<div class="text-muted" style="font-size:12px; margin-top:2px;">${note}</div>` : ""}
          </div>`;
    return `
      <div class="card" style="padding:20px; margin-top:16px;">
        <div class="eyebrow" style="margin-bottom:12px;">Likely outcomes</div>
        <div style="display:flex; flex-wrap:wrap; gap:18px 28px;">
          ${cell("Chance you come out ahead", `${pct}%`, "")}
          ${cell("Settlement value", V.fmt(sc.settlementValue), "Probability-weighted; what the case is worth to settle")}
          ${sc.ifWin ? cell("If you come out ahead", V.fmtRange(sc.ifWin[0], sc.ifWin[1]), "Middle half of those outcomes") : ""}
          ${cell("Likely range (80%)", V.fmtRange(sc.likely80[0], sc.likely80[1]), `Middle half: ${V.fmtRange(sc.likely50[0], sc.likely50[1])}`)}
        </div>
        <p class="text-muted" style="font-size:12px; line-height:1.6; margin-top:12px;">From ${Number(sc.draws).toLocaleString("en-US")} simulated outcomes in which each claim wins or loses by its rating and claims on the same side tend to move together, as they do when one finding sways a whole case. The same facts always produce the same numbers.</p>
      </div>`;
  }

  // The label every result carries until a licensed reviewer signs it.
  // Wording and markup come from js/case-valuation-report.js so the screen
  // and the PDF cannot drift apart; the fallback covers that script
  // failing to load, since the label must never be missing.
  function unreviewedLabelHtml(style) {
    if (window.CV_REPORT && window.CV_REPORT.unreviewedLabelHtml) return window.CV_REPORT.unreviewedLabelHtml(style);
    return `<p class="cv-unreviewed" role="note"${style ? ` style="${style}"` : ""}>AI estimate for information only. Not legal advice. Not reviewed by a licensed professional.</p>`;
  }

  function renderAiResult(json, emptyFiles, followupContext, truncationNote) {
    if (lastFreshFragmentHtml) resultHistory.push(lastFreshFragmentHtml);
    const a = json.analysis || {};
    const facts = json.extractedFacts || {};
    const baseline = a.baseline || {};
    // .is-advisory (amber), not .is-error (red) -- these three notes sit
    // ALONGSIDE a real, successful analysis result. They're routine and
    // self-correctable, not a broken request, and reusing .is-error's red
    // for them either reads as alarming when nothing actually failed, or
    // trains a user to tune out red entirely, including when something
    // genuinely did fail (session expired, rate limited, server error --
    // those replace the WHOLE result and correctly stay .is-error below).
    const emptyFilesHtml = (emptyFiles && emptyFiles.length)
      ? `<div class="gate-card is-advisory" style="margin-bottom:16px;"><div class="eyebrow" style="margin-bottom:6px;">Heads Up</div><p class="text-secondary" style="font-size:13px; line-height:1.6;">No text could be read from <strong>${emptyFiles.join(", ")}</strong> — this is almost always a scanned or image-only PDF with no selectable text layer, so it was skipped. The analysis below only reflects your other document(s). Try a text-based copy of ${emptyFiles.length === 1 ? "that file" : "those files"} if you have one, or paste its text directly.</p></div>`
      : "";
    // Unlike the transient "Analyzing…" wait-message note, this stays
    // visible in the actual result -- a truncation that happened during a
    // 30-90s wait is easy to never see otherwise. See where truncationNote
    // is built (both call sites) for exactly what it covers.
    const truncationNoteHtml = truncationNote
      ? `<div class="gate-card is-advisory" style="margin-bottom:16px;"><div class="eyebrow" style="margin-bottom:6px;">Heads Up — Part of Your Document Wasn't Read</div><p class="text-secondary" style="font-size:13px; line-height:1.6;">${truncationNote}</p></div>`
      : "";
    // The backend deliberately returns damagesRange: null (never an
    // invented "typical case" number) when nothing you gave it actually
    // pins down a dollar figure -- see js/case-valuation.js's sibling
    // Edge Function for the full reasoning. Surface that as a clear,
    // actionable warning up top, not a blank space where a number used
    // to be -- and point directly at the "add more information" box
    // below, since that's the exact mechanism to resolve it.
    const missingInfoHtml = (a.damagesRange == null)
      ? `<div class="gate-card is-advisory" style="margin-bottom:16px;">
          <div class="eyebrow" style="margin-bottom:6px;">Can't Estimate a Dollar Value Yet</div>
          <p class="text-secondary" style="font-size:13.5px; line-height:1.6;">${a.whatIsNeededForEstimate || "Add specific dollar figures for this dispute so a damages range can be computed."}</p>
          <p class="text-secondary" style="font-size:13px; line-height:1.6; margin-top:8px;">The legal analysis below is still complete — add these details in the box further down and re-analyze to get an actual dollar range.</p>
        </div>`
      : "";

    // Auto-fill the side toggle from the AI-extracted filing party, but
    // only if the user hasn't deliberately picked a side themselves --
    // wireUploadZone() re-reads cvUserSide when it re-renders the toggle.
    if (facts && (facts.filingParty === "sideA" || facts.filingParty === "sideB") && !cvUserSideChosen) {
      cvUserSide = facts.filingParty;
    }

    const factEntries = Object.entries(facts).filter(([k, v]) => k !== "filingParty" && k !== "state" && v !== null && v !== undefined && v !== "");
    const factsHtml = factEntries.length
      ? `<div class="cv-ai-facts"><div class="cv-citations-label">Facts extracted from your case description and documents:</div>${factEntries.map(([k, v]) => `<span class="detail-tag">${k}: ${v}</span>`).join("")}</div>`
      : "";
    // The jurisdiction the whole analysis is anchored to (Texas law, Texas
    // cases, Texas statutes throughout) was previously only ever mentioned
    // in passing inside the prose -- easy to miss, and impossible to
    // verify at a glance. Pulled out as its own clearly-labeled fact,
    // right alongside category and side, wherever those are shown.
    const stateName = facts.state && typeof RELAW_DATA !== "undefined" && RELAW_DATA.states
      ? (RELAW_DATA.states[facts.state] || facts.state)
      : null;
    const metaRowHtml = `<div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px;">
      ${a.categoryLabel ? `<span class="detail-tag">Category: ${a.categoryLabel}</span>` : ""}
      ${stateName ? `<span class="detail-tag">Jurisdiction: ${stateName}</span>` : `<span class="detail-tag" style="color:var(--ui-warning);">Jurisdiction: not stated</span>`}
      ${a.roleLabel ? `<span class="detail-tag">Your side: ${a.roleLabel}</span>` : ""}
      ${coverageBadgeHtml(a.citationCoverage)}
    </div>
    ${a.category ? `<p style="margin-top:12px;"><a href="settlement-benchmarks.html?category=${encodeURIComponent(a.category)}" style="font-size:13px;">See real settlement &amp; verdict benchmarks for ${a.categoryLabel || "this category"} &rarr;</a></p>` : ""}`;
    const issuesHtml = (a.issues || []).length
      ? `<div class="eyebrow" style="margin:20px 0 8px;">Claim-by-Claim Detail</div><div class="cv-claims">${a.issues.map(issueResultHtml).join("")}</div>`
      : "";
    const baselineClaimsHtml = (baseline.claims || []).length
      ? `<div class="cv-claims" style="margin-top:12px;">${baseline.claims.map(claimResultHtml).join("")}</div>`
      : `<p class="text-muted" style="font-size:12.5px;">The fixed-formula baseline model found no matching claims from the extracted checkbox-style facts — the AI's own analysis above reads the actual document, not just this baseline.</p>`;

    // Cost to Litigate & Settlement Comparison -- deterministic figures
    // computed server-side from the cost-section inputs above the
    // analyze button (see supabase/functions/case-valuation-analyze's
    // computeCostData). Mirrors the PDF report's own version of this
    // section (js/case-valuation-report.js) so it isn't gated behind a
    // download click -- most visitors never click "Download PDF Report."
    const costData = json.costData || null;
    const costCardHtml = costData
      ? `<div class="card" style="padding:20px; margin-top:16px;">
          <div class="eyebrow" style="margin-bottom:10px;">Cost to Litigate &amp; Settlement Comparison</div>
          <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
            <span class="detail-tag">Est. attorney fees (${costData.costEstimate.pathLabel}): ${V.fmtRange(costData.costEstimate.costRange[0], costData.costEstimate.costRange[1])}</span>
            <span class="detail-tag">Est. time to resolution: ${costData.costEstimate.monthsRange[0]}–${costData.costEstimate.monthsRange[1]} months</span>
          </div>
          ${costData.netAfterCosts ? `<p style="font-size:14.5px; font-weight:600; color:var(--text-primary); margin-bottom:8px;">Net position after litigation costs: ${V.fmtRange(costData.netAfterCosts[0], costData.netAfterCosts[1])}</p>` : ""}
          ${costData.feeShiftingApplied && costData.feeShiftingNote ? `<p class="text-secondary" style="font-size:12.5px; line-height:1.6; margin-bottom:8px; padding:8px 10px; border-radius:6px; background:var(--bg-subtle, rgba(127,127,127,0.08));"><strong>Fee-shifting clause detected:</strong> ${costData.feeShiftingNote}</p>` : ""}
          ${costData.comparison ? `<p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin-bottom:8px;">${
            costData.comparison.clearlyFavorsLitigating
              ? `Litigating clears the ${V.fmt(costData.comparison.settlementOnTable)} settlement on the table even in the worst-case scenario.`
              : costData.comparison.clearlyFavorsSettling
                ? `The ${V.fmt(costData.comparison.settlementOnTable)} settlement on the table beats litigating even in the best-case scenario.`
                : `Result depends on where the actual outcome lands within the range — litigating could net more or less than the ${V.fmt(costData.comparison.settlementOnTable)} settlement on the table.`
          }</p>` : ""}
          <p class="text-muted" style="font-size:11.5px; line-height:1.5;">${costData.costEstimate.isCustom ? "Uses your own attorney-fee estimate." : "Uses general commercial-litigation industry cost norms for this category — not individually cited to a real case the way the estimate above is."}</p>
        </div>`
      : "";

    const freshFragmentHtml = `
      ${emptyFilesHtml}
      ${truncationNoteHtml}
      ${missingInfoHtml}
      <div class="cv-summary card">
        ${unreviewedLabelHtml("text-align:center;")}
        <div class="eyebrow" style="margin-bottom:8px;">AI Analysis — Probability-Weighted Prediction${a.roleLabel ? ` — ${a.roleLabel} view` : ""}</div>
        ${typeof a.bestGuessValue === "number" ? `<div class="cv-net">${V.fmt(a.bestGuessValue)}</div><p class="text-muted" style="font-size:12px; margin-top:2px;">Best-guess case value</p>` : (a.damagesRange ? `<div class="cv-net">${V.fmtRange(a.damagesRange[0], a.damagesRange[1])}</div>` : `<div class="cv-net" style="font-size:1.3rem; color:var(--text-muted);">No estimate yet</div><p class="text-muted" style="font-size:12px; margin-top:2px;">See "Can't Estimate a Dollar Value Yet" above</p>`)}
        ${a.damagesRange && typeof a.bestGuessValue === "number" ? `<div style="margin-top:12px;"><span class="detail-tag" title="Kept alongside the single figure above because the range itself is informative, not just noise around a guess.">Full range: ${V.fmtRange(a.damagesRange[0], a.damagesRange[1])}</span></div>` : ""}
        ${a.damagesRange ? statutoryInterestHtml(a) : ""}
        ${metaRowHtml}
      </div>
      ${scenariosHtml(a.scenarios)}
      ${a.likelyOutcome ? `<div class="card" style="padding:20px; margin-top:16px;"><div class="eyebrow" style="margin-bottom:8px;">Executive Discovery</div><p class="text-secondary" style="font-size:14px; line-height:1.6;">${a.likelyOutcome}</p></div>` : ""}
      ${summaryTableHtml(a)}
      ${jurisdictionRulesHtml(a.jurisdictionRules)}
      ${outcomesCardHtml(a.category, facts.state)}
      ${costCardHtml}
      ${reserveSettlementHtml(a, costData)}
      ${(a.narrativeSections || []).length ? `<div class="card" style="padding:24px; margin-top:16px;"><div class="eyebrow" style="margin-bottom:16px;">Comprehensive Analysis</div>${narrativeSectionsHtml(a.narrativeSections)}</div>` : ""}
      <div id="cv-gated-content" style="margin-top:16px;">
        <div class="card" style="padding:20px;">
          <button type="button" class="btn btn-ghost btn-sm" id="cv-download-report">
            Download PDF Report
            <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
        ${factsHtml}
        ${issuesHtml}
      </div>
      <div class="card" style="padding:20px; margin-top:16px; border-style:dashed;">
        <div class="eyebrow" style="margin-bottom:8px;">Baseline Model Estimate (reference only)</div>
        <p class="text-muted" style="font-size:12px; line-height:1.6; margin-bottom:10px;">The same fixed-formula engine the manual form uses, run on the facts extracted from your documents — a mechanical cross-check, not the AI's conclusion. ${baseline.damagesRange ? `Baseline net position: <strong>${V.fmtRange(baseline.damagesRange[0], baseline.damagesRange[1])}</strong>.` : ""}</p>
        ${baselineClaimsHtml}
      </div>
      ${unreviewedLabelHtml("margin-top:16px; margin-bottom:8px;")}
      <p class="text-muted" style="font-size:12px;">This is a probability-weighted prediction generated from the documents you provided, not a legal opinion, adjudication, or substitute for counsel.</p>
      <p class="text-muted" style="font-size:12px; margin-top:6px;">${json.savedRunId
        ? `This run is saved to your account, encrypted. Delete it any time on your <a href="account.html#saved-runs">account page</a>.`
        : `This run was not saved to your account.`}</p>`;

    lastFreshFragmentHtml = freshFragmentHtml;
    resultsHost.innerHTML = historyHtml() + freshFragmentHtml + followupFormHtml();

    const downloadBtn = document.getElementById("cv-download-report");
    if (downloadBtn && window.CV_REPORT) {
      downloadBtn.addEventListener("click", () => {
        window.CV_REPORT.requestFullReport({ claims: (a.issues || []).map((iss) => ({
          claimKey: iss.label, label: iss.label,
          probability: iss.probabilityRange || [0, 0],
          damagesRange: iss.damagesRange || null,
          expectedValueRange: iss.damagesRange && iss.probabilityRange
            ? [iss.damagesRange[0] * iss.probabilityRange[0], iss.damagesRange[1] * iss.probabilityRange[1]] : null,
          note: iss.analysis, isBenchmark: false, citations: iss.citations || [],
        })) }, {
          categoryLabel: a.categoryLabel,
          jurisdictionLabel: stateName,
          // The backend already resolves a category-specific role label for
          // the user's own side (e.g. "Landlord", "Lender") into
          // a.roleLabel -- that already accounts for which side the user
          // said they're on, so just render it directly as "sideA" rather
          // than re-deriving a generic sideA/sideB pair here. Falls back to
          // a generic label only if the backend didn't return one --
          // case-valuation-report.js dereferences roles.sideA/sideB
          // unconditionally, so this must never be null.
          roles: { sideA: a.roleLabel || "Your side", sideB: "Other side" },
          side: "sideA",
          // null (not [0,0]) when the backend declined to invent a number --
          // [0,0] would render as a real, misleading "$0" estimate in the
          // PDF rather than "no estimate yet."
          net: a.damagesRange || null,
          whatIsNeededForEstimate: a.whatIsNeededForEstimate || null,
          bestGuessValue: typeof a.bestGuessValue === "number" ? a.bestGuessValue : null,
          likelyOutcome: a.likelyOutcome || null,
          statutoryInterest: a.statutoryInterest || null,
          narrativeSections: a.narrativeSections || [],
          catSpec: null,
          costData
        });
      });
    }

    if (followupContext) wireFollowupForm(followupContext.documentText, followupContext.userSide, followupContext.description, facts);
  }

  // Wires the "Add More Information" form that renderAiResult appends
  // after every result. Combines the newly provided text/files with
  // everything already analyzed (priorDocumentText) and re-runs a full
  // analysis over the combined set -- renderAiResult itself archives the
  // just-superseded result into resultHistory before replacing it, so
  // nothing already shown is lost. priorDescription is the original
  // freeform case description from the initial analysis -- re-sent as-is
  // on every follow-up since the request contract always requires it.
  // priorExtractedFacts is the previous pass's structured extraction
  // (json.extractedFacts) -- see its use below, right where the combined
  // text gets built, for why it has to travel separately from the raw text.
  function wireFollowupForm(priorDocumentText, priorUserSide, priorDescription, priorExtractedFacts) {
    const SPINNER = `<span class="cv-spinner" aria-hidden="true"></span>`;
    const dropzone = document.getElementById("cv-followup-dropzone");
    const fileInput = document.getElementById("cv-followup-file");
    const browseBtn = document.getElementById("cv-followup-browse-btn");
    const filelistEl = document.getElementById("cv-followup-filelist");
    const pasteEl = document.getElementById("cv-followup-pastetext");
    const analyzeBtn = document.getElementById("cv-followup-analyze-btn");
    const statusEl = document.getElementById("cv-followup-status");
    if (!dropzone || !analyzeBtn) return;

    let followupFiles = [];

    function setFollowupStatus(text, opts) {
      opts = opts || {};
      statusEl.className = "cv-ai-status" + (opts.error ? " is-error" : "");
      statusEl.innerHTML = opts.spinner ? SPINNER : "";
      if (text) {
        const span = document.createElement("span");
        span.textContent = text;
        statusEl.appendChild(span);
      }
    }

    browseBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      followupFiles = followupFiles.concat(Array.from(fileInput.files || []));
      renderFileList(filelistEl, followupFiles);
    });
    ["dragenter", "dragover"].forEach((evt) =>
      dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add("is-dragover"); })
    );
    ["dragleave", "drop"].forEach((evt) =>
      dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove("is-dragover"); })
    );
    dropzone.addEventListener("drop", (e) => {
      const dropped = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      if (dropped.length) {
        followupFiles = followupFiles.concat(dropped);
        renderFileList(filelistEl, followupFiles);
      }
    });
    filelistEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".cv-ai-file-remove");
      if (!btn) return;
      followupFiles.splice(parseInt(btn.getAttribute("data-idx"), 10), 1);
      renderFileList(filelistEl, followupFiles);
    });

    const analyzeBtnOriginalHtml = analyzeBtn.innerHTML;

    analyzeBtn.addEventListener("click", async () => {
      if (!followupFiles.length && !pasteEl.value.trim()) {
        setFollowupStatus("Add at least one file or paste some new text first.", { error: true });
        return;
      }
      analyzeBtn.disabled = true;
      analyzeBtn.innerHTML = `${SPINNER}<span>Analyzing…</span>`;
      try {
        const sections = [];
        const emptyFiles = [];
        for (let i = 0; i < followupFiles.length; i++) {
          const f = followupFiles[i];
          setFollowupStatus(`Extracting text (${i + 1} of ${followupFiles.length}: ${f.name})…`, { spinner: true });
          const text = await extractText(f);
          if (text) sections.push(`=== New Document ${i + 1}: ${f.name} ===\n${text}`);
          else emptyFiles.push(f.name);
        }
        if (pasteEl.value.trim()) sections.push(`=== New Information (pasted) ===\n${pasteEl.value.trim()}`);
        const newInfoText = sections.join("\n\n");
        if (!newInfoText) {
          const which = emptyFiles.length ? ` (${emptyFiles.join(", ")})` : "";
          throw new Error(
            emptyFiles.length
              ? `No text could be read from ${emptyFiles.length === 1 ? "this file" : "these files"}${which} — this usually means it's a scanned or image-only PDF. Try a text-based copy, or paste the text directly instead.`
              : "No new text to add — try pasting the text directly instead."
          );
        }

        // BUG THIS FIXES: when newInfoText alone was already close to (or
        // over) MAX_DOC_CHARS, "trim the older material first" meant the
        // ENTIRE original document could get silently dropped -- not just
        // shortened -- leaving the backend with nothing but the new
        // document. A reply brief with no dollar figures of its own then
        // reported "can't estimate a dollar value" even though the
        // original petition/lease (now completely gone from the request)
        // had every figure needed. A higher MAX_DOC_CHARS makes this rarer
        // but does not remove it: any cap can be filled by the new material
        // alone.
        //
        // Fix: carry the PREVIOUS PASS'S ALREADY-EXTRACTED FACTS forward
        // as a compact, never-trimmed summary, separate from the raw
        // document text. It's a handful of short field:value pairs --
        // orders of magnitude smaller than the raw text it came from --
        // so it always fits, and it means a known dollar figure can never
        // be lost to truncation again even if the raw prior text has to
        // be cut down hard (or dropped entirely) to make room for a large
        // new document.
        const priorFactsSummary = priorExtractedFacts && Object.keys(priorExtractedFacts).length
          ? "=== Facts already established from the prior document(s) in this analysis -- these are CONFIRMED, carry them forward even though the newly added material below may not repeat them ===\n" +
            Object.entries(priorExtractedFacts)
              .filter(([, v]) => v !== null && v !== undefined && v !== "")
              .map(([k, v]) => `${k}: ${v}`)
              .join("\n").slice(0, 4000) + "\n\n"
          : "";

        // Combine with everything already analyzed. If the total would
        // exceed the same cap the initial analysis uses, trim from the
        // OLDER material first, not the new addition -- new information
        // is the entire point of this request, so it should never be
        // the part silently dropped. The confirmed-facts summary above is
        // reserved off the top and never trimmed, regardless.
        const header = "\n\n=== Additional Information (added after the initial analysis) ===\n";
        const roomForPrior = MAX_DOC_CHARS - priorFactsSummary.length - header.length - newInfoText.length;
        let combinedText;
        // Persisted warning for this combine step, same reasoning as the
        // initial-upload path above -- stays visible in the result itself,
        // not just the wait spinner.
        let truncationNote = null;
        if (roomForPrior < 0) {
          combinedText = (priorFactsSummary + newInfoText).slice(0, MAX_DOC_CHARS);
          truncationNote = `The newly added material was long enough on its own that none of the original document's raw text fit within this tool's ${MAX_DOC_CHARS.toLocaleString()}-character analysis limit. The facts already confirmed from the original document were still carried forward (see the facts list below), but its raw text was not re-read this round.`;
        } else {
          const trimmedPrior = priorDocumentText.length > roomForPrior ? priorDocumentText.slice(0, roomForPrior) : priorDocumentText;
          combinedText = priorFactsSummary + trimmedPrior + header + newInfoText;
          if (priorDocumentText.length > roomForPrior) {
            truncationNote = `The combined document text exceeded this tool's ${MAX_DOC_CHARS.toLocaleString()}-character analysis limit, so only part of the original document's raw text was re-read this round (the facts already confirmed from it were still carried forward in full — see the facts list below). The newly added material was kept in full.`;
          }
        }

        const { data: { session } } = await sb.auth.getSession();
        if (!session) throw new Error("Your session expired — sign in again and retry.");

        const costFacts = collectCostFacts();
        const waitMessages = [
          "Analyzing… (reading the full, updated document set)",
          "Still analyzing — reasoning through the claims and defenses can take a minute or more…",
          "Still working — a thorough analysis of a long document can take a couple of minutes…",
        ];
        let waitStep = 0;
        setFollowupStatus(waitMessages[0], { spinner: true });
        const waitTimer = setInterval(() => {
          waitStep = Math.min(waitStep + 1, waitMessages.length - 1);
          setFollowupStatus(waitMessages[waitStep], { spinner: true });
        }, 25000);
        let resp;
        try {
          if (window.RELAW_TRACK) window.RELAW_TRACK("calc_run", { detail: "followup" });
          resp = await fetch(ANALYZE_FN_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${session.access_token}`,
              "apikey": SUPABASE_PUBLISHABLE_KEY
            },
            body: JSON.stringify({
              description: priorDescription || "",
              documentText: combinedText,
              userSide: priorUserSide || null,
              expectToTrial: !!costFacts.expectToTrial,
              settlementOnTable: costFacts.settlementOnTable ?? null,
              customCostLow: costFacts.customCostLow ?? null,
              customCostHigh: costFacts.customCostHigh ?? null,
              mitigationReleaseMonths: costFacts.mitigationReleaseMonths ?? null,
              mitigationNewMonthlyRent: costFacts.mitigationNewMonthlyRent ?? null,
              mitigationPropertyType: costFacts.mitigationPropertyType || null
            })
          });
        } finally {
          clearInterval(waitTimer);
        }
        const json = await resp.json().catch(() => ({}));

        if (resp.ok && json && json.analysis) {
          setFollowupStatus("");
          renderAiResult(json, emptyFiles, { documentText: combinedText, userSide: priorUserSide, description: priorDescription }, truncationNote);
          resultsHost.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }

        if (json && json.error === "unrecognized-category") {
          setFollowupStatus(json.message || "We couldn't tell what kind of commercial real estate dispute this update describes — add a bit more detail (the type of dispute, the parties, what's being claimed) and try again.", { error: true });
        } else if (resp.status === 402) {
          const bal = await getCreditBalance();
          setFollowupStatus("");
          statusEl.innerHTML = noCreditsCardHtml(bal || { total: 0, used: 0 });
        } else {
          setFollowupStatus((json && json.error) || "Something went wrong updating the analysis — try again.", { error: true });
        }
      } catch (err) {
        setFollowupStatus(err.message || "Something went wrong — try again.", { error: true });
      } finally {
        analyzeBtn.disabled = false;
        analyzeBtn.innerHTML = analyzeBtnOriginalHtml;
      }
    });
  }

  function wireUploadZone(bal) {
    const dropzone = document.getElementById("cv-ai-dropzone");
    const fileInput = document.getElementById("cv-ai-file");
    const browseBtn = document.getElementById("cv-ai-browse-btn");
    const filelistEl = document.getElementById("cv-ai-filelist");
    const pasteEl = document.getElementById("cv-ai-pastetext");
    const statusEl = document.getElementById("cv-ai-status");
    const analyzeBtn = document.getElementById("cv-ai-analyze-btn");
    const SPINNER = `<span class="cv-spinner" aria-hidden="true"></span>`;

    // Centralizes every status-line update so the spinner shows up
    // consistently for every "still working" state instead of only some
    // of them -- text alone that changes every 25s is too easy to miss;
    // a visible, continuously-moving spinner is not. Some of these
    // messages embed a user-supplied filename, so the text portion is
    // set via textContent (a fresh element per call), never interpolated
    // into innerHTML directly -- a filename containing "<" or "&" must
    // not be treated as markup.
    function setStatus(text, opts) {
      opts = opts || {};
      statusEl.className = "cv-ai-status" + (opts.error ? " is-error" : "");
      statusEl.innerHTML = opts.spinner ? SPINNER : "";
      if (text) {
        const span = document.createElement("span");
        span.textContent = text;
        statusEl.appendChild(span);
      }
    }

    let chosenFiles = [];

    const descriptionEl = document.getElementById("cv-description");
    if (descriptionEl) {
      descriptionEl.addEventListener("input", () => autoGrowTextarea(descriptionEl));
      autoGrowTextarea(descriptionEl);
    }

    // Lightweight two-button toggle standing in for the old side <select>.
    // Clicking the already-active button deselects it (side back to
    // null/unknown) rather than forcing a choice -- getting this wrong
    // flips which party bears which litigation risk, so "unset" has to
    // stay a real, easy-to-reach option, not just the initial state.
    const sideToggleEl = document.getElementById("cv-side-toggle");
    function updateSideToggleUI() {
      if (!sideToggleEl) return;
      sideToggleEl.querySelectorAll(".cv-side-toggle-btn").forEach((btn) => {
        btn.classList.toggle("is-active", btn.getAttribute("data-side") === cvUserSide);
      });
    }
    if (sideToggleEl) {
      updateSideToggleUI();
      sideToggleEl.addEventListener("click", (e) => {
        const btn = e.target.closest(".cv-side-toggle-btn");
        if (!btn) return;
        const val = btn.getAttribute("data-side");
        cvUserSideChosen = true;
        cvUserSide = cvUserSide === val ? null : val;
        updateSideToggleUI();
      });
    }

    browseBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      chosenFiles = chosenFiles.concat(Array.from(fileInput.files || []));
      fileInput.value = "";
      renderFileList(filelistEl, chosenFiles);
    });
    ["dragover", "dragenter"].forEach((evt) =>
      dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add("is-dragover"); })
    );
    ["dragleave", "dragend", "drop"].forEach((evt) =>
      dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove("is-dragover"); })
    );
    dropzone.addEventListener("drop", (e) => {
      const dropped = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      if (dropped.length) {
        chosenFiles = chosenFiles.concat(dropped);
        renderFileList(filelistEl, chosenFiles);
      }
    });
    filelistEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".cv-ai-file-remove");
      if (!btn) return;
      chosenFiles.splice(parseInt(btn.getAttribute("data-idx"), 10), 1);
      renderFileList(filelistEl, chosenFiles);
    });

    analyzeBtn.addEventListener("click", async () => {
      const description = (descriptionEl && descriptionEl.value ? descriptionEl.value : "").trim();
      if (!description && !chosenFiles.length && !pasteEl.value.trim()) {
        setStatus("Describe your case, or upload/paste a document, before requesting an estimate.", { error: true });
        return;
      }

      // A fresh run from the main upload zone is a new, unrelated matter --
      // clear any "Add More Information" history from a previous case so
      // it doesn't carry over and get shown alongside this one.
      resultHistory = [];
      lastFreshFragmentHtml = "";

      // renderUploadZone() in the finally block below fully re-renders
      // this button from uploadZoneHtml() once the request settles, so
      // swapping its content here needs no manual restore.
      analyzeBtn.disabled = true;
      analyzeBtn.innerHTML = `${SPINNER}<span>Analyzing…</span>`;
      resultsHost.innerHTML = "";
      try {
        const sections = [];
        const emptyFiles = [];
        for (let i = 0; i < chosenFiles.length; i++) {
          const f = chosenFiles[i];
          setStatus(`Extracting text (${i + 1} of ${chosenFiles.length}: ${f.name})…`, { spinner: true });
          const text = await extractText(f);
          if (text) sections.push(`=== Document ${i + 1}: ${f.name} ===\n${text}`);
          else emptyFiles.push(f.name);
        }
        if (pasteEl.value.trim()) {
          sections.push(chosenFiles.length ? `=== Additional context ===\n${pasteEl.value.trim()}` : pasteEl.value.trim());
        }
        let documentText = sections.join("\n\n");
        if (!documentText && !description) {
          // Almost always means every uploaded file was a scanned/image-only
          // PDF with no embedded text layer -- pdf.js can only read text
          // that's actually encoded in the file, not pixels on a page. Say
          // that plainly rather than a generic "no text" message, since the
          // fix (re-scan with OCR, or a text-based copy) is different from
          // a real extraction failure. Only fatal here because there's also
          // no case description to fall back on.
          const which = emptyFiles.length ? ` (${emptyFiles.join(", ")})` : "";
          throw new Error(
            emptyFiles.length
              ? `No text could be read from ${emptyFiles.length === 1 ? "this file" : "these files"}${which} — this usually means it's a scanned or image-only PDF with no selectable text, not a real error. Try a text-based/"born digital" copy if you have one, add a case description above, or paste the text directly below instead.`
              : "No text could be extracted — try pasting the text directly instead, or add a case description above."
          );
        }
        const emptyNote = emptyFiles.length ? ` (no text found in ${emptyFiles.join(", ")}, likely scanned/image-only — continuing with the rest)` : "";
        const wasTruncated = documentText.length > MAX_DOC_CHARS;
        const truncNote = wasTruncated
          ? `Combined document text truncated to the first ${MAX_DOC_CHARS.toLocaleString()} characters for analysis.${emptyNote}`
          : emptyNote ? `Analyzing.${emptyNote}` : "";
        // Persisted version of the same warning -- the wait-message note
        // above (truncNote/notePrefix below) only shows while the spinner
        // is up and disappears the moment the result renders, so a user
        // who doesn't read it during the 30-90s wait would have no way of
        // knowing part of their document was never sent at all. Passed
        // through to renderAiResult so it stays visible in the result itself.
        const truncationNote = wasTruncated
          ? `Your uploaded document(s) totaled more than this tool's ${MAX_DOC_CHARS.toLocaleString()}-character analysis limit, so only the first ${MAX_DOC_CHARS.toLocaleString()} characters were actually read — anything after that point in the combined text was not analyzed. If a fact that matters (a dollar figure, a date, a defense) falls later in a long document, add it directly in the case description box above, or use "Add More Information" below to add it as its own shorter entry.`
          : null;
        if (wasTruncated) documentText = documentText.slice(0, MAX_DOC_CHARS);

        const { data: { session } } = await sb.auth.getSession();
        if (!session) throw new Error("Your session expired — sign in again and retry.");

        const costFacts = collectCostFacts();
        // The comprehensive-analysis pass runs Opus at max ("xhigh")
        // reasoning effort over the full document -- a real, working
        // request commonly takes 30-90+ seconds, not the few seconds
        // "Analyzing…" alone implies. Without a progress update this
        // reads as stuck/broken well before it actually is. Keeps
        // whatever truncation/empty-file note was just set (that context
        // matters and shouldn't disappear the moment the request starts)
        // by prefixing it to each rotating message instead of overwriting it.
        const notePrefix = truncNote ? truncNote + " " : "";
        const waitMessages = [
          notePrefix + "Analyzing… (reading the full document)",
          notePrefix + "Still analyzing — reasoning through the claims and defenses can take a minute or more…",
          notePrefix + "Still working — a thorough analysis of a long document can take a couple of minutes…",
        ];
        let waitStep = 0;
        setStatus(waitMessages[0], { spinner: true });
        const waitTimer = setInterval(() => {
          waitStep = Math.min(waitStep + 1, waitMessages.length - 1);
          setStatus(waitMessages[waitStep], { spinner: true });
        }, 25000);
        let resp;
        try {
          if (window.RELAW_TRACK) window.RELAW_TRACK("calc_run", { detail: "analyze" });
          resp = await fetch(ANALYZE_FN_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${session.access_token}`,
              "apikey": SUPABASE_PUBLISHABLE_KEY
            },
            body: JSON.stringify({
              description,
              documentText,
              userSide: cvUserSide || null,
              expectToTrial: !!costFacts.expectToTrial,
              settlementOnTable: costFacts.settlementOnTable ?? null,
              customCostLow: costFacts.customCostLow ?? null,
              customCostHigh: costFacts.customCostHigh ?? null,
              mitigationReleaseMonths: costFacts.mitigationReleaseMonths ?? null,
              mitigationNewMonthlyRent: costFacts.mitigationNewMonthlyRent ?? null,
              mitigationPropertyType: costFacts.mitigationPropertyType || null
            })
          });
        } finally {
          clearInterval(waitTimer);
        }
        const json = await resp.json().catch(() => ({}));

        // The slow analysis path now streams its HTTP response (heartbeat
        // bytes while the Claude calls run, so the platform's idle
        // timeout doesn't kill the connection) -- its status is always
        // 200 whether the analysis actually succeeded or failed, since
        // the status can't change after streaming has already started.
        // Only the fast pre-analysis checks (credits, rate limit, auth,
        // not-configured) still use a real distinct status code below, so
        // success here has to be "resp.ok AND we actually got an
        // analysis back," not resp.ok alone.
        if (resp.ok && json && json.analysis) {
          setStatus("");
          renderAiResult(json, emptyFiles, { documentText, userSide: cvUserSide || null, description }, truncationNote);
          resultsHost.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }

        setStatus("");
        if (json && json.error === "unrecognized-category") {
          resultsHost.innerHTML = `<div class="gate-card is-error"><div class="eyebrow" style="margin-bottom:8px;">Need More Detail</div><p class="text-secondary" style="font-size:13.5px;">${json.message || "We couldn't tell what kind of commercial real estate dispute this is from the information provided. Add a bit more detail above — the type of dispute, the parties involved, and what's being claimed — and try again."}</p></div>`;
        } else if (resp.status === 402) {
          resultsHost.innerHTML = noCreditsCardHtml({ total: bal.total, used: bal.total });
        } else if (resp.status === 429) {
          resultsHost.innerHTML = `<div class="gate-card is-error"><div class="eyebrow" style="margin-bottom:8px;">Analysis Didn't Run</div><p class="text-secondary" style="font-size:13.5px;">${json.error || "You've hit today's request limit — try again tomorrow."}</p></div>`;
        } else if (resp.status === 501) {
          resultsHost.innerHTML = `<div class="gate-card is-error"><div class="eyebrow" style="margin-bottom:8px;">Analysis Not Available Yet</div><p class="text-secondary" style="font-size:13.5px;">AI document analysis is being finalized on our end — the upload and access checks are fully live, but the analysis engine itself isn't switched on yet. Check back soon, and your credit was <strong>not</strong> used for this attempt.</p></div>`;
        } else if (resp.status === 401) {
          resultsHost.innerHTML = `<div class="gate-card is-error"><div class="eyebrow" style="margin-bottom:8px;">Analysis Didn't Run</div><p class="text-secondary" style="font-size:13.5px;">Your session expired — refresh the page and sign in again.</p></div>`;
        } else {
          resultsHost.innerHTML = `<div class="gate-card is-error"><div class="eyebrow" style="margin-bottom:8px;">Analysis Didn't Run</div><p class="text-secondary" style="font-size:13.5px;">${(json && json.error) || "Something went wrong — try again."}</p></div>`;
        }
        resultsHost.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (err) {
        setStatus("");
        resultsHost.innerHTML = `<div class="gate-card is-error"><div class="eyebrow" style="margin-bottom:8px;">Analysis Didn't Run</div><p class="text-secondary" style="font-size:13.5px;">${err.message || "Something went wrong — try again."}</p></div>`;
        resultsHost.scrollIntoView({ behavior: "smooth", block: "start" });
      } finally {
        analyzeBtn.disabled = false;
        renderUploadZone();
      }
    });
  }

  async function renderUploadZone() {
    if (!uploadHost || !sb) return;
    const session = window.RELAW_AUTH && window.RELAW_AUTH.getSession();
    if (!session) {
      uploadHost.innerHTML = signInCardHtml();
      const btn = document.getElementById("cv-ai-signin-btn");
      if (btn && window.RELAW_AUTH) btn.addEventListener("click", () => window.RELAW_AUTH.openSignInModal());
      return;
    }
    if (FREE_MODE) {
      const bal = { total: Infinity, used: 0, remaining: Infinity, freeMode: true };
      uploadHost.innerHTML = uploadZoneHtml(bal);
      wireUploadZone(bal);
      return;
    }
    uploadHost.innerHTML = `<div class="gate-card is-loading">Checking your account…</div>`;
    const bal = await getCreditBalance();
    if (!bal) {
      uploadHost.innerHTML = `<div class="gate-card"><p class="text-secondary" style="font-size:13.5px;">Couldn't check your account — refresh and try again.</p></div>`;
      return;
    }
    if (bal.remaining <= 0) {
      uploadHost.innerHTML = noCreditsCardHtml(bal);
      return;
    }
    uploadHost.innerHTML = uploadZoneHtml(bal);
    wireUploadZone(bal);
  }

  if (sb) {
    sb.auth.getSession().then(() => renderUploadZone());
    sb.auth.onAuthStateChange(() => renderUploadZone());
  }

  // ?category=<id> (2026-10-17): links from matter pages and the "what is it
  // worth?" pages say which kind of dispute the visitor has in mind. The
  // calculator still classifies the case itself from what is entered; this
  // only tells the visitor which facts to include.
  const HINTS = {
    "lease-disputes": ["commercial lease dispute", "the monthly rent, months left on the term, unpaid rent so far, whether the lease has an acceleration clause or a fee-shifting clause, whether the space has been re-let, and what each side says went wrong"],
    "lending-foreclosure": ["commercial loan, foreclosure or guaranty claim", "the loan balance, the state, whether foreclosure has been filed and how, any sale price or appraised value, the guaranty and any carve-out the lender relies on, and the borrower's defenses or counterclaims"],
    "construction-defect": ["construction defect claim", "the repair cost estimate, the defect type, who did the work (contractor, subcontractor, designer), years since substantial completion, indemnity clauses, and any insurance denial"],
    "eminent-domain": ["condemnation claim", "the condemning authority's offer, each side's appraisal, whether it is a partial taking with damage to the remainder (access, severance), and any challenge to the taking itself"],
    "zoning-land-use": ["zoning or land-use claim", "what was denied or approved, what was spent in reliance on an approval, the timeline of requests and changes, and the relief you want (approval, damages or both)"],
    "premises-liability": ["premises liability claim", "the state, the injury, medical costs and lost wages, whether the owner knew of the hazard, and any comparative-fault or security issues"],
    "reit-securities": ["REIT securities or fiduciary claim", "the alleged misstatement or self-dealing transaction, estimated investor losses, the stage of the case, and how specific the pleaded facts are"],
    "environmental": ["contamination claim", "cleanup costs incurred or estimated, the contamination's scale, each party's role, other responsible parties, and any insurance or state enforcement action"],
  };
  const cat = new URLSearchParams(location.search).get("category");
  const hint = cat && cat === "landlord-tenant" ? HINTS["lease-disputes"] : HINTS[cat];
  if (form && hint) {
    const box = document.createElement("div");
    box.className = "card";
    box.style.cssText = "padding:16px 18px; margin-bottom:18px; border-left:3px solid var(--accent);";
    box.innerHTML = `<strong>Estimating a ${hint[0]}?</strong> <span class="text-secondary">Include ${hint[1]}. The more of both sides' facts you give, the tighter the range.</span>`;
    form.insertBefore(box, form.firstChild);
  }
})();
