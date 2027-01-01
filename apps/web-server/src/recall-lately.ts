// The latest first in turns, for a room with years of chat.
//
// A search ranks by words alone. After one year that finds the right place; after five, four older years that say much
// the same things in the same words stand in front of this one. In a made-up room of five years one search found this
// year's detail in 655 of 919 trials, 770 of 919 where that year stood alone. In turns it is 740, and
// the oldest year's own loses 16 of 694 finds. Weighing by age alone found as much of this year and lost more of the oldest.

import type { SearchHit } from "./memory-search-index.js";

/** How much a year of age takes off a match: half as much again to beat one of today. */
const A_YEAR_WEIGHS = 0.5;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Matches in turns: the best by its words with its age counted in, then the best by its words alone, and so on, each
 * once. Notes and archived notes have no age here: what memory holds now holds. As they came where all of it is of
 * one time, and nothing is left out.
 */
export function latelyInTurns(hits: readonly SearchHit[]): SearchHit[] {
	const saidAt = (hit: SearchHit) => (hit.doc.source === "conversation" ? Date.parse(hit.doc.date) : Number.NaN);
	const newest = hits.reduce((last, hit) => Math.max(last, saidAt(hit) || 0), 0);
	const aged = hits
		.map((hit) => ({ hit, score: hit.score / (1 + (A_YEAR_WEIGHS * Math.max(0, newest - (saidAt(hit) || newest))) / YEAR_MS) }))
		.sort((a, b) => b.score - a.score);
	const inTurns = new Set<SearchHit>();
	for (const [at, hit] of hits.entries()) inTurns.add(aged[at]!.hit).add(hit);
	return [...inTurns];
}
