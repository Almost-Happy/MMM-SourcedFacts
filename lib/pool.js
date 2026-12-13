"use strict";

/**
 * Pool logic: which facts end up on screen.
 * Deliberately free of MagicMirror imports so it can be tested with plain node.
 */

const fs = require("fs");
const path = require("path");

const FACT_DIR = path.join(__dirname, "..", "facts");

function readJson(file) {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"));
	} catch (err) {
		return null;
	}
}

/**
 * Load the bundled harvested dataset for a language, falling back to English.
 * Returns { lang, facts, file }.
 */
function loadCurated(lang) {
	const wanted = lang || "en";
	const names = [`sourced-${wanted}.json`];
	if (wanted !== "en") names.push("sourced-en.json");
	for (const name of names) {
		const file = path.join(FACT_DIR, name);
		const raw = readJson(file);
		if (raw && Array.isArray(raw.facts) && raw.facts.length) {
			return { lang: raw.lang || wanted, facts: raw.facts, file };
		}
	}
	return { lang: wanted, facts: [], file: null };
}

function normalize(text) {
	return String(text || "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

/** Drop duplicates and entries without text or source. */
function clean(facts) {
	const seen = new Set();
	const out = [];
	for (const fact of facts || []) {
		if (!fact || !fact.text || !fact.source) continue;
		const key = normalize(fact.text);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		out.push(fact);
	}
	return out;
}

/**
 * Length / date filters.
 *   maxLength: drop longer facts (0 or undefined = no limit)
 *   todayOnly: keep only facts harvested for month/day, if any remain
 */
function filterFacts(facts, options) {
	const o = options || {};
	let out = facts || [];
	if (o.maxLength) out = out.filter((f) => f.text.length <= o.maxLength);
	if (o.todayOnly && o.month && o.day) {
		const today = out.filter((f) => f.month === o.month && f.day === o.day);
		if (today.length) out = today;
	}
	return out;
}

/** Fisher-Yates, and take the first n. */
function sample(facts, n, rng) {
	const random = rng || Math.random;
	const copy = (facts || []).slice();
	if (!n || copy.length <= n) {
		for (let i = copy.length - 1; i > 0; i--) {
			const j = Math.floor(random() * (i + 1));
			const tmp = copy[i];
			copy[i] = copy[j];
			copy[j] = tmp;
		}
		return copy;
	}
	for (let i = 0; i < n; i++) {
		const j = i + Math.floor(random() * (copy.length - i));
		const tmp = copy[i];
		copy[i] = copy[j];
		copy[j] = tmp;
	}
	return copy.slice(0, n);
}

/**
 * Compose the batch the frontend rotates through.
 *   source 'hybrid'   : every fact of today's feed + curated filler up to batchSize
 *   source 'onthisday': only today's feed, curated as fallback when it is empty
 *   source 'cached'   : only the bundled dataset, no network
 * Today's facts are always kept whole (they are the point of the module); the
 * curated dataset only fills the remaining slots.
 */
function composePool(options) {
	const o = options || {};
	const batchSize = o.batchSize || 400;
	const curated = clean(filterFacts(o.curated || [], o));
	const live = clean(filterFacts(o.live || [], o));

	if (o.source === "cached") return sample(curated, batchSize);
	if (o.source === "onthisday") return live.length ? live.slice(0, batchSize) : sample(curated, batchSize);
	const filler = sample(curated, Math.max(0, batchSize - live.length));
	return clean(live.concat(filler));
}

/** "1969 — Apollo 11 lands on the Moon." */
function formatFact(fact) {
	if (!fact) return "";
	const year = fact.year ? `${fact.year} — ` : "";
	return `${year}${fact.text}`;
}

/** Short attribution shown under the fact. */
function sourceLabel(fact) {
	if (!fact || !fact.source) return "";
	const title = fact.title || fact.pageTitle || "Wikipedia";
	return `Wikipedia · ${title}`;
}

module.exports = {
	FACT_DIR,
	loadCurated,
	clean,
	filterFacts,
	composePool,
	sample,
	formatFact,
	sourceLabel,
};
