#!/usr/bin/env node
"use strict";

/**
 * Exercise node_helper.serve() end-to-end with stubbed MagicMirror modules:
 * proves the dateScope + category options reach the batch, the stats and the
 * log line. No mirror, no network needed.
 *
 *   node scripts/check-helper.js
 */

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-stubs-"));
fs.writeFileSync(
	path.join(stubDir, "node_helper.js"),
	`module.exports = { create: (definition) => {
		const instance = Object.create(definition);
		instance.sent = [];
		instance.sendSocketNotification = function (notification, payload) {
			this.sent.push({ notification, payload });
		};
		return instance;
	} };`
);
fs.writeFileSync(
	path.join(stubDir, "logger.js"),
	`module.exports = {
		info: (...a) => console.log("INFO", ...a),
		warn: (...a) => console.log("WARN", ...a),
		error: (...a) => console.log("ERROR", ...a),
	};`
);
process.env.NODE_PATH = stubDir + (process.env.NODE_PATH ? ":" + process.env.NODE_PATH : "");
require("node:module").Module._initPaths();

const helper = require("../node_helper");

let failures = 0;
function check(label, condition, detail) {
	if (condition) {
		console.log(`  ok  ${label}`);
	} else {
		failures++;
		console.log(`  FAIL ${label}${detail ? " -> " + detail : ""}`);
	}
}

/** Run one serve() with the given config and return its payload. */
function serveWith(config) {
	const instance = Object.create(helper);
	instance.config = null;
	instance.liveFacts = [];
	instance.liveOrigin = "none";
	instance.lastFetchDate = null;
	instance.lastFetchAt = 0;
	instance.watchTimer = null;
	instance.categoryWarningShown = false;
	instance.feedUnsupported = false;
	instance.sent = [];
	instance.sendSocketNotification = function (notification, payload) {
		this.sent.push({ notification, payload });
	};
	instance.config = config;
	instance.liveFacts = config.__live || [];
	instance.liveOrigin = config.__live && config.__live.length ? "network" : "none";
	instance.serve();
	const payload = instance.sent[0] && instance.sent[0].payload;
	return payload;
}

const base = { source: "hybrid", lang: "nl", tone: "family", maxLength: 175, batchSize: 400 };

console.log("dateScope 'day' (mirror config)");
let p = serveWith(Object.assign({}, base, { dateScope: "day" }));
check("sends a batch", p && p.facts.length > 0, p && p.facts.length);
check("stats.scope is day", p.stats.scope === "day");
check("scopeLabel is vandaag", p.stats.scopeLabel === "vandaag");
check(
	"every fact is from 19 December",
	p.facts.every((f) => f.month === 12 && f.day === 19),
	JSON.stringify(p.facts.find((f) => !(f.month === 12 && f.day === 19)))
);
check("no fact exceeds maxLength", p.facts.every((f) => f.text.length <= 175));
check("Dutch categories are reported", Array.isArray(p.stats.availableCategories) && p.stats.availableCategories.length >= 10);

console.log("source 'onthisday' is strict");
p = serveWith(Object.assign({}, base, { dateScope: "day", source: "onthisday" }));
check("every fact is from 19 December", p.facts.every((f) => f.month === 12 && f.day === 19));
check("no other dates leak in", new Set(p.facts.map((f) => `${f.month}-${f.day}`)).size === 1, [...new Set(p.facts.map((f) => `${f.month}-${f.day}`))].join());
check("the batch is the whole day pool (no year filler)", p.facts.length === p.stats.total, `${p.facts.length} vs ${p.stats.total}`);
check("stats.liveOrigin is dataset-today for nl", p.stats.liveOrigin === "dataset-today", p.stats.liveOrigin);

console.log("dateScope 'dayOfMonth'");
p = serveWith(Object.assign({}, base, { dateScope: "dayOfMonth" }));
check("every fact is from a 19th", p.facts.every((f) => f.day === 19));
check("bigger pool than an exact day", p.stats.total > 200, p.stats.total);
check("scopeLabel mentions the 19th", /19e/.test(p.stats.scopeLabel));

