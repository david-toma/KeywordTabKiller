"use strict";

// Runs the real background.js / content.js against a fake Safari API.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const DIR = path.join(__dirname, "../Extension/Resources");
const BASE = "safari-web-extension://x/";
const CONFIG = { version: 2, rules: [{ word: "casino", wholeWord: false }], allow: [], blockAction: "blockPage" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const event = () => {
  const fns = [];
  return { addListener: (f) => fns.push(f), fire: (...a) => fns.map((f) => f(...a)) };
};

function load(files, globals) {
  const ctx = { console: { warn() {} }, setTimeout, clearTimeout, URL, ...globals };
  ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(DIR, f), "utf8"), ctx, { filename: f });
}

function background({ native, cached, updateFails = false }) {
  const log = [];
  const sent = [];
  const store = cached ? { blockerConfig: cached } : {};
  const browser = {
    runtime: {
      sendNativeMessage: (_id, msg) => { sent.push(msg); return native(); },
      getURL: (p) => BASE + p,
      onMessage: event(), onInstalled: event(), onStartup: event(),
    },
    storage: { local: { get: async () => ({ ...store }), set: async (o) => { Object.assign(store, o); } } },
    tabs: {
      remove: async (id) => { log.push(["remove", id]); },
      update: async (id, o) => {
        if (updateFails) throw new Error("refused");
        log.push(["update", id, o.url]);
      },
      query: async () => [], get: async (id) => ({ id, url: "" }), onUpdated: event(), onActivated: event(),
    },
    webNavigation: { onBeforeNavigate: event() },
  };
  load(["matcher.js", "background.js"], { browser });
  const visit = (url) => browser.webNavigation.onBeforeNavigate.fire({ frameId: 0, tabId: 1, url });
  return { log, sent, store, visit };
}

test("background blocks from the saved list when the app never replies", async () => {
  const b = background({ native: () => new Promise(() => {}), cached: CONFIG });
  b.visit("https://example.com/casino");
  await wait(100);
  assert.deepEqual(b.log, [["update", 1, BASE + "blocked.html?w=casino"]]);
});

test("background uses the app's list on first run and saves it", async () => {
  const b = background({ native: async () => CONFIG });
  b.visit("https://example.com/casino");
  await wait(100);
  assert.equal(b.log.length, 1);
  assert.deepEqual(b.store.blockerConfig, CONFIG);
});

test("background closes the tab when the blocked page can't be opened", async () => {
  const b = background({ native: async () => CONFIG, updateFails: true });
  b.visit("https://example.com/casino");
  await wait(100);
  assert.deepEqual(b.log, [["remove", 1]]);
});

function page({ url, saved }) {
  const replaced = [];
  const sent = [];
  const changed = event();
  const browser = {
    // background.js is not running: messages never get an answer.
    runtime: { sendMessage: (m) => { sent.push(m.type); return new Promise(() => {}); }, getURL: (p) => BASE + p },
    storage: { local: { get: async () => (saved ? { blockerConfig: saved } : {}) }, onChanged: changed },
  };
  load(["matcher.js", "content.js"], {
    browser,
    location: { href: url, replace: (u) => replaced.push(u) },
    document: {
      title: "", hidden: false, addEventListener() {},
      createElement: () => ({ style: {} }), documentElement: { appendChild() {} },
    },
    addEventListener() {},
    setInterval() {},
  });
  return { replaced, changed, sent };
}

test("page blocks itself from the saved list without the background script", async () => {
  const p = page({ url: "https://example.com/casino", saved: CONFIG });
  await wait(20);
  assert.deepEqual(p.replaced, [BASE + "blocked.html?w=casino"]);
});

test("page stays open when nothing matches, and is blocked once the list changes", async () => {
  const p = page({ url: "https://example.com/casino" });
  await wait(20);
  assert.deepEqual(p.replaced, []);
  p.changed.fire({ blockerConfig: { newValue: CONFIG } });
  assert.deepEqual(p.replaced, [BASE + "blocked.html?w=casino"]);
});

const { blockAction, ...DEFAULTS } = CONFIG; // no blockAction: the default applies

test("by default the background script closes the tab and never opens the blocked page", async () => {
  const b = background({ native: async () => DEFAULTS });
  b.visit("https://example.com/casino");
  await wait(100);
  assert.deepEqual(b.log, [["remove", 1]]);
});

test("by default the page asks to be closed and never opens the blocked page", async () => {
  const p = page({ url: "https://example.com/casino", saved: DEFAULTS });
  await wait(20);
  assert.deepEqual(p.replaced, []);
  assert.ok(p.sent.includes("closeTab"));
});
