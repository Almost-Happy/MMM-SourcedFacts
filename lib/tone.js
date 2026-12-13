"use strict";

/**
 * Tone filter.
 *
 * The Wikimedia "on this day" feed is an encyclopaedia of events, and a large
 * share of it is war, disasters and crime. In a living room that is the wrong
 * mood for a loading screen. This is a best-effort keyword blocklist, not a
 * classifier: it removes the obvious cases and the user can extend the word
 * list in their own config (`toneBlocklist`).
 */

const FAMILY_WORDS = [
	"kill", "killed", "killing", "kills", "death", "deaths", "died", "dies", "dead", "dying",
	"murder", "murdered", "assassin", "assassinated", "assassination", "massacre", "massacred",
	"slaughter", "slaughtered", "lynch", "lynched", "behead", "beheaded", "executed", "execution",
	"suicide", "suicidal", "genocide", "pogrom", "atrocity", "atrocities", "rape", "raped",
	"bomb", "bombing", "bombings", "bombed", "terrorist", "terrorism", "terror attack",
	"hostage", "hostages", "wounded", "casualties", "victims", "corpse", "corpses",
	"firefight", "gunfight", "sniper", "shelling", "martial law", "fought", "militants",
	"militia", "insurgent", "insurgents", "kidnappers", "extremists",
	"war", "wars", "warfare", "battle", "bataille", "invasion", "invaded", "invading",
	"troops", "soldiers", "military", "coup", "revolt", "uprising", "riots", "revolution",
	"famine", "starvation", "epidemic", "pandemic", "plague", "cholera", "dysentery",
	"earthquake", "tsunami", "hurricane", "typhoon", "cyclone", "tornado", "flood", "flooding",
	"eruption", "volcanic", "avalanche", "landslide", "drought", "wildfire",
	"crash", "crashed", "crashes", "collision", "collided", "derailed", "sank", "sinking",
	"drowned", "drowning", "collapsed", "collapse", "explosion", "exploded", "detonated",
	"burned", "burnt", "arson", "shot", "shooting", "gunmen", "gunman", "armed",
	"poison", "poisoned", "chemical weapon", "nuclear weapon", "atomic bomb",
	"prisoner", "prisoners", "imprisoned", "tortured", "torture", "slavery", "slaves",
	"refugee", "refugees", "deportation", "deported", "raid", "raids", "raid against",
	"arrested", "arrest", "detained", "sentenced", "convicted", "guilty",
	"abuse", "abused", "scandal", "corruption", "fraud", "trafficking",
	"abortion", "abducted", "kidnapped", "kidnapping", "missing",
];

/** Build the matcher: word-boundary regex, case-insensitive. */
function buildMatcher(extraWords) {
	const words = FAMILY_WORDS.concat(extraWords || []).filter(Boolean);
	if (!words.length) return null;
	const escaped = words
		.map((w) => String(w).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.filter(Boolean)
		.sort((a, b) => b.length - a.length);
	return new RegExp(`(^|[^a-z])(${escaped.join("|")})([^a-z]|$)`, "i");
}

/**
 * Whole categories the Dutch date pages label themselves. Dropping the section
 * is far more reliable than keyword guessing, so use it when the fact carries one.
 */
const SECTION_BLOCKLIST = ["oorlog", "criminaliteit", "rampen"];

/**
 * Filter facts by tone.
 *   tone: 'family' (default) | 'all'
 *   extraWords: additional blocked words from config
 *   blockedSections: override the built-in section blocklist
 */
function applyTone(facts, options) {
	const o = options || {};
	if ((o.tone || "family") === "all") return facts || [];
	const matcher = buildMatcher(o.extraWords);
	const blocked = (o.blockedSections || SECTION_BLOCKLIST).map((s) => String(s).toLowerCase());
	return (facts || []).filter((fact) => {
		if (fact && fact.section && blocked.includes(String(fact.section).toLowerCase())) return false;
		return !(matcher && matcher.test(String((fact && fact.text) || "")));
	});
}

module.exports = { FAMILY_WORDS, SECTION_BLOCKLIST, buildMatcher, applyTone };
