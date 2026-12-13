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

Two sources, both Wikimedia:

1. **Live** — the [Wikimedia "on this day" feed](https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/MM/DD)
   for today's date. Each item ships with the article it is based on, which is
   what the module shows as the source line.
2. **Bundled dataset** — `facts/sourced-en.json`: 6.441 facts harvested from that
   same feed across all 366 days (`npm run harvest`). This is what the module
   falls back to when the network is down, when the mirror boots before DNS is
   up, or when you switch to `source: "cached"`.

There is no API key, no account and no quiz-question dump. The dataset is *generated*,
not authored: `scripts/harvest.js` fetches it, `scripts/validate.js` checks it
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
    updateInterval: 20,   // seconds per fact
    fadeSpeed: 1,         // seconds of fade
    source: "hybrid",     // hybrid | onthisday | cached
    lang: "en",
    showSource: true,
    tone: "family",
  },
}
```

| option | default | meaning |
| --- | --- | --- |
| `updateInterval` | `20` | seconds a fact stays on screen |
| `fadeSpeed` | `1` | fade duration in seconds |
| `source` | `hybrid` | `hybrid` = today's feed + dataset filler, `onthisday` = feed only, `cached` = dataset only, never touches the network |
| `lang` | `en` | feed language; Wikimedia's onthisday feed has no `nl`, so `en` is the sensible default |
| `todayOnly` | `false` | restrict to facts tagged with today's month/day (few, so it repeats; off by default) |
| `showSource` | `true` | show the `Wikipedia · Article` line under the fact |
| `maxLength` | `220` | drop longer facts |
| `tone` | `family` | `family` filters war/disaster/crime wording, `all` keeps everything |
| `toneBlocklist` | `[]` | extra words to filter, on top of the built-in list |
| `batchSize` | `400` | facts sent to the frontend per refresh |
| `maxWidth` | `85%` | CSS width of the text block |
| `refreshInterval` | `60` | minutes between pool refreshes |

### Tone

The raw feed is encyclopaedic: a large share of it is war, disasters and crime.
That is not what you want in a living room, so `tone: "family"` filters those
entries (about 47% of the dataset survives). It is a **keyword blocklist, not a
classifier** — extend it with `toneBlocklist: ["torture", "bombardment"]` or turn
it off with `tone: "all"`.

## Scripts

```bash
npm run harvest          # refetch the dataset from Wikimedia (all 366 days, ~2 min)
node scripts/harvest.js en de fr
node scripts/reclean.js  # re-apply text cleaning rules without refetching
node scripts/validate.js en --check-urls 25   # integrity + live HTTP 200 check
npm test                 # offline logic tests (pool, tone, dataset)
node scripts/livecheck.js en                  # end-to-end: feed -> batch, print samples
node scripts/preview.js  # standalone HTML preview of the frontend, no mirror needed
```

`npm test` runs `scripts/selftest.js` (19 assertions) and `npm run check`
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
  That is why the module shows the article name under every fact and why the
  dataset files keep the source URL per entry — keep that attribution if you
  redistribute the data.
- Inspired by [MMM-Facts](https://github.com/alanshen111/MMM-Facts) by Alan Shen.

## Known limits

- Wikimedia's onthisday feed exists for a limited set of languages (`en`, `de`,
  `fr`, `es`, ...; **not** `nl`). For Dutch facts you would need a Dutch dataset
  of your own.
- The feed is date-bound: the same day next year shows largely the same events.
- Facts are summarised events, not trivia: they are accurate but not always
  surprising.
