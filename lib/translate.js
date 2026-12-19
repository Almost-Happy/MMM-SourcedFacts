"use strict";

/**
 * Translation for harvested English prose, with an on-disk cache.
 *
 * Why a cache on disk: a full harvest is thousands of sentences, and a nightly
 * mirror or a dropped connection must not throw that work away. The cache is
 * keyed by source language + source text, so re-running the harvest only
 * translates what is genuinely new.
 *
 * Translators:
 *   google  (default) — the endpoint the browser widget uses. No key, no quota
 *                       to configure; it is undocumented, so a failure falls
 *                       back to the untranslated text rather than inventing one.
 *   deepl             — documented API, needs DEEPL_API_KEY (free tier is plenty
 *                       for a few thousand sentences).
 *   none              — never translate; the caller then uses a Dutch sentence
 *                       built from Wikidata labels.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const w = require("./wikimedia");

const CACHE_FILE = path.join(__dirname, "..", "cache", "translations.json");

function cacheKey(from, to, text) {
	return crypto.createHash("sha1").update(`${from}>${to}:${text}`).digest("hex").slice(0, 20);
}

function loadCache(file) {
	try {
		const raw = JSON.parse(fs.readFileSync(file || CACHE_FILE, "utf8"));
		return raw && typeof raw === "object" ? raw : {};
	} catch (err) {
		return {};
	}
}

function saveCache(cache, file) {
	const target = file || CACHE_FILE;
	try {
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, JSON.stringify(cache));
		return true;
	} catch (err) {
		return false;
	}
}

/**
 * Parse both shapes of the free Google endpoints:
 *   gtx            -> [[ ["vertaald","origineel",...], ["meer",...] ], ...]
 *   dict-chrome-ex -> ["vertaald"] of ["", "vertaald"]
 */
function parseGoogleJson(json) {
	if (typeof json === "string") return json.trim() || null;
	if (!Array.isArray(json)) return null;
	if (Array.isArray(json[0])) {
		const joined = json[0]
			.map((segment) => (Array.isArray(segment) ? segment[0] : ""))
			.join("")
			.trim();
		return joined || null;
	}
	const parts = json.filter((item, index) => {
		if (typeof item !== "string" || !item.trim()) return false;
		return !(index === 0 && /^[a-z]{2}(-[a-z]{2})?$/i.test(item.trim()));
	});
	const joined = parts.join(" ").trim();
	return joined || null;
}

/**
 * Free Google endpoint. Two hosts are tried because they rate-limit
 * independently: the dictionary widget's host answers when the /single
 * endpoint starts returning 429 for an IP.
 * Returns { text } or { error }.
 */
async function googleTranslate(text, options = {}) {
	const from = options.from || "en";
	const to = options.to || "nl";
	const attempts = [
		{
			name: "clients5",
			url:
				"https://clients5.google.com/translate_a/t?" +
				new URLSearchParams({ client: "dict-chrome-ex", sl: from, tl: to, q: text }).toString(),
		},
		{
			name: "gtx",
			url:
				"https://translate.googleapis.com/translate_a/single?" +
				new URLSearchParams({ client: "gtx", sl: from, tl: to, dt: "t", q: text }).toString(),
		},
	];
	let lastError = "no-attempt";
	for (const attempt of attempts) {
		const res = await w.getJsonRetry(attempt.url, {
			attempts: 2,
			retryDelayMs: 2500,
			timeout: 20000,
			userAgent: options.userAgent,
		});
		if (!res.json) {
			lastError = `${attempt.name}:${res.error || "no-json"}`;
			continue;
		}
		const parsed = parseGoogleJson(res.json);
		if (parsed) return { text: parsed, via: attempt.name };
		lastError = `${attempt.name}:empty`;
	}
	return { error: lastError };
}

/** DeepL, only when a key is present. Returns { text } or { error }. */
async function deeplTranslate(text, options = {}) {
	const key = options.key || process.env.DEEPL_API_KEY;
	if (!key) return { error: "no-key" };
	const host = /:fx$/.test(key) ? "api-free.deepl.com" : "api.deepl.com";
	const url =
		`https://${host}/v2/translate?` +
		new URLSearchParams({
			auth_key: key,
			text,
			source_lang: (options.from || "en").toUpperCase(),
			target_lang: (options.to || "nl").toUpperCase(),
		}).toString();
	const res = await w.getJsonRetry(url, { attempts: 2, retryDelayMs: 4000, timeout: 25000 });
	if (!res.json) return { error: res.error || "no-json" };
	const first = res.json.translations && res.json.translations[0];
	return first && first.text ? { text: first.text.trim() } : { error: "empty" };
}

/**
 * Translate one text, using the cache. `translator` is 'google' | 'deepl' | 'none'.
 * Returns { text, cached, error? } — text is null when translation failed.
 */
async function translate(text, options = {}) {
	const clean = String(text || "").trim();
	const translator = options.translator || "google";
	const from = options.from || "en";
	const to = options.to || "nl";
	if (!clean || translator === "none") return { text: null, cached: false, error: "disabled" };

	const cache = options.cache || loadCache(options.cacheFile);
	const key = cacheKey(from, to, clean);
	if (cache[key]) return { text: cache[key], cached: true };

	const result = translator === "deepl" ? await deeplTranslate(clean, options) : await googleTranslate(clean, Object.assign({}, options, { from, to }));
	if (result.text) {
		cache[key] = result.text;
		if (options.persist !== false) saveCache(cache, options.cacheFile);
		return { text: result.text, cached: false };
	}
	return { text: null, cached: false, error: result.error };
}

module.exports = {
	CACHE_FILE,
	cacheKey,
	loadCache,
	saveCache,
	parseGoogleJson,
	googleTranslate,
	deeplTranslate,
	translate,
};
