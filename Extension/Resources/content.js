"use strict";

// Loaded after matcher.js. Checks the page against the saved list on its own, so blocking
// still works when Safari has stopped background.js, and reports URL/title changes to it.
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const M = self.KTKMatcher;
  const CACHE_KEY = "blockerConfig"; // written by background.js
  let config = null;
  let lastUrl = "";
  let lastTitle = "";
  let blocking = false;

  function send(msg) {
    try {
      const p = api.runtime.sendMessage(msg);
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (_) {
      // Extension reloaded or unavailable; nothing to do.
    }
  }

  function showOverlay(word) {
    // Last resort when Safari doesn't close the tab or open the blocked page.
    const box = document.createElement("div");
    box.textContent = "Page blocked: “" + word + "”";
    box.style.cssText =
      "all:initial;position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;" +
      "justify-content:center;background:#fff;color:#1c1c1e;font:600 22px -apple-system,sans-serif";
    document.documentElement.appendChild(box);
  }

  function checkPage() {
    if (!config || blocking) return;
    const url = location.href;
    const word =
      M.checkUrl(url, config) || (config.checkPageTitle ? M.checkTitle(document.title, url, config) : null);
    if (!word) return;
    blocking = true;
    if (config.blockAction === "closeTab") {
      send({ type: "closeTab" }); // only background.js can close tabs
    } else {
      try {
        location.replace(api.runtime.getURL("blocked.html") + "?w=" + encodeURIComponent(word));
      } catch (_) {
        // The overlay below still covers the page.
      }
    }
    setTimeout(() => showOverlay(word), 800); // only runs if the page is still here
  }

  function report() {
    const url = location.href;
    const title = document.title || "";
    if (url === lastUrl && title === lastTitle) return;
    lastUrl = url;
    lastTitle = title;
    checkPage();
    if (!blocking) send({ type: "page", url, title });
  }

  function useConfig(raw) {
    if (!raw) return;
    config = M.compileConfig(raw);
    checkPage();
  }

  api.storage.local.get([CACHE_KEY]).then((res) => useConfig(res && res[CACHE_KEY])).catch(() => {});
  api.storage.onChanged.addListener((changes) => {
    if (changes[CACHE_KEY]) useConfig(changes[CACHE_KEY].newValue);
  });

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
