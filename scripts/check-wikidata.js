#!/usr/bin/env node
"use strict";

/**
 * Check the two-step Wikidata flow (candidate scan + enrichment) for one day,
 * and time it.  node scripts/check-wikidata.js [MM-DD] [--month]
 */

const w = require("../lib/wikimedia");
const wd = require("../lib/wikidata");

async function sparql(query, label) {
	const started = Date.now();
	const res = await w.getJsonRetry(wd.sparqlUrl(query), { attempts: 3, retryDelayMs: 8000, timeout: 120000 });
	const seconds = ((Date.now() - started) / 1000).toFixed(1);
	if (!res.json) {
		console.log(`${label}: MISLUKT na ${seconds}s -> ${JSON.stringify(res).slice(0, 200)}`);
		return null;
	}
	const rows = (res.json.results && res.json.results.bindings) || [];
	console.log(`${label}: ${seconds}s, ${rows.length} rijen`);
	return rows;
}

(async () => {
	const arg = (process.argv[2] || "12-19").split("-").map(Number);
	const [month, day] = arg.length === 2 ? arg : [arg[0], null];

	const candidateRows = await sparql(wd.candidatesQuery(month), `kandidaten maand ${month}`);
	if (!candidateRows) process.exit(1);

	const candidates = wd.candidatesFromBindings(candidateRows);
	const forDay = day ? candidates.filter((c) => c.day === day && c.day !== 1) : candidates.filter((c) => c.day !== 1);
	console.log(`kandidaten: ${candidates.length}, waarvan dag ${day || "(alle)"} en niet-1e: ${forDay.length}`);

	const picked = day ? forDay : forDay.filter((c) => c.day === new Date().getDate());
	const wanted = wd.batch(picked.slice(0, day ? 120 : 60).map((c) => c.qid), 60);
	let all = [];
	for (const [i, group] of wanted.entries()) {
		const rows = await sparql(wd.enrichQuery(group), `verrijking batch ${i + 1} (${group.length} QID's)`);
		if (rows) all = all.concat(wd.itemsFromBindings(rows));
	}

	const items = all.map((item) => {
		const cand = picked.find((c) => c.qid === item.qid);
		return cand ? Object.assign({}, item, { month: cand.month, day: cand.day }) : item;
	}).filter((item) => item.month && item.day);

	console.log(`verrijkt: ${items.length} items met dag-precisie`);
	const selection = wd.selectPerDay(items, { perDay: 20 }).sort((a, b) => (b.year || 0) - (a.year || 0));
	console.log(`\nselectie (${selection.length}):`);
	for (const it of selection) {
		console.log(
			`  ${it.year} | ${String(it.artist || "?").slice(0, 22).padEnd(22)} | ${String(it.releaseKind || "?").padEnd(6)} | ` +
				`${String(it.displayTitle || it.qid).slice(0, 28).padEnd(28)} | sl=${String(it.sitelinks).padStart(3)} | ` +
				`nl=${it.nlTitle ? "J" : "-"} en=${it.enTitle ? "J" : "-"}`
		);
	}
	console.log("\nsjabloon-voorbeelden:");
	for (const it of selection.slice(0, 4)) console.log("  ", wd.templateSentence(it));
})();
