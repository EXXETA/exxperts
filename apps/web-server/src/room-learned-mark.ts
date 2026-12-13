// Which entries of a session file a learn took and saved, and which of those it
// gave up on.
//
// Files: `${sessionFile}.learned.json` = { "schemaVersion": 1, "learned": ["<entry id>", ...] }
// and `${sessionFile}.skipped.json` = { "schemaVersion": 1, "skipped": [...] }.
// A learn that kept nothing, and one she undid, still mark their entries: the
// stretch is never learned again. A part whose calls failed is marked learned
// too, so no learn pays for it again, and skipped: the room's cut counts it
// unlearned (room-shortening.ts), so a summary takes it, never a cut without
// one. Skipped is written first, so a stop between the two never reads as
// learned. `${sessionFile}.typed.json` = { "schemaVersion": 1, "typed": [...] }
// holds her messages no learn had read when she removed a note (memory-learn.ts
// keepAnswersSoFarOutOfLearningLocked), and her message whose turn was kept out
// of learning only for another room's answer it brought (learnAsTyped): a learn
// reads them only as she typed them, the second kind too where its Learning-off
// marks keep it out of every other reader, and Remember reads none of them. Named after the session file, so Forget
// of the conversation erases them by the conversation's name (forget-erase.ts).
//
// Only node's own modules and the runtime's flushed writer here, as
// room-segments.ts: Forget's erase works from the room folder alone.

import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

type ListKind = "learned" | "skipped" | "typed";

export function learnedFileOf(sessionFile: string): string {
	return `${sessionFile}.learned.json`;
}

const fileOf = (sessionFile: string, kind: ListKind) => `${sessionFile}.${kind}.json`;

const UNREADABLE = "the learned entries beside a session file could not be read";

/** The list on disk; null when there is no file. Throws when it is there and can't be read or its schemaVersion is not 1. */
function readList(sessionFile: string, kind: ListKind = "learned"): string[] | null {
	let raw: string;
	try {
		raw = fs.readFileSync(fileOf(sessionFile, kind), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw new Error(UNREADABLE);
	}
	let parsed: any;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error(UNREADABLE);
	}
	const list = parsed?.[kind];
	if (parsed?.schemaVersion !== 1 || !Array.isArray(list) || !list.every((id: unknown) => typeof id === "string" && id.length > 0)) throw new Error(UNREADABLE);
	return list;
}

/** Written whole and flushed (writeFileAtomic): a kill or a power cut leaves the old list or the new one. */
function writeList(sessionFile: string, ids: readonly string[], kind: ListKind = "learned"): void {
	writeFileAtomic(fileOf(sessionFile, kind), `${JSON.stringify({ schemaVersion: 1, [kind]: ids }, null, 2)}\n`);
}

function addTo(sessionFile: string, entryIds: readonly string[], kind: ListKind): void {
	const list = readList(sessionFile, kind) ?? [];
	const known = new Set(list);
	const added = entryIds.filter((id) => typeof id === "string" && id.length > 0 && !known.has(id) && (known.add(id), true));
	if (added.length === 0) return;
	writeList(sessionFile, [...list, ...added], kind);
}

function removeFrom(sessionFile: string, entryIds: readonly string[], kind: ListKind): void {
	const list = readList(sessionFile, kind);
	if (!list) return;
	const remove = new Set(entryIds);
	const kept = list.filter((id) => !remove.has(id));
	if (kept.length === list.length) return;
	writeList(sessionFile, kept, kind);
}

/** No lock. None when there is no file; throws when it is there and can't be read or its schemaVersion is not 1 (a caller then counts the cut unlearned). */
export function readLearnedEntries(sessionFile: string): ReadonlySet<string> {
	return new Set(readList(sessionFile) ?? []);
}

/**
 * Locked: the caller holds withRoomSaveLock for the room owning sessionFile, in
 * the same hold as the learn's memory save, so learned means saved. Adds ids,
 * each once; never removes one. Throws, writing nothing, when the file is there
 * and can't be read.
 */
export function addLearnedEntries(sessionFile: string, entryIds: readonly string[]): void {
	addTo(sessionFile, entryIds, "learned");
}

/** No lock, as readLearnedEntries: the learned entries a learn gave up on. */
export function readSkippedEntries(sessionFile: string): ReadonlySet<string> {
	return new Set(readList(sessionFile, "skipped") ?? []);
}

/** No lock, as readLearnedEntries: her messages a learn reads only as she typed them. */
export function readTypedEntries(sessionFile: string): ReadonlySet<string> {
	return new Set(readList(sessionFile, "typed") ?? []);
}

/** Locked, as addLearnedEntries: her messages a learn reads only as she typed them (the typed list, above). */
export function addTypedEntries(sessionFile: string, entryIds: readonly string[]): void {
	addTo(sessionFile, entryIds, "typed");
}

/** Locked, as addLearnedEntries, and called before it for the same entries: a learn gave up on them. */
export function addSkippedEntries(sessionFile: string, entryIds: readonly string[]): void {
	addTo(sessionFile, entryIds, "skipped");
}

/** Locked, as addLearnedEntries. The one way to unmark: removes only these ids, from both lists. Called when a learned message is edited, before its part is learned again. */
export function removeLearnedEntriesLocked(sessionFile: string, entryIds: readonly string[]): void {
	removeFrom(sessionFile, entryIds, "learned");
	removeFrom(sessionFile, entryIds, "skipped");
}
