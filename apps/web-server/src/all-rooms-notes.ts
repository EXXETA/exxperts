// A note given to all rooms (learned-all-rooms.tsx) stands twice: in its room's memory, and as a line under Settings,
// Instructions, which every room reads. Taking the note back in its room takes that line out too: someone who undoes
// "I'm vegetarian" means it, and would never look for it in Settings. Bringing the note back brings the line back.
// Changing the note there changes the line, or a birthday put right in one room stays wrong in all the others.
//
// Only a line that came from a note by the person's press follows it, and only while it still says the note's words: a
// line they typed or changed is theirs. It follows an Undo, a Forget (the panel's too, which keeps the note under Archived
// notes) and an ask in the chat, never a note that left memory by itself, such as for its age.
//
// That text counts as the person's own words, so a line takes only words they saw whole and saved: what they typed over
// the note, or what they gave all rooms before, which an Undo returns to. What the room wrote anew, after a correction in
// the chat or from a page, stays in its room until they press for it: the chat then says what the other rooms still know,
// and the press puts the new line in the old one's place.
//
// A room's id and a note's number are used again once theirs is gone. So a row names the room by the moment it was made
// too, and a note that is nowhere any more is followed again only if it comes back with the line's words: another note
// that got its number never speaks to all rooms. The line then stands as the person's own.
//
// <state>/all-rooms-notes.json holds which note each line came from, with a mark of its words and never the words, so a
// forgotten note leaves none here. On the desktop only: a shared server offers no note to all rooms.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { forgottenRow } from "./memory-entries.js";
import { loadMemoryDocument, readForgottenNotes } from "./memory-entries-store.js";
import { notesAnUndoTookOut } from "./memory-changes.js";
import { noteInWords } from "./memory-shown-words.js";
import { noteWords } from "./open-items.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { globalInstructionsPath, readGlobalInstructions, writeGlobalInstructions } from "./persistent-room-instructions.js";
import { savedTextOrThrow } from "./saved-text.js";
import { isSharedServer } from "./server-hooks.js";
import { roomNameOf } from "./your-name.js";

interface GivenNote {
	/** Empty, as `note` is, once the room is gone: the line is the person's own from then on, and Memory still lists it. */
	room: string;
	note: string;
	/** When its room was made. None in a row from before this was kept (`allRoomsFollowAtStart`). */
	made?: number;
	/** The mark of the line's words. */
	words: string;
	/** The note was taken back, and its line with it. */
	out?: true;
	/** The note is neither in memory nor archived nor taken back, and its line stands. */
	away?: true;
	/** The marks of what the line said before, the newest last. */
	was?: string[];
}

/** How many earlier wordings of a line an Undo can return to. */
const WAS_KEPT = 10;

const markOf = (words: string) => crypto.createHash("sha256").update(words.trim()).digest("hex").slice(0, 32);
const lineWords = (line: string) => line.replace(/^\s*[-*•]\s+/, "").trim();
/** Where it is kept: a copy of the app takes it along beside the text (copy-parts.ts). */
export const allRoomsNotesPath = () => path.join(path.dirname(globalInstructionsPath()), "all-rooms-notes.json");

function givenIn(text: string): GivenNote[] {
	try {
		const list = JSON.parse(text)?.notes;
		return Array.isArray(list) ? list.filter((row) => typeof row?.room === "string" && typeof row?.note === "string" && typeof row?.words === "string") : [];
	} catch {
		return [];
	}
}

function readGiven(): GivenNote[] {
	try {
		return givenToChange();
	} catch {
		return [];
	}
}

/** Which note each line came from, for the next change to them. Throws where the disk doesn't give the file just now: a change would be saved without the others. */
export const givenToChange = (): GivenNote[] => givenIn(savedTextOrThrow(allRoomsNotesPath()) ?? "");

/** When the room was made, undefined where there is none or it can't be read. */
function madeOf(room: string): number | undefined {
	try {
		const made = Number(createPersistentAgentInstance(room).readAgentJson()?.createdAt);
		return Number.isFinite(made) && made > 0 ? made : undefined;
	} catch {
		return undefined;
	}
}
/** Whether the row's note may still speak for its line: the room is the one it was given in. */
const isTheirs = ({ room, made }: GivenNote): boolean => made !== undefined && madeOf(room) === made;
/** The line without its note; one that was taken back has no line, and leaves nothing. */
const lineAlone = (row: GivenNote): GivenNote[] => (row.out ? [] : [{ room: "", note: "", words: row.words }]);

