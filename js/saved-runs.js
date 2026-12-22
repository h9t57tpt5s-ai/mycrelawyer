/* Account page: the reader's saved Case Value Calculator runs (table
   case_valuation_runs, written by the case-valuation-analyze Edge Function;
   see supabase/migrations/20261222_case_valuation_runs.sql). The browser can
   read only each run's date, category, state, model and version, never the
   encrypted text or result, and can delete its own rows. */
(function () {
  const sb = window.RELAW_SUPABASE;
  const list = document.getElementById("saved-runs-list");
  const count = document.getElementById("saved-runs-count");
  const status = document.getElementById("saved-runs-status");
  if (!sb || !list) return;
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const CATEGORY_LABELS = {
    "lease-disputes": "Lease dispute", "lending-foreclosure": "Lending and foreclosure", "reit-securities": "REIT and securities",
    "construction-defect": "Construction defect", "environmental": "Environmental", "eminent-domain": "Eminent domain",
    "zoning-land-use": "Zoning and land use", "premises-liability": "Premises liability",
  };
  const say = (msg) => { if (status) status.textContent = msg || ""; };

  async function render(session) {
    say("");
    if (!session) { list.innerHTML = ""; count.textContent = "0"; return; }
    const { data, error } = await sb.from("case_valuation_runs")
      .select("id, created_at, category, state, model, analysis_version, review_status")
      .order("created_at", { ascending: false });
    if (error) { list.innerHTML = `<p class="text-muted" style="font-size:13px;">Couldn't load your saved runs.</p>`; return; }
    count.textContent = String(data.length);
    if (!data.length) { list.innerHTML = `<p class="text-muted" style="font-size:13px;">You have no saved runs.</p>`; return; }
    list.innerHTML = data.map((r) => {
      const when = new Date(r.created_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
      const what = [CATEGORY_LABELS[r.category] || "Estimate", r.state].filter(Boolean).join(", ");
      return `
      <div class="card" style="padding:14px 18px; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
        <div style="min-width:0;">
          <div style="font-weight:600;">${esc(what)}</div>
          <div class="text-muted" style="font-size:12px;">${esc(when)} · calculator ${esc(r.analysis_version)} · ${esc(r.model)} · ${r.review_status === "unreviewed" ? "not reviewed by a licensed professional" : esc(r.review_status)}</div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-delete-run="${esc(r.id)}">Delete</button>
      </div>`;
    }).join("") + (data.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm" data-delete-all-runs style="margin-top:6px;">Delete all ${data.length} saved runs</button>` : "");
  }

  async function refresh() {
    const { data } = await sb.auth.getSession();
    render(data.session);
  }

  list.addEventListener("click", async (e) => {
    const one = e.target.closest("[data-delete-run]");
    const all = e.target.closest("[data-delete-all-runs]");
    if (!one && !all) return;
    const b = one || all;
    // Deleting cannot be undone, so the button asks once before it acts.
    if (b.dataset.armed !== "1") {
      b.dataset.armed = "1";
      b.dataset.label = b.textContent;
      b.textContent = all ? "Delete all for good?" : "Delete for good?";
      setTimeout(() => { if (b.isConnected && b.dataset.armed === "1") { b.dataset.armed = ""; b.textContent = b.dataset.label; } }, 6000);
      return;
    }
    b.disabled = true;
    let q = sb.from("case_valuation_runs").delete();
    // "All" needs no user filter: row-level security already limits a
    // delete to the signed-in reader's own rows.
    q = one ? q.eq("id", one.dataset.deleteRun) : q.not("id", "is", null);
    const { error } = await q;
    if (error) { b.disabled = false; b.dataset.armed = ""; b.textContent = "Try again"; say("Couldn't delete. Try again."); return; }
    await refresh();
    say(all ? "All saved runs deleted." : "Run deleted.");
  });
  sb.auth.getSession().then(({ data }) => render(data.session));
  sb.auth.onAuthStateChange((_e, session) => render(session));
})();
