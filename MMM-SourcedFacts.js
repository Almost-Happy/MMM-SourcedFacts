/* MagicMirror²
 * Module: MMM-SourcedFacts
 *
 * Frontend: shows one fact at a time. All fetching, caching and filtering is
 * done in node_helper.js; this file only rotates what it receives.
 */
Module.register("MMM-SourcedFacts", {
	defaults: {
		// seconds a fact stays on screen
		updateInterval: 20,
		// seconds the fade takes; 0 disables the fade
		fadeSpeed: 1,
		// 'hybrid' | 'onthisday' | 'cached'
		//   hybrid    = today's feed first, cached/curated facts as filler
		//   onedaily  = only the live feed for today (falls back to cache)
		//   cached    = only the bundled dataset, no network at all
		source: "hybrid",
		// feed language; Wikimedia's onthisday feed has no 'nl'
		lang: "en",
		// only show facts tagged with today's month/day
		todayOnly: false,
		// show "Wikipedia · Article" under every fact
		showSource: true,
		// drop facts longer than this many characters (0 = no limit)
		maxLength: 220,
		// 'family' hides war/disaster/crime wording, 'all' keeps everything
		tone: "family",
		// extra words to block, on top of the built-in list
		toneBlocklist: [],
		// Dutch date-page sections to skip entirely for tone 'family'
		blockedSections: null,
		// how many facts the helper sends per refresh
		batchSize: 400,
		// CSS max width of the text block
		maxWidth: "85%",
		// shown before the first payload arrives
		initialFact: "Feiten met een bron worden geladen…",
		// ask the helper for a fresh pool this often and this soon (minutes)
		refreshInterval: 60,
		firstRefreshDelay: 1,
	},

	getStyles: function () {
		return ["MMM-SourcedFacts.css"];
	},

	start: function () {
		this.facts = [];
		this.current = null;
		this.lastText = null;

		this.requestFacts();

		var self = this;
		this.rotateTimer = setInterval(function () {
			self.rotate();
		}, Math.max(5, this.config.updateInterval) * 1000);

		this.refreshTimer = setInterval(function () {
			self.requestFacts();
		}, Math.max(5, this.config.refreshInterval) * 60 * 1000);

		setTimeout(function () {
			self.requestFacts();
		}, Math.max(1, this.config.firstRefreshDelay) * 60 * 1000);
	},

	requestFacts: function () {
		this.sendSocketNotification("SF_REQUEST", {
			source: this.config.source,
			lang: this.config.lang,
			todayOnly: this.config.todayOnly,
			maxLength: this.config.maxLength,
			batchSize: this.config.batchSize,
			tone: this.config.tone,
			toneBlocklist: this.config.toneBlocklist,
			blockedSections: this.config.blockedSections,
		});
	},

	socketNotificationReceived: function (notification, payload) {
		if (notification !== "SF_FACTS" || !payload || !Array.isArray(payload.facts)) return;

		this.facts = payload.facts;

		if (!this.facts.length) {
			this.current = {
				text: "Geen feiten beschikbaar. Controleer facts/ of de netwerkverbinding.",
				source: "",
			};
			this.updateDom(this.config.fadeSpeed * 1000);
			return;
		}

		this.lastInfo = payload.stats || null;
		// Keep the fact that is already on screen; just make sure something shows.
		if (!this.current) this.rotate(true);
	},

	/** Random fact, never the same text twice in a row. */
	pickFact: function () {
		if (!this.facts.length) return null;
		if (this.facts.length === 1) return this.facts[0];
		var candidate = null;
		for (var attempt = 0; attempt < 8; attempt++) {
			candidate = this.facts[Math.floor(Math.random() * this.facts.length)];
			if (candidate.text !== this.lastText) break;
		}
		return candidate;
	},

	rotate: function (immediate) {
		var fact = this.pickFact();
		if (!fact) return;
		this.current = fact;
		this.lastText = fact.text;
		this.updateDom(immediate ? 0 : this.config.fadeSpeed * 1000);
	},

	formatText: function (fact) {
		var year = fact.year ? fact.year + " — " : "";
		return year + fact.text;
	},

	sourceLabel: function (fact) {
		if (!fact || !fact.source) return "";
		return "Wikipedia · " + (fact.title || fact.pageTitle || "bron");
	},

	getDom: function () {
		var wrapper = document.createElement("div");
		wrapper.className = "sourced-facts";

		var text = document.createElement("div");
		text.className = "sf-text bright medium light";
		text.style.maxWidth = this.config.maxWidth;
		text.textContent = this.current ? this.formatText(this.current) : this.config.initialFact;
		wrapper.appendChild(text);

		if (this.config.showSource && this.current && this.current.source) {
			var src = document.createElement("div");
			src.className = "sf-source dimmed xsmall";
			src.style.maxWidth = this.config.maxWidth;
			src.textContent = this.sourceLabel(this.current);
			wrapper.appendChild(src);
		}

		return wrapper;
	},
});
