"use strict";

/**
 * Live feed handling: fetch today's Wikimedia "on this day" facts, keep a
 * last-good copy on disk.
 *
 * A MagicMirror is often a Pi that is switched off at night: the helper must
 * never show "loading…" forever, so every network call has an on-disk fallback
 * and the frontend always receives a pool (bundled dataset included).
 */

const fs = require("fs");
const path = require("path");
const w = require("./wikimedia");

const CACHE_DIR = path.join(__dirname, "..", "cache");

function todayKey(now) {
  const d = now || new Date();
  return `${d.getFullYear()}-${w.pad(d.getMonth() + 1)}-${w.pad(d.getDate())}`;
}

function cacheFile(moduleDir, lang) {
  return path.join(moduleDir || CACHE_DIR, "cache", `onthisday-${lang || "en"}.json`);
}

function loadCache(moduleDir, lang) {
  const file = cacheFile(moduleDir, lang);
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || !Array.isArray(raw.facts)) return null;
    return raw;
  } catch (err) {
    return null;
  }
}

function writeCache(moduleDir, lang, dateKey, facts) {
  const file = cacheFile(moduleDir, lang);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ date: dateKey, lang: lang || "en", saved: new Date().toISOString(), facts }, null, 1)
    );
    return file;
  } catch (err) {
    return null;
  }
}

/**
 * Facts for today, tagged with month/day so the frontend can filter on them.
 * Returns { facts, origin: 'cache' | 'network' | 'stale-cache' | 'none', error? }
 */
async function getToday(moduleDir, lang, options) {
  const o = options || {};
  const now = o.now || new Date();
  const key = todayKey(now);
  const cache = loadCache(moduleDir, lang);

  if (!o.force && cache && cache.date === key) {
    return { facts: tag(cache.facts, now), origin: "cache" };
  }

  const res = await w.getJsonRetry(w.onThisDayUrl(lang, now.getMonth() + 1, now.getDate()), {
    attempts: o.attempts == null ? 3 : o.attempts,
    retryDelayMs: o.retryDelayMs == null ? 2500 : o.retryDelayMs,
  });

  if (res.json) {
    const facts = tag(w.factsFromOnThisDay(res.json, lang), now);
    if (facts.length) {
      writeCache(moduleDir, lang, key, strip(facts));
      return { facts, origin: "network" };
    }
    return { facts: cache ? tag(cache.facts, now) : [], origin: cache ? "stale-cache" : "none" };
  }

  if (cache) return { facts: tag(cache.facts, now), origin: "stale-cache", error: res.error };
  return { facts: [], origin: "none", error: res.error };
}

function tag(facts, now) {
  const d = now || new Date();
  return (facts || []).map((fact) =>
    Object.assign({}, fact, { month: fact.month || d.getMonth() + 1, day: fact.day || d.getDate() })
  );
}

/** Store without the transient month/day hints (the cache is per date anyway). */
function strip(facts) {
	return (facts || []).map((f) => {
		const copy = Object.assign({}, f);
		delete copy.month;
		delete copy.day;
		return copy;
	});
}

/**
 * Remember that a wiki has no "on this day" feed (nl.wikipedia does not).
 * Without this, every restart of the mirror repeats a request that 404s — or,
 * on a cold boot, one that times out for tens of seconds before failing.
 */
function noFeedFile(moduleDir, lang) {
	return path.join(moduleDir || CACHE_DIR, "cache", `no-feed-${lang || "en"}.json`);
}

function markNoFeed(moduleDir, lang, error) {
	try {
		const file = noFeedFile(moduleDir, lang);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, JSON.stringify({ lang, error: error || "http-404", at: new Date().toISOString() }));
		return true;
	} catch (err) {
		return false;
	}
}

function hasNoFeed(moduleDir, lang) {
	try {
		const raw = JSON.parse(fs.readFileSync(noFeedFile(moduleDir, lang), "utf8"));
		return !!raw && !!raw.at;
	} catch (err) {
		return false;
	}
}

module.exports = {
	getToday,
	loadCache,
	writeCache,
	todayKey,
	cacheFile,
	tag,
	strip,
	markNoFeed,
	hasNoFeed,
	noFeedFile,
};
