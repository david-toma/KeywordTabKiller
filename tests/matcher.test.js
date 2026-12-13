"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../Extension/Resources/matcher.js");

const cfg = (raw) => M.compileConfig(raw);
const contains = (...words) => words.map((word) => ({ word, wholeWord: false }));
const whole = (...words) => words.map((word) => ({ word, wholeWord: true }));

test("normalize: case, accents, whitespace, compatibility forms", () => {
  assert.equal(M.normalize("  CÁSINO  "), "casino");
  assert.equal(M.normalize("Ｃａｓｉｎｏ"), "casino"); // full-width
  assert.equal(M.normalize("a \t\n b"), "a b");
});

test("normalizeAllow strips scheme, www and trailing slash", () => {
  assert.equal(M.normalizeAllow("https://www.Example.com/"), "example.com");
  assert.equal(M.normalizeAllow("*.example.com"), "example.com");
  assert.equal(M.normalizeAllow("Class"), "class");
});

test("safeDecode handles +, double encoding and malformed input", () => {
  assert.equal(M.safeDecode("a+b%20c"), "a b c");
  assert.equal(M.safeDecode("%2563asino"), "casino");
  assert.equal(M.safeDecode("100%zz%20off"), "100%zz off");
  assert.equal(M.safeDecode("c++", false), "c++");
});

test("contains rules match anywhere in the address, encoded or accented", () => {
  const c = cfg({ rules: contains("casino") });
  assert.equal(M.checkUrl("https://bestcasino.com/", c), "casino");
  assert.equal(M.checkUrl("https://www.google.com/search?q=CASINO+games", c), "casino");
  assert.equal(M.checkUrl("https://www.google.com/search?q=c%C3%A1sino", c), "casino");
  assert.equal(M.checkUrl("https://example.com/c%2561sino", c), "casino"); // double-encoded
  assert.equal(M.checkUrl("https://example.com/news", c), null);
});

test("multi-word rules match hyphens and underscores as spaces", () => {
  const c = cfg({ rules: contains("online casino") });
  assert.equal(M.checkUrl("https://example.com/online-casino", c), "online casino");
  assert.equal(M.checkUrl("https://example.com/online_casino", c), "online casino");
  assert.equal(M.checkUrl("https://example.com/search?q=online+casino", c), "online casino");
});

test("whole-word rules don't match inside longer words", () => {
  const c = cfg({ rules: whole("ass") });
  assert.equal(M.checkUrl("https://ass.com/", c), "ass");
  assert.equal(M.checkUrl("https://example.com/search?q=big+ass", c), "ass");
  assert.equal(M.checkUrl("https://example.com/a-ass-b", c), "ass");
  assert.equal(M.checkUrl("https://class.com/", c), null);
  assert.equal(M.checkUrl("https://example.com/passport", c), null);
  assert.equal(M.checkUrl("https://example.com/assets/app.js", c), null);
});

test("whole-word boundaries respect non-Latin letters", () => {
  const c = cfg({ rules: whole("кот") });
  assert.equal(M.checkUrl("https://example.com/кот", c), "кот");
  assert.equal(M.checkUrl("https://example.com/котлета", c), null);
});

test("allowed sites are never blocked, including subdomains", () => {
  const c = cfg({ rules: contains("casino"), allow: ["wikipedia.org"] });
  assert.equal(M.checkUrl("https://en.wikipedia.org/wiki/Casino", c), null);
  assert.equal(M.checkUrl("https://wikipedia.org/wiki/Casino", c), null);
  assert.equal(M.checkUrl("https://notwikipedia.org/casino", c), "casino");
  assert.equal(M.checkUrl("https://wikipedia.org.evil.com/casino", c), "casino");
});

test("allowed phrases are ignored while matching", () => {
  const c = cfg({ rules: contains("ass"), allow: ["class"] });
  assert.equal(M.checkUrl("https://example.com/classes", c), null);
  assert.equal(M.checkUrl("https://example.com/class-ass", c), "ass");
});

test("titles are checked only for web pages and respect exceptions", () => {
  const c = cfg({ rules: contains("casino"), allow: ["news.example"], checkPageTitle: true });
  assert.equal(M.checkTitle("Best Casino Bonuses", "https://harmless.example/p/1", c), "casino");
  assert.equal(M.checkTitle("Best Casino Bonuses", "https://news.example/a", c), null);
  assert.equal(M.checkTitle("Casino", "safari-web-extension://abc/blocked.html", c), null);
  assert.equal(M.checkTitle("C++ tutorial", "https://harmless.example/", c), null);
});

test("non-web URLs and empty lists never match", () => {
  const c = cfg({ rules: contains("casino") });
  assert.equal(M.checkUrl("safari-web-extension://x/blocked.html?w=casino", c), null);
  assert.equal(M.checkUrl("about:blank", c), null);
  assert.equal(M.checkUrl("https://casino.com/", cfg({})), null);
});

test("compileConfig accepts the v1 payload and dedupes", () => {
  const c = cfg({ keywords: ["Casino", "casino", " poker "] });
  assert.deepEqual(c.rules, contains("casino", "poker"));
  assert.equal(c.blockAction, "closeTab");
  assert.equal(c.checkPageTitle, false);
  assert.equal(cfg({ blockAction: "blockPage" }).blockAction, "blockPage");
});

test("Safari rules: only plain contains words, skipping overlapping exceptions", () => {
  const c = cfg({
    rules: [...contains("casino", "ass", "online casino", "cásino"), ...whole("poker")],
    allow: ["class", "wikipedia.org"],
    blockAction: "blockPage",
  });
  assert.deepEqual(M.dnrRulesFor({ ...c, blockAction: "closeTab" }, "/blocked.html"), []);
  const rules = M.dnrRulesFor(c, "/blocked.html");
  const redirects = rules.filter((r) => r.action.type === "redirect");
  assert.deepEqual(redirects.map((r) => r.condition.urlFilter), ["casino"]);
  assert.equal(redirects[0].action.redirect.extensionPath, "/blocked.html?w=casino");
  const allow = rules.find((r) => r.action.type === "allow");
  assert.deepEqual(allow.condition.requestDomains, ["wikipedia.org"]);
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
});
