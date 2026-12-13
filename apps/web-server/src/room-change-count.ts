// The room's change count: a number raised by every erase of words a run may have read (Forget on a note, and later
// a stretch), and nowhere else. A Memorize, Review, Remember or chat learn records it when it starts and compares it under the
// room's save lock before it saves; a count that moved means the run read words that are gone, so nothing from it
// may land. Try again never raises it: it replaces no wording.
//
// File: <room>/runtime/change-count.json = { "schemaVersion": 1, "count": <integer> }; a missing file reads 0.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

import { createPersistentAgentInstance } from "./persistent-agent-store.js";

function countFile(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "change-count.json");
}

/** No lock. 0 for a missing file; throws for one that is there and can't be read (a caller then treats the count as moved). */
export function readRoomChangeCount(agentId: string): number {
	let text: string;
	try {
		text = fs.readFileSync(countFile(agentId), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return 0;
		throw error;
	}
	const parsed = JSON.parse(text) as { schemaVersion?: unknown; count?: unknown };
	if (parsed?.schemaVersion !== 1 || !Number.isSafeInteger(parsed.count) || (parsed.count as number) < 0) throw new Error("the room's change count can't be read");
	return parsed.count as number;
}

/** Locked: the caller holds withRoomSaveLock. Adds one, written whole and flushed (writeFileAtomic); returns the new count. */
export function raiseRoomChangeCountLocked(agentId: string): number {
	const file = countFile(agentId);
	let count: number;
	try {
		count = readRoomChangeCount(agentId) + 1;
	} catch {
		// A file nobody can read still moves every run's count: any recorded number differs from a fresh start past it.
		count = Date.now();
	}
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, JSON.stringify({ schemaVersion: 1, count }) + "\n");
	return count;
}

/** Whether a run that recorded `recorded` at its start must be discarded: the count moved, or can't be read now. */
export function roomChangeCountMoved(agentId: string, recorded: number | undefined): boolean {
	if (recorded === undefined) return false;
	try {
		return readRoomChangeCount(agentId) !== recorded;
	} catch {
		return true;
	}
}

/** The count a run records as it starts; -1 when it can't be read, so any later read counts as moved. */
export function roomChangeCountAtStart(agentId: string): number {
	try {
		return readRoomChangeCount(agentId);
	} catch {
		return -1;
	}
}
