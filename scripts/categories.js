#!/usr/bin/env node
"use strict";

/**
 * List the categories (rubrieken) in a dataset with counts, so a config can
 * name the ones it wants. Also shows what a given dateScope would yield today.
 *
 *   node scripts/categories.js            # nl dataset
 *   node scripts/categories.js en
 *   node scripts/categories.js nl --scope month
 */

const path = require("node:path");
const pool = require("../lib/pool");
const tone = require("../lib/tone");

const args = process.argv.slice(2);
const lang = (args[0] && !args[0].startsWith("--") ? args[0] : "nl").toLowerCase();
const scopeArgIndex = args.indexOf("--scope");
const scope = pool.normalizeDateScope(scopeArgIndex >= 0 ? args[scopeArgIndex + 1] : "day");

const dataset = pool.loadCurated(lang);
if (!dataset.facts.length) {
	console.error(`geen dataset voor '${lang}'`);
	process.exit(1);
}

const now = new Date();
const month = now.getMonth() + 1;
const day = now.getDate();
const options = { scope, month, day, categories: [], excludeCategories: [] };

console.log(`dataset: ${path.basename(dataset.file)} (${dataset.facts.length} feiten, lang ${dataset.lang})`);
console.log(`dateScope '${scope}' op ${day}-${month}: ${pool.filterFacts(dataset.facts, options).length} feiten\n`);

const counts = pool.availableCategories(dataset.facts);
if (!counts.length) {
	console.log("geen rubrieken in dit dataset (kies lang nl)");
	process.exit(0);
}

const kept = tone.applyTone(dataset.facts, { tone: "family" });
const keptByCategory = new Map();
for (const fact of kept) {
	const name = pool.normalizeCategory(fact.section);
	keptByCategory.set(name, (keptByCategory.get(name) || 0) + 1);
}

console.log("rubriek                        totaal  tone:family  vandaag-in-bereik");
for (const { name, count } of counts) {
	const inScope = pool.filterFacts(kept.filter((f) => pool.normalizeCategory(f.section) === name), options).length;
	console.log(
		`${name.padEnd(30)} ${String(count).padStart(7)} ${String(keptByCategory.get(name) || 0).padStart(13)} ${String(inScope).padStart(18)}`
	);
}
