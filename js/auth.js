/* =========================================================
   CREdocket — Account auth + metered paywall
   - Free to browse: all case titles, summaries, "why it matters",
     filters, Market Signals, Regulatory Tracker.
   - Requires a free account: reading a case's full write-up
     (Case Timeline + Full Article). Since 2026-10-06 a free account
     gets every full write-up with no monthly limit (Jeff: "everything
     is free now"); ENFORCE_MONTHLY_LIMIT below is off and reads are no
     longer recorded. The metering code stays for a possible later tier.
   - Without an account: 10 full write-ups a month, counted in the
     browser (anonRead below), then a free account is required.
   ========================================================= */

(function () {
  "use strict";
  const sb = window.RELAW_SUPABASE;
  if (!sb) return;

  const PENDING_CASE_KEY = "credocket_pending_case";
  const PENDING_CASE_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes — magic links can be clicked from a different tab/device
  let currentSession = null;
  // Read before Supabase strips the token from the URL: true when this page
  // load is the return from a sign-in link (js/alert-setup.js then opens the
  // alert setup right away instead of a small card).
  const cameFromSignInLink = /access_token=|[?&]code=|type=(magiclink|signup|recovery)/.test(window.location.href);

  /* ---------- Session bootstrap ---------- */
  sb.auth.getSession().then(({ data }) => {
    currentSession = data.session || null;
    renderNavWidget();
    resumePendingCaseIfAny();
    resumePendingWatchlistIfAny();
    resumePendingFollowIfAny();
    resumePendingFlagIfAny();
    wireFlagForms();
    wireFlagChips();
    offerAlertSetup(false);
  });

  sb.auth.onAuthStateChange((event, session) => {
    currentSession = session;
    renderNavWidget();
    resumePendingCaseIfAny();
    resumePendingWatchlistIfAny();
    resumePendingFollowIfAny();
    resumePendingFlagIfAny();
    wireFlagForms();
    wireFlagChips();
    if (event === "SIGNED_IN") offerAlertSetup(true);
  });

  /* ---------- Alert setup for new accounts (js/alert-setup.js) ----------
     Signed-in readers with no watchlist and no flagged names are offered a
     20-second setup: markets, record types, property types, names, email
     frequency. Loaded only when needed; it decides itself whether to show. */
  let alertSetupOffered = false;
  function offerAlertSetup(justSignedIn) {
    if (!currentSession || alertSetupOffered) return;
    if (/\/account(\.html)?$/.test(window.location.pathname)) return;
    alertSetupOffered = true;
    const run = () => window.RELAW_ALERT_SETUP && window.RELAW_ALERT_SETUP.offer({ justSignedIn: justSignedIn || cameFromSignInLink });
    if (window.RELAW_ALERT_SETUP) return run();
    // Let pending watchlists/follows from the sign-up land first.
    setTimeout(() => {
      const sc = document.createElement("script");
      sc.src = "/js/alert-setup.js?v=20261208";
      sc.onload = run;
      document.head.appendChild(sc);
    }, 1500);
  }

  /* ---------- One-field sign-up from the sign-in prompt or an alert box ----------
     Sends a sign-in link (no password). Remembers what the reader was doing
     -- the matter they were reading, a watchlist they asked for -- so the
     link brings them back to it. Pending state lives in this browser's
     localStorage; a link opened on another device just signs them in. */
  const PENDING_WATCHLIST_KEY = "credocket_pending_watchlist";

  async function sendMagicLink(email, opts) {
    opts = opts || {};
    email = String(email || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Enter a valid email address." };
    if (opts.caseId) setPendingCase(opts.caseId);
    if (opts.watchlist) {
      try { localStorage.setItem(PENDING_WATCHLIST_KEY, JSON.stringify({ ...opts.watchlist, savedAt: Date.now() })); } catch (e) { /* private window */ }
    }
    if (opts.flag) {
      try { localStorage.setItem(PENDING_FLAG_KEY, JSON.stringify({ name: opts.flag, savedAt: Date.now() })); } catch (e) { /* private window */ }
    }
    if (opts.follow) {
      try { localStorage.setItem(PENDING_FOLLOW_KEY, JSON.stringify({ ...opts.follow, savedAt: Date.now() })); } catch (e) { /* private window */ }
    }
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: opts.redirectTo || window.location.href } });
    if (error) return { ok: false, error: error.message || "Something went wrong. Try again." };
    if (window.RELAW_TRACK) window.RELAW_TRACK("magic_link_sent", { caseId: opts.caseId || null, detail: opts.follow ? "follow" : opts.flag ? "flag" : opts.watchlist ? "watchlist" : "prompt" });
    return { ok: true };
  }

  async function createWatchlist(w) {
    if (!currentSession || !currentSession.user) return { ok: false, error: "Not signed in." };
    const { data: existing } = await sb.from("watchlists").select("id").eq("user_id", currentSession.user.id).eq("name", w.name).limit(1);
    if (existing && existing.length) return { ok: true, existed: true };
    const { error } = await sb.from("watchlists").insert({
      user_id: currentSession.user.id, name: w.name,
      states: w.states || [], categories: w.categories || [], keyword: null,
    });
    if (error) return { ok: false, error: error.message || "Couldn't save the watchlist." };
    if (window.RELAW_TRACK) window.RELAW_TRACK("watchlist_cta", { detail: "created" });
    return { ok: true };
  }

  /* ---------- Watch a company name (company pages, 2026-12-09) ----------
     Adds the name to the reader's private portfolio_entities list; the
     morning email leads with new records naming it (send-morning-digest).
     Forms: <div data-flag-name="..."><form data-flag-form>...<p data-flag-status>. */
  const PENDING_FLAG_KEY = "credocket_pending_flag";
  async function flagName(name) {
    if (!currentSession || !currentSession.user) return { ok: false, error: "Not signed in." };
    name = String(name || "").trim().slice(0, 160);
    if (name.length < 3) return { ok: false, error: "That name is too short." };
    const { data: existing } = await sb.from("portfolio_entities").select("id").ilike("entity_name", name.replace(/[%_\\]/g, "\\$&")).limit(1);
    if (existing && existing.length) return { ok: true, existed: true };
    const { error } = await sb.from("portfolio_entities").insert({ user_id: currentSession.user.id, entity_name: name, entity_type: "counterparty" });
    if (error) return { ok: false, error: error.message || "Couldn't save the name." };
    if (window.RELAW_TRACK) window.RELAW_TRACK("watchlist_cta", { detail: "flag_name" });
    return { ok: true };
  }
  let resumingFlag = false;
  async function resumePendingFlagIfAny() {
    if (!currentSession || resumingFlag) return;
    let pending = null;
    try { pending = JSON.parse(localStorage.getItem(PENDING_FLAG_KEY) || "null"); } catch (e) { pending = null; }
    if (!pending || !pending.name) return;
    resumingFlag = true;
    try { localStorage.removeItem(PENDING_FLAG_KEY); } catch (e) { /* ignore */ }
    if (Date.now() - (pending.savedAt || 0) > 24 * 60 * 60 * 1000) { resumingFlag = false; return; }
    const res = await flagName(pending.name);
    resumingFlag = false;
    if (res.ok && window.RELAW_UTILS && window.RELAW_UTILS.showToast) {
      window.RELAW_UTILS.showToast(`You're watching ${pending.name}. New records naming it will lead your morning email.`);
    }
  }
  function wireFlagForms() {
    document.querySelectorAll("[data-flag-name]").forEach((box) => {
      const form = box.querySelector("[data-flag-form]");
      const status = box.querySelector("[data-flag-status]");
      const input = form && form.querySelector('input[type="email"]');
      if (!form) return;
      if (input) input.hidden = !!currentSession;
      if (form.dataset.wired) return;
      form.dataset.wired = "1";
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = box.getAttribute("data-flag-name");
        status.textContent = "Saving…";
        const res = currentSession ? await flagName(name) : await sendMagicLink(input ? input.value : "", { flag: name });
        status.textContent = !res.ok ? res.error
          : currentSession ? (res.existed ? `You're already watching ${name}.` : `Done. New records naming ${name} will lead your morning email.`)
          : "Check your email for a sign-in link. Opening it turns this alert on.";
      });
    });
  }

  /* "+ Name" follow buttons on write-ups and court record pages
     (2026-12-17): signed in, one click saves the name; signed out, the
     click opens one email field and the sign-in link turns the alert on. */
  function wireFlagChips() {
    document.querySelectorAll("[data-flag-chips]").forEach((box) => {
      if (box.dataset.wired) return;
      box.dataset.wired = "1";
      const form = box.querySelector("[data-flag-chip-form]");
      const status = box.querySelector("[data-flag-chip-status]");
      const input = form && form.querySelector('input[type="email"]');
      let chosen = "";
      box.querySelectorAll("[data-flag-chip]").forEach((chip) => {
        chip.addEventListener("click", async () => {
          chosen = chip.getAttribute("data-flag-chip");
          box.querySelectorAll("[data-flag-chip]").forEach((c) => c.classList.toggle("is-chosen", c === chip));
          if (currentSession) {
            status.textContent = "Saving…";
            const res = await flagName(chosen);
            status.textContent = !res.ok ? res.error : res.existed ? `You're already watching ${chosen}.` : `Done. New filings naming ${chosen} will lead your morning email.`;
            if (res.ok) chip.classList.add("is-following");
          } else if (form) {
            form.hidden = false;
            status.textContent = `Enter your email to watch ${chosen}. Free; no password.`;
            if (input) input.focus();
          }
        });
      });
      if (form) form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!chosen) return;
        status.textContent = "Sending…";
        const res = await sendMagicLink(input ? input.value : "", { flag: chosen });
        status.textContent = res.ok ? `Check your email for a sign-in link. Opening it starts your alert for ${chosen}.` : res.error;
      });
    });
  }

  /* ---------- Follow one case ("Email me when the court rules") ----------
     A follow is one CourtListener docket (a matter's, or a Chapter 11
     petition's). The daily docket job emails followers each new ruling or
     closing (supabase/functions/docket-follows). */
  const PENDING_FOLLOW_KEY = "credocket_pending_follow";
  async function followDocket(f) {
    if (!currentSession || !currentSession.user) return { ok: false, error: "Not signed in." };
    const { error } = await sb.from("docket_follows").insert({
      user_id: currentSession.user.id, docket_id: f.docketId, label: String(f.label || "").slice(0, 200), page_path: f.path,
    });
    if (error && error.code === "23505") return { ok: true, existed: true };
    if (error) return { ok: false, error: error.message || "Couldn't follow this case." };
    if (window.RELAW_TRACK) window.RELAW_TRACK("docket_follow", { detail: "created" });
    return { ok: true };
  }
  async function isFollowing(docketId) {
    if (!currentSession || !currentSession.user) return false;
    const { data } = await sb.from("docket_follows").select("id").eq("docket_id", docketId).limit(1);
    return !!(data && data.length);
  }
  async function unfollowDocket(docketId) {
    if (!currentSession || !currentSession.user) return { ok: false, error: "Not signed in." };
    const { error } = await sb.from("docket_follows").delete().eq("docket_id", docketId).eq("user_id", currentSession.user.id);
    return error ? { ok: false, error: error.message } : { ok: true };
  }
  let resumingFollow = false;
  async function resumePendingFollowIfAny() {
    if (!currentSession || resumingFollow) return;
    let pending = null;
    try { pending = JSON.parse(localStorage.getItem(PENDING_FOLLOW_KEY) || "null"); } catch (e) { pending = null; }
    if (!pending || !pending.docketId) return;
    resumingFollow = true;
    try { localStorage.removeItem(PENDING_FOLLOW_KEY); } catch (e) { /* ignore */ }
    if (Date.now() - (pending.savedAt || 0) > 24 * 60 * 60 * 1000) { resumingFollow = false; return; }
    const res = await followDocket(pending);
    resumingFollow = false;
    if (res.ok && window.RELAW_UTILS && window.RELAW_UTILS.showToast) {
      window.RELAW_UTILS.showToast(`You're following ${pending.label}. We'll email you when the court rules.`);
    }
    document.dispatchEvent(new CustomEvent("relaw:follows-changed"));
  }

  let resumingWatchlist = false;
  async function resumePendingWatchlistIfAny() {
    if (!currentSession || resumingWatchlist) return;
    let pending = null;
    try { pending = JSON.parse(localStorage.getItem(PENDING_WATCHLIST_KEY) || "null"); } catch (e) { pending = null; }
    if (!pending || !pending.name) return;
    resumingWatchlist = true;
    try { localStorage.removeItem(PENDING_WATCHLIST_KEY); } catch (e) { /* ignore */ }
    if (Date.now() - (pending.savedAt || 0) > 24 * 60 * 60 * 1000) { resumingWatchlist = false; return; }
    const res = await createWatchlist(pending);
    resumingWatchlist = false;
    if (res.ok && window.RELAW_UTILS && window.RELAW_UTILS.showToast) {
      window.RELAW_UTILS.showToast(`Watchlist "${pending.name}" is set. You'll get an email when a new matter like this is filed.`);
    }
  }

  function setPendingCase(caseId) {
    // localStorage (not sessionStorage) because the magic-link email is
    // almost always opened in a new tab, sometimes even a new window —
    // sessionStorage wouldn't survive that jump.
    localStorage.setItem(PENDING_CASE_KEY, JSON.stringify({ caseId, savedAt: Date.now() }));
  }

  function resumePendingCaseIfAny() {
    if (!currentSession) return;
    const raw = localStorage.getItem(PENDING_CASE_KEY);
    if (!raw) return;
    localStorage.removeItem(PENDING_CASE_KEY);
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return; }
    if (!parsed || !parsed.caseId) return;
    if (Date.now() - parsed.savedAt > PENDING_CASE_MAX_AGE_MS) return;
    if (window.RELAW_UTILS && window.RELAW_UTILS.openCaseDetail) {
      window.RELAW_UTILS.openCaseDetail(parsed.caseId);
    }
  }

  /* ---------- Nav auth widget ---------- */
  // Registered once at module load, not inside renderNavWidget() -- that
  // function re-runs on every auth-state change (sign in, sign out, token
  // refresh), and re-attaching a document-level listener each time would
  // stack up duplicates for the life of the page. Queries the dropdown/
  // button fresh on every click instead of closing over stale references
  // from whichever render happened to be active when it was attached.
  document.addEventListener("click", (e) => {
    const slot = document.getElementById("auth-nav-slot");
    const dropdown = document.getElementById("auth-nav-dropdown");
    if (!slot || !dropdown || !dropdown.classList.contains("open")) return;
    if (slot.contains(e.target)) return;
    dropdown.classList.remove("open");
    const btn = document.getElementById("auth-account-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  });

  function renderNavWidget() {
    const slot = document.getElementById("auth-nav-slot");
    if (!slot) return;
    if (currentSession && currentSession.user) {
      const email = currentSession.user.email || "";
      const initial = email.charAt(0) || "?";
      // A compact avatar button + click-to-reveal dropdown, not the full
      // raw email shown inline at all times -- that used to cost ~150-
      // 200px of nav width on every page, which could genuinely overflow
      // the viewport on a page with its own nav CTA (litigation.html's
      // "Talk to us") in the narrow-desktop range just above the mobile
      // breakpoint. See the CSS comment on .auth-nav-account for the
      // measured overflow this replaced.
      slot.innerHTML = `
        <div class="auth-nav-account">
          <button type="button" class="auth-nav-avatar-btn" id="auth-account-btn" aria-haspopup="true" aria-expanded="false" title="${email}">${initial}</button>
          <div class="auth-nav-dropdown" id="auth-nav-dropdown" role="menu">
            <div class="auth-nav-dropdown-email">${email}</div>
            <a class="auth-nav-link" role="menuitem" href="account.html">My account</a>
            <a class="auth-nav-link" role="menuitem" href="account.html#portfolio">My portfolio &amp; alerts</a>
            <button type="button" class="auth-nav-signout" id="auth-signout-btn">Sign out</button>
          </div>
        </div>`;
      const accountBtn = document.getElementById("auth-account-btn");
      const dropdown = document.getElementById("auth-nav-dropdown");
      accountBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const willOpen = !dropdown.classList.contains("open");
        dropdown.classList.toggle("open", willOpen);
        accountBtn.setAttribute("aria-expanded", String(willOpen));
      });
      document.getElementById("auth-signout-btn").addEventListener("click", () => {
        sb.auth.signOut();
      });
    } else {
      slot.innerHTML = `<button type="button" class="auth-nav-signin" id="auth-signin-btn">Sign in</button>`;
      document.getElementById("auth-signin-btn").addEventListener("click", () => openSignInModal());
    }
  }

  /* ---------- Sign-in modal (password, with email-link as a fallback) ----
     Sessions persist across visits by default (see js/supabase-client.js)
     -- signing in once keeps a visitor signed in on return visits until
     they explicitly sign out, regardless of which method they use here. */
  let modalEl = null;
  let passwordMode = "signin"; // "signin" | "signup"

  function setPasswordMode(mode) {
    passwordMode = mode;
    const submitBtn = modalEl.querySelector("#auth-password-submit");
    const modeLabel = modalEl.querySelector("#auth-password-mode-label");
    const modeToggle = modalEl.querySelector("#auth-password-mode-toggle");
    const passwordInput = modalEl.querySelector("#auth-password-password");
    const forgotRow = modalEl.querySelector("#auth-forgot-row");
    if (mode === "signup") {
      submitBtn.textContent = "Create account";
      modeLabel.textContent = "Already have a password?";
      modeToggle.textContent = "Sign in instead";
      passwordInput.setAttribute("autocomplete", "new-password");
      passwordInput.setAttribute("minlength", "8");
      forgotRow.style.display = "none";
    } else {
      submitBtn.textContent = "Sign in";
      modeLabel.textContent = "Don't have a password yet?";
      modeToggle.textContent = "Create one";
      passwordInput.setAttribute("autocomplete", "current-password");
      passwordInput.removeAttribute("minlength");
      forgotRow.style.display = "";
    }
    modalEl.querySelector("#auth-password-status").textContent = "";
  }

  function setActiveTab(tab) {
    modalEl.querySelectorAll(".auth-modal-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tab);
    });
    modalEl.querySelectorAll(".auth-modal-panel").forEach((panel) => {
      panel.style.display = panel.getAttribute("data-panel") === tab ? "" : "none";
    });
  }

  function buildModal() {
    if (modalEl) return modalEl;
    modalEl = document.createElement("div");
    modalEl.className = "auth-modal-overlay";
    modalEl.innerHTML = `
      <div class="auth-modal" role="dialog" aria-label="Sign in">
        <button type="button" class="auth-modal-close" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" width="16" height="16"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
        <div class="eyebrow" style="margin-bottom:10px;">Free account</div>
        <h3 style="margin-bottom:8px;">Sign in to keep reading</h3>
        <div class="auth-modal-tabs">
          <button type="button" class="auth-modal-tab active" data-tab="password">Email &amp; password</button>
          <button type="button" class="auth-modal-tab" data-tab="link">Email link</button>
        </div>

        <div class="auth-modal-panel" data-panel="password">
          <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin: 14px 0 18px;">You'll stay signed in on this device — no need to log in again next time you visit.</p>
          <form id="auth-password-form">
            <input type="email" id="auth-password-email" class="auth-modal-input" placeholder="you@yourfirm.com" required autocomplete="email" />
            <input type="password" id="auth-password-password" class="auth-modal-input" placeholder="Password" required autocomplete="current-password" style="margin-top:10px;" />
            <button type="submit" class="btn btn-primary btn-sm" id="auth-password-submit" style="width:100%; justify-content:center; margin-top:12px;">Sign in</button>
          </form>
          <p class="auth-modal-switch"><span id="auth-password-mode-label">Don't have a password yet?</span> <button type="button" id="auth-password-mode-toggle" class="auth-modal-link">Create one</button></p>
          <p class="auth-modal-switch" id="auth-forgot-row"><button type="button" id="auth-forgot-btn" class="auth-modal-link">Forgot password?</button></p>
          <div id="auth-password-status" class="auth-modal-status"></div>
        </div>

        <div class="auth-modal-panel" data-panel="link" style="display:none;">
          <p class="text-secondary" style="font-size:13.5px; line-height:1.6; margin: 14px 0 18px;">No password needed — we'll email you a one-time sign-in link instead.</p>
          <form id="auth-modal-form">
            <input type="email" id="auth-modal-email" class="auth-modal-input" placeholder="you@yourfirm.com" required autocomplete="email" />
            <button type="submit" class="btn btn-primary btn-sm" style="width:100%; justify-content:center; margin-top:12px;">Send sign-in link</button>
          </form>
          <div id="auth-modal-status" class="auth-modal-status"></div>
        </div>
      </div>`;
    document.body.appendChild(modalEl);
    modalEl.addEventListener("click", (e) => { if (e.target === modalEl) closeSignInModal(); });
    modalEl.querySelector(".auth-modal-close").addEventListener("click", closeSignInModal);

    modalEl.querySelectorAll(".auth-modal-tab").forEach((btn) => {
      btn.addEventListener("click", () => setActiveTab(btn.getAttribute("data-tab")));
    });

    modalEl.querySelector("#auth-password-mode-toggle").addEventListener("click", () => {
      setPasswordMode(passwordMode === "signin" ? "signup" : "signin");
    });

    modalEl.querySelector("#auth-password-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = modalEl.querySelector("#auth-password-email").value.trim();
      const password = modalEl.querySelector("#auth-password-password").value;
      const statusEl = modalEl.querySelector("#auth-password-status");
      if (!email || !password) return;
      if (passwordMode === "signup" && password.length < 8) {
        statusEl.textContent = "Password must be at least 8 characters.";
        statusEl.className = "auth-modal-status is-error";
        return;
      }
      statusEl.textContent = passwordMode === "signup" ? "Creating your account…" : "Signing in…";
      statusEl.className = "auth-modal-status";

      if (passwordMode === "signup") {
        const { data, error } = await sb.auth.signUp({
          email, password,
          options: { emailRedirectTo: window.location.href }
        });
        if (error) {
          statusEl.textContent = error.message || "Something went wrong — try again.";
          statusEl.className = "auth-modal-status is-error";
        } else if (data.session) {
          if (window.RELAW_TRACK) window.RELAW_TRACK("signup", { detail: "signed-in" });
          statusEl.textContent = "Account created — you're signed in.";
          statusEl.className = "auth-modal-status is-success";
          setTimeout(closeSignInModal, 700);
        } else {
          if (window.RELAW_TRACK) window.RELAW_TRACK("signup", { detail: "confirm-email" });
          statusEl.textContent = `Check ${email} to confirm your account, then come back and sign in.`;
          statusEl.className = "auth-modal-status is-success";
        }
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
          statusEl.textContent = error.message || "Incorrect email or password.";
          statusEl.className = "auth-modal-status is-error";
        } else {
          if (window.RELAW_TRACK) window.RELAW_TRACK("signin", { detail: "password" });
          statusEl.textContent = "Signed in.";
          statusEl.className = "auth-modal-status is-success";
          setTimeout(closeSignInModal, 500);
        }
      }
    });

    modalEl.querySelector("#auth-forgot-btn").addEventListener("click", async () => {
      const email = modalEl.querySelector("#auth-password-email").value.trim();
      const statusEl = modalEl.querySelector("#auth-password-status");
      if (!email) {
        statusEl.textContent = "Enter your email above first, then click Forgot password?";
        statusEl.className = "auth-modal-status is-error";
        return;
      }
      statusEl.textContent = "Sending a reset link…";
      statusEl.className = "auth-modal-status";
      const { error } = await sb.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin + "/reset-password.html"
      });
      if (error) {
        statusEl.textContent = error.message || "Something went wrong — try again.";
        statusEl.className = "auth-modal-status is-error";
      } else {
        statusEl.textContent = `Check ${email} for a password reset link.`;
        statusEl.className = "auth-modal-status is-success";
      }
    });

    modalEl.querySelector("#auth-modal-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const emailInput = modalEl.querySelector("#auth-modal-email");
      const statusEl = modalEl.querySelector(".auth-modal-panel[data-panel='link'] .auth-modal-status");
      const email = emailInput.value.trim();
      if (!email) return;
      statusEl.textContent = "Sending…";
      statusEl.className = "auth-modal-status";
      const { error } = await sb.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.href }
      });
      if (error) {
        statusEl.textContent = error.message || "Something went wrong — try again.";
        statusEl.className = "auth-modal-status is-error";
      } else {
        if (window.RELAW_TRACK) window.RELAW_TRACK("magic_link_sent");
        statusEl.textContent = `Check ${email} for a sign-in link. You can close this and come back after you click it.`;
        statusEl.className = "auth-modal-status is-success";
      }
    });

    return modalEl;
  }

  function openSignInModal(pendingCaseId) {
    if (pendingCaseId) setPendingCase(pendingCaseId);
    if (window.RELAW_TRACK) window.RELAW_TRACK("signin_open", { caseId: pendingCaseId || null });
    const m = buildModal();
    setActiveTab("password");
    setPasswordMode("signin");
    m.querySelector("#auth-password-password").value = "";
    m.querySelector("#auth-password-status").textContent = "";
    m.querySelectorAll(".auth-modal-panel[data-panel='link'] .auth-modal-status").forEach((el) => (el.textContent = ""));
    m.classList.add("open");
    document.body.style.overflow = "hidden";
    setTimeout(() => m.querySelector("#auth-password-email").focus(), 50);
  }
  function closeSignInModal() {
    if (!modalEl) return;
    modalEl.classList.remove("open");
    document.body.style.overflow = "";
  }

  /* ---------- Paywall gate ---------- */
  // Re-enabled (2026-09-13) per the 10-agent premium-readiness review --
  // every reviewer converged on "there's no free-tier boundary at all
  // today" as the top monetization gap, and this system was fully built
  // and just switched off.
  //
  // Set to the subscription-pricing memo's exact recommended value (3),
  // not the softer-landing 5 used in the brief window between re-
  // enabling this and shipping subscriptions: "there's no reason to keep
  // giving away unlimited full write-ups for free once a paid
  // alternative exists to upgrade to" (case_valuation_project/
  // subscription-pricing-recommendation.md, Section 4) -- now that
  // Practitioner/Firm exist as a real upgrade path, that reasoning holds.
  const MONTHLY_LIMIT = 3;
  // Off since 2026-10-06: a free account reads everything.
  const ENFORCE_MONTHLY_LIMIT = false;

  function startOfMonthIso() {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
  }
  function nextResetLabel() {
    const d = new Date();
    const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    return next.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  }

  // Returns a promise resolving to one of:
  //   { status: "not-logged-in" }
  //   { status: "ok" }                                  (already read, or a fresh read just recorded)
  //   { status: "limit-reached", resetLabel, limit }
  //   { status: "error", message }
  /* ---------- Free reads without an account ----------
     Jeff, 2026-10-06: up to 10 full write-ups a month without signing up;
     after that a free account (unlimited) is required. Counted per browser
     in localStorage only -- never sent to the server. A re-read of a matter
     already counted is free. If storage is unavailable (private mode),
     reading is allowed rather than blocked. */
  const ANON_MONTHLY_READS = 10;
  const ANON_READS_KEY = "credocket_free_reads";
  function anonRead(caseId) {
    const month = new Date().toISOString().slice(0, 7);
    let state;
    try { state = JSON.parse(localStorage.getItem(ANON_READS_KEY) || "null"); } catch (e) { return { allowed: true, used: 0 }; }
    if (!state || state.month !== month || !Array.isArray(state.ids)) state = { month, ids: [] };
    if (state.ids.includes(caseId)) return { allowed: true, used: state.ids.length };
    if (state.ids.length >= ANON_MONTHLY_READS) return { allowed: false, used: state.ids.length };
    state.ids.push(caseId);
    try { localStorage.setItem(ANON_READS_KEY, JSON.stringify(state)); } catch (e) { /* allow anyway */ }
    return { allowed: true, used: state.ids.length };
  }

  async function checkGate(caseId) {
    if (!currentSession || !currentSession.user) {
      const r = anonRead(caseId);
      return r.allowed
        ? { status: "ok", anonymous: true, used: r.used, limit: ANON_MONTHLY_READS }
        : { status: "not-logged-in", reason: "free-reads-used", used: r.used, limit: ANON_MONTHLY_READS };
    }
    // No limit to enforce, so nothing to count or record.
    if (!ENFORCE_MONTHLY_LIMIT) return { status: "ok" };
    const userId = currentSession.user.id;
    try {
      const { data: existing, error: existingErr } = await sb
        .from("case_views")
        .select("id")
        .eq("user_id", userId)
        .eq("case_id", caseId)
        .maybeSingle();
      if (existingErr) throw existingErr;
      if (existing) return { status: "ok" };

      // Practitioner/Firm subscribers get unlimited full write-up reads
      // (case_valuation_project/subscription-pricing-recommendation.md,
      // Section 4) -- any status='active' row qualifies regardless of
      // plan_type, so a future tier added there is covered automatically
      // with no change needed here. RLS already scopes this select to
      // the caller's own row (see schema_subscriptions.sql).
      const { data: activeSub, error: subErr } = await sb
        .from("case_valuation_subscriptions")
        .select("id")
        .eq("user_id", userId)
        .eq("status", "active")
        .gt("current_period_end", new Date().toISOString())
        .maybeSingle();
      if (!subErr && activeSub) {
        const { error: insertErr } = await sb
          .from("case_views")
          .insert({ user_id: userId, case_id: caseId });
        if (insertErr) throw insertErr;
        return { status: "ok" };
      }

      const { count, error: countErr } = await sb
        .from("case_views")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .gte("viewed_at", startOfMonthIso());
      if (countErr) throw countErr;

      if (ENFORCE_MONTHLY_LIMIT && (count || 0) >= MONTHLY_LIMIT) {
        return { status: "limit-reached", resetLabel: nextResetLabel(), limit: MONTHLY_LIMIT };
      }

      const { error: insertErr } = await sb
        .from("case_views")
        .insert({ user_id: userId, case_id: caseId });
      if (insertErr) throw insertErr;

      return { status: "ok" };
    } catch (err) {
      return { status: "error", message: (err && err.message) || "Couldn't check access — try again." };
    }
  }

  window.RELAW_AUTH = {
    getSession: () => currentSession,
    sendMagicLink,
    createWatchlist,
    flagName,
    followDocket,
    isFollowing,
    unfollowDocket,
    openSignInModal,
    checkGate,
    MONTHLY_LIMIT,
    ENFORCE_MONTHLY_LIMIT
  };
})();
