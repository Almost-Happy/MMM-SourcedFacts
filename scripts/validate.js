#!/usr/bin/env node
"use strict";

/**
 * Validate the bundled dataset and (optionally) prove the sources resolve.
 *
 *   node scripts/validate.js                # offline checks only
 *   node scripts/validate.js --check-urls 25
 *   node scripts/validate.js en --check-urls 10
 *
 * Offline checks: required fields, duplicate texts, length bounds, wikipedia
 * source URLs, coverage of all months. URL checks: HTTP 200 for a random
 * sample of sources, so a broken dataset is caught before it reaches the mirror.
 */

const pool = require("../lib/pool");
const tone = require("../lib/tone");
const w = require("../lib/wikimedia");
const nlwiki = require("../lib/nlwiki");

const args = process.argv.slice(2);
const urlIdx = args.indexOf("--check-urls");
const urlSamples = urlIdx >= 0 ? Number(args[urlIdx + 1] || 10) : 0;
const positional = args.filter((a, i) => !a.startsWith("--") && !(urlIdx >= 0 && i === urlIdx + 1));
const lang = positional[0] || "en";
const onlyMusic = args.includes("--only-music");
const withMusic = onlyMusic || args.includes("--music");

let problems = 0;
const fail = (msg) => {
	problems += 1;
	console.log("  FAIL " + msg);
};

function checkDataset(data) {
  console.log(`Dataset: ${data.file}`);
  console.log(`  ${data.facts.length} facts, lang ${data.lang}`);
  if (data.music) console.log(`  music facts merged in: ${data.music} (${data.musicFile ? data.musicFile.split("/").pop() : "-"})`);

  const seen = new Set();
  const months = new Set();
  const lengths = [];

  for (const fact of data.facts) {
    const short = String(fact.text || "").slice(0, 60);
    if (!fact.text || typeof fact.text !== "string") fail(`empty text`);
    if (!fact.source || !/^https:\/\/[a-z.-]+\.(wikipedia|wikimedia|wikidata)\.org\//.test(fact.source))
      fail(`no source URL: ${short}`);
    if (typeof fact.year !== "number") fail(`no year: ${short}`);
    if (fact.origin === "wikidata") {
      // Music facts: day-tagged, category 'muziek', and a translated one must
      // say where it was translated from.
      if (fact.section !== "muziek") fail(`music fact without section muziek: ${short}`);
      if (!fact.month || !fact.day) fail(`music fact without month/day: ${short}`);
      if (/wiki-translated$/.test(fact.sourceKind || "") && !fact.translatedFrom)
        fail(`translated fact without translatedFrom: ${short}`);
    }
    if (fact.text) {
      const len = fact.text.length;
      lengths.push(len);
      // 30 is deliberately low: a music one-liner like "Patience is een single
      // van Take That." is a fine fact, and the mirror's own maxLength cuts the
      // long end anyway.
      if (len < 30 || len > 300) fail(`length ${len} out of range: ${short}`);
      if (seen.has(fact.text)) fail(`duplicate: ${short}`);
      seen.add(fact.text);
    }
    if (fact.month) months.add(fact.month);
  }

  lengths.sort((a, b) => a - b);
  console.log(`  length min/median/max: ${lengths[0]} / ${lengths[Math.floor(lengths.length / 2)]} / ${lengths[lengths.length - 1]}`);
  console.log(`  months covered: ${months.size}/12`);

  const music = data.facts.filter((f) => f.origin === "wikidata");
  if (music.length) {
    const kinds = music.reduce((acc, f) => {
      acc[f.sourceKind] = (acc[f.sourceKind] || 0) + 1;
      return acc;
    }, {});
    console.log(`  music facts: ${music.length}, herkomst: ${JSON.stringify(kinds)}`);
  }

  const family = data.facts.filter((f) => tone.applyTone([f], { tone: "family" }).length === 1);
  console.log(
    `  survives tone 'family': ${family.length} (${((family.length / data.facts.length) * 100).toFixed(1)}%)`
  );
  if (family.length < 200) fail("fewer than 200 family-friendly facts left");
}

async function checkUrls(facts, count) {
  // Facts without an article title point at the wiki's date page itself; build
  // that page's title from month/day so the summary API can be asked about it.
  const picks = pool.sample(facts, count);
  let good = 0;
  for (const fact of picks) {
    const factLang = fact.lang || args.lang || "en";
    const title =
      fact.pageTitle ||
      fact.title ||
      (fact.month && fact.day ? `${fact.day} ${nlwiki.monthName(fact.month, factLang)}` : "");
    if (!title) {
      fail(`no title to check: ${fact.source}`);
      continue;
    }
    const res = await w.getJson(w.summaryUrl(factLang, title));
    if (res.json) good += 1;
    else fail(`source unreachable (${res.error}): ${fact.source}`);
  }
  console.log(`  ${good}/${picks.length} sources answered HTTP 200`);
}

(async () => {
  const loaded = pool.loadCurated(lang, { music: withMusic });
  if (!loaded.facts.length) {
    console.error(`No dataset found for '${lang}'. Run: node scripts/harvest.js ${lang}`);
    process.exit(2);
  }
  const data = onlyMusic
    ? Object.assign({}, loaded, { facts: loaded.facts.filter((fact) => fact.origin === "wikidata") })
    : loaded;
  checkDataset(data);
  if (urlSamples > 0) await checkUrls(data.facts, urlSamples);
  console.log(problems === 0 ? "\nOK" : `\n${problems} problem(s)`);
  process.exit(problems === 0 ? 0 : 1);
})();
