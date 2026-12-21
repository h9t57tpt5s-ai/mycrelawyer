/* =========================================================
   CREdocket — Case Value Calculator: full report generation
   Adapted from the original commercial-lease-dispute-only report
   (PR #3) to work across all 8 litigation categories — dynamic
   role labels (sideA/sideB per category, not just landlord/tenant),
   plus real case citations per claim, which the original didn't have.
   ========================================================= */

window.CV_REPORT = (function () {
  "use strict";

  // Shared dismissible toast (js/main.js) instead of a blocking alert() --
  // falls back to alert() only if main.js somehow isn't loaded.
  function notify(message, opts) {
    if (window.RELAW_UTILS && window.RELAW_UTILS.showToast) window.RELAW_UTILS.showToast(message, opts);
    else alert(message);
  }

  function fmtMoney(n) { return n < 0 ? "-$" + Math.round(-n).toLocaleString("en-US") : "$" + Math.round(n).toLocaleString("en-US"); }
  function fmtMoneyRange(range) {
    if (!range) return "—";
    return Math.round(range[0]) === Math.round(range[1]) ? fmtMoney(range[0]) : fmtMoney(range[0]) + " – " + fmtMoney(range[1]);
  }
  function pct(range) { return Math.round(range[0] * 100) + "–" + Math.round(range[1] * 100) + "%"; }

  // Every result carries this label, on screen and in the PDF, until a
  // licensed reviewer signs it (build brief, 2026-12-20). No review
  // workflow exists yet, so nothing in the code removes it. The same
  // wording is written into the static pages by
  // scripts/build_value_pages.ts -- change both together.
  const UNREVIEWED_LABEL = "AI estimate for information only. Not legal advice. Not reviewed by a licensed professional.";
  function unreviewedLabelHtml(style) {
    return `<p class="cv-unreviewed" role="note"${style ? ` style="${style}"` : ""}>${UNREVIEWED_LABEL}</p>`;
  }

  function requestFullReport(evalResult, ctx) {
    if (!evalResult || !evalResult.claims || !evalResult.claims.length) {
      notify("Estimate a matter first to generate a report.", { error: true });
      return;
    }
    generatePdf(evalResult, ctx);
  }

  function generatePdf(evalResult, ctx) {
    if (typeof window.jspdf === "undefined") {
      notify("PDF generation isn't available right now — please try again in a moment.", { error: true });
      return;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "letter" });
    const marginX = 56;
    let y = 64;
    const pageW = doc.internal.pageSize.getWidth();
    const maxW = pageW - marginX * 2;
    const NAVY = "#1B2A4A";
    const GOLD = "#9C7A32";
    const MUTED = "#5A5A5A";
    const INK = "#222222";

    function addPageIfNeeded(needed) {
      if (y + needed > 740) { doc.addPage(); y = 64; }
    }
    function heading(text, size) {
      addPageIfNeeded(30);
      doc.setFont("helvetica", "bold"); doc.setFontSize(size); doc.setTextColor(NAVY);
      doc.text(text, marginX, y);
      y += size * 0.9;
    }
    function body(text, opts) {
      opts = opts || {};
      doc.setFont("helvetica", opts.bold ? "bold" : "normal");
      doc.setFontSize(opts.size || 10.5);
      doc.setTextColor(opts.color || INK);
      const lines = doc.splitTextToSize(text, maxW);
      addPageIfNeeded(lines.length * 14 + 6);
      doc.text(lines, marginX, y);
      y += lines.length * 14 + (opts.gap || 8);
    }
    function rule() {
      addPageIfNeeded(14);
      doc.setDrawColor(216, 211, 196); doc.line(marginX, y, pageW - marginX, y);
      y += 16;
    }
    // A distinct sub-heading style for each Comprehensive Analysis section
    // -- a small gold accent square (echoing the title page's gold divider
    // rule) instead of a bare bold line, so the report's one long section
    // of actual legal reasoning reads as a sequence of named arguments
    // instead of an undifferentiated wall of text.
    function subHeading(text) {
      const size = 12.5;
      addPageIfNeeded(size * 0.95 + 10);
      doc.setFillColor(156, 122, 50);
      doc.rect(marginX, y - size * 0.72, 5, 5, "F");
      doc.setFont("helvetica", "bold"); doc.setFontSize(size); doc.setTextColor(NAVY);
      doc.text(text, marginX + 12, y);
      y += size * 0.95 + 2;
    }
    // A real column-aligned table -- claim, likelihood, damages if
    // successful, expected value -- so the reader can see how the case
    // value range (and the best-guess figure on the title page) was
    // actually reached in one look, the same way the on-screen summary
    // table works. colWidths must sum to maxW.
    function table(headers, rows, colWidths, opts) {
      opts = opts || {};
      addPageIfNeeded(24);
      doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(NAVY);
      let x = marginX;
      headers.forEach((h, i) => { doc.text(h, x, y); x += colWidths[i]; });
      y += 6;
      doc.setDrawColor(156, 122, 50); doc.setLineWidth(1);
      doc.line(marginX, y, marginX + colWidths.reduce((a, b) => a + b, 0), y);
      y += 14;
      rows.forEach((row, rowIdx) => {
        const isTotal = opts.totalRowIndex === rowIdx;
        doc.setFont("helvetica", isTotal ? "bold" : "normal");
        doc.setFontSize(9);
        doc.setTextColor(isTotal ? NAVY : INK);
        const wrapped = row.map((cell, i) => doc.splitTextToSize(String(cell), colWidths[i] - 8));
        const lineCount = Math.max(...wrapped.map((w) => w.length));
        addPageIfNeeded(lineCount * 12 + 8);
        if (isTotal) {
          doc.setDrawColor(216, 211, 196);
          doc.line(marginX, y - 6, marginX + colWidths.reduce((a, b) => a + b, 0), y - 6);
        }
        let cx = marginX;
        wrapped.forEach((lines, i) => { doc.text(lines, cx, y); cx += colWidths[i]; });
        y += lineCount * 12 + 6;
      });
      y += 8;
    }

    const roleLabel = ctx.side === "sideA" ? ctx.roles.sideA : ctx.roles.sideB;

    // Title page
    doc.setFillColor(254, 253, 251); doc.rect(0, 0, pageW, doc.internal.pageSize.getHeight(), "F");
    y = 220;
    doc.setFont("helvetica", "bold"); doc.setFontSize(24); doc.setTextColor(NAVY);
    doc.text("Case Value Report", marginX, y);
    y += 30;
    doc.setFont("helvetica", "normal"); doc.setFontSize(13); doc.setTextColor(MUTED);
    doc.text(ctx.jurisdictionLabel ? `${ctx.categoryLabel} — ${ctx.jurisdictionLabel}` : ctx.categoryLabel, marginX, y);
    y += 24;
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor("#B45309");
    doc.text("BETA — MODELING IN ACTIVE DEVELOPMENT", marginX, y);
    y += 18;
    doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor("#B45309");
    const coverLabel = doc.splitTextToSize(UNREVIEWED_LABEL, maxW);
    doc.text(coverLabel, marginX, y);
    y += coverLabel.length * 14 + 6;
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(MUTED);
    doc.text(`Prepared ${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} — CREdocket Case Value Calculator`, marginX, y);
    y += 40;
    doc.setDrawColor(156, 122, 50); doc.setLineWidth(1.2);
    doc.line(marginX, y, marginX + 200, y); y += 20;
    if (typeof ctx.bestGuessValue === "number") {
      doc.setFont("helvetica", "bold"); doc.setFontSize(26); doc.setTextColor(NAVY);
      doc.text(fmtMoney(ctx.bestGuessValue), marginX, y);
      y += 16;
      doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(MUTED);
      doc.text(`Best-guess case value — ${roleLabel} view`, marginX, y);
      y += 20;
      doc.setFont("helvetica", "normal"); doc.setFontSize(10.5); doc.setTextColor(INK);
      doc.text(`Full range: ${fmtMoneyRange(ctx.net)}`, marginX, y);
    } else if (ctx.net) {
      doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.setTextColor(NAVY);
      doc.text(fmtMoneyRange(ctx.net), marginX, y);
      y += 18;
      doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(MUTED);
      doc.text(`Estimated net position — ${roleLabel} view`, marginX, y);
    } else {
      // No invented $0 range -- the backend explicitly declined to
      // estimate because nothing in the case materials pinned down an
      // actual dollar figure. Say that plainly instead of a number.
      doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(NAVY);
      doc.text("No dollar estimate yet", marginX, y);
      y += 18;
      doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(MUTED);
      const needLines = doc.splitTextToSize(ctx.whatIsNeededForEstimate || "Insufficient economic detail was provided to compute a damages range.", 420);
      doc.text(needLines, marginX, y);
      y += needLines.length * 13;
    }

    doc.addPage(); y = 64;

    heading("Disclaimer", 13);
    body(UNREVIEWED_LABEL, { size: 10.5, color: "#B45309", bold: true, gap: 10 });
    body("This is a beta tool. The underlying probability and damages modeling is still being actively developed and refined as more real case data is incorporated — the ranges in this report should be treated as an early, evolving estimate, not a finished or stable model.", { size: 9, color: "#B45309", bold: true, gap: 10 });
    body("This report is an informational estimate for negotiation and planning purposes only. It is not legal advice, does not predict the outcome of any specific case, and does not create an attorney-client relationship. Every probability and damages range is anchored to a specific legal rule and/or cited comparable case outcomes — but real outcomes depend on facts, evidence, judge, venue, and arguments an automated tool cannot fully weigh. Consult qualified local counsel before making any decision based on this estimate.", { size: 9, color: MUTED, gap: 16 });

    if (ctx.likelyOutcome) {
      heading("Executive Discovery", 13);
      body(ctx.likelyOutcome, { size: 10.5, gap: 16 });
      rule();
    }

    heading("Summary", 13);
    body(`Category: ${ctx.categoryLabel}`, { bold: true, gap: 4 });
    body(`Jurisdiction: ${ctx.jurisdictionLabel || "Not stated in the case materials"}`, { bold: true, gap: 4, color: ctx.jurisdictionLabel ? INK : "#B45309" });
    body(`Your side: ${roleLabel}`, { bold: true, gap: 4 });
    if (typeof ctx.bestGuessValue === "number") {
      body(`Best-guess case value: ${fmtMoney(ctx.bestGuessValue)}`, { bold: true, size: 12, gap: 4 });
      body(`Full range: ${fmtMoneyRange(ctx.net)}`, { gap: ctx.statutoryInterest ? 4 : 16 });
      // Statutory prejudgment interest: a separate line, not part of the value.
      const si = ctx.statutoryInterest;
      if (si && Array.isArray(si.range)) {
        body(`${si.best < 0 ? "Less" : "Plus"} statutory prejudgment interest: about ${fmtMoney(Math.abs(si.best))} (range ${fmtMoneyRange(si.range)}), simple interest at ${si.ratePct}% a year to ${si.valuationDate} on fixed-sum contract claims${si.citation ? ` (${si.citation.length > 90 ? si.citation.slice(0, 90) + "…" : si.citation})` : ""}. Not included in the value above${si.discretionary ? "; the court decides whether to award it" : ""}${si.contractRateControls ? "; a rate set in the lease or note usually controls instead" : ""}${typeof si.cappedByRequest === "number" ? `; limited so the value plus interest stays within the ${fmtMoney(si.cappedByRequest)} requested, which already includes interest` : ""}.`, { size: 9.5, gap: 16 });
      }
    } else if (ctx.net) {
      body(`Total estimated net position: ${fmtMoneyRange(ctx.net)}`, { bold: true, size: 12, gap: 16 });
    } else {
      body(`Dollar estimate: not yet possible — ${ctx.whatIsNeededForEstimate || "insufficient economic detail was provided."}`, { bold: true, size: 11, color: "#B45309", gap: 16 });
    }
    rule();

    if (evalResult.claims && evalResult.claims.length) {
      heading("Damage & Probability Modeling", 13);
      body("How the case value range above was reached -- likelihood and damages for each claim, and the resulting expected value.", { size: 9, color: MUTED, gap: 10 });
      const rows = evalResult.claims.map((c) => [
        c.label,
        c.probability ? pct(c.probability) : "—",
        c.damagesRange ? fmtMoneyRange(c.damagesRange) : "—",
        c.expectedValueRange && !c.isBenchmark ? fmtMoneyRange(c.expectedValueRange) : "—",
      ]);
      rows.push(["Net position", "", "", fmtMoneyRange(ctx.net)]);
      table(["Claim", "Likelihood", "Damages if successful", "Expected value"], rows, [190, 75, 130, 105], { totalRowIndex: rows.length - 1 });
      rule();
    }

    if (ctx.costData) {
      const { costEstimate, netAfterCosts, comparison, feeShiftingApplied, feeShiftingNote } = ctx.costData;
      heading("Cost to Litigate & Settlement Comparison", 13);
      body(`Estimated attorney fees (${costEstimate.pathLabel}): ${fmtMoneyRange(costEstimate.costRange)}`, { gap: 4 });
      body(`Estimated time to resolution: ${costEstimate.monthsRange[0]}–${costEstimate.monthsRange[1]} months`, { gap: 4 });
      body(`Net position after litigation costs: ${fmtMoneyRange(netAfterCosts)}`, { bold: true, size: 11.5, gap: 8 });
      body(costEstimate.isCustom ? "Uses your own attorney-fee estimate." : "Uses general commercial-litigation industry cost norms for this category — not individually cited to a real case the way the claim analysis above is.", { size: 8.5, color: MUTED, gap: 8 });
      if (feeShiftingApplied && feeShiftingNote) {
        body("Fee-shifting clause detected:", { bold: true, size: 9, gap: 2 });
        body(feeShiftingNote, { size: 8.5, color: MUTED, gap: 8 });
      }
      if (comparison) {
        let verdict;
        if (comparison.clearlyFavorsLitigating) verdict = `Litigating clears the ${fmtMoney(comparison.settlementOnTable)} settlement on the table even in the worst-case scenario.`;
        else if (comparison.clearlyFavorsSettling) verdict = `The ${fmtMoney(comparison.settlementOnTable)} settlement on the table beats litigating even in the best-case scenario.`;
        else verdict = `Result depends on where the actual outcome lands within the range — litigating could net more or less than the ${fmtMoney(comparison.settlementOnTable)} settlement on the table.`;
        body(verdict, { bold: true, size: 10, color: NAVY, gap: 12 });
      }
      rule();
    }

    // Reserve & Settlement Guidance -- mirrors the on-screen version
    // (js/case-valuation.js's reserveSettlementHtml) exactly, reusing its
    // pure computeReserveGuidance() via window.RELAW_CV_RESERVE rather
    // than re-deriving the ASC 450 / negotiation math a second time. Safe
    // to call here even though case-valuation.js loads after this file in
    // case-valuation.html's <script> order (see that file's own comment)
    // -- this only runs later, once a user actually clicks "Download PDF
    // Report," by which point both scripts have finished loading.
    if (ctx.net && typeof ctx.bestGuessValue === "number" && window.RELAW_CV_RESERVE) {
      const range = (ctx.costData && ctx.costData.netAfterCosts) ? ctx.costData.netAfterCosts : ctx.net;
      const g = window.RELAW_CV_RESERVE.computeReserveGuidance(range, ctx.bestGuessValue);
      heading("Reserve & Settlement Guidance", 13);
      if (g.mode === "exposure") {
        body(`Even in the best case, this analysis nets out to a cost for ${roleLabel} — the kind of contingency accountants treat as a probable, reasonably estimable loss.`, { gap: 8 });
        body(`Reserve (ASC 450 range minimum): ${fmtMoney(g.recommendedAccrual)}`, { bold: true, gap: 4 });
        body(`Reserve (this case's own best estimate): ${fmtMoney(g.bestEstimateAccrual)}`, { gap: 4 });
        body(`Full range to disclose: ${fmtMoney(g.discloseLow)} – ${fmtMoney(g.discloseHigh)}`, { size: 9, color: MUTED, gap: 10 });
        body(`Settlement position — opening offer: ${fmtMoney(g.openingOffer)} · target: ${fmtMoney(g.target)} · walk-away: ${fmtMoney(g.walkAway)} (never pay more than your worst-case litigated cost)`, { size: 9.5, gap: 8 });
      } else if (g.mode === "recovery") {
        body(`Even in the worst case, this analysis nets out to a gain for ${roleLabel}. Under ASC 450-30, a contingent gain like this is generally not booked as a receivable until it's realized or realization is assured, however likely it looks here.`, { gap: 8 });
        body(`Settlement position — opening ask: ${fmtMoney(g.openingOffer)} · target: ${fmtMoney(g.target)} · walk-away: ${fmtMoney(g.walkAway)} (never accept less than your worst-case litigated recovery)`, { size: 9.5, gap: 8 });
      } else {
        body(`This range spans both a net cost and a net gain for ${roleLabel} (${fmtMoneyRange([g.lo, g.hi])}), so whether a loss here is even "probable" is itself unresolved. Treat this as a case for disclosure and monitoring, with ${fmtMoney(g.bestGuess)} as a working planning figure, rather than a settled accrual or settlement position.`, { gap: 8 });
      }
      body("Not accounting or legal advice — a starting framework for your own auditors and counsel.", { size: 8.5, color: MUTED, gap: 8 });
      rule();
    }

    heading("Claim-by-Claim Analysis", 14);
    evalResult.claims.forEach((c) => {
      addPageIfNeeded(90);
      const claimSpec = ctx.catSpec && ctx.catSpec.claimTypes ? ctx.catSpec.claimTypes[c.claimKey] : null;
      const claimSideLabel = claimSpec && claimSpec.side === "sideA" ? ctx.roles.sideA : claimSpec && claimSpec.side === "sideB" ? ctx.roles.sideB : "";
      doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(NAVY);
      doc.text(c.label, marginX, y); y += 16;
      doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(MUTED);
      const metaLine = `${claimSideLabel ? claimSideLabel + " claim  |  " : ""}Likelihood: ${pct(c.probability)}${c.damagesRange ? "  |  Damages if successful: " + fmtMoneyRange(c.damagesRange) : ""}`;
      doc.text(metaLine, marginX, y);
      y += 16;
      if (c.expectedValueRange && !c.isBenchmark) {
        doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(NAVY);
        doc.text(`Expected value: ${fmtMoneyRange(c.expectedValueRange)}`, marginX, y);
        y += 16;
      }
      if (c.note) body(c.note, { size: 9.5, color: INK, gap: 10 });
      if (c.citations && c.citations.length) {
        doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(GOLD);
        addPageIfNeeded(14);
        doc.text("Grounded in real cases:", marginX, y);
        y += 13;
        c.citations.slice(0, 3).forEach((cit) => {
          // sourceUrl/confidence added 2026-09-13 -- both already existed on
          // every citation but were never rendered anywhere, on-screen or
          // in this PDF, leaving a case name with no way to independently
          // verify it without leaving the tool (this report's whole point).
          const href = cit.sourceUrl || cit.url;
          const line = `${cit.caseName}${cit.year ? " (" + cit.year + ")" : ""}${cit.dollarAmount ? " — " + fmtMoney(cit.dollarAmount) : ""}${cit.confidence ? " [" + cit.confidence + " confidence]" : ""}`;
          body(line, { size: 8.5, color: MUTED, gap: href ? 2 : 4 });
          if (href) body(href, { size: 7.5, color: MUTED, gap: 4 });
        });
        y += 6;
      }
      rule();
    });

    if (ctx.narrativeSections && ctx.narrativeSections.length) {
      heading("Comprehensive Analysis", 14);
      ctx.narrativeSections.forEach((sec, i) => {
        if (sec.heading) subHeading(sec.heading);
        const paragraphs = (sec.body || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
        (paragraphs.length ? paragraphs : [sec.body || ""]).forEach((p, pi, arr) => {
          body(p, { size: 9.5, gap: pi === arr.length - 1 ? 18 : 8 });
        });
      });
      rule();
    }

    heading("Methodology", 13);
    body("This is a structured, rules-based expected-value model (probability of success × damages, summed across applicable claims), not a statistical prediction from a licensed litigation-analytics platform. Probability ranges are calibrated against real, cited case outcomes and, where relevant, verified state law. Expected value = probability × damages for each claim; the total is the sum across all identified claims for your side, presented as a range rather than a single figure.", { size: 9.5, color: MUTED, gap: 16 });

    heading("About CREdocket", 13);
    body("CREdocket tracks litigation, regulatory actions, and legal developments affecting commercial real estate owners, managers, developers, and REITs. Learn more at credocket.com.", { size: 9.5, color: MUTED });

    // The label again at the foot of every page, so a single page pulled
    // out of the report still carries it.
    const pageH = doc.internal.pageSize.getHeight();
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor("#B45309");
      doc.text(UNREVIEWED_LABEL, marginX, pageH - 30);
      doc.setFont("helvetica", "normal"); doc.setTextColor(MUTED);
      doc.text(`${i} of ${pages}`, pageW - marginX, pageH - 30, { align: "right" });
    }

    const fname = `Case_Value_Report_${(ctx.categoryLabel || "report").replace(/[^a-zA-Z0-9]+/g, "_")}_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fname);
  }

  return { requestFullReport, UNREVIEWED_LABEL, unreviewedLabelHtml };
})();
