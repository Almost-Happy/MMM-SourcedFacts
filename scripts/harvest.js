#!/usr/bin/env node
"use strict";

/**
 * Harvest a sourced fact dataset from the Wikimedia "on this day" feed.
 *
 * Every fact keeps a Wikipedia article URL as its source, so nothing in the
 * dataset is unverifiable prose. Run it again whenever you want a fresh pool:
 *
 *   node scripts/harvest.js                 # en, all days
 *   node scripts/harvest.js en de fr        # several languages
 *   node scripts/harvest.js en 1-31 1       # January only
 *
 * Output: facts/sourced-<lang>.json
 */

const fs = require("fs");
const path = require("path");
const w = require("../lib/wikimedia");

const OUT_DIR = path.join(__dirname, "..", "facts");
const DELAY_MS = 150;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Days per month; February gets 29 so the leap day is covered too.
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function dedupe(facts) {
  const seen = new Set();
  const out = [];
  for (const fact of facts) {
    const key = fact.text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fact);
  }
  return out;
}

async function harvestLang(lang) {
  const facts = [];
  let requests = 0;
  let failed = 0;

  for (let month = 1; month <= 12; month++) {
    for (let day = 1; day <= DAYS_IN_MONTH[month - 1]; day++) {
      const url = w.onThisDayUrl(lang, month, day);
      const res = await w.getJsonRetry(url, { attempts: 3, retryDelayMs: 2000 });
      requests++;
      if (!res.json) {
        failed++;
        process.stderr.write(`  ${lang} ${w.pad(month)}-${w.pad(day)}: ${res.error}\n`);
      } else {
        for (const fact of w.factsFromOnThisDay(res.json, lang)) {
          fact.month = month;
          fact.day = day;
          facts.push(fact);
        }
      }
      if (requests % 30 === 0) {
        process.stderr.write(`  ${lang}: ${requests}/366 dagen, ${facts.length} feiten\n`);
      }
      await sleep(DELAY_MS);
    }
  }

  const unique = dedupe(facts).filter((f) => f.year != null);
  const payload = {
    $comment:
      "Feiten met bron. Elke entry komt uit de Wikimedia 'on this day' feed (CC BY-SA 4.0); de source-URL is de Wikipedia-pagina waar het feit op rust. Regenereer met: node scripts/harvest.js " +
      lang,
    generated: new Date().toISOString(),
    lang,
    license: "CC BY-SA 4.0",
    count: unique.length,
    facts: unique,
  };
  const file = path.join(OUT_DIR, `sourced-${lang}.json`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // compact on purpose: these datasets run to thousands of entries
  fs.writeFileSync(file, JSON.stringify(payload));
  process.stderr.write(
    `${lang}: ${unique.length} unieke feiten (${failed} mislukte requests) -> ${file}\n`
  );
  return unique.length;
}

(async () => {
  const args = process.argv.slice(2);
  const langs = args.filter((a) => !/^[\d,-]+$/.test(a));
  const wanted = langs.length ? langs : ["en"];
  for (const lang of wanted) await harvestLang(lang);
})();
