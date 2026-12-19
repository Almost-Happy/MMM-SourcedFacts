/* MagicMirror²
 * Module: MMM-SourcedFacts
 *
 * Server side: collects the facts, filters them, caches them on disk and serves
 * a rotating batch to the frontend. No npm dependencies.
 */
const NodeHelper = require("node_helper");
const Log = require("logger");
const path = require("node:path");

const poolLib = require("./lib/pool");
const feed = require("./lib/feed");
const toneLib = require("./lib/tone");

/** Short, log-friendly name for the active date scope. */
const MONTH_NAMES = [
	"januari",
	"februari",
	"maart",
	"april",
	"mei",
	"juni",
	"juli",
	"augustus",
	"september",
	"oktober",
	"november",
	"december",
];

function describeScope(scope, month, day) {
	if (scope === "dayOfMonth") return `elke ${day}e`;
	if (scope === "month") return `maand ${MONTH_NAMES[month - 1] || month}`;
	if (scope === "any") return "hele jaar";
	return "vandaag";
}

module.exports = NodeHelper.create({
	start: function () {
		this.config = null;
		this.liveFacts = [];
		this.liveOrigin = "none";
		this.lastFetchDate = null;
		this.lastFetchAt = 0;
		this.watchTimer = null;
		this.categoryWarningShown = false;
		// nl.wikipedia has no onthisday feed; flag it after the first 404 so the
		// helper stops trying and uses the day-tagged dataset instead.
		this.feedUnsupported = false;
	},

	socketNotificationReceived: function (notification, payload) {
		if (notification !== "SF_REQUEST") return;
		this.config = payload || {};
		// A wiki without an onthisday feed (nl) is remembered from a previous run,
		// so a fresh boot does not repeat a request that 404s or times out.
		const lang = this.config.lang || "en";
		if (!this.feedUnsupported && feed.hasNoFeed(__dirname, lang)) {
			this.feedUnsupported = true;
			Log.info(`[MMM-SourcedFacts] '${lang}' heeft geen live feed (eerder vastgesteld); dataset-datumfeiten worden gebruikt`);
		}
		// Answer from disk first: the mirror must never wait on the network.
		this.serve();
		this.refresh(false);
		this.watchDayChange();
	},

	/** Build the batch from the bundled dataset plus whatever is cached today. */
	serve: function () {
		const cfg = this.config || {};
		const lang = cfg.lang || "en";
		const source = cfg.source || "hybrid";
		const now = new Date();
		const month = now.getMonth() + 1;
		const day = now.getDate();

		if (typeof cfg.dateScope === "string" && cfg.dateScope.trim() && !poolLib.isKnownScope(cfg.dateScope)) {
			Log.warn(
				`[MMM-SourcedFacts] onbekende dateScope '${cfg.dateScope}'; 'day' wordt gebruikt ` +
					"(kies day | dayOfMonth | month | any)"
			);
		}
		const scope = poolLib.normalizeDateScope(cfg.dateScope, cfg.todayOnly);

		// Pick up a cache written by an earlier run of this helper.
		if (!this.liveFacts.length && source !== "cached") {
			const cached = feed.loadCache(__dirname, lang);
			if (cached && Array.isArray(cached.facts) && cached.facts.length) {
				this.liveFacts = feed.tag(cached.facts);
				this.liveOrigin = "cache";
				this.lastFetchDate = cached.date || null;
			}
		}

		const curated = poolLib.loadCurated(lang, { music: cfg.music !== false });
		const toneOptions = {
			tone: cfg.tone || "family",
			extraWords: cfg.toneBlocklist || [],
			blockedSections: cfg.blockedSections,
		};
		const categories = this.resolveCategories(curated.facts, cfg);
		const filterOptions = {
			scope: scope,
			month: month,
			day: day,
			maxLength: cfg.maxLength || 220,
			categories: categories.include,
			excludeCategories: categories.exclude,
		};

		const filteredCurated = poolLib.filterFacts(toneLib.applyTone(curated.facts, toneOptions), filterOptions);

		// In-scope facts: the live feed first (that is literally "today"), then the
		// same scope out of the bundled dataset. The dataset path is what makes
		// Dutch work at all — nl.wikipedia has no onthisday feed, but its date pages
		// carry month/day (and a section per entry, which the category filter uses).
		let scoped = poolLib.filterFacts(toneLib.applyTone(this.liveFacts, toneOptions), filterOptions);
		let scopedOrigin = this.liveOrigin;
		if (!scoped.length && scope !== "any") {
			scoped = filteredCurated;
			scopedOrigin = scope === "day" ? "dataset-today" : "dataset-scope";
		}

		const batch = poolLib.composePool({
			source: source,
			curated: filteredCurated,
			live: scoped,
			batchSize: cfg.batchSize || 400,
			maxLength: cfg.maxLength || 220,
			scope: scope,
			month: month,
			day: day,
			todayOnly: !!cfg.todayOnly,
			categories: categories.include,
			excludeCategories: categories.exclude,
		});

		const scopeLabel = describeScope(scope, month, day);
		// The fallback path reuses the same list twice (in-scope == whole scope),
		// so count unique facts instead of adding both lengths.
		const totalUnique = new Set(filteredCurated.concat(scoped).map((fact) => fact.text)).size;

		this.sendSocketNotification("SF_FACTS", {
			facts: batch,
			stats: {
				total: totalUnique,
				sent: batch.length,
				live: scoped.length,
				liveOrigin: scopedOrigin,
				curated: filteredCurated.length,
				dataset: curated.file ? path.basename(curated.file) : null,
				music: curated.music || 0,
				musicDataset: curated.musicFile ? path.basename(curated.musicFile) : null,
				lang: lang,
				tone: cfg.tone || "family",
				today: feed.todayKey(now),
				scope: scope,
				scopeLabel: scopeLabel,
				categories: categories.include,
				excludeCategories: categories.exclude,
				categoriesIgnored: categories.ignored,
				unknownCategories: categories.unknown,
				availableCategories: categories.available,
			},
		});

		const catNote = categories.include.length || categories.exclude.length
			? `, rubrieken ${categories.include.length ? "+" + categories.include.join("+") : ""}` +
				`${categories.include.length && categories.exclude.length ? " " : ""}` +
				`${categories.exclude.length ? "-" + categories.exclude.join("-") : ""}`
			: "";
		const musicNote = curated.music
			? `, +${curated.music} muziekfeiten uit ${path.basename(curated.musicFile)}`
			: "";
		Log.info(
			`[MMM-SourcedFacts] ${batch.length} feiten naar de frontend ` +
				`(dataset ${filteredCurated.length}${curated.file ? " uit " + path.basename(curated.file) : ""}, ` +
				`${scopeLabel} ${scoped.length} via ${scopedOrigin}${catNote}${musicNote})`
		);
	},

	/**
	 * Work out which categories to keep, and say so when the filter cannot work
	 * (the English feed/dataset carries no sections) instead of silently showing
	 * nothing.
	 */
	resolveCategories: function (facts, cfg) {
		const available = poolLib.availableCategories(facts);
		const names = available.map((c) => c.name);
		const wanted = poolLib.parseCategoryList(cfg && cfg.categories);
		const unwanted = poolLib.parseCategoryList(cfg && cfg.excludeCategories);
		const unknown = wanted.concat(unwanted).filter((name) => !names.includes(name));

		if (!names.length) {
			if ((wanted.length || unwanted.length) && !this.categoryWarningShown) {
				this.categoryWarningShown = true;
				Log.warn(
					"[MMM-SourcedFacts] deze dataset heeft geen rubrieken; het categorie-filter wordt " +
						"genegeerd (alleen 'lang: nl' levert rubrieken)"
				);
			}
			return { include: [], exclude: [], available, unknown, ignored: wanted.length + unwanted.length > 0 };
		}

		if (unknown.length && !this.categoryWarningShown) {
			this.categoryWarningShown = true;
			Log.warn(`[MMM-SourcedFacts] onbekende rubriek(en): ${unknown.join(", ")} — kies uit ${names.join(", ")}`);
		}

		return {
			include: wanted.filter((name) => names.includes(name)),
			exclude: unwanted.filter((name) => names.includes(name)),
			available,
			unknown,
			ignored: false,
		};
	},

	/** Fetch today's feed in the background; re-serve only when it worked. */
	refresh: function (force) {
		const cfg = this.config || {};
		const lang = cfg.lang || "en";
		if ((cfg.source || "hybrid") === "cached") return;
		if (this.feedUnsupported) return;

		const todayKey = feed.todayKey();
		const haveToday = this.lastFetchDate === todayKey && this.liveOrigin === "network";
		const throttled = Date.now() - this.lastFetchAt < 55 * 1000;
		if (haveToday || (throttled && !force)) return;

		this.lastFetchAt = Date.now();
		const self = this;

		feed
			.getToday(__dirname, lang, { force: !haveToday })
			.then(function (result) {
				if (result && (result.error === "http-404" || result.error === "http-403")) {
					self.feedUnsupported = true;
					feed.markNoFeed(__dirname, lang, result.error);
					Log.info(
						`[MMM-SourcedFacts] geen live feed voor '${lang}' (${result.error}); ` +
							"de datum-feiten uit de dataset worden gebruikt"
					);
					return;
				}
				if (!result || !result.facts || !result.facts.length) {
					Log.warn(
						`[MMM-SourcedFacts] geen feed (${result && result.error ? result.error : "leeg"}); huidige set blijft staan`
					);
					return;
				}
				self.liveFacts = result.facts;
				self.liveOrigin = result.origin;
				self.lastFetchDate = todayKey;
				self.serve();
			})
			.catch(function (error) {
				Log.error(`[MMM-SourcedFacts] fetch mislukt: ${error && error.message ? error.message : error}`);
			});
	},

	/** A mirror can run for weeks: pick up the new day's facts after midnight. */
	watchDayChange: function () {
		if (this.watchTimer) return;
		const self = this;
		this.watchTimer = setInterval(function () {
			const todayKey = feed.todayKey();
			if (self.lastFetchDate && self.lastFetchDate !== todayKey) {
				Log.info("[MMM-SourcedFacts] nieuwe dag, feed verversen");
				self.feedUnsupported = false;
				self.refresh(true);
			}
		}, 15 * 60 * 1000);
	},
});
