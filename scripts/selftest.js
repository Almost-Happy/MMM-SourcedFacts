#!/usr/bin/env node
"use strict";

/**
 * Self-test: exercises the pool/feed/tone logic with fake data, no network.
 * Run: node scripts/selftest.js
 */

const assert = require("assert");
const pool = require("../lib/pool");
const tone = require("../lib/tone");
const nlwiki = require("../lib/nlwiki");
const wikimedia = require("../lib/wikimedia");
const wikidata = require("../lib/wikidata");
const translate = require("../lib/translate");

let checks = 0;
function ok(label, condition) {
	checks++;
	assert.ok(condition, label);
	console.log("  ok  " + label);
}

const fake = [
	{ text: "Apollo 11 landed on the Moon.", year: 1969, source: "https://en.wikipedia.org/wiki/Apollo_11", title: "Apollo 11", month: 7, day: 20 },
	{ text: "Apollo 11 landed on the Moon.", year: 1969, source: "https://en.wikipedia.org/wiki/Apollo_11", title: "Apollo 11" }, // dupe
	{ text: "A battle killed thousands of soldiers.", year: 1916, source: "https://en.wikipedia.org/wiki/Verdun", title: "Verdun" },
	{ text: "The Trevi Fountain was inaugurated.", year: 1762, source: "https://en.wikipedia.org/wiki/Trevi_Fountain", title: "Trevi Fountain" },
	{ text: "", year: 2000, source: "https://example.org" }, // no text
	{ text: "No source here.", year: 2001 }, // no source
];

console.log("pool.clean");
const cleaned = pool.clean(fake);
ok("drops duplicates, empty text and sourceless entries", cleaned.length === 3);
ok("keeps the sourced Apollo fact", cleaned[0].text.startsWith("Apollo 11"));

console.log("tone.applyTone");
const family = tone.applyTone(cleaned, { tone: "family" });
ok("removes the battle fact for family tone", family.length === 2 && !family.some((f) => /battle/.test(f.text)));
ok("keeps everything with tone 'all'", tone.applyTone(cleaned, { tone: "all" }).length === 3);
ok(
	"honours extra blocked words",
	tone.applyTone([{ text: "About the Trevi Fountain", source: "x" }], { extraWords: ["trevi"] }).length === 0
);

console.log("pool.filterFacts");
ok("maxLength filters long facts", pool.filterFacts(cleaned, { maxLength: 20 }).length === 0);
ok(
	"todayOnly keeps today's facts only",
	pool.filterFacts(cleaned, { todayOnly: true, month: 7, day: 20 }).length === 1
);
ok(
	"todayOnly falls back to the full set when nothing matches today",
	pool.filterFacts(cleaned, { todayOnly: true, month: 1, day: 1 }).length === 3
);

console.log("pool dateScope");
const dated = [
	{ text: "A", source: "s", month: 12, day: 19, section: "sport" },
	{ text: "B", source: "s", month: 5, day: 19, section: "muziek" },
	{ text: "C", source: "s", month: 12, day: 3, section: "kunst" },
	{ text: "D", source: "s", month: 7, day: 4, section: "politiek" },
	{ text: "E", source: "s", month: 1, day: 1 },
	{ text: "F", source: "s" }, // no date at all
];
const texts = (list) => list.map((f) => f.text).join("");
ok(
	"'day' keeps the exact date only (every 19 December, all years)",
	texts(pool.filterFacts(dated, { scope: "day", month: 12, day: 19 })) === "A"
);
ok(
	"'dayOfMonth' keeps every 19th in any month",
	texts(pool.filterFacts(dated, { scope: "dayOfMonth", month: 12, day: 19 })) === "AB"
);
ok("'month' keeps the whole current month", texts(pool.filterFacts(dated, { scope: "month", month: 12, day: 19 })) === "AC");
ok(
	"'any' keeps the whole year (undated facts included)",
	texts(pool.filterFacts(dated, { scope: "any", month: 12, day: 19 })) === "ABCDEF"
);
ok("a fact without a date never passes a scope", !pool.filterFacts(dated, { scope: "month", month: 12 }).some((f) => f.text === "F"));
ok(
	"scope aliases normalize (incl. English)",
	pool.normalizeDateScope("on this day") === "day" &&
		pool.normalizeDateScope("day-of-month") === "dayOfMonth" &&
		pool.normalizeDateScope("This Month") === "month" &&
		pool.normalizeDateScope("whole year") === "any" &&
		pool.normalizeDateScope(true) === "day"
);
ok("an unknown scope falls back to 'day'", pool.normalizeDateScope("weekday") === "day" && !pool.isKnownScope("weekday"));
ok("dateScope wins over the deprecated todayOnly", pool.normalizeDateScope("month", false) === "month");

