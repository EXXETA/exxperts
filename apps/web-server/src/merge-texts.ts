import { diffLines } from "./line-changes.js";

/**
 * Puts two changes of one text together, by lines: pure functions, so the page reads it as it is too. For a text the
 * person and the room both changed, and for taking one change back from a text that was changed again since.
 */

/** Lines `from` up to `to` of the text both began with, and what one side has there instead. */
interface Change { from: number; to: number; lines: string[] }

function changesFrom(base: string, now: string): Change[] {
	const changes: Change[] = [];
	let at = 0, open: Change | null = null;
	for (const { type, text } of diffLines(base, now)) {
		if (type === "same") { open = null; at += 1; continue; }
		if (!open) changes.push(open = { from: at, to: at, lines: [] });
		if (type === "del") { at += 1; open.to = at; } else open.lines.push(text);
	}
	return changes;
}

const same = (a: Change, b: Change): boolean => a.from === b.from && a.to === b.to && a.lines.length === b.lines.length && a.lines.every((line, at) => line === b.lines[at]);

/**
 * `base` with what each side changed of it. The same change on both sides counts once. Changes of the same lines clash,
 * and so do those of lines right beside each other: a sentence put together wrongly is worse than a question. Line endings
 * stay as each side has them.
 */
export function mergeTexts(base: string, mine: string, theirs: string): { text: string } | { clash: true } {
	if (mine === theirs || theirs === base) return { text: mine };
	if (mine === base) return { text: theirs };
	const left = changesFrom(base, mine), right = changesFrom(base, theirs), all: Change[] = [];
	for (let l = 0, r = 0; l < left.length || r < right.length;) {
		const a = left[l], b = right[r];
		if (a && b && same(a, b)) { all.push(a); l += 1; r += 1; }
		else if (a && b && a.from <= b.to && b.from <= a.to) return { clash: true };
		else if (a && (!b || a.from < b.from)) { all.push(a); l += 1; }
		else { all.push(b!); r += 1; }
	}
	const lines = base.split("\n"), together: string[] = [];
	let at = 0;
	// One by one: a change may hold more lines than a call can take.
	for (const change of [...all, { from: lines.length, to: lines.length, lines: [] }]) {
		for (; at < change.from; at++) together.push(lines[at]!);
		for (const line of change.lines) together.push(line);
		at = change.to;
	}
	return { text: together.join("\n") };
}