/**
 * After a copy brought in the text all rooms read, and `came`, its rooms by the id each had there: the lines follow
 * their notes here as they did there. One whose room didn't come is the person's own line from now on.
 */
export function allRoomsNotesCame(text: string, came: ReadonlyMap<string, string>): void {
	if (isSharedServer()) return;
	const marks = new Set(readGlobalInstructions().text.split("\n").map((line) => markOf(lineWords(line))));
	const rows = givenIn(text).flatMap((row): GivenNote[] => {
		const room = came.get(row.room);
		if (room === undefined || (!row.out && !marks.has(row.words))) return [];
		const was = Array.isArray(row.was) ? row.was.filter((each) => typeof each === "string").slice(-WAS_KEPT) : [];
		const here: GivenNote = { room, note: row.note, words: row.words, ...(typeof row.made === "number" ? { made: row.made } : {}), ...(row.out ? { out: true as const } : {}), ...(row.away ? { away: true as const } : {}), ...(was.length ? { was } : {}) };
		// The room was given in there, and keeps the moment it was made.
		return isTheirs(here) ? [here] : lineAlone(here);
	});
	if (rows.length) keepGiven([...givenToChange().filter((row) => !rows.some((each) => each.room !== "" && each.room === row.room && each.note === row.note)), ...rows]);
}

/** The row with its line saying `words` now. */
function reworded(row: GivenNote, words: string): GivenNote {
	const mark = markOf(words);
	return { room: row.room, note: row.note, ...(row.made === undefined ? {} : { made: row.made }), words: mark, was: [...(row.was ?? []), row.words].filter((each, at, all) => each !== mark && all.lastIndexOf(each) === at).slice(-WAS_KEPT) };
}

const keepGiven = (notes: readonly GivenNote[]) => writeFileAtomic(allRoomsNotesPath(), `${JSON.stringify({ schemaVersion: 1, notes }, null, 2)}\n`);

/** The text about to be saved, without the line `given`'s note had until now: a note given again never stands there twice. */
export function withoutLineBefore(text: unknown, given?: { room?: unknown; note?: unknown; words?: unknown }): unknown {
	if (isSharedServer() || typeof text !== "string" || typeof given?.words !== "string") return text;
	const row = givenToChange().find((each) => each.room === given.room && each.note === given.note && !each.out && isTheirs(each));
	if (!row || row.words === markOf(given.words)) return text;
	return text.split("\n").filter((line) => markOf(lineWords(line)) !== row.words).join("\n");
}

/** What all rooms read for each note of this room given to them, by the note's id: other words than the note's where it changed since. */
export function linesInAllRooms(room: string): Record<string, string> {
	if (isSharedServer()) return {};
	const given = readGiven().filter((row) => row.room === room && !row.out && !row.away && isTheirs(row));
	if (given.length === 0) return {};
	const lines = readGlobalInstructions().text.split("\n").map(lineWords);
	return Object.fromEntries(given.flatMap((row) => {
		const line = lines.find((each) => markOf(each) === row.words);
		return line === undefined ? [] : [[row.note, line]];
	}));
}

/** One line of the text all rooms read that came from a note, as a room's Memory lists it. */
export interface AllRoomsLine {
	words: string;
	/** Where the note is kept. Absent for a reader who may not see that room. */
	from?: { room: string; name: string; note: string };
	/** The note as its room holds it now. Absent once it is there no more: then only the line is left to take out. */
	text?: string;
	/** The note says something else by now, in its own room alone. `give`: it may be given to all rooms, being the person's own words or the chat's. */
	since?: { words: string; give: boolean };
}

