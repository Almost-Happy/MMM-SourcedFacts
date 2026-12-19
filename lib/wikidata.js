"use strict";

/**
 * Wikidata as a fact source: music releases with a day-precise publication date.
 *
 * Why Wikidata: the Wikimedia "on this day" feed has no music section, and
 * nl.wikipedia's own *muziek* rubriek holds only ~200 facts for the whole year
 * (0 on many days). Wikidata has ~200 day-precise releases per day, each item
 * linking to Wikipedia articles, and needs no API key.
 *
 * Precision, measured on WDQS rather than guessed:
 *  - Asking for `p:P577/psv:P577/wikibase:timePrecision` inside the same query
 *    as the date filter makes the query time out (60 s). So it is split:
 *    a cheap candidate scan per month, then enrichment per batch of QIDs.
 *  - A year- or month-precision date is stored as YYYY-01-01 / YYYY-MM-01, so
 *    "somewhere in 1969" lands on 1 January and an item dated the 1st is the
 *    only one that needs a real precision check afterwards. Everything dated
 *    2..31 is day-precise by construction.
 */

const RELEASE_TYPES = {
	Q482994: "album",
	Q208569: "studioalbum",
	Q169930: "ep",
	Q134556: "single",
	Q7366: "nummer",
};

const RELEASE_TYPE_IDS = Object.keys(RELEASE_TYPES);

const RELEASE_WORDS = {
	album: "het album",
	studioalbum: "het studioalbum",
	ep: "de ep",
	single: "de single",
	nummer: "het nummer",
};

const ENGLISH_MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

function sparqlUrl(query) {
	return "https://query.wikidata.org/sparql?" + new URLSearchParams({ query, format: "json" }).toString();
}

/**
 * Step 1: cheap scan — every release with a publication date in this month.
 * `minSitelinks` is a notability pre-filter (an item that exists on >= 3
 * Wikipedias), which keeps the candidate list small enough to enrich per day.
 */
function candidatesQuery(month, options = {}) {
	const minYear = options.minYear == null ? 1950 : options.minYear;
	const minSitelinks = options.minSitelinks == null ? 3 : options.minSitelinks;
	const types = RELEASE_TYPE_IDS.map((id) => `wd:${id}`).join(" ");
	return `
SELECT ?item ?date ?type ?sitelinks WHERE {
  VALUES ?type { ${types} }
  ?item wdt:P31 ?type ; wdt:P577 ?date ; wikibase:sitelinks ?sitelinks .
  FILTER(MONTH(?date) = ${month} && YEAR(?date) >= ${minYear} && ?sitelinks >= ${minSitelinks})
}`;
}

/** Step 2: enrichment for a bounded set of QIDs — this is the cheap shape. */
function enrichQuery(qids, options = {}) {
	const values = (qids || []).map((qid) => `wd:${qid}`).join(" ");
	const lang = options.lang || "nl";
	return `
SELECT ?item ?itemLabel ?date ?prec ?type ?typeLabel ?artistLabel ?sitelinks ?enTitle ?nlTitle ?deTitle WHERE {
  VALUES ?item { ${values} }
  OPTIONAL { ?item wdt:P31 ?type . }
  OPTIONAL { ?item p:P577 ?st . ?st psv:P577 ?v . ?v wikibase:timeValue ?date ; wikibase:timePrecision ?prec . }
  OPTIONAL { ?item wdt:P175 ?artist . }
  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }
  OPTIONAL { ?enTitle schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL { ?nlTitle schema:about ?item ; schema:isPartOf <https://${lang}.wikipedia.org/> . }
  OPTIONAL { ?deTitle schema:about ?item ; schema:isPartOf <https://de.wikipedia.org/> . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "nl,en". }
}`;
}

function qidOf(uri) {
	const match = /\/entity\/(Q\d+)$/.exec(String(uri || ""));
	return match ? match[1] : null;
}

function titleFromUri(uri) {
	const match = /\/wiki\/(.+)$/.exec(String(uri || ""));
	return match ? decodeURIComponent(match[1]).replace(/_/g, " ") : null;
}

/** Step 1 parsing: one candidate per item, grouped later. */
function candidatesFromBindings(bindings) {
	const byId = new Map();
	for (const row of bindings || []) {
		const value = (key) => (row[key] ? row[key].value : null);
		const qid = qidOf(value("item"));
		if (!qid || byId.has(qid)) continue;
		const parsed = parseDate(value("date"));
		if (!parsed) continue;
		byId.set(
			qid,
			Object.assign(
				{
					qid,
					typeId: (value("type") || "").split("/").pop() || null,
					sitelinks: value("sitelinks") ? Number(value("sitelinks")) : 0,
				},
				parsed
			)
		);
	}
	return Array.from(byId.values());
}

