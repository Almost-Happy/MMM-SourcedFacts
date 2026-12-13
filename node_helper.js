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

module.exports = NodeHelper.create({
	start: function () {
		this.config = null;
		this.liveFacts = [];
		this.liveOrigin = "none";
		this.lastFetchDate = null;
		this.lastFetchAt = 0;
		this.watchTimer = null;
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

		// Pick up a cache written by an earlier run of this helper.
		if (!this.liveFacts.length && source !== "cached") {
			const cached = feed.loadCache(__dirname, lang);
			if (cached && Array.isArray(cached.facts) && cached.facts.length) {
				this.liveFacts = feed.tag(cached.facts);
				this.liveOrigin = "cache";
				this.lastFetchDate = cached.date || null;
			}
		}

		const curated = poolLib.loadCurated(lang);
		const now = new Date();
		const toneOptions = {
			tone: cfg.tone || "family",
			extraWords: cfg.toneBlocklist || [],
			blockedSections: cfg.blockedSections,
		};

		const filteredCurated = toneLib.applyTone(curated.facts, toneOptions);

		// Today's facts: prefer the live feed, otherwise take the day-tagged facts
		// out of the dataset. That is what makes Dutch work at all — nl.wikipedia
		// has no onthisday feed, but its date pages carry the month/day already.
		let todayFacts = toneLib.applyTone(this.liveFacts, toneOptions);
		let todayOrigin = this.liveOrigin;
		if (!todayFacts.length) {
			const month = now.getMonth() + 1;
			const day = now.getDate();
			const fromDataset = curated.facts.filter((f) => f.month === month && f.day === day);
			if (fromDataset.length) {
				todayFacts = toneLib.applyTone(fromDataset, toneOptions);
				todayOrigin = "dataset-today";
			}
		}

		const batch = poolLib.composePool({
			source: source,
			curated: filteredCurated,
			live: todayFacts,
			batchSize: cfg.batchSize || 400,
			maxLength: cfg.maxLength || 220,
			todayOnly: !!cfg.todayOnly,
			month: now.getMonth() + 1,
			day: now.getDate(),
		});

		this.sendSocketNotification("SF_FACTS", {
			facts: batch,
			stats: {
				total: filteredCurated.length + todayFacts.length,
				sent: batch.length,
				live: todayFacts.length,
				liveOrigin: todayOrigin,
				curated: filteredCurated.length,
				dataset: curated.file ? path.basename(curated.file) : null,
				lang: lang,
				tone: cfg.tone || "family",
				today: feed.todayKey(now),
			},
		});

		Log.info(
			`[MMM-SourcedFacts] ${batch.length} feiten naar de frontend ` +
				`(dataset ${filteredCurated.length}${curated.file ? " uit " + path.basename(curated.file) : ""}, ` +
				`vandaag ${todayFacts.length} via ${todayOrigin})`
		);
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
