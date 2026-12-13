"use strict";

/**
 * Dutch facts straight from nl.wikipedia's own date pages.
 *
 * Pages like "13 december" carry a "Gebeurtenissen" section (native Dutch, no
 * machine translation) with one entry per event:
 *
 *   ** [[1959]] - [[Mies Bouwman]] ... de allereerste [[inzamelingsactie]] ...
 *
 * Entries are grouped in subsections (`{{Kopje dag oorlog}}`, `... criminaliteit`,
 * `... sport`, ...); the subsection is kept as `section` so the tone filter can
 * drop whole categories instead of guessing from keywords.
 */

const CATEGORIES = [
	"algemeen",
	"criminaliteit",
	"kunst",
	"muziek",
	"media",
	"oorlog",
	"politiek",
	"rampen",
	"religie",
	" sport",
	"sport",
	"wetenschap en technologie",
];

/** Strip wiki markup from one entry, keeping readable text. */
function cleanText(text) {
	let t = String(text || "");
	t = t.replace(/<ref[^>]*\/>/gi, "");
	t = t.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "");
	t = t.replace(/\{\{[^{}]*\}\}/g, "");
	t = t.replace(/\[\[(?:Bestand|File|Afbeelding|Image):[^\]]*\]\]/gi, "");
	t = t.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1");
	t = t.replace(/\[\[([^\]]*)\]\]/g, "$1");
	t = t.replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, "$1");
	t = t.replace(/\[https?:\/\/\S+\]/g, "");
	t = t.replace(/'{2,5}/g, "");
	t = t.replace(/<[^>]+>/g, "");
	t = t.replace(/&nbsp;/g, " ");
	t = t.replace(/&amp;/g, "&");
	t = t.replace(/\s+/g, " ");
	return t.replace(/^[\s\-–—,:]+/, "").replace(/[\s\-–—,:]+$/, "").trim();
}

/** All [[target|display]] pairs of an entry. */
function wikiLinks(text) {
	const out = [];
	const re = /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
	let m;
	while ((m = re.exec(String(text || ""))) !== null) {
		const target = m[1].split("#")[0].trim();
		if (!target || /^(Bestand|File|Afbeelding|Image):/i.test(target)) continue;
		out.push({ target, display: (m[2] || m[1]).trim() });
	}
	return out;
}

/**
 * Pick the most specific article as source: a disambiguated title
 * ("Wold Newton (East Riding of Yorkshire)") beats a generic one ("meteoriet").
 */
function pickSource(links, lang) {
	const articles = links.filter((l) => l.target && !/^\d{3,4}$/.test(l.target));
	const specific = articles.find((l) => /[ ()]/.test(l.target));
	const longest = articles.slice().sort((a, b) => b.target.length - a.target.length)[0];
	const chosen = specific || (longest && longest.target.length >= 12 ? longest : null);
	if (!chosen) return null;
	return {
		title: chosen.display.replace(/\s*\([^)]*\)\s*$/, ""),
		pageTitle: chosen.target,
		source: `https://${lang || "nl"}.wikipedia.org/wiki/${encodeURIComponent(chosen.target.replace(/ /g, "_"))}`,
	};
}

/**
 * Turn one date page's wikitext into facts.
 * Returns an array of { text, year, title, pageTitle, source, section, month, day, lang, origin }.
 */
function factsFromDatePage(wikitext, month, day, lang, options) {
	const o = options || {};
	const minLength = o.minLength == null ? 40 : o.minLength;
	const maxLength = o.maxLength == null ? 240 : o.maxLength;
	const datePage = `${day}_${monthName(month, lang)}`;

	const body = String(wikitext || "");
	const start = body.indexOf("== Gebeurtenissen ==");
	if (start === -1) return [];
	const section = body.slice(start + "== Gebeurtenissen ==".length).split("\n==")[0];

	const dateUrl = `https://${lang || "nl"}.wikipedia.org/wiki/${encodeURIComponent(datePage)}`;
	const facts = [];
	let current = "algemeen";

	for (const rawLine of section.split("\n")) {
		const line = rawLine.trim();
		// Date pages write section headers as `{{Kopje dag oorlog}}` on their own
		// line; accept an optional list marker so hand-made fixtures work too.
		const cat = line.replace(/^\*+\s*/, "").match(/^\{\{\s*Kopje dag\s+([^}|]+)/i);
		if (cat) {
			current = cat[1].trim().toLowerCase();
			continue;
		}
		if (!line.startsWith("**")) continue;

		const entry = line.replace(/^\*+\s*/, "");
		const yearMatch = entry.match(/^\s*\[\[(\d{3,4})\]\]/);
		if (!yearMatch) continue;
		const year = Number(yearMatch[1]);
		const text = cleanText(entry.replace(/^\s*\[\[(\d{3,4})\]\][\s\-–—:]*/, ""));
		if (!text || text.length < minLength || text.length > maxLength) continue;

		const links = wikiLinks(entry);
		const picked = pickSource(links, lang);
		const dateTitle = `${day} ${monthName(month, lang)}`;
		facts.push({
			text,
			year,
			title: picked ? picked.title : dateTitle,
			pageTitle: picked ? picked.pageTitle : dateTitle.replace(/ /g, "_"),
			source: picked ? picked.source : dateUrl,
			sourceKind: picked ? "article" : "datepage",
			links: links.slice(0, 3).map((l) => l.target),
			section: current,
			month,
			day,
			lang: lang || "nl",
			origin: "datepage",
		});
	}
	return facts;
}

const MONTHS_NL = [
	"januari", "februari", "maart", "april", "mei", "juni",
	"juli", "augustus", "september", "oktober", "november", "december",
];

function monthName(month, lang) {
	if ((lang || "nl") === "nl") return MONTHS_NL[month - 1];
	return new Date(Date.UTC(2000, month - 1, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" });
}

module.exports = { factsFromDatePage, cleanText, wikiLinks, pickSource, monthName, CATEGORIES };
