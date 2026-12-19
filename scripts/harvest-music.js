#!/usr/bin/env node
"use strict";

/**
 * Harvest music-release facts from Wikidata and write them as a Dutch fact set.
 *
 *   node scripts/harvest-music.js                    # all 366 days (~1-2 h)
 *   node scripts/harvest-music.js --month 12         # one month
 *   node scripts/harvest-music.js --day 12-19        # one day
 *   node scripts/harvest-music.js --translator none   # Dutch templates only
 *
 * Every fact: a release (album, studio album, EP, single, song) whose
 * publication date in Wikidata has DAY precision. The sentence is real prose
 * from nl.wikipedia when it exists, otherwise an English (or German) summary
 * translated to Dutch, otherwise a Dutch sentence built from the Wikidata
 * labels. The source line always points at the article the text came from, so
 * the fact stays checkable, and translated facts say so.
 *
 * Resumable by design: progress (per day) and every finished fact live in
 * cache/harvest-music-state.json, summaries in cache/summaries.json and
 * translations in cache/translations.json. Kill it and re-run: it continues.
 */

const fs = require("node:fs");
const path = require("node:path");
const w = require("../lib/wikimedia");
const wd = require("../lib/wikidata");
const translateLib = require("../lib/translate");

const ROOT = path.join(__dirname, "..");
const STATE_FILE = path.join(ROOT, "cache", "harvest-music-state.json");
const SUMMARY_CACHE = path.join(ROOT, "cache", "summaries.json");
const DEFAULT_OUT = path.join(ROOT, "facts", "sourced-music-nl.json");

function parseArgs(argv) {
	const out = {
		months: null,
		days: null,
		perDay: 20,
		enrichPerDay: 80,
		minSitelinks: 3,
		minYear: 1950,
		translator: process.env.SF_TRANSLATOR || "google",
		out: DEFAULT_OUT,
		lang: "nl",
		sleepMs: 250,
		writeEvery: 10,
		budgetSeconds: 0,
		force: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const next = () => argv[++i];
		if (arg === "--month") out.months = String(next()).split(",").map(Number);
		else if (arg === "--day") out.days = String(next()).split(",").map((d) => d.split("-").map(Number));
		else if (arg === "--per-day") out.perDay = Number(next());
		else if (arg === "--enrich-per-day") out.enrichPerDay = Number(next());
		else if (arg === "--min-sitelinks") out.minSitelinks = Number(next());
		else if (arg === "--min-year") out.minYear = Number(next());
		else if (arg === "--translator") out.translator = next();
		else if (arg === "--write-every") out.writeEvery = Number(next());
		else if (arg === "--budget-seconds") out.budgetSeconds = Number(next());
		else if (arg === "--out") out.out = path.resolve(next());
		else if (arg === "--lang") out.lang = next();
		else if (arg === "--sleep") out.sleepMs = Number(next());
		else if (arg === "--force") out.force = true;
		else if (arg === "--help") {
			console.log(fs.readFileSync(__filename, "utf8").split("*/")[0]);
			process.exit(0);
		}
	}
	return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dayKey = (month, day) => `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/**
 * Harvest the current month first, so today's facts exist within minutes
 * instead of after a two-hour run that starts in January.
 */
function orderMonths(current, days) {
	if (days && days.length) {
		const wanted = Array.from(new Set(days.map(([month]) => month)));
		return wanted.concat(Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => !wanted.includes(m)));
	}
	const rest = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => m !== current);
	return [current].concat(rest);
}

function readJson(file, fallback) {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8"));
	} catch (err) {
		return fallback;
	}
}

function writeJson(file, value) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(value));
}

function loadState(options) {
	if (options.force) return { doneDays: {}, facts: {}, stats: {} };
	const state = readJson(STATE_FILE, null);
	if (!state || typeof state !== "object") return { doneDays: {}, facts: {}, stats: {} };
	return { doneDays: state.doneDays || {}, facts: state.facts || {}, stats: state.stats || {} };
}

function saveState(state) {
	writeJson(STATE_FILE, state);
}

/** Wikipedia summary, cached on disk (keyed by lang + title). */
async function cachedSummary(lang, title, cache) {
	const key = `${lang}:${title}`;
	if (cache[key]) return cache[key];
	const res = await w.pageSummary(lang, title);
	cache[key] = res.error ? { error: res.error } : { extract: res.extract, title: res.title };
	writeJson(SUMMARY_CACHE, cache);
	return cache[key];
}

/** Build the Dutch sentence for one selected item. */
async function buildText(item, options, caches) {
	const attempts = [];
	if (item.nlTitle && options.lang === "nl") attempts.push({ lang: "nl", title: item.nlTitle, translate: false });
	if (item.enTitle) attempts.push({ lang: "en", title: item.enTitle, translate: true });
	if (item.deTitle) attempts.push({ lang: "de", title: item.deTitle, translate: true });

	for (const attempt of attempts) {
		const summary = await cachedSummary(attempt.lang, attempt.title, caches.summaries);
		if (!summary || summary.error) continue;
		let text = summary.extract;
		let translatedFrom = null;
		if (attempt.translate) {
			const result = await translateLib.translate(text, {
				translator: options.translator,
				from: attempt.lang,
				to: options.lang,
				cache: caches.translations,
				cacheFile: translateLib.CACHE_FILE,
			});
			if (!result.text) continue;
			text = result.text;
			translatedFrom = attempt.lang;
		}
		// Dates in the prose are reduced to a year (they can contradict ours) and
		// the result is trimmed to mirror length without cutting a word in half.
		text = w.cleanExtract(w.normalizeFactText(text), { maxLength: 200, minLength: 35 });
		if (!text || text.length < 35 || text.length > 220) continue;
		return {
			text,
			title: summary.title || attempt.title,
			pageTitle: attempt.title,
			source: `https://${attempt.lang}.wikipedia.org/wiki/${encodeURIComponent(attempt.title)}`,
			sourceKind: attempt.translate ? `${attempt.lang}wiki-translated` : `${attempt.lang}wiki`,
			translatedFrom,
		};
	}

	const template = wd.templateSentence(item);
	if (!template) return null;
	const linkTitle = item.nlTitle || item.enTitle || null;
	const linkLang = item.nlTitle ? "nl" : "en";
	return {
		text: template,
		title: item.displayTitle || item.label,
		pageTitle: linkTitle,
		source: linkTitle
			? `https://${linkLang}.wikipedia.org/wiki/${encodeURIComponent(linkTitle)}`
			: `https://www.wikidata.org/wiki/${item.qid}`,
		sourceKind: linkTitle ? "wikidata-template" : "wikidata",
		translatedFrom: null,
	};
}

