"use strict";

/**
 * Minimal HTTP(S) JSON client for the module. No dependencies: a MagicMirror
 * host is often a Raspberry Pi and every npm package costs install time and
 * disk there.
 *
 * Deliberate choices, learned the hard way on a LAN where en.wikipedia.org has
 * AAAA records but no working IPv6 route:
 *  - family: 4 by default. The default (verbatim) DNS order picks IPv6 first and
 *    the request then hangs until timeout instead of failing fast.
 *  - redirects are followed manually so a 303 from /rest_v1/page/random/summary
 *    is not mistaken for an error.
 *  - a User-Agent is mandatory; Wikimedia answers 403 without one.
 *  - retries with backoff, because the first HTTPS call in a fresh Node process
 *    can complete DNS/TCP/TLS and then never flush.
 */

const http = require("http");
const https = require("https");
const { URL } = require("url");

const DEFAULT_UA =
  "MMM-SourcedFacts/0.1 (MagicMirror module; +https://github.com/alanshen111/MMM-Facts)";

function getOnce(rawUrl, { timeout = 8000, family = 4, userAgent } = {}) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(rawUrl);
    } catch (err) {
      return resolve({ error: "bad-url", message: String(err) });
    }
    const mod = target.protocol === "http:" ? http : https;
    const req = mod.get(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        path: target.pathname + target.search,
        family,
        headers: {
          "User-Agent": userAgent || DEFAULT_UA,
          Accept: "application/json",
          "Accept-Encoding": "identity",
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: new URL(res.headers.location, target).toString() });
        }
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (status !== 200) {
            return resolve({ error: "http-" + status, status, body: data.slice(0, 300) });
          }
          try {
            resolve({ json: JSON.parse(data) });
          } catch (err) {
            resolve({ error: "bad-json", status, message: String(err) });
          }
        });
      }
    );
    req.setTimeout(timeout, () => {
      req.destroy();
      resolve({ error: "timeout" });
    });
    req.on("error", (err) => resolve({ error: err.code || "network", message: err.message }));
  });
}

/** GET a JSON document, following up to `maxRedirects` redirects. */
async function getJson(url, options = {}) {
  const maxRedirects = options.maxRedirects == null ? 3 : options.maxRedirects;
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await getOnce(current, options);
    if (res.redirect) {
      current = res.redirect;
      continue;
    }
    if (res.error) return res;
    return Object.assign({ url: current }, res);
  }
  return { error: "too-many-redirects", url: current };
}

/** getJson with a few retries, 2s apart, for flaky first requests. */
async function getJsonRetry(url, options = {}) {
  const attempts = options.attempts == null ? 3 : options.attempts;
  const delayMs = options.retryDelayMs == null ? 2000 : options.retryDelayMs;
  let last = null;
  for (let i = 0; i < attempts; i++) {
    last = await getJson(url, options);
    if (last.json) return last;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return last || { error: "no-attempt" };
}

const pad = (n) => String(n).padStart(2, "0");

/** Wikimedia "on this day" feed for one calendar day. */
function onThisDayUrl(lang, month, day) {
  return `https://api.wikimedia.org/feed/v1/wikipedia/${lang || "en"}/onthisday/selected/${pad(month)}/${pad(day)}`;
}

/** Wikipedia REST summary of one article. */
function summaryUrl(lang, title) {
  return `https://${lang || "en"}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
}

/** A random article summary (the endpoint answers 303 first). */
function randomSummaryUrl(lang) {
  return `https://${lang || "en"}.wikipedia.org/api/rest_v1/page/random/summary`;
}

/**
 * One or two sentences from an article summary, stripped of wiki noise.
 * Short enough for the mirror (the bottom bar holds ~3 lines), never cut
 * mid-word: it stops at a sentence boundary and adds "…" only if the very
 * first sentence is already too long.
 */
function cleanExtract(raw, { maxLength = 200, minLength = 35 } = {}) {
  const text = String(raw || "")
    .replace(/\s+/g, " ")
    .replace(/\[\d+\]/g, "")
    .replace(/\s*\((?:uitspraak|info|help|luister|Engels:[^)]*|Duits:[^)]*|Frans:[^)]*)[^)]*\)/gi, "")
    .replace(/^\([^)]*\)\s*/, "")
    .trim();
  if (!text) return null;

  const sentences = (text.match(/[^.!?]+[.!?]+/g) || [text]).map((s) => s.trim()).filter(Boolean);
  let out = "";
  for (const sentence of sentences) {
    const candidate = (out + " " + sentence).trim();
    if (out && candidate.length > maxLength) break;
    if (!out && candidate.length > maxLength) {
      out = candidate.slice(0, maxLength).replace(/\s+\S*$/, "") + "…";
      break;
    }
    out = candidate;
    if (out.length >= minLength) break;
  }
  return out.trim() || null;
}

