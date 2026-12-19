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
 * With `options.music` the harvested music-release set
 * (`sourced-music-<lang>.json`, Wikidata + Wikipedia prose) is merged in.
 * Returns { lang, facts, file, music, musicFile }.
 */
function loadCurated(lang, options) {
	const o = options || {};
	const wanted = lang || "en";
	const names = [`sourced-${wanted}.json`];
	if (wanted !== "en") names.push("sourced-en.json");
	let base = { lang: wanted, facts: [], file: null };
	for (const name of names) {
		const file = path.join(FACT_DIR, name);
		const raw = readJson(file);
		if (raw && Array.isArray(raw.facts) && raw.facts.length) {
			base = { lang: raw.lang || wanted, facts: raw.facts, file };
			break;
		}
	}

	const musicFile = path.join(FACT_DIR, `sourced-music-${wanted}.json`);
	const musicRaw = readJson(musicFile);
	const musicFacts = musicRaw && Array.isArray(musicRaw.facts) ? musicRaw.facts : [];
	const merged = Object.assign({}, base, {
		music: o.music ? musicFacts.length : 0,
		musicFile: musicFacts.length ? musicFile : null,
	});
	if (o.music && musicFacts.length) merged.facts = base.facts.concat(musicFacts);
	return merged;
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

// ---------------------------------------------------------------------------
// Date scope: which calendar days may a fact come from?
//   'day'        exact date, all years        -> every 19 December
//   'dayOfMonth' same day number, any month   -> every 19th
//   'month'      whole month, any day/year    -> the whole of December
//   'any'        no date filter               -> the entire year
// ---------------------------------------------------------------------------

const DATE_SCOPES = ["day", "dayOfMonth", "month", "any"];

const SCOPE_ALIASES = {
	day: "day",
	today: "day",
	onthisday: "day",
	"on-this-day": "day",
	exact: "day",
	date: "day",
	dateday: "day",
	dayofmonth: "dayOfMonth",
	"day-of-month": "dayOfMonth",
	daynumber: "dayOfMonth",
	dom: "dayOfMonth",
	dayonly: "dayOfMonth",
	"day-only": "dayOfMonth",
	nth: "dayOfMonth",
	month: "month",
	monthonly: "month",
	"month-only": "month",
	thismonth: "month",
	"this-month": "month",
	any: "any",
	all: "any",
	year: "any",
	wholeyear: "any",
	"whole-year": "any",
	none: "any",
	everything: "any",
};

function scopeKey(value) {
	return String(value == null ? "" : value)
		.trim()
		.toLowerCase()
		.replace(/[\s_]+/g, "-");
}

function isKnownScope(value) {
	if (value === true || value === false) return true;
	const key = scopeKey(value);
	return !!SCOPE_ALIASES[key] || !!SCOPE_ALIASES[key.replace(/-/g, "")];
}

/**
 * Canonical scope name. `dateScope` wins; `todayOnly` is the old (deprecated)
 * switch and only decides when `dateScope` is absent.
 */
function normalizeDateScope(value, todayOnly) {
	if (value === true) return "day";
	if (typeof value === "string" && scopeKey(value)) {
		const key = scopeKey(value);
		const hit = SCOPE_ALIASES[key] || SCOPE_ALIASES[key.replace(/-/g, "")];
		if (hit) return hit;
		return "day"; // unknown value: fall back to the strictest, safest scope
	}
	if (todayOnly === true) return "day";
	if (todayOnly === false) return "day";
	return "day";
}

/** Does a fact fall inside the requested scope? */
function inScope(fact, options) {
	const o = options || {};
	const scope = o.scope || "day";
	if (scope === "any") return true;
	const month = Number(fact && fact.month);
	const day = Number(fact && fact.day);
	if (!month || !day) return false;
	if (scope === "month") return month === Number(o.month);
	if (scope === "dayOfMonth") return day === Number(o.day);
	return month === Number(o.month) && day === Number(o.day);
}

// ---------------------------------------------------------------------------
// Categories: the subsection the nl.wikipedia date pages label every fact with
// (politiek, sport, kunst, ...). English feed facts carry no section, so the
// filter only works where the data has them — never fake a category.
// ---------------------------------------------------------------------------

const CATEGORY_NAMES = [
	"algemeen",
	"bouwkunst",
	"criminaliteit",
	"economie",
	"gezondheid",
	"infrastructuur",
	"kunst",
	"media",
	"muziek",
	"oorlog",
	"politiek",
	"recreatie",
	"religie",
	"sport",
	"wetenschap en technologie",
];

const CATEGORY_ALIASES = {
	algemeen: "algemeen",
	general: "algemeen",
	misc: "algemeen",
	miscellaneous: "algemeen",
	overig: "algemeen",
	diversen: "algemeen",
	bouwkunst: "bouwkunst",
	bouwen: "bouwkunst",
	architectuur: "bouwkunst",
	architecture: "bouwkunst",
	criminaliteit: "criminaliteit",
	misdaad: "criminaliteit",
	crime: "criminaliteit",
	criminal: "criminaliteit",
	economie: "economie",
	economy: "economie",
	economics: "economie",
	business: "economie",
	handel: "economie",
	financieen: "economie",
	gezondheid: "gezondheid",
	health: "gezondheid",
	geneeskunde: "gezondheid",
	medicine: "gezondheid",
	zorg: "gezondheid",
	infrastructuur: "infrastructuur",
	infrastructure: "infrastructuur",
	transport: "infrastructuur",
	verkeer: "infrastructuur",
	kunst: "kunst",
	art: "kunst",
	arts: "kunst",
	literatuur: "kunst",
	literature: "kunst",
	media: "media",
	tv: "media",
	televisie: "media",
	muziek: "muziek",
	music: "muziek",
	oorlog: "oorlog",
	war: "oorlog",
	oorlogsvoering: "oorlog",
	conflict: "oorlog",
	militair: "oorlog",
	military: "oorlog",
	politiek: "politiek",
	politics: "politiek",
	political: "politiek",
	"politiek-en-bestuur": "politiek",
	recreatie: "recreatie",
	recreation: "recreatie",
	leisure: "recreatie",
	toerisme: "recreatie",
	religie: "religie",
	religion: "religie",
	kerk: "religie",
	geloof: "religie",
	sport: "sport",
	sports: "sport",
	sporten: "sport",
	"wetenschap en technologie": "wetenschap en technologie",
	wetenschap: "wetenschap en technologie",
	technologie: "wetenschap en technologie",
	tech: "wetenschap en technologie",
	technology: "wetenschap en technologie",
	science: "wetenschap en technologie",
	"science and technology": "wetenschap en technologie",
	"wetenschap-technologie": "wetenschap en technologie",
	ruimtevaart: "wetenschap en technologie",
	space: "wetenschap en technologie",
};

/** Canonical category for a section label (accepts English aliases too). */
function normalizeCategory(name) {
	const key = String(name == null ? "" : name)
		.trim()
		.toLowerCase();
	if (!key) return null;
	return CATEGORY_ALIASES[key] || CATEGORY_ALIASES[key.replace(/[-_]+/g, " ")] || CATEGORY_ALIASES[key.replace(/[_-]+/g, "-")] || key;
}

/** Accepts an array or a comma/semicolon/pipe separated string. */
function parseCategoryList(value) {
	if (!value) return [];
	const list = Array.isArray(value) ? value : String(value).split(/[,;|]/);
	const out = [];
	for (const item of list) {
		const name = normalizeCategory(item);
		if (name && !out.includes(name)) out.push(name);
	}
	return out;
}

/** Which categories does this dataset actually contain, with counts. */
function availableCategories(facts) {
	const counts = new Map();
	for (const fact of facts || []) {
		const name = normalizeCategory(fact && fact.section);
		if (!name) continue;
		counts.set(name, (counts.get(name) || 0) + 1);
	}
	return Array.from(counts.entries())
		.map(([name, count]) => ({ name, count }))
		.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** True when the data carries section labels at all. */
function hasCategories(facts) {
	return (facts || []).some((fact) => !!normalizeCategory(fact && fact.section));
}

/** Keep only (or drop) the given categories. No-op when both lists are empty. */
function filterCategories(facts, options) {
	const o = options || {};
	const include = asSet(o.categories);
	const exclude = asSet(o.excludeCategories);
	if (!include.size && !exclude.size) return facts || [];
	return (facts || []).filter((fact) => {
		const name = normalizeCategory(fact && fact.section);
		if (!name) return include.size === 0; // uncategorised survives only without a whitelist
		if (exclude.size && exclude.has(name)) return false;
		if (include.size) return include.has(name);
		return true;
	});
}

function asSet(value) {
	if (!value) return new Set();
	if (value instanceof Set) return value;
	const list = Array.isArray(value) ? value : [value];
	return new Set(list.map(normalizeCategory).filter(Boolean));
}

/**
 * Length / date / category filters.
 *   maxLength: drop longer facts (0 or undefined = no limit)
 *   scope + month + day: which calendar days may a fact come from
 *   todayOnly: deprecated shorthand for scope 'day' (keeps the old
 *              "fall back to everything" behaviour so old configs do not blank)
 *   categories / excludeCategories: subsection filter
 */
function filterFacts(facts, options) {
	const o = options || {};
	let out = facts || [];
	if (o.maxLength) out = out.filter((f) => f.text.length <= o.maxLength);
	const legacyToday = o.todayOnly && !o.scope;
	if (legacyToday) {
		if (o.month && o.day) {
			const today = out.filter((f) => f.month === o.month && f.day === o.day);
			if (today.length) out = today;
		}
	} else if (o.scope) {
		out = out.filter((fact) => inScope(fact, o));
	}
	return filterCategories(out, o);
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
 *   source 'hybrid'   : every fact of today's feed + dataset filler up to batchSize
 *   source 'onthisday': only today's feed, curated as fallback when it is empty
 *   source 'cached'   : only the bundled dataset, no network
 * The date scope (`scope`) applies to BOTH lists: with scope 'day' there is no
 * whole-year filler any more, the filler comes from the same day/month.
 */
function composePool(options) {
	const o = options || {};
	const batchSize = o.batchSize || 400;
	const curated = clean(filterFacts(o.curated || [], o));
	const live = clean(filterFacts(o.live || [], o));

	if (o.source === "cached") return sample(curated, batchSize);
	if (o.source === "onthisday") {
		return live.length ? sample(live, batchSize) : sample(curated, batchSize);
	}
	// A wide scope (month/year) has far more in-scope facts than one batch, so
	// sample them instead of slicing: a slice would always show the same first
	// days of the month.
	const liveBatch = live.length > batchSize ? sample(live, batchSize) : live.slice(0, batchSize);
	const filler = sample(curated, Math.max(0, batchSize - liveBatch.length));
	return clean(liveBatch.concat(filler));
}

/** "1969 — Apollo 11 lands on the Moon." */
function formatFact(fact) {
	if (!fact) return "";
	const year = fact.year ? `${fact.year} — ` : "";
	return `${year}${fact.text}`;
}

/** Short attribution shown under the fact. */
function sourceLabel(fact, options) {
	if (!fact || !fact.source) return "";
	const title = fact.title || fact.pageTitle || "Wikipedia";
	const category = options && options.showCategory ? normalizeCategory(fact.section) : null;
	return `Wikipedia · ${title}${category ? ` · ${category}` : ""}`;
}

module.exports = {
	FACT_DIR,
	DATE_SCOPES,
	CATEGORY_NAMES,
	loadCurated,
	clean,
	filterFacts,
	filterCategories,
	composePool,
	sample,
	formatFact,
	sourceLabel,
	normalizeDateScope,
	isKnownScope,
	scopeKey,
	inScope,
	normalizeCategory,
	parseCategoryList,
	availableCategories,
	hasCategories,
};