async function sparql(query, label, options) {
	const res = await w.getJsonRetry(wd.sparqlUrl(query), { attempts: 4, retryDelayMs: 10000, timeout: 180000 });
	if (!res.json) {
		console.log(`  ! ${label}: ${res.error} (${JSON.stringify(res).slice(0, 120)})`);
		return null;
	}
	return (res.json.results && res.json.results.bindings) || [];
}

async function harvestDay(month, day, candidates, options, caches) {
	const key = dayKey(month, day);
	const ranked = candidates
		.slice()
		.sort((a, b) => (b.sitelinks || 0) - (a.sitelinks || 0))
		.slice(0, options.enrichPerDay);

	let items = [];
	for (const group of wd.batch(ranked.map((c) => c.qid), 60)) {
		const rows = await sparql(wd.enrichQuery(group, { lang: options.lang }), `verrijking ${key}`, options);
		if (!rows) continue;
		// Day precision is only in doubt for items dated the 1st (year/month
		// precision is stored as YYYY-01-01 / YYYY-MM-01); itemsFromBindings
		// requires `wikibase:timePrecision >= 11`.
		items = items.concat(wd.itemsFromBindings(rows));
		await sleep(options.sleepMs);
	}

	const onThisDay = items.filter((item) => item.month === month && item.day === day && item.displayTitle);
	const selected = wd.selectPerDay(onThisDay.map((item) => Object.assign({}, item, { month, day })), {
		perDay: options.perDay,
	});

	const facts = [];
	for (const item of selected) {
		const built = await buildText(item, options, caches);
		if (!built) continue;
		facts.push({
			text: built.text,
			year: item.year,
			title: built.title,
			pageTitle: built.pageTitle,
			source: built.source,
			sourceKind: built.sourceKind,
			translatedFrom: built.translatedFrom || undefined,
			section: "muziek",
			month,
			day,
			lang: options.lang,
			origin: "wikidata",
			item: item.qid,
			artist: item.artist || undefined,
			releaseKind: item.releaseKind || undefined,
		});
		await sleep(options.sleepMs);
	}
	return { facts, considered: onThisDay.length };
}

/** Write the dataset from whatever is in the state; run repeatedly during the harvest. */
function writeOutput(state, options, monthsDone) {
	const facts = Object.values(state.facts).sort(
		(a, b) => a.month - b.month || a.day - b.day || (b.year || 0) - (a.year || 0)
	);
	const counters = facts.reduce(
		(acc, fact) => {
			acc.total++;
			acc[fact.sourceKind] = (acc[fact.sourceKind] || 0) + 1;
			return acc;
		},
		{ total: 0 }
	);

	const payload = {
		$comment:
			"Muziekfeiten: releases (album, studioalbum, ep, single, nummer) met een publicatiedatum op dag-precisie in Wikidata. Tekst is de samenvatting van het nl.wikipedia-artikel, anders een vertaalde en/de-samenvatting (translatedFrom), anders een Nederlandse zin uit de Wikidata-labels. Bron = het artikel waar de tekst vandaan komt. Opnieuw genereren: node scripts/harvest-music.js",
		generated: new Date().toISOString(),
		lang: options.lang,
		source: "wikidata",
		origin: "wikidata",
		license: "CC BY-SA 4.0 (Wikipedia-teksten) / CC0 (Wikidata)",
		monthsCovered: monthsDone,
		counters,
		count: facts.length,
		facts,
	};
	fs.mkdirSync(path.dirname(options.out), { recursive: true });
	fs.writeFileSync(options.out, JSON.stringify(payload));
	return { facts, counters };
}

