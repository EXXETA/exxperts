// A note that loses only a part: what stays must be the note with some of its words left out, and say nothing else.

import { findStructuralLine } from "./memory-entries.js";
import { cutsTheNot, onlyBounds } from "./says-no.js";

/** Which of the note's words the kept words are, each matched at the first place it can be; null when one is not there. */
function staysOf(note: readonly string[], left: readonly string[]): boolean[] | null {
	const stays = note.map(() => false);
	let at = 0;
	for (const word of left) {
		while (at < note.length && note[at] !== word) at++;
		if (at === note.length) return null;
		stays[at++] = true;
	}
	return stays;
}

/** A text's words for the shortening check: letters and digits, case aside, each with where it sits in the text. */
function wordsAt(text: string): Array<{ word: string; start: number; end: number }> {
	return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((found) => ({ word: found[0].toLocaleLowerCase(), start: found.index!, end: found.index! + found[0].length }));
}

/**
 * Whether `kept` is the note's `text` with words taken out and nothing else: every word of it is in the note, in the
 * same order, case and punctuation aside; some word is gone and some stays. Answers the words taken out as the note
 * wrote them, runs apart joined by " … ", or null when it is not. A word the note says twice can be matched either
 * way: of the earliest and the latest match, the one that takes out fewer runs is shown. Words a note can't hold (a
 * heading or a comment opener on a line) are null too, as the save of the shortened note would refuse them. So are kept
 * words that say something else than the note did: without its "not", or a figure without its minus.
 */
export function wordsTakenOut(text: string, kept: string): string | null {
	if (findStructuralLine(kept) !== null) return null;
	const note = wordsAt(text);
	const left = wordsAt(kept);
	if (left.length === 0 || left.length >= note.length) return null;
	const earliest = staysOf(note.map((at) => at.word), left.map((at) => at.word));
	if (!earliest) return null;
	const latest = staysOf(note.map((at) => at.word).reverse(), left.map((at) => at.word).reverse())!.reverse();
	const runsOf = (stays: boolean[]) => stays.filter((stay, at) => !stay && (at === 0 || stays[at - 1])).length;
	const stays = runsOf(latest) <= runsOf(earliest) ? latest : earliest;
	// A minus that stood before a figure stays with it: "-18" kept as "18" is another figure.
	const signed = (words: string, at: number) => /(?:^|[\s(])[-−]$/.test(words.slice(0, at));
	const keptAt = note.filter((_, at) => stays[at]);
	if (left.some((word, at) => /^\p{N}/u.test(word.word) && signed(kept, word.start) !== signed(text, keptAt[at]!.start))) return null;
	const runs: string[] = [];
	for (let first = 0; first < note.length; first++) {
		if (stays[first]) continue;
		let last = first;
		while (last + 1 < note.length && !stays[last + 1]) last++;
		const run = text.slice(note[first].start, note[last].end);
		// "Mira does not normally attend", kept as "Mira does attend", is the opposite.
		if (cutsTheNot(first === 0 ? null : text.slice(0, note[first].start), run, last === note.length - 1 ? null : text.slice(note[last].end))) return null;
		runs.push(run);
		first = last;
	}
	// Nor does a "not", an "only" or an "until" go alone: what stays would say more than the note did, or the opposite.
	if (runs.some(onlyBounds)) return null;
	return runs.join(" … ");
}