console.log("dateScope 'month'");
p = serveWith(Object.assign({}, base, { dateScope: "month" }));
check("every fact is from December", p.facts.every((f) => f.month === 12));
check("scopeLabel is the month", p.stats.scopeLabel === "maand december");

console.log("dateScope 'any'");
p = serveWith(Object.assign({}, base, { dateScope: "any" }));
check("mixes the whole year again", new Set(p.facts.map((f) => f.month)).size > 3);
check("scopeLabel says the whole year", p.stats.scopeLabel === "hele jaar");

console.log("categories");
p = serveWith(Object.assign({}, base, { dateScope: "month", categories: ["sport"] }));
check("only sport survives", p.facts.every((f) => f.section === "sport"), JSON.stringify(p.facts[0]));
check("stats echoes the category", p.stats.categories.join() === "sport");
p = serveWith(Object.assign({}, base, { dateScope: "month", categories: "sport,muziek" }));
check("a comma string works", p.facts.every((f) => ["sport", "muziek"].includes(f.section)));
p = serveWith(Object.assign({}, base, { dateScope: "month", categories: ["sports", "Music"] }));
check("English aliases work", p.facts.every((f) => ["sport", "muziek"].includes(f.section)));
p = serveWith(Object.assign({}, base, { dateScope: "month", excludeCategories: ["politiek", "oorlog"] }));
check("excludeCategories removes them", !p.facts.some((f) => ["politiek", "oorlog"].includes(f.section)));
p = serveWith(Object.assign({}, base, { dateScope: "month", categories: ["sportje"] }));
check("an unknown category is reported, not hidden", p.stats.unknownCategories.join() === "sportje");
p = serveWith(Object.assign({}, base, { dateScope: "month", categories: ["bowlen", "kegelen"] }));
check("all-unknown still serves facts (filter ignored)", p.facts.length > 0);

console.log("English data has no categories");
p = serveWith({ source: "hybrid", lang: "en", tone: "family", maxLength: 175, batchSize: 400, dateScope: "day", categories: ["sport"] });
check("category filter is reported as ignored", p.stats.categoriesIgnored === true);
check("facts are still served", p.facts.length > 0);

console.log("music dataset merge");
p = serveWith(Object.assign({}, base, { dateScope: "day", music: true }));
if (p.stats.music > 0) {
	check("music facts are merged in", p.stats.music > 100, p.stats.music);
	check("stats names the music dataset", /sourced-music-nl\.json/.test(p.stats.musicDataset || ""), p.stats.musicDataset);
	const music = p.facts.filter((f) => f.origin === "wikidata");
	check("the batch mixes music facts in", music.length > 0, music.length);
	check("music facts sit in this day", music.every((f) => f.month === 12 && f.day === 19));
	check("music facts carry section muziek", music.every((f) => f.section === "muziek"));
	check(
		"muziek is an available category",
		p.stats.availableCategories.some((c) => c.name === "muziek")
	);
	const onlyMusic = serveWith(Object.assign({}, base, { dateScope: "day", music: true, categories: ["muziek"] }));
	check("categories: ['muziek'] turns the bar into music only", onlyMusic.facts.every((f) => f.section === "muziek"), onlyMusic.facts.length);
	check("that music-only batch is not empty", onlyMusic.facts.length > 0);
	const without = serveWith(Object.assign({}, base, { dateScope: "day", music: false }));
	check("music: false leaves the music facts out", !without.facts.some((f) => f.origin === "wikidata"));
} else {
	console.log("  (geen muziekdataset — node scripts/harvest-music.js)");
}

console.log("deprecated todayOnly");
p = serveWith(Object.assign({}, base, { dateScope: undefined, todayOnly: true }));
check("todayOnly true behaves like dateScope day", p.stats.scope === "day");

console.log("unknown dateScope");
p = serveWith(Object.assign({}, base, { dateScope: "weekdag" }));
check("falls back to day", p.stats.scope === "day");
check("still serves a batch", p.facts.length > 0);

fs.rmSync(stubDir, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nhelper checks passed");
process.exit(failures ? 1 : 0);
