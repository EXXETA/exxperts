// Lines about changes to a room (room-change-line.ts) made while it has no
// open conversation: a new room, or one at rest after Remember. They wait in
// one file in the room's runtime folder, and the next conversation the room
// opens starts with them, in order, each with its own time. Only the server
// writes them: ids, never a name and no words (thread-items-by-id.ts fills
// the words per reader). On the desktop the lines held are those of a room
// started from another (room-from-room.ts): the new room's first line, the
// old room's line, and the card that proposes a room.
//
// Taking them is cut-safe without a lock: every step is one synchronous call,
// and the file names the conversation they went to (`openedIn`) before they
// are written there, so a line shows once whatever the cut.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./persistent-agent-store.js";
import { forgottenLineIds } from "./forget-purge-store.js";
import { isRoomChangeLine, lineCarriesOn, type RoomChange, type ThreadItem } from "./thread-items-by-id.js";

const HELD_ROOM_LINES_FILE = "held-room-lines.json";
const HELD_ROOM_LINES_SCHEMA = 1;
/**
 * The most lines about the room it keeps while at rest; past it the oldest of them goes. The notes and proposals still
 * waiting (lineCarriesOn) are kept besides them, never counted: their own limits bound them.
 */
export const HELD_ROOM_LINES_MAX = 200;

type HeldRoomLines = { lines: ThreadItem[]; openedIn?: string };

const fileIn = (runtimeDir: string): string => path.join(runtimeDir, HELD_ROOM_LINES_FILE);
export const heldRoomLinesFile = fileIn;
const idOf = (item: ThreadItem): string => String(item.id ?? "");

/** The held lines; none when there is no file. Undefined when it can't be read: it is left alone and holds nothing. */
function readHeld(file: string): HeldRoomLines | undefined {
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { lines: [] };
		console.warn(`room_lines_unreadable ${path.basename(path.dirname(path.dirname(file)))}`);
		return undefined;
	}
	try {
		const parsed = JSON.parse(raw) as { schemaVersion?: unknown; lines?: unknown; openedIn?: unknown } | null;
		if (parsed?.schemaVersion !== HELD_ROOM_LINES_SCHEMA || !Array.isArray(parsed.lines)) throw new Error("shape");
		const read = parsed.lines.filter((line): line is ThreadItem => !!line && typeof line === "object" && typeof (line as ThreadItem).id === "string" && isRoomChangeLine(line));
		// A note or proposal a Forget cleared is out of reach while its erase waits (forget-purge-store.ts); while that list
		// can't be read, neither can this file, so nothing is written over it.
		const forgotten = read.some(lineCarriesOn) ? forgottenLineIds(path.dirname(path.dirname(file))) : new Set<string>();
		if (!forgotten) throw new Error("forget cleanup list");
		const lines = read.filter((line) => !lineCarriesOn(line) || !forgotten.has(idOf(line)));
		return { lines, ...(typeof parsed.openedIn === "string" && parsed.openedIn ? { openedIn: parsed.openedIn } : {}) };
	} catch {
		console.warn(`room_lines_unreadable ${path.basename(path.dirname(path.dirname(file)))}`);
		return undefined;
	}
}

function writeHeld(file: string, held: HeldRoomLines): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, JSON.stringify({ schemaVersion: HELD_ROOM_LINES_SCHEMA, lines: held.lines, ...(held.openedIn ? { openedIn: held.openedIn } : {}) }, null, 2) + "\n");
}

/** The held lines as they are, nothing taken; undefined when the file can't be read. */
export function heldRoomLines(runtimeDir: string): readonly ThreadItem[] | undefined {
	return readHeld(fileIn(runtimeDir))?.lines;
}

/**
 * Takes the lines of these ids out of the held ones: a Forget cleared them. False when the file can't be read, so
 * nothing changed; throws what the disk throws on the write.
 */
export function dropHeldRoomLines(runtimeDir: string, ids: readonly string[]): boolean {
	const file = fileIn(runtimeDir);
	const held = readHeld(file);
	if (!held) return false;
	// Written whatever the read left out: the read already leaves out what the cleanup list names, the file may not.
	const kept = held.lines.filter((line) => !ids.includes(idOf(line)));
	if (kept.length === 0 && !held.openedIn) fs.rmSync(file, { force: true });
	else writeHeld(file, { ...held, lines: kept });
	return true;
}

/**
 * Adds these lines after the held ones; one whose id is held already is not added again, so a repeat writes nothing.
 * False when the file can't be read, so nothing was held.
 */
export function holdRoomLines(runtimeDir: string, lines: readonly ThreadItem[]): boolean {
	const file = fileIn(runtimeDir);
	const held = readHeld(file);
	if (!held) return false;
	const known = new Set(held.lines.map(idOf));
	const added = lines.filter((line) => isRoomChangeLine(line) && !known.has(idOf(line)) && known.add(idOf(line)));
	if (added.length === 0) return true;
	const all = [...held.lines, ...added];
	let over = all.filter((line) => !lineCarriesOn(line)).length - HELD_ROOM_LINES_MAX;
	if (over > 0) console.warn(`room_lines_over_limit ${path.basename(path.dirname(runtimeDir))}: ${over} oldest dropped`);
	const kept: ThreadItem[] = [];
	for (const line of all) {
		if (over > 0 && !lineCarriesOn(line)) over--;
		else kept.push(line);
	}
	// The conversation the file names stays named: the next take leaves out what it holds.
	writeHeld(file, { lines: kept, ...(held.openedIn ? { openedIn: held.openedIn } : {}) });
	return true;
}

/** Rewrites a held line's change; false when no held line has that id, or the file can't be read. */
export function replaceHeldRoomLine(runtimeDir: string, id: string, change: RoomChange): boolean {
	const file = fileIn(runtimeDir);
	const held = readHeld(file);
	if (!held || !held.lines.some((line) => idOf(line) === id)) return false;
	writeHeld(file, { ...held, lines: held.lines.map((line) => (idOf(line) === id ? { ...line, roomChange: change } : line)) });
	return true;
}

/**
 * The held lines for a conversation being created, in their order: the
 * caller writes them first and then calls `taken`. Left out: a line the
 * conversation the file names already holds (they went there and the file
 * outlived a cut), and a line moved back from a conversation that still
 * exists (it is already there).
 */
export function takeHeldRoomLines(runtimeDir: string, threadId: string, thread: { exists(id: string): boolean; ids(id: string): ReadonlySet<string> }): { lines: ThreadItem[]; taken(): void } {
	const none = { lines: [], taken: () => {} };
	const file = fileIn(runtimeDir);
	const held = readHeld(file);
	if (!held) return none;
	const there = held.openedIn && held.openedIn !== threadId ? thread.ids(held.openedIn) : new Set<string>();
	const left = held.lines.filter((line) => !there.has(idOf(line)));
	if (left.length === 0) {
		if (held.lines.length > 0 || held.openedIn) fs.rmSync(file, { force: true });
		return none;
	}
	writeHeld(file, { lines: left, openedIn: threadId });
	const lines = left.filter((line) => !(typeof line.from === "string" && line.from !== threadId && thread.exists(line.from)));
	return { lines: lines.map(({ from: _from, ...line }) => line), taken: () => fs.rmSync(file, { force: true }) };
}
