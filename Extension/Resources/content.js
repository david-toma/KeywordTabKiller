"use strict";

// Reports the top frame's URL and title to background.js whenever either changes.
// This catches in-page navigation (pushState) on Safari versions without
// webNavigation.onHistoryStateUpdated, and titles for the "check page titles" option.
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  let lastUrl = "";
  let lastTitle = "";

  function report() {
    const url = location.href;
    const title = document.title || "";
    if (url === lastUrl && title === lastTitle) return;
    lastUrl = url;
    lastTitle = title;
    try {
      const p = api.runtime.sendMessage({ type: "page", url, title });
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (_) {
      // Extension reloaded or unavailable; nothing to do.
    }
  }

  report();
  addEventListener("popstate", report);
  addEventListener("hashchange", report);
  document.addEventListener("DOMContentLoaded", report);
  document.addEventListener("visibilitychange", report);
  addEventListener("load", report);
  setInterval(() => {
    if (!document.hidden) report();
  }, 1000);
})();