console.log("pool categories");
ok("whitelist keeps only the named categories", texts(pool.filterFacts(dated, { categories: ["sport", "kunst"] })) === "AC");
ok("English aliases map onto the Dutch sections", pool.parseCategoryList("sports, Music").join("|") === "sport|muziek");
ok("a comma/semicolon string works", pool.parseCategoryList("sport;muziek,kunst").length === 3);
ok("exclude drops one category", texts(pool.filterFacts(dated, { excludeCategories: ["sport"] })).indexOf("A") === -1);
ok("a whitelist drops facts without a category", !pool.filterFacts(dated, { categories: ["sport"] }).some((f) => f.text === "F"));
ok("without a whitelist they survive", pool.filterFacts(dated, { excludeCategories: ["sport"] }).some((f) => f.text === "F"));
const counts = pool.availableCategories(dated);
ok(
	"availableCategories counts per category and sorts by count",
	counts[0].count >= 1 && counts.some((c) => c.name === "sport" && c.count === 1)
);
ok("hasCategories sees whether the data has sections", pool.hasCategories(dated) && !pool.hasCategories(cleaned));

console.log("pool.composePool");
const live = [fake[0]];
const hybrid = pool.composePool({ source: "hybrid", curated: cleaned.slice(1), live, batchSize: 2 });
ok("hybrid keeps today's live fact", hybrid.some((f) => f.text.startsWith("Apollo 11")));
ok("hybrid fills up to batchSize", hybrid.length === 2);
ok("cached ignores live facts", pool.composePool({ source: "cached", curated: cleaned, live, batchSize: 10 }).length === 3);
ok(
	"onthisday falls back to curated when the feed is empty",
	pool.composePool({ source: "onthisday", curated: cleaned, live: [], batchSize: 10 }).length === 3
);
ok(
	"hybrid filler stays inside a narrow scope (no whole-year filler)",
	pool.composePool({ source: "hybrid", curated: dated, live: [dated[0]], batchSize: 50, scope: "day", month: 12, day: 19 }).length === 1
);
ok(
	"a month scope never leaks facts from another month",
	pool
		.composePool({ source: "hybrid", curated: dated, live: [], batchSize: 50, scope: "month", month: 12 })
		.every((f) => f.month === 12)
);
const manyLive = Array.from({ length: 50 }, (_, i) => ({ text: "in scope " + i, source: "s", month: 12, day: 19 }));
ok(
	"a large in-scope set is sampled, not sliced, down to batchSize",
	pool.composePool({ source: "onthisday", curated: [], live: manyLive, batchSize: 10, scope: "day", month: 12, day: 19 }).length === 10
);

console.log("pool.sample");
let seed = 42;
const rng = () => {
	seed = (seed * 1103515245 + 12345) % 2147483648;
	return seed / 2147483648;
};
const many = Array.from({ length: 500 }, (_, i) => ({ text: "fact " + i, source: "s" }));
const picked = pool.sample(many, 25, rng);
ok("sample returns batchSize items", picked.length === 25);
ok("sample returns distinct items", new Set(picked.map((f) => f.text)).size === 25);

console.log("pool.formatFact / sourceLabel");
ok("formats the year prefix", pool.formatFact(fake[0]) === "1969 — Apollo 11 landed on the Moon.");
ok("labels the source", pool.sourceLabel(fake[0]) === "Wikipedia · Apollo 11");

