// What the runtime's next shortening of a chat would cut, and how far from its end a shorter cut has to stay.
//
// A learn (memory-learn.ts) and the room's shortening (room-shortening.ts) both ask it, so what a learn takes once a
// chat is at the net is what the cut there waits for.

import { estimateTokens, findCutPoint, type SessionEntry } from "@exxeta/exxperts-runtime";

/** Entries whose words a learn reads. */
export const takesWords = (entry: { type: string }): boolean => entry.type === "message" || entry.type === "custom_message";

/** The part before the newest summary's kept tail, where a summary covers it, else nothing: [0, boundary). */
export function summaryBoundary(branch: readonly SessionEntry[]): number {
	for (let index = branch.length - 1; index >= 0; index -= 1) {
		const entry = branch[index]!;
		if (entry.type !== "compaction") continue;
		const kept = branch.findIndex((each) => each.id === entry.firstKeptEntryId);
		return kept >= 0 ? kept : index + 1;
	}
	return 0;
}

/**
 * What the runtime's next shortening of this path would cut, by its own cut point (compaction.ts prepareCompaction,
 * which it does not export): the entries with words from the newest summary's kept tail to the new one. Null when it
 * would cut nothing.
 */
export function nextCut(branch: readonly SessionEntry[], keepRecentTokens: number): { entries: SessionEntry[]; firstKeptEntryId: string } | null {
	if (branch.length === 0 || branch.at(-1)!.type === "compaction") return null;
	const start = summaryBoundary(branch);
	const point = findCutPoint(branch as SessionEntry[], start, branch.length, keepRecentTokens);
	const firstKept = branch[point.firstKeptEntryIndex];
	if (!firstKept?.id) return null;
	const entries = branch.slice(start, point.firstKeptEntryIndex).filter(takesWords);
	return entries.length ? { entries, firstKeptEntryId: firstKept.id } : null;
}

/** The estimated size of these entries' words. */
export function tokensOf(entries: readonly SessionEntry[]): number {
	let total = 0;
	for (const entry of entries) {
		if (entry.type === "message") total += estimateTokens(entry.message);
		else if (entry.type === "custom_message") total += Math.ceil(JSON.stringify(entry.content ?? "").length / 4);
	}
	return total;
}

/**
 * The cut that ends before the first entry not `settled`, at the start of one of the person's messages, and the kept tail
 * that makes the runtime cut there. Null where nothing before that entry can be cut, or the runtime's own cut ends sooner.
 */
export function settledCut(branch: readonly SessionEntry[], tail: number, settled: (entry: SessionEntry) => boolean): { entries: SessionEntry[]; keepRecentTokens: number } | null {
	const start = summaryBoundary(branch);
	const waits = branch.findIndex((entry, index) => index >= start && takesWords(entry) && !settled(entry));
	for (let at = waits; at > start; at -= 1) {
		const entry = branch[at]!;
		if (entry.type !== "message" || entry.message.role !== "user") continue;
		// One more than what follows the message reaches into it, so the cut falls in front of it.
		const keepRecentTokens = tokensOf(branch.slice(at + 1)) + 1;
		if (keepRecentTokens <= tail) return null;
		const cut = nextCut(branch, keepRecentTokens);
		if (cut && cut.entries.every(settled)) return { entries: cut.entries, keepRecentTokens };
	}
	return null;
}
