#!/usr/bin/env node
"use strict";
const w = require("../lib/wikimedia");
const cases = [
	"D. G. T. is een nummer van de Roemeense zanger Theodor Andrei, uitgebracht op 16 december 2022.",
	"The Daily Mail en Staircase zijn nummers van de Engelse rockband Radiohead, uitgebracht als download op 19 december 2011.",
	"For Life is het vijfde verlengde stuk van de Zuid-Koreaans-Chinese boyband Exo.",
	"Razorblade Romance is het tweede studioalbum van de Finse rockband HIM, uitgebracht op 19 december 1999.",
	"It was released on December 19, 2011 by Island Records.",
	"Normaal album zonder datum, met een zin erachter. En nog een tweede zin om te kijken of er netjes wordt afgekapt op een woordgrens zonder halve woorden erin.",
];
for (const sentence of cases) {
	console.log("  in : " + sentence);
	console.log("  uit: " + w.cleanExtract(w.normalizeFactText(sentence), { maxLength: 200, minLength: 35 }) + "\n");
}
