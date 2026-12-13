"use strict";

// Loaded after matcher.js (see manifest.json), which defines self.KTKMatcher.
const api = typeof browser !== "undefined" ? browser : chrome;
const M = self.KTKMatcher;

// Safari ignores the application id, but the argument is still required.
const NATIVE_APP_ID = "com.keywordblocker.app";
const CACHE_KEY = "blockerConfig";
const LEGACY_CACHE_KEY = "blockedKeywords";
const SYNC_INTERVAL_MS = 2000;
const NATIVE_TIMEOUT_MS = 3000;
const BLOCKED_PAGE = "blocked.html";

let config = M.compileConfig({});
let configKey = "";         // JSON of the raw config, to detect changes
let cacheLoaded = null;     // Promise
let firstSync = null;       // Promise
let syncing = null;         // Promise
let lastSync = 0;
const problems = [];        // recent error messages, shown in the app's status section
const recentlyBlocked = new Map(); // tabId -> time, so one navigation isn't handled twice

function note(what, e) {
  console.warn(what, e);
  problems.push(what + ": " + String((e && e.message) || e));
  if (problems.length > 5) problems.shift();
}

// ---------- config (native app + local cache) ----------

// A reply that never comes must not block every later sync.
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("no reply after " + ms + " ms")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Returns true when the config actually changed.
function applyRaw(raw) {
  const key = JSON.stringify(raw || {});
  if (key === configKey) return false;
  configKey = key;
  config = M.compileConfig(raw);
  updateSafariRules();
  return true;
}

function loadCache() {
  return api.storage.local
    .get([CACHE_KEY, LEGACY_CACHE_KEY])
    .then((res) => {
      const raw = res && (res[CACHE_KEY] || (res[LEGACY_CACHE_KEY] && { keywords: res[LEGACY_CACHE_KEY] }));
      if (raw) applyRaw(raw);
    })
    .catch((e) => note("cache load failed", e));
}

function syncFromNative(force = false) {
  if (syncing) return syncing;
  const now = Date.now();
  if (!force && now - lastSync < SYNC_INTERVAL_MS) return Promise.resolve();
  lastSync = now;
  const message = { type: "getConfig", problems: problems.slice() };
  syncing = withTimeout(api.runtime.sendNativeMessage(NATIVE_APP_ID, message), NATIVE_TIMEOUT_MS)
    .then((resp) => {
      if (!resp || !(Array.isArray(resp.rules) || Array.isArray(resp.keywords))) {
        throw new Error("unexpected reply");
      }
      const changed = applyRaw(resp);
      return api.storage.local.set({ [CACHE_KEY]: resp }).then(() => {
        // The list changed (e.g. a word was just added): re-check every open tab,
        // including the one whose navigation triggered this sync. Not awaited on purpose.
        if (changed) scanAllTabs();
      });
    })
    .catch((e) => note("native sync failed", e))
    .finally(() => { syncing = null; });
  return syncing;
}

async function ensureReady() {
  if (!cacheLoaded) cacheLoaded = loadCache();
  await cacheLoaded;
  if (!firstSync) firstSync = syncFromNative(true);
  // With a saved list, check right away; a changed list triggers a re-check of all tabs.
  if (!configKey) await firstSync;
}

// ---------- Safari blocking rules (fast path) ----------

let rulesQueue = Promise.resolve();

function updateSafariRules() {
  const dnr = api.declarativeNetRequest;
  if (!dnr || typeof dnr.updateDynamicRules !== "function") return;
  rulesQueue = rulesQueue
    .then(async () => {
      const addRules = M.dnrRulesFor(config, "/" + BLOCKED_PAGE);
      const existing = await dnr.getDynamicRules();
      await dnr.updateDynamicRules({ removeRuleIds: existing.map((r) => r.id), addRules });
    })
    .catch((e) => note("blocking rules update failed", e));
}

// ---------- blocking ----------

function blockedPageUrl(word) {
  return api.runtime.getURL(BLOCKED_PAGE) + "?w=" + encodeURIComponent(word);
}

async function block(tabId, word) {
  const last = recentlyBlocked.get(tabId);
  if (last && Date.now() - last < 1000) return;
  recentlyBlocked.set(tabId, Date.now());
  setTimeout(() => recentlyBlocked.delete(tabId), 1000);

  try {
    if (config.blockAction === "closeTab") await api.tabs.remove(tabId);
    else await api.tabs.update(tabId, { url: blockedPageUrl(word) });
  } catch (e) {
    // The page may have asked for the same tab to be closed a moment earlier.
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    note("blocking tab failed", e);
    // If Safari refuses the blocked page, closing the tab is better than leaving it open.
    if (config.blockAction !== "closeTab") await api.tabs.remove(tabId).catch(() => {});
  }
}

// `title` is only passed when it belongs to `url` (never a stale title from the previous page).
async function check(tabId, url, title) {
  if (typeof tabId !== "number" || tabId < 0 || !url) return;
  await ensureReady();
  syncFromNative(); // throttled background refresh, not awaited

  let hit = M.checkUrl(url, config);
  if (!hit && title && config.checkPageTitle) hit = M.checkTitle(title, url, config);
  if (hit) await block(tabId, hit);
}

async function scanAllTabs() {
  try {
    await ensureReady();
    const tabs = await api.tabs.query({});
    await Promise.all(tabs.map((t) => (t.url ? check(t.id, t.url, t.title) : null)));
  } catch (e) {
    note("tab scan failed", e);
  }
}

// ---------- listeners ----------
// Must be registered synchronously at top level (non-persistent background).

api.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId === 0) check(d.tabId, d.url);
});

// In-page navigation (pushState / #hash), used by Google, YouTube, Reddit and others.
// Not every Safari version has these events; content.js covers those cases too.
for (const name of ["onHistoryStateUpdated", "onReferenceFragmentUpdated"]) {
  const event = api.webNavigation[name];
  if (event && typeof event.addListener === "function") {
    event.addListener((d) => {
      if (d.frameId === 0) check(d.tabId, d.url);
    });
  }
}

api.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = changeInfo.url || (changeInfo.status === "loading" ? tab && tab.url : null);
  if (url) check(tabId, url);
  if (changeInfo.title && tab && tab.url) check(tabId, tab.url, changeInfo.title);
});

api.tabs.onActivated.addListener(({ tabId }) => {
  api.tabs
    .get(tabId)
    .then((tab) => tab && tab.url && check(tab.id, tab.url, tab.title))
    .catch(() => {});
});

api.runtime.onMessage.addListener((msg, sender) => {
  const tabId = sender && sender.tab && sender.tab.id;
  if (!msg || typeof tabId !== "number") return;

  if (msg.type === "page") {
    // From content.js: current URL and title of the top frame.
    check(tabId, msg.url, msg.title);
  } else if (msg.type === "closeTab") {
    // From the blocked page's "Close tab" button.
    return api.tabs.remove(tabId).catch(() => {});
  } else if (msg.type === "blockedPageShown") {
    // Reached through a rule or setting from before "close the tab" was selected.
    return ensureReady().then(() => {
      if (config.blockAction === "closeTab") return api.tabs.remove(tabId).catch(() => {});
    });
  }
});

api.runtime.onInstalled.addListener(() => syncFromNative(true).then(scanAllTabs));
api.runtime.onStartup.addListener(() => syncFromNative(true).then(scanAllTabs));
