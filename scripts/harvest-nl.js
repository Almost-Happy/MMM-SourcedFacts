#!/usr/bin/env node
"use strict";

/**
 * Harvest Dutch facts from nl.wikipedia's own date pages ("13 december" →
 * section "Gebeurtenissen"). Native Dutch, no machine translation, every entry
 * keeps a source URL (the most specific linked article, or the date page).
 *
 *   node scripts/harvest-nl.js            # nl.wikipedia, all 366 days
 *   node scripts/harvest-nl.js --limit 5  # first 5 days (smoke test)
 *
 * Output: facts/sourced-nl.json
 */

const fs = require("node:fs");
const path = require("node:path");
const w = require("../lib/wikimedia");
const nlwiki = require("../lib/nlwiki");

const OUT = path.join(__dirname, "..", "facts", "sourced-nl.json");
const LANG = "nl";
const DELAY_MS = 120;
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalize(text) {
	return String(text).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

(async () => {
	const args = process.argv.slice(2);
	const limitIdx = args.indexOf("--limit");
	const limit = limitIdx >= 0 ? Number(args[limitIdx + 1] || 0) : 0;

	const facts = [];
	let done = 0;
	let failed = 0;

	for (let month = 1; month <= 12; month++) {
		for (let day = 1; day <= DAYS_IN_MONTH[month - 1]; day++) {
			const page = `${day} ${nlwiki.monthName(month, LANG)}`;
			const res = await w.getJsonRetry(w.wikitextUrl(LANG, page), { attempts: 3, retryDelayMs: 2000 });
			done++;
			if (!res.json || !res.json.parse || !res.json.parse.wikitext) {
				failed++;
				process.stderr.write(`  ${page}: ${res.error || "geen wikitext"}\n`);
			} else {
				const got = nlwiki.factsFromDatePage(res.json.parse.wikitext, month, day, LANG);
				facts.push(...got);
				if (limit && facts.length > 0 && done >= limit) break;
			}
			if (done % 25 === 0) process.stderr.write(`  ${done}/366 dagen, ${facts.length} feiten\n`);
			await sleep(DELAY_MS);
		}
		if (limit && done >= limit) break;
	}

	// dedupe on text, keep the first occurrence
	const seen = new Set();
	const unique = [];
	for (const fact of facts) {
		const key = normalize(fact.text);
		if (!key || seen.has(key)) continue;
		seen.add(key);
		unique.push(fact);
	}
	unique.sort((a, b) => (a.month - b.month) || (a.day - b.day) || (a.year - b.year));

	const payload = {
		$comment:
			"Feiten in het Nederlands, uit de 'Gebeurtenissen'-sectie van de nl.wikipedia datum-pagina's (CC BY-SA 4.0). source = het meest specifieke gelinkte artikel, of de datum-pagina zelf. Opnieuw genereren: node scripts/harvest-nl.js",
		generated: new Date().toISOString(),
		lang: LANG,
		license: "CC BY-SA 4.0",
		count: unique.length,
		facts: unique,
	};

	fs.mkdirSync(path.dirname(OUT), { recursive: true });
	// compact on purpose: the dataset is ~13k entries and pretty-printing adds ~30%
	fs.writeFileSync(OUT, JSON.stringify(payload));
	process.stderr.write(`${unique.length} unieke NL-feiten (${failed} mislukte pagina's) -> ${OUT}\n`);
})();
