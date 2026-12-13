#!/usr/bin/env node
"use strict";

/**
 * Rewrite the bundled dataset with the current text-cleaning rules, without
 * refetching anything. Use after changing the cleanup regex in lib/wikimedia.js:
 *
 *   node scripts/reclean.js
 *
 * It only touches the `text` field, drops entries that lost text or fell outside
 * the length bounds, and de-duplicates again.
 */

const fs = require("node:fs");
const path = require("node:path");

const FACT_DIR = path.join(__dirname, "..", "facts");

function cleanText(text) {
	return String(text || "")
		.replace(/\s+/g, " ")
		.replace(/\s*\([^)]*\b(?:pictured|depicted|listen)\b[^)]*\)/gi, "")
		.trim();
}

for (const name of fs.readdirSync(FACT_DIR).filter((f) => /^sourced-.*\.json$/.test(f))) {
	const file = path.join(FACT_DIR, name);
	const data = JSON.parse(fs.readFileSync(file, "utf8"));
	const seen = new Set();
	const facts = [];

	for (const fact of data.facts) {
		const text = cleanText(fact.text);
		if (!text || text.length < 40 || text.length > 300) continue;
		const key = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
		if (seen.has(key)) continue;
		seen.add(key);
		facts.push(Object.assign({}, fact, { text }));
	}

	data.facts = facts;
	data.count = facts.length;
	data.recleaned = new Date().toISOString();
	fs.writeFileSync(file, JSON.stringify(data, null, 1));
	console.log(`${name}: ${data.facts.length} facts`);
}