/**
 * Make a summary safe to show as "a fact of <our date>": a summary may name a
 * different release date (the article and Wikidata disagree more often than you
 * would like), so any explicit day+month is reduced to its year. The fact then
 * never contradicts the date it is filed under. Also fixes a few translation
 * artefacts seen in practice ("verlengde stuk" for an EP).
 */
function normalizeFactText(raw) {
  let text = String(raw || "");
  const dutchMonths =
    "januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december";
  const englishMonths =
    "January|February|March|April|May|June|July|August|September|October|November|December";

  text = text.replace(
    new RegExp(`\\b(?:op|on|in)\\s+(\\d{1,2})(?:e|ste)?\\s+(${dutchMonths})\\s+(\\d{4})\\b`, "gi"),
    (_match, _day, _month, year) => `in ${year}`
  );
  text = text.replace(
    new RegExp(`\\b(?:on|in)\\s+(${englishMonths})\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, "gi"),
    (_match, _month, _day, year) => `in ${year}`
  );
  // A date with no preposition in front of it ("D.G.T., 16 december 2022") too.
  text = text.replace(
    new RegExp(`\\b(\\d{1,2})(?:e|ste)?\\s+(${dutchMonths})\\s+(\\d{4})\\b`, "gi"),
    (_match, _day, _month, year) => `in ${year}`
  );
  text = text
    .replace(/\b(uitgebracht op|verscheen op|op|on)\s+in\b/gi, "in")
    .replace(/\bin (\d{4}) in (\d{4})\b/g, "in $2")
    .replace(/\bin (\d{4})\s+in (\d{4})\b/g, "in $2")
    .replace(/\bverlengde (?:stuk|speel|speelstuk|afspelen)\b/gi, "ep")
    .replace(
      /\bhet (eerste|tweede|derde|vierde|vijfde|zesde|zevende|achtste|negende|tiende|\d+(?:e|ste))\s+ep\b/gi,
      "de $1 ep"
    )
    .replace(/^"([^"]{1,60})"\s+/, "$1 ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;])/g, "$1")
    .trim();
  return text;
}

/** Fetch one page summary, returning { title, extract } or { error }. */
async function pageSummary(lang, title, options = {}) {
  const res = await getJsonRetry(summaryUrl(lang, title), {
    attempts: options.attempts == null ? 3 : options.attempts,
    retryDelayMs: options.retryDelayMs == null ? 2500 : options.retryDelayMs,
    timeout: options.timeout == null ? 15000 : options.timeout,
  });
  if (!res.json) return { error: res.error || "no-json" };
  const extract = cleanExtract(res.json.extract, options);
  if (!extract) return { error: "empty" };
  return { title: res.json.title || title, extract, type: res.json.type };
}

/** action=parse wikitext URL for a whole page (used for nl.wikipedia date pages). */
function wikitextUrl(lang, page) {
  const params = new URLSearchParams({
    action: "parse",
    page: page,
    prop: "wikitext",
    format: "json",
    formatversion: "2",
    redirects: "1",
  });
  return `https://${lang || "nl"}.wikipedia.org/w/api.php?${params.toString()}`;
}

/**
 * Turn a feed document into facts. Every fact is a plain object:
 *   { text, source, title, year, lang, origin }
 * `source` is the article URL a reader can check, `origin` says where it came
 * from ('onthisday' | 'curated').
 */
function factsFromOnThisDay(doc, lang, { minLength = 40, maxLength = 220 } = {}) {
  const out = [];
  const items = (doc && doc.selected) || [];
  for (const item of items) {
    const text = String(item.text || "")
      .replace(/\s+/g, " ")
      .replace(/\s*\([^)]*\b(?:pictured|depicted|listen)\b[^)]*\)/gi, "")
      .trim();
    if (!text || text.length < minLength || text.length > maxLength) continue;
    const page = (item.pages && item.pages[0]) || null;
    if (!page || !page.title) continue;
    const title = page.titles && page.titles.normalized ? page.titles.normalized : page.title;
    out.push({
      text,
      year: item.year == null ? null : item.year,
      title: title || null,
      source: `https://${lang || "en"}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`,
      pageTitle: page.title,
      lang: lang || "en",
      origin: "onthisday",
    });
  }
  return out;
}

module.exports = {
  DEFAULT_UA,
  getJson,
  getJsonRetry,
  onThisDayUrl,
  summaryUrl,
  randomSummaryUrl,
  wikitextUrl,
  cleanExtract,
  normalizeFactText,
  pageSummary,
  factsFromOnThisDay,
  pad,
};
