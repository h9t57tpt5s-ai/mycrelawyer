/* Search box at the top of write-ups and court record pages (2026-12-17).
   Those pages don't load the matter data, so the site search (js/search.js
   with js/data-lite.js) loads the first time the reader uses the box, then
   opens with what they typed. If anything fails, the form goes to the
   tracker's own search. */
(function () {
  "use strict";
  const form = document.querySelector("[data-top-search]");
  if (!form) return;
  const input = form.querySelector("input");
  let loading = null;
  const load = (src) => new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
  function ensure() {
    if (window.RELAW_SEARCH) return Promise.resolve();
    if (!loading) loading = (typeof RELAW_DATA === "undefined" ? load("/js/data-lite.js") : Promise.resolve()).then(() => load("/js/search.js?v=20261218"));
    return loading;
  }
  let opened = false;
  function go() {
    if (opened) return;
    opened = true;
    const q = input.value;
    ensure().then(() => {
      if (!window.RELAW_SEARCH) return form.submit();
      window.RELAW_SEARCH.open(q);
      input.value = "";
      input.blur();
      opened = false;
    }).catch(() => form.submit());
  }
  input.addEventListener("focus", () => { ensure().catch(() => {}); }, { once: true });
  input.addEventListener("input", () => { if (input.value.trim().length >= 2) go(); });
  form.addEventListener("submit", (e) => { e.preventDefault(); go(); });
})();
