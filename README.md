# MMM-SourcedFacts

A MagicMirror² module that shows facts **that actually come from somewhere**.
Same idea as [MMM-Facts](https://github.com/alanshen111/MMM-Facts) — a rotating
fact on your mirror, RPG loading-screen style — but every fact carries the
Wikipedia article it came from, and nothing is hand-written or invented.

```
1475 — France signed the Treaty of Picquigny with England, freeing Louis XI
to deal with the threat posed by Charles the Bold, Duke of Burgundy.
Wikipedia · Treaty of Picquigny
```

## Where the facts come from

Three Wikimedia sources, no hand-written or invented text, and no API key:

1. **Live (English)** — the [Wikimedia "on this day" feed](https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/MM/DD)
   for today's date. Each item ships with the article it is based on, which is
   what the module shows as the source line.
2. **Bundled English dataset** — `facts/sourced-en.json`: 6.441 facts harvested from
   that same feed across all 366 days. This is the fallback when the network is
   down, when the mirror boots before DNS is up, or with `source: "cached"`.
3. **Bundled Dutch dataset** — `facts/sourced-nl.json`: facts taken from
   nl.wikipedia's own date pages (`13 december` → section *Gebeurtenissen*,
   roughly 40 entries per day). Native Dutch, **not** a machine translation, and
   every entry carries month/day, so "today in history" works offline in Dutch.
   Each fact also keeps its subsection (algemeen, kunst, sport, oorlog, ...),
   which the tone filter uses.
4. **Bundled music dataset** — `facts/sourced-music-nl.json`: releases (album,
   studio album, EP, single, song) whose publication date in **Wikidata** has day
   precision, with the sentence taken from Dutch Wikipedia prose when it exists
   and otherwise translated from the English/German summary. See *Music facts*
   below.

Pick between them with `lang`:

```javascript
config: { lang: "nl" }   // Dutch: nl.wikipedia date pages, today's facts offline
config: { lang: "en" }   // English: live feed + English dataset
```

The Wikimedia onthisday *feed* only exists for some languages (en, de, fr, es, ...;
**not** nl). The module detects that: on a 404 it stops asking and uses the
day-tagged facts from the dataset instead, which is why Dutch works without a feed.

There is no API key, no account and no quiz-question dump. The datasets are
*generated*, not authored: `scripts/harvest.js` (English) and
`scripts/harvest-nl.js` (Dutch) fetch them, `scripts/validate.js` checks them
(every entry needs text, a year and a resolvable wikipedia.org source URL).

## Install

```bash
cd ~/MagicMirror/modules
git clone https://github.com/<your-org>/MMM-SourcedFacts
```

No `npm install` is needed: the module has zero dependencies.

## Configure

```javascript
{
  module: "MMM-SourcedFacts",
  position: "bottom_bar",
  config: {
    updateInterval: 20,      // seconds per fact
    fadeSpeed: 1,            // seconds of fade
    source: "hybrid",        // hybrid | onthisday | cached
    lang: "nl",              // "nl" = Dutch date pages, "en" = English feed + dataset
    dateScope: "day",        // day | dayOfMonth | month | any
    categories: [],          // e.g. ["sport", "muziek"] — nl only
    showSource: true,
    tone: "family",
  },
}
```

