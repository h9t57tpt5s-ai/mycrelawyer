/* "New since your last visit" (2026-12-17). js/track.js keeps, in this
   browser only, the date of the reader's last visit before today
   (credocket_prev_visit). Returning readers see how many matters were added
   since then, with a link to just those (updates.html?since=). Nothing is
   sent anywhere. */
(function () {
  "use strict";
  if (typeof RELAW_DATA === "undefined") return;
  let prev = null;
  try { prev = localStorage.getItem("credocket_prev_visit"); } catch (e) { return; }
  if (!prev || !/^\d{4}-\d{2}-\d{2}$/.test(prev)) return;
  try { if (sessionStorage.getItem("credocket_since_closed") === prev) return; } catch (e) { /* ignore */ }
  const fresh = RELAW_DATA.cases.filter((c) => (c.addedDate || c.date || "") > prev);
  const day = new Date(prev + "T00:00:00");
  const label = day.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  const isNew = new Set(fresh.map((c) => c.id));

  const bar = document.createElement("div");
  bar.className = "since-bar";
  bar.setAttribute("role", "status");
  bar.innerHTML = fresh.length
    ? `<div class="since-bar-inner"><span><strong>Welcome back.</strong> ${fresh.length} matter${fresh.length === 1 ? "" : "s"} added since your last visit on ${label}.</span>
       <a class="since-bar-link" href="/updates.html?since=${prev}">See what's new &rarr;</a>
       <button type="button" class="since-bar-close" aria-label="Dismiss">&times;</button></div>`
    : `<div class="since-bar-inner"><span><strong>Welcome back.</strong> No new matters since your last visit on ${label}. The court record updates daily on the <a href="/distress-radar.html">Distress Radar</a>.</span>
       <button type="button" class="since-bar-close" aria-label="Dismiss">&times;</button></div>`;
  // Inside the page header's own container, so it sits below the fixed nav.
  const host = document.querySelector("main .container") || document.querySelector("main") || document.body;
  host.insertBefore(bar, host.firstChild);
  bar.querySelector(".since-bar-close").addEventListener("click", () => {
    bar.remove();
    try { sessionStorage.setItem("credocket_since_closed", prev); } catch (e) { /* ignore */ }
  });

  // Mark the new ones wherever matter cards or rows appear on this page.
  function mark(root) {
    (root || document).querySelectorAll("[data-case-id]").forEach((el) => {
      if (!isNew.has(el.getAttribute("data-case-id")) || el.querySelector(".since-new")) return;
      const tag = document.createElement("span");
      tag.className = "since-new";
      tag.textContent = "New since your last visit";
      (el.querySelector(".case-card-top, .hero-feed-row > *") || el).appendChild(tag);
    });
  }
  if (isNew.size) {
    mark();
    new MutationObserver(() => mark()).observe(document.body, { childList: true, subtree: true });
  }
})();
