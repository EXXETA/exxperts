// The one writer of the marks beside a session file, whose reader is
// room-segments.ts's readMarkedEntries:
// `${sessionFile}.marks.json` = { "schemaVersion": 1, "learningOff": [...], "forgotten": [...] },
// the ids that session file's entry ids. Remember and the room's recall never
// read a marked entry.
//
// Only node's own modules here: Forget's erase works from the room folder alone.

import fs from "node:fs";
import crypto from "node:crypto";
import { marksFileOf } from "./room-segments.js";

export type MarkList = "learningOff" | "forgotten";

const UNREADABLE = "the marks beside a session file could not be read";

/** Both lists on disk; null when there is no file. The same refusals as readMarkedEntries. */
function readLists(sessionFile: string): Record<MarkList, string[]> | null {
	let raw: string;
	try {
		raw = fs.readFileSync(marksFileOf(sessionFile), "utf-8");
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
	const ids = (list: unknown) => (Array.isArray(list) ? list.filter((id): id is string => typeof id === "string" && id.length > 0) : null);
	const learningOff = ids(parsed?.learningOff ?? []);
	const forgotten = ids(parsed?.forgotten ?? []);
	if (parsed?.schemaVersion !== 1 || !learningOff || !forgotten) throw new Error(UNREADABLE);
	return { learningOff, forgotten };
}

/** No lock. Both lists; none when there is no file; the same refusals as readMarkedEntries. */
export function readMarks(sessionFile: string): { learningOff: ReadonlySet<string>; forgotten: ReadonlySet<string> } {
	const lists = readLists(sessionFile);
	return { learningOff: new Set(lists?.learningOff ?? []), forgotten: new Set(lists?.forgotten ?? []) };
}

/**
 * Locked: the caller holds withRoomSaveLock for the room owning sessionFile.
 * Adds ids, each once, to one list, creating the file with both lists; a
 * temporary file renamed over the old one, so a kill leaves either whole.
 * Throws, writing nothing, when the file is there and can't be read.
 */
export function addMarks(sessionFile: string, list: MarkList, entryIds: readonly string[]): void {
	const lists = readLists(sessionFile) ?? { learningOff: [], forgotten: [] };
	const known = new Set(lists[list]);
	const added = entryIds.filter((id) => typeof id === "string" && id.length > 0 && !known.has(id) && (known.add(id), true));
	if (added.length === 0) return;
	const file = marksFileOf(sessionFile);
	const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
	fs.writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, ...lists, [list]: [...lists[list], ...added] }, null, 2)}\n`, { mode: 0o600 });
	fs.renameSync(tmp, file);
}
