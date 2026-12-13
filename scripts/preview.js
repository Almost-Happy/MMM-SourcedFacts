#!/usr/bin/env node
"use strict";

/**
 * Build a standalone HTML harness that mounts the frontend module outside
 * MagicMirror², using the real bundled dataset. Lets you check rendering,
 * rotation and the source line without a running mirror.
 *
 *   node scripts/preview.js [out.html]
 */

const fs = require("node:fs");
const path = require("node:path");
const pool = require("../lib/pool");
const tone = require("../lib/tone");

const out = process.argv[2] || path.join(__dirname, "..", "cache", "preview.html");
const lang = (process.argv[3] || "nl").toLowerCase();
const curated = pool.loadCurated(lang);
const facts = pool.sample(tone.applyTone(curated.facts, { tone: process.env.TONE || "family" }), 12);

const moduleJs = fs.readFileSync(path.join(__dirname, "..", "MMM-SourcedFacts.js"), "utf8");
const moduleCss = fs.readFileSync(path.join(__dirname, "..", "MMM-SourcedFacts.css"), "utf8");

const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>MMM-SourcedFacts preview</title>
<style>
  body { margin: 0; background: #000; color: #fff; font-family: "Roboto Condensed", "Roboto", sans-serif; }
  .mirror { width: 800px; height: 380px; margin: 0 auto; display: flex; align-items: flex-end; justify-content: center; }
  .region { padding: 10px; }
  .bright { color: #fff; }
  .medium { font-size: 22px; font-weight: 400; }
  .light { font-weight: 300; }
  .dimmed { color: #999; }
  .xsmall { font-size: 12px; }
  ${moduleCss}
</style>
</head>
<body>
<div class="mirror"><div class="region" id="spot"></div></div>
<script>
// --- minimal MagicMirror shim -------------------------------------------------
var REGISTERED = null;
function Module() {}
Module.register = function (name, def) { REGISTERED = { name: name, def: def }; };
</script>
<script>
${moduleJs}
</script>
<script>
(function () {
  window.__socketLog = [];
  var def = REGISTERED.def;
  var instance = Object.create(Module.prototype);
  Object.keys(def).forEach(function (key) {
    instance[key] = def[key];
  });
  instance.name = REGISTERED.name;
  instance.config = Object.assign({}, def.defaults, {
    updateInterval: 6,
    fadeSpeed: 0,
    showSource: true,
  });
  instance.sendSocketNotification = function (notification, payload) {
    window.__socketLog.push({ notification: notification, payload: payload });
  };
  instance.updateDom = function () {
    var spot = document.getElementById("spot");
    spot.innerHTML = "";
    spot.appendChild(instance.getDom());
  };

  window.__instance = instance;
  instance.start();
  instance.socketNotificationReceived("SF_FACTS", {
    facts: ${JSON.stringify(facts)},
    stats: { total: ${facts.length}, sent: ${facts.length}, live: 0, liveOrigin: "preview", curated: ${facts.length}, tone: "family" },
  });
  window.__socketRequest = window.__socketLog[0];
  // rotate so the preview shows a couple of different facts
  window.__rotate = function () { instance.rotate(true); return instance.current.text; };
})();
</script>
</body>
</html>
`;

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`${facts.length} facts embedded -> ${out}`);
