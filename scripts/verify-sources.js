#!/usr/bin/env node
"use strict";

/**
 * Check that every fact's source article actually exists, and fall back to the
 * wiki's date page when it does not.
 *
 * Dutch date pages happily link to articles that do not exist yet (red links),
 * so a harvested source can be a 404. Existence is checked in batches of 50
 * titles via action=query, which is ~260 requests for the whole Dutch set.
 *
 *   node scripts/verify-sources.js nl
 */

const fs = require("node:fs");
const path = require("node:path");
const w = require("../lib/wikimedia");
const nlwiki = require("../lib/nlwiki");

const BATCH = 50;

function queryUrl(lang, titles) {
  const params = new URLSearchParams({
    action: "query",
    titles: titles.join("|"),
    prop: "info",
    format: "json",
    formatversion: "2",
  });
  return `https://${lang}.wikipedia.org/w/api.php?${params.toString()}`;
}

function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

(async () => {
  const lang = process.argv[2] || "nl";
  const file = path.join(__dirname, "..", "facts", `sourced-${lang}.json`);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));

  const articleFacts = data.facts.filter((f) => f.pageTitle && f.sourceKind !== "datepage");
  const titles = [...new Set(articleFacts.map((f) => f.pageTitle))];
  console.log(`${data.facts.length} feiten, ${titles.length} unieke bron-artikelen`);

  const missing = new Set();
  let checked = 0;
  for (const batch of chunk(titles, BATCH)) {
    const res = await w.getJsonRetry(queryUrl(lang, batch), { attempts: 3, retryDelayMs: 1500 });
    if (!res.json || !res.json.query) {
      console.error(`  batch overgeslagen (${res.error || "geen query"})`);
      continue;
    }
    for (const page of res.json.query.pages || []) {
      if (page.missing) missing.add(page.title);
    }
    checked += batch.length;
    if (checked % 500 < BATCH) console.log(`  ${checked}/${titles.length} titels gecontroleerd`);
  }

  console.log(`${missing.size} bron-artikelen bestaan niet (${((missing.size / titles.length) * 100).toFixed(1)}%)`);

  let fixed = 0;
  for (const fact of data.facts) {
    if (fact.sourceKind === "datepage" || !fact.pageTitle) continue;
    if (!missing.has(fact.pageTitle)) continue;
    const dateTitle = `${fact.day} ${nlwiki.monthName(fact.month, lang)}`;
    fact.title = dateTitle;
    fact.pageTitle = dateTitle.replace(/ /g, "_");
    fact.source = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(fact.pageTitle)}`;
    fact.sourceKind = "datepage";
    fixed += 1;
  }

  data.count = data.facts.length;
  data.sourcesVerified = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(data));
  console.log(`${fixed} feiten laten terugvallen op hun datum-pagina -> ${file}`);
})();