/** Every line that came from a note, in the text's order. */
export function allRoomsLines(hidden: (room: string) => boolean = () => false): AllRoomsLine[] {
	if (isSharedServer()) return [];
	const given = readGiven().filter((row) => !row.out);
	if (given.length === 0) return [];
	const rooms = new Map<string, ReadonlyMap<string, { text: string; origin?: string }>>();
	const notesOf = (room: string) => {
		const held = rooms.get(room);
		if (held) return held;
		let notes: ReadonlyMap<string, { text: string; origin?: string }> = new Map();
		try {
			notes = new Map(loadMemoryDocument(room, { migrate: "in-memory" }).doc.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry] as const)));
		} catch {
			// Its memory can't be read: its line stands all the same.
		}
		rooms.set(room, notes);
		return notes;
	};
	return readGlobalInstructions().text.split("\n").map(lineWords).flatMap((words): AllRoomsLine[] => {
		const rows = given.filter((row) => row.words === markOf(words));
		if (words === "" || rows.length === 0) return [];
		const seen = rows.filter((row) => isTheirs(row) && !hidden(row.room));
		const row = seen.find((each) => notesOf(each.room).has(each.note)) ?? seen[0];
		if (!row) return [{ words }];
		const from = { room: row.room, name: roomNameOf(row.room), note: row.note };
		const entry = row.away ? undefined : notesOf(row.room).get(row.note);
		if (!entry) return [{ words, from }];
		const now = [noteInWords(entry.text), noteWords(entry.text)];
		return [{ words, from, text: entry.text, ...(now.includes(words) ? {} : { since: { words: now[0]!, give: entry.origin === "you" || entry.origin === "chat" } }) }];
	});
}

/** Whether the room still holds the note, in memory or archived. One whose memory can't be read just now doesn't say so, and the next change there does. */
function holdsNote(room: string, note: string): boolean {
	try {
		const { doc, archive } = loadMemoryDocument(room, { migrate: "in-memory" });
		return [...doc.topics.flatMap((topic) => topic.entries), ...archive].some((entry) => entry.id === note);
	} catch {
		return false;
	}
}

/**
 * After the text all rooms read was saved: a line gone from it follows no note any more, and `given` is the note its new
 * line came from. An Undo in Memory gives a line back as it was: with no room, as the person's own, where its room is
 * gone, and else with a note its room may not hold any more, whose number another note can get. `gone`: it was gone
 * already when the line was taken out, so a note of that number is another one. `before`: givenToChange, read ahead of
 * that save.
 */
export function allRoomsTextSaved(text: string, given?: { room?: unknown; note?: unknown; words?: unknown; gone?: unknown }, before = givenToChange()): void {
	if (isSharedServer()) return;
	const marks = new Set(text.split("\n").map((line) => markOf(lineWords(line))));
	const next = before.filter((row) => row.out || marks.has(row.words));
	if (typeof given?.room === "string" && typeof given.note === "string" && typeof given.words === "string" && marks.has(markOf(given.words))) {
		const { room, note, words } = given;
		if (room === "") next.splice(0, next.length, ...next.filter((row) => row.room !== "" || row.words !== markOf(words)), { room, note: "", words: markOf(words) });
		else {
			const held = before.find((row) => row.room === room && row.note === note && isTheirs(row) && !row.away), made = madeOf(room);
			next.splice(0, next.length, ...next.filter((row) => row.room !== room || row.note !== note), held ? reworded(held, words) : { room, note, ...(made === undefined ? {} : { made }), words: markOf(words), ...(given.gone !== true && holdsNote(room, note) ? {} : { away: true as const }) });
		}
	}
	if (JSON.stringify(next) !== JSON.stringify(before)) keepGiven(next);
}