(async function main() {
	const options = parseArgs(process.argv.slice(2));
	const state = loadState(options);
	const caches = {
		summaries: readJson(SUMMARY_CACHE, {}),
		translations: translateLib.loadCache(translateLib.CACHE_FILE),
	};

	const months = options.months || orderMonths(new Date().getMonth() + 1, options.days);
	console.log(`# muziek-releases uit Wikidata: ${months.length} maand(en), per dag ${options.perDay} feiten, vertaler '${options.translator}'`);
	console.log(`# orde: ${months.join(", ")}`);
	console.log(`# al klaar: ${Object.keys(state.doneDays).length} dagen, ${Object.keys(state.facts).length} feiten in de staat`);

	let sinceWrite = 0;
	let budgetHit = false;
	const startedAt = Date.now();
	const budgetMs = options.budgetSeconds > 0 ? options.budgetSeconds * 1000 : 0;
	const monthsDone = new Set(months.filter((month) => Object.keys(state.doneDays).some((key) => Number(key.slice(0, 2)) === month)));
	for (const month of months) {
		if (budgetHit) break;
		let daysToDo = null;
		if (options.days) daysToDo = options.days.filter(([m]) => m === month).map(([, d]) => d);
		else daysToDo = Array.from({ length: 31 }, (_, i) => i + 1);

		daysToDo = daysToDo.filter((day) => !state.doneDays[dayKey(month, day)]);
		if (!daysToDo.length) continue;

		const rows = await sparql(
			wd.candidatesQuery(month, { minYear: options.minYear, minSitelinks: options.minSitelinks }),
			`kandidaten maand ${month}`,
			options
		);
		if (!rows) continue;

		const all = wd.candidatesFromBindings(rows);
		const byDay = new Map();
		for (const candidate of all) {
			const key = dayKey(candidate.month, candidate.day);
			if (!byDay.has(key)) byDay.set(key, []);
			byDay.get(key).push(candidate);
		}
		console.log(`maand ${month}: ${all.length} kandidaten, ${daysToDo.length} dagen te doen`);

		for (const day of daysToDo) {
			// A time budget lets a cron job finish the harvest in chunks instead
			// of depending on one long-lived process.
			if (budgetMs && Date.now() - startedAt > budgetMs) {
				budgetHit = true;
				console.log(`  (tijdbudget van ${options.budgetSeconds}s bereikt — opnieuw starten gaat verder)`);
				break;
			}
			const candidates = byDay.get(dayKey(month, day)) || [];
			if (!candidates.length) {
				state.doneDays[dayKey(month, day)] = { empty: true };
				continue;
			}
			const { facts, considered } = await harvestDay(month, day, candidates, options, caches);
			for (const fact of facts) state.facts[fact.item] = fact;
			state.doneDays[dayKey(month, day)] = { facts: facts.length, considered };
			saveState(state);
			monthsDone.add(month);
			console.log(
				`  ${dayKey(month, day)}: ${facts.length} feiten (uit ${considered} dag-precieze items, ${candidates.length} kandidaten) — totaal ${Object.keys(state.facts).length}`
			);
			// Write the dataset as we go: a killed run (or a crash) leaves a
			// usable file behind, and this file is what the mirror reads.
			if (++sinceWrite >= options.writeEvery) {
				sinceWrite = 0;
				const partial = writeOutput(state, options, monthsDone.size);
				console.log(`  (tussentijds weggeschreven: ${partial.facts.length} feiten -> ${path.relative(ROOT, options.out)})`);
			}
			await sleep(options.sleepMs);
		}
		translateLib.saveCache(caches.translations, translateLib.CACHE_FILE);
		writeJson(SUMMARY_CACHE, caches.summaries);
	}

	const { facts, counters } = writeOutput(state, options, monthsDone.size);
	console.log(`\n${facts.length} muziekfeiten -> ${path.relative(ROOT, options.out)}`);
	console.log("herkomst:", JSON.stringify(counters));
	const missing = 366 - Object.keys(state.doneDays).length;
	if (missing > 0) console.log(`nog ${missing} dagen te gaan — opnieuw starten gaat verder waar dit stopte`);
})();
