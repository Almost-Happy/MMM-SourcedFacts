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
	},

	socketNotificationReceived: function (notification, payload) {
		if (notification !== "SF_REQUEST") return;
		this.config = payload || {};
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

		const filteredCurated = toneLib.applyTone(curated.facts, {
			tone: cfg.tone || "family",
			extraWords: cfg.toneBlocklist || [],
		});
		const filteredLive = toneLib.applyTone(this.liveFacts, {
			tone: cfg.tone || "family",
			extraWords: cfg.toneBlocklist || [],
		});

		const batch = poolLib.composePool({
			source: source,
			curated: filteredCurated,
			live: filteredLive,
			batchSize: cfg.batchSize || 400,
			maxLength: cfg.maxLength || 220,
			todayOnly: !!cfg.todayOnly,
			month: now.getMonth() + 1,
			day: now.getDate(),
		});

		this.sendSocketNotification("SF_FACTS", {
			facts: batch,
			stats: {
				total: filteredCurated.length + filteredLive.length,
				sent: batch.length,
				live: filteredLive.length,
				liveOrigin: this.liveOrigin,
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
				`vandaag ${filteredLive.length} via ${this.liveOrigin})`
		);
	},

	/** Fetch today's feed in the background; re-serve only when it worked. */
	refresh: function (force) {
		const cfg = this.config || {};
		const lang = cfg.lang || "en";
		if ((cfg.source || "hybrid") === "cached") return;

		const todayKey = feed.todayKey();
		const haveToday = this.lastFetchDate === todayKey && this.liveOrigin === "network";
		const throttled = Date.now() - this.lastFetchAt < 55 * 1000;
		if (haveToday || (throttled && !force)) return;

		this.lastFetchAt = Date.now();
		const self = this;

		feed
			.getToday(__dirname, lang, { force: !haveToday })
			.then(function (result) {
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

	/** A mirror can run for weeks: pick up the new day's feed after midnight. */
	watchDayChange: function () {
		if (this.watchTimer) return;
		const self = this;
		this.watchTimer = setInterval(function () {
			const todayKey = feed.todayKey();
			if (self.lastFetchDate && self.lastFetchDate !== todayKey) {
				Log.info("[MMM-SourcedFacts] nieuwe dag, feed verversen");
				self.refresh(true);
			}
		}, 15 * 60 * 1000);
	},
});
