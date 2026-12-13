#!/usr/bin/env node
"use strict";

/**
 * End-to-end check of the live path: fetch today's feed, compose the batch the
 * frontend would receive, and print what a mirror would actually show.
 *
 *   node scripts/livecheck.js [lang]
 */

const path = require("node:path");
const feed = require("../lib/feed");
const pool = require("../lib/pool");
const tone = require("../lib/tone");

(async () => {
	const lang = process.argv[2] || "en";
	const moduleDir = path.join(__dirname, "..");

	const today = await feed.getToday(moduleDir, lang, { force: true });
	console.log(`feed origin: ${today.origin}${today.error ? " (" + today.error + ")" : ""}`);
	console.log(`facts for today: ${today.facts.length}`);

	const curated = pool.loadCurated(lang);
	const filteredCurated = tone.applyTone(curated.facts, { tone: "family" });
	const filteredLive = tone.applyTone(today.facts, { tone: "family" });
	console.log(`after tone 'family': ${filteredLive.length} live, ${filteredCurated.length} dataset`);

	const batch = pool.composePool({
		source: "hybrid",
		curated: filteredCurated,
		live: filteredLive,
		batchSize: 400,
		maxLength: 220,
	});
	console.log(`batch: ${batch.length} facts\n`);

	for (const fact of batch.slice(0, 6)) {
		console.log(`  ${pool.formatFact(fact)}`);
		console.log(`    ↳ ${pool.sourceLabel(fact)} — ${fact.source}`);
	}
	console.log(`\ncache file: ${feed.cacheFile(moduleDir, lang)}`);
})();
