"use strict";

// Pure matching logic, shared by background.js (loaded first as a background script)
// and the Node tests in tests/ (loaded with require()).
(function (root) {
  // ---------- text helpers ----------

  // Decode %XX and (optionally) '+' as space. Handles double-encoding and malformed sequences.
  function safeDecode(input, plusAsSpace = true) {
    let s = String(input);
    if (plusAsSpace) s = s.replace(/\+/g, " ");
    for (let i = 0; i < 3; i++) {
      let next;
      try {
        next = decodeURIComponent(s);
      } catch (_) {
        // Malformed sequence somewhere: decode valid runs only.
        next = s.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
          try { return decodeURIComponent(run); } catch (_) { return run; }
        });
      }
      if (next === s) break;
      s = next;
    }
    return s;
  }

  // Lowercase, strip accents, collapse whitespace. Must match SharedStore.normalize in Swift.
  function normalize(s) {
    return String(s == null ? "" : s)
      .normalize("NFKC")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  // normalize() plus: strip scheme, "*." / "www." and trailing slashes.
  // Must match SharedStore.normalizeAllow in Swift.
  function normalizeAllow(s) {
    let t = normalize(s);
    for (const prefix of ["https://", "http://", "*.", "www."]) {
      if (t.startsWith(prefix)) t = t.slice(prefix.length);
    }
    return t.replace(/\/+$/, "");
  }

  const spaced = (s) => s.replace(/[-_]+/g, " ");
  const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
  const WORD_CHAR_END = /[\p{L}\p{N}]$/u;
  const WORD_CHAR_START = /^[\p{L}\p{N}]/u;

  // ---------- config ----------

  // Accepts the native payload (v2 {rules, allow, ...} or v1 {keywords}) and returns a
  // normalized config the matcher can use directly.
  function compileConfig(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    let list = [];
    if (Array.isArray(raw.rules)) list = raw.rules;
    else if (Array.isArray(raw.keywords)) list = raw.keywords;

    const seen = new Set();
    const rules = [];
    for (const r of list) {
      const word = normalize(typeof r === "string" ? r : r && r.word);
      if (!word || seen.has(word)) continue;
      seen.add(word);
      rules.push({ word, wholeWord: !!(r && typeof r === "object" && r.wholeWord) });
    }

    const allowSites = [];
    const allowPhrases = [];
    for (const a of Array.isArray(raw.allow) ? raw.allow : []) {
      const entry = normalizeAllow(a);
      if (!entry) continue;
      if (DOMAIN_RE.test(entry)) allowSites.push(entry);
      else allowPhrases.push(entry);
    }

    return {
      rules,
      allowSites,
      allowPhrases,
      blockAction: raw.blockAction === "blockPage" ? "blockPage" : "closeTab",
      checkPageTitle: !!raw.checkPageTitle,
    };
  }

  // ---------- matching ----------

  function hostOf(url) {
    try {
      return new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    } catch (_) {
      return "";
    }
  }

  function isAllowedHost(host, cfg) {
    if (!host) return false;
    const h = host.replace(/^www\./, "");
    return cfg.allowSites.some((site) => h === site || h.endsWith("." + site));
  }

  // Replace every allowed phrase so blocked words inside it no longer match.
  function mask(text, phrases) {
    for (const p of phrases) {
      text = text.split(p).join(" ");
      const sp = spaced(p);
      if (sp !== p) text = text.split(sp).join(" ");
    }
    return text;
  }

  function containsWholeWord(text, word) {
    for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
      const before = text.slice(Math.max(0, i - 2), i);
      const after = text.slice(i + word.length, i + word.length + 2);
      if (!WORD_CHAR_END.test(before) && !WORD_CHAR_START.test(after)) return true;
    }
    return false;
  }

  // `text` must already be normalized. Returns the matched blocked word or null.
  function matchText(text, cfg) {
    if (!text || cfg.rules.length === 0) return null;
    const variants = [text];
    const sp = spaced(text);
    if (sp !== text) variants.push(sp);
    const masked = variants.map((v) => mask(v, cfg.allowPhrases));

    for (const rule of cfg.rules) {
      for (const v of masked) {
        if (rule.wholeWord ? containsWholeWord(v, rule.word) : v.includes(rule.word)) {
          return rule.word;
        }
      }
    }
    return null;
  }

  function checkUrl(url, cfg) {
    if (!/^https?:/i.test(url || "") || cfg.rules.length === 0) return null;
    if (isAllowedHost(hostOf(url), cfg)) return null;
    return matchText(normalize(safeDecode(url)), cfg);
  }

  function checkTitle(title, url, cfg) {
    if (!title || !/^https?:/i.test(url || "") || cfg.rules.length === 0) return null;
    if (isAllowedHost(hostOf(url), cfg)) return null;
    return matchText(normalize(title), cfg);
  }

  // ---------- Safari blocking rules (fast path) ----------

  // Plain "contains" words can be blocked by Safari itself before the page starts loading.
  // Whole-word rules, words with accents/spaces, and words an exception phrase overlaps stay
  // with the script, which handles decoding and masking.
  const MAX_DNR_RULES = 1000;

  function dnrRulesFor(cfg, blockedPagePath) {
    const out = [];
    // Safari's rules can only redirect, not close a tab, so closing is left to the scripts.
    if (cfg.blockAction === "closeTab") return out;
    let id = 1;
    for (const rule of cfg.rules) {
      if (out.length >= MAX_DNR_RULES) break;
      const w = rule.word;
      if (rule.wholeWord || !/^[a-z0-9.-]+$/.test(w)) continue;
      if (cfg.allowPhrases.some((p) => p.includes(w) || w.includes(p))) continue;
      out.push({
        id: id++,
        priority: 1,
        action: {
          type: "redirect",
          redirect: { extensionPath: blockedPagePath + "?w=" + encodeURIComponent(w) },
        },
        condition: { urlFilter: w, isUrlFilterCaseSensitive: false, resourceTypes: ["main_frame"] },
      });
    }
    if (out.length > 0 && cfg.allowSites.length > 0) {
      out.push({
        id: id++,
        priority: 2,
        action: { type: "allow" },
        condition: { requestDomains: cfg.allowSites.slice(), resourceTypes: ["main_frame"] },
      });
    }
    return out;
  }

  const api = {
    safeDecode,
    normalize,
    normalizeAllow,
    compileConfig,
    hostOf,
    isAllowedHost,
    matchText,
    checkUrl,
    checkTitle,
    dnrRulesFor,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KTKMatcher = api;
})(typeof self !== "undefined" ? self : this);