| option | default | meaning |
| --- | --- | --- |
| `updateInterval` | `20` | seconds a fact stays on screen |
| `fadeSpeed` | `1` | fade duration in seconds |
| `source` | `hybrid` | `hybrid` = in-scope facts first + dataset filler from the same scope, `onthisday` = in-scope facts only, `cached` = bundled dataset only, no network |
| `lang` | `en` | `nl` = Dutch dataset from nl.wikipedia date pages (works offline, today's facts included); `en`/`de`/`fr`/... = live Wikimedia feed plus the English dataset as filler |
| `dateScope` | `day` | which calendar days a fact may come from: `day` = the same date in any year (every 19 December), `dayOfMonth` = that day number in every month (every 19th), `month` = the whole current month (all of December), `any` = no date filter (the whole year, the old behaviour). Aliases such as `on this day`, `day-of-month`, `this month`, `whole year` work too |
| `categories` | `[]` | keep only these rubrieken; empty = all. Accepts an array or `"sport,muziek"`, and English aliases (`sports`, `music`, `science`, ...). Only the Dutch dataset carries rubrieken |
| `excludeCategories` | `[]` | drop these rubrieken on top of that |
| `showCategory` | `false` | append the rubriek to the source line (`Wikipedia · Pertinax · politiek`) |
| `music` | `true` | mix in the harvested music set (`facts/sourced-music-<lang>.json`) when that file is present; `false` leaves it out |
| `todayOnly` | `false` | deprecated; `true` is the same as `dateScope: "day"` and only applies when `dateScope` is absent |
| `showSource` | `true` | show the `Wikipedia · Article` line under the fact |
| `maxLength` | `220` | drop longer facts |
| `tone` | `family` | `family` drops whole war/disaster/crime sections and blocks grim wording, `all` keeps everything |
| `toneBlocklist` | `[]` | extra words to filter, on top of the built-in list |
| `blockedSections` | `["oorlog","criminaliteit","rampen"]` | sections from the Dutch date pages to skip for tone `family` |
| `batchSize` | `400` | facts sent to the frontend per refresh |
| `maxWidth` | `85%` | CSS width of the text block |
| `refreshInterval` | `60` | minutes between pool refreshes |

### Tone

The raw material is encyclopaedic: a large share of it is war, disasters and
crime. That is not what you want in a living room, so `tone: "family"` filters it:
for the English set about 47% survives, for the Dutch set whole sections
(`oorlog`, `criminaliteit`, `rampen`) are dropped outright — the Dutch date pages
label their own entries, which beats keyword guessing. On top of that a keyword
blocklist runs (`toneBlocklist: ["torture"]` to extend, `tone: "all"` to disable).

### Scope: exact day, day number, or month

`dateScope` applies to **everything** the module shows, not only to the live feed,
so `dateScope: "day"` no longer mixes in facts from the rest of the year. What is
left, measured on the Dutch dataset (13.107 facts) on 19 December:

| `dateScope` | pool | time before it repeats (25 s per fact) |
| --- | --- | --- |
| `day` — 19 December, all years | 39 facts (29 after `tone: family` + `maxLength: 175`) | ~13 min |
| `dayOfMonth` — every 19th | 301 | ~2 hours |
| `month` — all of December | 563 | ~4 hours |
| `any` — the whole dataset | 13107 | days |

`day` is the honest "on this day", and it repeats. Widen the scope if that
becomes annoying: `dayOfMonth` still has a date hook, `month` is a seasonal mix,
`any` is the old behaviour.

Want *only* on-this-day facts — nothing from any other date, ever — combine it
with `source: "onthisday"`:

```javascript
config: {
  lang: "nl",
  dateScope: "day",        // of "dayOfMonth" / "month" voor een breder bereik
  source: "onthisday",     // uitsluitend feiten binnen dat bereik, geen filler
}
```

`hybrid` fills the remaining batch slots from the same scope, so with `dateScope:
"day"` both settings show the same 29 facts; `onthisday` is the explicit one: it
never widens to another date, whatever the scope is later set to.

### Categories

The Dutch date pages label every entry with its own rubriek; the harvest keeps it
as `section`. The English feed has no such labels, so there a `categories` filter
is reported as ignored in the log instead of silently showing nothing.

Rubrieken in the bundled Dutch dataset:

```
politiek 2821 · sport 2575 · algemeen 2128 · wetenschap en technologie 1495
oorlog 1255 · religie 791 · media 610 · kunst 368 · criminaliteit 217
recreatie 213 · muziek 198 · economie 194 · infrastructuur 180
gezondheid 40 · bouwkunst 22
```

Ask the module instead of trusting the table:

```bash
npm run categories -- nl                # counts per rubriek + what today yields
node scripts/categories.js nl --scope month
```

A narrow whitelist on a narrow scope is thin by construction: `dateScope: "day"`
with `categories: ["muziek"]` is usually empty for a given date, and the module
then says so on screen rather than showing unrelated facts. Pair a narrow
category list with a wider scope (`dayOfMonth` or `month`).

Naming is forgiving: `["sports", "Music"]`, `"sport,muziek"` and
`["wetenschap"]` all resolve to the dataset's own labels; an unknown name is
logged with the list of valid ones (`stats.unknownCategories` also carries it).

### Music facts

The "on this day" feed has no music section and nl.wikipedia's own *muziek*
rubriek holds ~200 facts for the whole year (nothing on most days). **Wikidata**
is the source that does have day precision: ~200 releases per day.

```
2011 — Wild Ones is een nummer van de Amerikaanse rapper Flo Rida die voor dit
nummer samenwerkte met de Australische zangeres Sia Furler.   Wikipedia · Wild Ones
```

How a fact is built, in order of preference:

1. the nl.wikipedia summary of the release (real Dutch prose, no translation);
2. the English (or German) summary, machine-translated to Dutch — the fact then
   says `Wikipedia (en)` on the source line, and `translatedFrom` in the data;
3. a Dutch sentence built from the Wikidata labels
   (`<artiest> brengt de single '<titel>' uit.`), for items without an article.

Only items released on 2..31 of a month qualify without further checks, because
Wikidata stores a year- or month-precision date as `YYYY-01-01` / `YYYY-MM-01`:
the 1st is the only day that needs an explicit `wikibase:timePrecision 11`
verification, and that check runs in the enrichment step. Skipping it once
produced a 1 January that was 31.000 items of junk.

The harvest is **resumable**: progress per day lives in
`cache/harvest-music-state.json`, summaries in `cache/summaries.json` and
translations in `cache/translations.json`, so killing and re-running continues
where it stopped instead of re-translating thousands of sentences.

```bash
npm run harvest:music                        # all 366 days, ~20 facts/day (~2 h)
node scripts/harvest-music.js --month 12     # one month
node scripts/harvest-music.js --day 12-19    # one day
node scripts/harvest-music.js --translator none    # Dutch templates only, no translation
DEEPL_API_KEY=... node scripts/harvest-music.js --translator deepl
npm run validate:music                       # integrity of the music set
node scripts/categories.js nl | grep muziek   # how many music facts a day yields
```

The translation uses the free endpoint the browser dictionary widget uses; when
one host starts answering 429 the other is tried, and `--translator deepl`
switches to DeepL (needs a key). Facts that could not be translated fall back to
the Dutch template rather than to English text on the mirror.

`categories: ["muziek"]` turns the bar into music only, because every music fact
carries `section: "muziek"`. Without a `categories` filter they simply mix with
the general day facts — with ~20 music facts a day next to ~29 general ones, a
rotating bar shows roughly 40% music.

## Scripts

```bash
npm run harvest          # English dataset from the Wikimedia feed (366 days, ~2 min)
npm run harvest:nl       # Dutch dataset from nl.wikipedia date pages (~4 min)
npm run harvest:music    # music releases from Wikidata + translated prose (~2 h, resumable)
node scripts/harvest.js en de fr
node scripts/reclean.js  # re-apply text cleaning rules without refetching
npm run validate         # integrity of the English dataset
npm run validate:nl -- --check-urls 25   # + live HTTP 200 check on 25 sources
npm run validate:music   # integrity of the music dataset
npm run verify-sources -- nl   # red links -> fall back to the date page (run after harvest:nl)
npm test                 # offline logic tests (pool, scope, categories, tone, parser, datasets)
npm run check:helper     # node_helper.serve() end-to-end with stubbed MM modules
npm run check:wikidata   # one day through the two-step Wikidata flow, with timings
npm run check:text       # date/length cleaning of harvested prose
npm run categories -- nl # rubriek counts + what the current scope yields
node scripts/livecheck.js en   # end-to-end: feed -> batch, prints samples
node scripts/preview.js out.html nl  # standalone HTML preview, no mirror needed
```

`npm test` runs `scripts/selftest.js` (74 assertions), `npm run check:helper`
exercises `node_helper.serve()` with stubbed MagicMirror modules, and `npm run check`
(node syntax checks on every source file).

## How it works

- `node_helper.js` answers the frontend from disk **first** (bundled dataset plus
  today's cache), then refreshes the live feed in the background and re-serves
  when it succeeded. A mirror that boots offline shows facts immediately instead
  of "loading…".
- Requests use `family: 4`: on networks where `en.wikipedia.org` has AAAA records
  but no working IPv6 route, the default DNS order makes the request hang until
  timeout. Responses are cached at `cache/onthisday-<lang>.json`, so a failed
  fetch falls back to the last good copy.
- The helper sends a rotating sample (`batchSize` facts), not the whole dataset:
  6.4k facts over the socket every hour is wasted work on a Pi.
- The frontend only rotates what it receives and never overwrites `Module.data`
  (that belongs to the core and breaks `MM.getModules().withClass()`).
- A watch timer picks up the new day's feed after midnight.

## Licence and attribution

- **Code**: MIT (see `LICENSE`).
- **Dataset** (`facts/*.json`) and the facts shown at runtime: derived from
  Wikipedia / Wikimedia, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
  GitHub will report the repository as "MIT" because `LICENSE` covers the code;
  the data carries its own licence, so keep the per-entry source URLs and the
  on-screen attribution when you redistribute it.
- **Music facts**: the structured part (title, artist, release date, type) comes
  from Wikidata, which is
  [CC0](https://creativecommons.org/publicdomain/zero/1.0/); the sentences are
  Wikipedia prose, and the ones without a Dutch article are machine translations
  of it, i.e. a CC BY-SA derivative work. That is why a translated fact shows
  `Wikipedia (en)` and keeps the URL of the article it came from.
- Inspired by [MMM-Facts](https://github.com/alanshen111/MMM-Facts) by Alan Shen.

## Known limits

- The Wikimedia onthisday *feed* exists for a limited set of languages (`en`, `de`,
  `fr`, `es`, ...; **not** `nl`). Dutch therefore uses the date pages of
  nl.wikipedia; those are harvested, so they are only as fresh as `harvest:nl`.
- Everything is date-bound: the same day next year shows largely the same events.
- Facts are summarised events, not trivia: they are accurate but not always
  surprising. The Dutch set leans historical (politics, science, sport).
- The sources of the Dutch set are picked by a heuristic (the most specific
  linked article, otherwise the date page itself). The `links` field in the
  dataset keeps the alternatives, so a wrong pick is auditable.