console.log("pool.loadCurated");
const dataset = pool.loadCurated("en");
ok("bundled dataset loads", dataset.facts.length > 1000);
ok("every bundled fact has a wikipedia source", dataset.facts.every((f) => /^https:\/\/[a-z.]+wikipedia\.org\/wiki\//.test(f.source)));
ok("every bundled fact has a year", dataset.facts.every((f) => typeof f.year === "number"));

console.log("nlwiki.factsFromDatePage");
const nlFixture = `== Gebeurtenissen ==
* {{Kopje dag algemeen}}
** [[1795]] - Een [[meteoriet]] treft [[Wold Newton (East Riding of Yorkshire)|Wold Newton]] in het Engelse [[Yorkshire (hoofdbetekenis)|Yorkshire]].<ref>{{Citeer web|url=https://example.org}}</ref>
** [[1959]] - [[Mies Bouwman]] presenteert de allereerste [[inzamelingsactie]] op [[televisie]] in [[Nederland (hoofdbetekenis)|Nederland]].
* {{Kopje dag oorlog}}
** [[1944]] - Er vallen [[doden]] bij een groot [[offensief]] in het oosten.
`;
const nlFacts = nlwiki.factsFromDatePage(nlFixture, 12, 13, "nl");
ok("parses both subsections", nlFacts.length === 3);
ok("keeps the year", nlFacts[0].year === 1795);
ok("strips refs and templates", !/Citeer web|<ref|url=|example\.org/.test(nlFacts[0].text));
ok("unwraps piped links", nlFacts[0].text.includes("Wold Newton") && !nlFacts[0].text.includes("[["));
ok("tags the section", nlFacts[0].section === "algemeen" && nlFacts[2].section === "oorlog");
ok("prefers the disambiguated article as source", nlFacts[0].source.includes("Wold_Newton") && nlFacts[0].sourceKind === "article");
ok("tags month and day", nlFacts[0].month === 12 && nlFacts[0].day === 13);
ok(
	"tone family drops whole war sections",
	tone.applyTone(nlFacts, { tone: "family" }).length === 2
);

console.log("pool.loadCurated (nl)");
const nlDataset = pool.loadCurated("nl");
if (nlDataset.facts.length) {
	ok("Dutch dataset loads", nlDataset.facts.length > 100);
	ok(
		"every Dutch fact has a wikipedia source",
		nlDataset.facts.every((f) => /^https:\/\/nl\.wikipedia\.org\/wiki\//.test(f.source))
	);
	ok("every Dutch fact has month and day", nlDataset.facts.every((f) => f.month >= 1 && f.month <= 12 && f.day >= 1 && f.day <= 31));
const nlCategories = pool.availableCategories(nlDataset.facts);
ok("the Dutch dataset carries categories", nlCategories.length >= 10);
ok(
	"category names are canonical (no aliases leaking through)",
	nlCategories.every((c) => pool.CATEGORY_NAMES.includes(c.name))
);
ok(
	"a category filter narrows the Dutch dataset",
	pool.filterFacts(nlDataset.facts, { categories: ["sport"], scope: "any" }).every((f) => f.section === "sport")
);
} else {
	console.log("  (Dutch dataset nog niet geharvest — node scripts/harvest-nl.js)");
}

console.log("wikimedia.cleanExtract / normalizeFactText");
ok(
	"reduces a release date in the prose to its year",
	wikimedia.normalizeFactText("Uitgebracht op 16 december 2022 in Nederland.") === "Uitgebracht in 2022 in Nederland."
);
ok(
	"handles an English date",
	wikimedia.normalizeFactText("It was released on December 19, 2011 by Island Records.") ===
		"It was released in 2011 by Island Records."
);
ok("fixes the EP translation artefact", /de vijfde ep/.test(wikimedia.normalizeFactText("het vijfde verlengde stuk")));
ok(
	"keeps a normal sentence intact",
	wikimedia.normalizeFactText("Wild Ones is een nummer van de Amerikaanse rapper Flo Rida.") ===
		"Wild Ones is een nummer van de Amerikaanse rapper Flo Rida."
);
ok(
	"stops at a sentence boundary instead of cutting a word",
	wikimedia.cleanExtract("Eerste zin hier. Tweede zin die er echt niet meer bij past.", { maxLength: 30, minLength: 5 }) ===
		"Eerste zin hier."
);
ok(
	"takes two sentences when the first is very short",
	wikimedia.cleanExtract("Kort. Daarna een tweede zin die de boel aanvult.", { maxLength: 200, minLength: 45 }).startsWith("Kort. Daarna")
);

console.log("lib/translate");
ok("parses the gtx shape", translate.parseGoogleJson([[["Vertaald", "Translated", null]]]) === "Vertaald");
ok("parses the dict-chrome-ex shape", translate.parseGoogleJson(["", "Vertaald"]) === "Vertaald");
ok("parses a single-element list", translate.parseGoogleJson(["Vertaald"]) === "Vertaald");
ok("returns null for an empty answer", translate.parseGoogleJson([""]) === null);
const cacheKeyA = translate.cacheKey("en", "nl", "Hello world");
ok("cache keys are stable and language-aware", cacheKeyA === translate.cacheKey("en", "nl", "Hello world") && cacheKeyA !== translate.cacheKey("de", "nl", "Hello world"));

console.log("lib/wikidata");
const candidateRows = [
	{ item: { value: "http://www.wikidata.org/entity/Q1" }, date: { value: "1969-12-19T00:00:00Z" }, type: { value: "http://www.wikidata.org/entity/Q134556" }, sitelinks: { value: "7" } },
	{ item: { value: "http://www.wikidata.org/entity/Q2" }, date: { value: "1950-01-01T00:00:00Z" }, type: { value: "http://www.wikidata.org/entity/Q482994" }, sitelinks: { value: "12" } },
];
const candidates = wikidata.candidatesFromBindings(candidateRows);
ok("reads candidates (with sitelinks)", candidates.length === 2 && candidates[0].sitelinks === 7);
ok("parses month and day from the ISO date", candidates[0].month === 12 && candidates[0].day === 19 && candidates[0].year === 1969);

const enrichRows = [
	{
		item: { value: "http://www.wikidata.org/entity/Q1" },
		itemLabel: { value: "Wild Ones" },
		date: { value: "2011-12-19T00:00:00Z" },
		prec: { value: "11" },
		type: { value: "http://www.wikidata.org/entity/Q134556" },
		typeLabel: { value: "single" },
		artistLabel: { value: "Flo Rida" },
		sitelinks: { value: "16" },
		enTitle: { value: "https://en.wikipedia.org/wiki/Wild_Ones_(Flo_Rida_song)" },
	},
	{
		item: { value: "http://www.wikidata.org/entity/Q3" },
		itemLabel: { value: "Jaartal-only" },
		date: { value: "1969-01-01T00:00:00Z" },
		prec: { value: "9" },
		type: { value: "http://www.wikidata.org/entity/Q482994" },
	},
];
const enriched = wikidata.itemsFromBindings(enrichRows);
ok("drops year-precision dates (1 January junk)", enriched.length === 1 && enriched[0].qid === "Q1");
ok("keeps the day-precise release", enriched[0].month === 12 && enriched[0].day === 19 && enriched[0].year === 2011);
ok(
	"reads the artist, the type and the article",
	enriched[0].artist === "Flo Rida" && enriched[0].releaseKind === "single" && enriched[0].enTitle === "Wild Ones (Flo Rida song)"
);
ok("strips a disambiguation suffix from the title", wikidata.displayTitle("Wild Ones (single)") === "Wild Ones");
ok("treats a bare QID as no title", wikidata.displayTitle("Q12345") === null);
ok(
	"builds a Dutch sentence from labels",
	wikidata.templateSentence({ releaseWord: "de single", displayTitle: "Wild Ones", artist: "Flo Rida" }) ===
		"Flo Rida brengt de single 'Wild Ones' uit."
);
ok(
	"prefers an article, then notability, then recency",
	wikidata
		.selectPerDay(
			[
				{ month: 12, day: 19, year: 1999, sitelinks: 30 },
				{ month: 12, day: 19, year: 2011, sitelinks: 5, enTitle: "X" },
				{ month: 12, day: 19, year: 2019, sitelinks: 9 },
			],
			{ perDay: 2 }
		)
		.map((item) => item.year)
		.join() === "2011,1999"
);
ok("caps per day", wikidata.selectPerDay(Array.from({ length: 50 }, (_, i) => ({ month: 5, day: 3, year: 2000 + i, sitelinks: 5 })), { perDay: 4 }).length === 4);
ok(
	"takes the Dutch article first when choosing text",
	wikidata.textCandidates({ nlTitle: "Wild Ones", enTitle: "Wild Ones (Flo Rida song)" })[0].lang === "nl"
);

console.log(`\n${checks} checks passed`);