function parseDate(raw) {
	const match = /^(-?\d{4,})-(\d{2})-(\d{2})/.exec(String(raw || ""));
	if (!match) return null;
	return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/**
 * Step 2 parsing: one entry per QID, keeping the earliest day-precise
 * publication date and dropping year/month-precision ones.
 */
function itemsFromBindings(bindings, options = {}) {
	const requirePrecision = options.requirePrecision !== false;
	const byId = new Map();
	for (const row of bindings || []) {
		const value = (key) => (row[key] ? row[key].value : null);
		const qid = qidOf(value("item"));
		if (!qid) continue;

		let entry = byId.get(qid);
		if (!entry) {
			const label = value("itemLabel");
			const nlTitle = titleFromUri(value("nlTitle"));
			const enTitle = titleFromUri(value("enTitle"));
			entry = {
				qid,
				label: label && label !== qid ? label : enTitle || nlTitle || null,
				date: null,
				prec: null,
				month: null,
				day: null,
				year: null,
				typeId: null,
				typeLabel: null,
				sitelinks: 0,
				nlTitle,
				enTitle,
				deTitle: titleFromUri(value("deTitle")),
				artists: [],
			};
			byId.set(qid, entry);
		}
		const parsed = parseDate(value("date"));
		const prec = value("prec") ? Number(value("prec")) : null;
		if (parsed && (prec == null || prec >= 11)) {
			if (!entry.date || parsed.year < entry.year) Object.assign(entry, parsed, { date: value("date"), prec });
		}
		const typeId = (value("type") || "").split("/").pop() || null;
		if (typeId && !entry.typeId) {
			entry.typeId = typeId;
			entry.typeLabel = value("typeLabel") || null;
		}
		const sitelinks = value("sitelinks");
		if (sitelinks) entry.sitelinks = Math.max(entry.sitelinks, Number(sitelinks));
		const artist = value("artistLabel");
		if (artist && !/^Q\d+$/.test(artist) && !entry.artists.includes(artist)) entry.artists.push(artist);
	}

	const out = [];
	for (const entry of byId.values()) {
		if (requirePrecision && !entry.date) continue;
		entry.artist = entry.artists.length ? entry.artists.slice(0, 2).join(" & ") : null;
		entry.releaseWord = RELEASE_WORDS[RELEASE_TYPES[entry.typeId]] || "de release";
		entry.releaseKind = RELEASE_TYPES[entry.typeId] || null;
		entry.displayTitle = displayTitle(entry.label);
		out.push(entry);
	}
	return out;
}

/** "Wild Ones (single)" -> "Wild Ones"; a bare QID is not a title at all. */
function displayTitle(label) {
	const cleaned = String(label || "")
		.replace(/\s*\([^)]*\)\s*$/, "")
		.trim();
	return /^Q\d+$/.test(cleaned) ? null : cleaned || null;
}

/**
 * Pick at most `perDay` items for each calendar day.
 * Preference: a Wikipedia article to write the sentence from, then notability
 * (sitelink count), then recency — a household recognises recent music more
 * often than a 1953 single.
 */
function selectPerDay(items, options = {}) {
	const perDay = options.perDay == null ? 20 : options.perDay;
	const byDay = new Map();
	for (const item of items || []) {
		if (!item.month || !item.day) continue;
		const key = `${item.month}-${item.day}`;
		if (!byDay.has(key)) byDay.set(key, []);
		byDay.get(key).push(item);
	}

	const score = (item) => {
		const article = item.nlTitle ? 2 : item.enTitle ? 1 : 0;
		return article * 1e9 + item.sitelinks * 1000 + (item.year || 0);
	};

	const out = [];
	for (const [, group] of byDay) {
		const sorted = group.slice().sort((a, b) => score(b) - score(a));
		out.push(...sorted.slice(0, perDay));
	}
	return out;
}

/** Split a list into batches (used for the enrichment queries). */
function batch(list, size) {
	const out = [];
	for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
	return out;
}

/** Dutch sentence built from Wikidata labels — the no-translation fallback. */
function templateSentence(item) {
	const word = item.releaseWord || "de release";
	const title = item.displayTitle || item.label;
	if (!title) return null;
	if (!item.artist) return `${capitalize(word)} '${title}' verschijnt.`;
	return `${item.artist} brengt ${word} '${title}' uit.`;
}

function capitalize(text) {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Where the sentence for this item can come from. */
function textCandidates(item, lang = "nl") {
	const out = [];
	if (item.nlTitle && lang === "nl") out.push({ lang: "nl", title: item.nlTitle });
	if (item.enTitle) out.push({ lang: "en", title: item.enTitle });
	if (item.deTitle) out.push({ lang: "de", title: item.deTitle });
	return out;
}

module.exports = {
	RELEASE_TYPES,
	RELEASE_TYPE_IDS,
	RELEASE_WORDS,
	ENGLISH_MONTHS,
	sparqlUrl,
	candidatesQuery,
	enrichQuery,
	candidatesFromBindings,
	itemsFromBindings,
	selectPerDay,
	batch,
	templateSentence,
	textCandidates,
	displayTitle,
	parseDate,
	qidOf,
	titleFromUri,
};
