"use strict";

// Runs the real background.js against a fake Safari API.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "../Extension/Resources/background.js"), "utf8");

async function closedTabs(keywords, urls) {
  const closed = [];
  const listeners = [];
  const ignore = { addListener() {} };
  const browser = {
    runtime: { sendNativeMessage: async () => ({ keywords }), onInstalled: ignore, onStartup: ignore },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { remove: async (id) => { closed.push(id); }, onUpdated: ignore },
    webNavigation: { onBeforeNavigate: { addListener: (f) => listeners.push(f) } },
  };
  vm.runInNewContext(SOURCE, { browser, console, setTimeout });
  urls.forEach((url, tabId) => listeners.forEach((f) => f({ frameId: 0, tabId, url })));
  await new Promise((r) => setTimeout(r, 50));
  return closed;
}

test("searching for a blocked word closes the tab, other pages stay open", async () => {
  const urls = ["https://www.google.com/search?q=Casino", "https://example.com/", "https://example.com/c%C3%A1sino"];
  assert.deepEqual(await closedTabs(["casino"], urls), [0, 2]);
});

test("every word works in a list of 1000", async () => {
  const words = Array.from({ length: 1000 }, (_, i) => `blocked${i}x`);
  const urls = words.map((w) => "https://www.google.com/search?q=" + w);
  const closed = await closedTabs(words, [...urls, "https://example.com/"]);
  assert.deepEqual(closed, words.map((_, i) => i));
});