/** After a room's memory changed: the lines of notes taken back there leave the text all rooms read, come back with them, and change with them. Never throws: the note's own change is done. */
export function allRoomsFollow(room: string): void {
	if (isSharedServer()) return;
	const given = readGiven(), here = given.filter((row) => row.room === room);
	if (here.length === 0) return;
	try {
		if (!here.some(isTheirs)) return;
		const { doc, archive } = loadMemoryDocument(room, { migrate: "in-memory" });
		const inMemory = new Map(doc.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry] as const)));
		const standing = new Set(archive.map((entry) => entry.id));
		const takenBack = new Set([...archive.filter((entry) => forgottenRow(entry.why) || entry.undone).map((entry) => entry.id), ...readForgottenNotes(room).map((row) => row.id)]);
		// A note in neither place left with an Undo of its whole answer, which only the history tells.
		if (given.some((row) => row.room === room && !row.out && !inMemory.has(row.note) && !standing.has(row.note) && !takenBack.has(row.note))) for (const id of notesAnUndoTookOut(createPersistentAgentInstance(room))) if (!standing.has(id)) takenBack.add(id);
		const now = readGlobalInstructions();
		if (now.unreadable) return;
		let lines = now.text ? now.text.split("\n") : [];
		const saysIt = (mark: string) => lines.some((line) => markOf(lineWords(line)) === mark);
		const next = given.flatMap((row): GivenNote[] => {
			if (row.room !== room || !isTheirs(row)) return [row];
			const entry = inMemory.get(row.note);
			if (!entry) {
				if (!row.out && !takenBack.has(row.note)) return [standing.has(row.note) || row.away ? row : { ...row, away: true }];
				if (row.out) return [row];
				lines = lines.filter((line) => markOf(lineWords(line)) !== row.words);
				const { away: _away, ...taken } = row;
				return [{ ...taken, out: true }];
			}
			const each = [noteInWords(entry.text), noteWords(entry.text)];
			const same = each.find((words) => markOf(words) === row.words);
			if (row.out) {
				if (same === undefined) return [row];
				if (!saysIt(row.words)) lines = [...lines, `- ${same}`];
				const { out: _back, ...back } = row;
				return [back];
			}
			if (row.away) {
				if (same === undefined) return lineAlone(row);
				const { away: _away, ...back } = row;
				return [back];
			}
			if (same !== undefined || !saysIt(row.words)) return [row];
			const words = each.find((every) => row.was?.includes(markOf(every))) ?? (entry.origin === "you" && entry.edited ? each[0]! : undefined);
			if (!words) return [row];
			// Where a line they typed says the new words already, that one is theirs, and the note's own goes.
			const typed = saysIt(markOf(words));
			lines = typed ? lines.filter((line) => markOf(lineWords(line)) !== row.words) : lines.map((line) => markOf(lineWords(line)) === row.words ? `- ${words}` : line);
			return typed ? [] : [reworded(row, words)];
		});
		const text = lines.join("\n");
		if (text !== now.text) writeGlobalInstructions(text);
		if (JSON.stringify(next) !== JSON.stringify(given)) keepGiven(next);
	} catch (error) {
		console.warn(`[all-rooms-notes] Settings, Instructions did not follow a note changed in its room: ${(error as Error).message}`);
	}
}

/** The room was deleted for good: none that gets its id later has a say in its lines. Never throws: the room is gone. */
export function allRoomsRoomGone(room: string): void {
	try {
		const given = readGiven();
		if (given.some((row) => row.room === room)) keepGiven(given.flatMap((row) => (row.room === room ? lineAlone(row) : [row])));
	} catch (error) {
		console.warn(`[all-rooms-notes] a deleted room's lines could not be let go: ${(error as Error).message}`);
	}
}

/**
 * A row from before `made` was kept says neither which room of that id it means nor which note of that number. It stays
 * with its note where that says the line's words, now or in the archive, and else the line is left alone.
 */
function settleOldRows(): void {
	const given = readGiven();
	if (!given.some((row) => row.room !== "" && row.made === undefined)) return;
	const next = given.flatMap((row): GivenNote[] => {
		if (row.room === "" || row.made !== undefined) return [row];
		const made = madeOf(row.room);
		if (made === undefined) return fs.existsSync(createPersistentAgentInstance(row.room).rootDir) ? [row] : lineAlone(row);
		try {
			const { doc, archive } = loadMemoryDocument(row.room, { migrate: "in-memory" });
			const says = [...doc.topics.flatMap((topic) => topic.entries), ...archive].some((entry) => entry.id === row.note && [noteInWords(entry.text), noteWords(entry.text)].some((words) => markOf(words) === row.words));
			return says ? [{ ...row, made }] : lineAlone(row);
		} catch {
			return [row];
		}
	});
	if (JSON.stringify(next) !== JSON.stringify(given)) keepGiven(next);
}

/** At the start of the app: a line that didn't follow its note, because the app stopped or the disk refused just then, does now. */
export function allRoomsFollowAtStart(): void {
	if (isSharedServer()) return;
	try {
		settleOldRows();
	} catch (error) {
		console.warn(`[all-rooms-notes] lines from before were not looked at: ${(error as Error).message}`);
	}
	for (const room of new Set(readGiven().map((row) => row.room))) if (room !== "") allRoomsFollow(room);
}
