// Notes from recordings that aren't saved yet, each in its room's folder: what was said, and what the room's AI made of it.
//
// Written as it is read, so that nothing is lost when the app or the computer stops in the middle. The sound is
// never written. Gone once the person saves the notes or throws them away.
//
//   <room>/runtime/call-notes/<id>.json    all but what was said
//   <room>/runtime/call-notes/<id>.said    a line of JSON for each line that was said
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { persistentAgentRootPath } from "../persistent-room-workspace-policy.js";
import { writeRoomJson } from "../room-box/also-allowed.js";
import type { SaidLine, WaitingNotes } from "./shapes.js";

type Kept = Omit<WaitingNotes, "said" | "unread" | "away">;

const ID = /^n[0-9a-z]{8,24}$/;
const folderOf = (roomId: string): string => path.join(persistentAgentRootPath(roomId), "runtime", "call-notes");
const fileOf = (roomId: string, id: string, end: "json" | "said"): string => path.join(folderOf(roomId), `${id}.${end}`);

export function beginNotes(roomId: string, what: Pick<Kept, "from" | "file" | "told">): string {
	const now = Date.now(), id = `n${now.toString(36)}${randomBytes(4).toString("hex")}`;
	writeRoomJson(fileOf(roomId, id, "json"), { version: 1, id, ...what, since: now, seconds: 0, step: "listening", draft: null });
	fs.writeFileSync(fileOf(roomId, id, "said"), "", { mode: 0o600 });
	return id;
}

/** Said again and again while a recording is read, so that another exxperts on the same data leaves it alone (wasReadLately). */
export function isRead(roomId: string, id: string): void {
	const now = new Date();
	try { fs.utimesSync(fileOf(roomId, id, "json"), now, now); } catch { /* It is said again in a moment. */ }
}
export function wasReadLately(roomId: string, id: string): boolean {
	try { return Date.now() - fs.statSync(fileOf(roomId, id, "json")).mtimeMs < 60_000; } catch { return false; }
}

/** Fails where the room is gone: its folder isn't made anew. */
export function addSaid(roomId: string, id: string, line: SaidLine): void {
	const said = fileOf(roomId, id, "said"), file = fs.openSync(said, fs.constants.O_APPEND | fs.constants.O_WRONLY);
	try {
		const { size } = fs.fstatSync(file);
		// Half a line, on a full disk, would spoil the next one too. Taken back by its path: Windows lets a file that is open for adding only grow.
		try { fs.writeFileSync(file, `${JSON.stringify(line)}\n`); } catch (error) { fs.truncateSync(said, size); throw error; }
	} finally {
		fs.closeSync(file);
	}
}

/** What was said once more, with who said each line: that is known only at its end. */
export function tellPeople(roomId: string, id: string, lines: readonly SaidLine[]): void {
	if (lines.length === 0) return;
	// Beside its place first: whatever happens in between, what was said stays.
	writeFileAtomic(fileOf(roomId, id, "said"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
}

export const UNREADABLE = "These notes can't be read right now. Try again.";
/** Null where there is nothing to read. What is there and can't be read, as a virus scanner may hold a file for a moment, is told, or it would pass for nothing. */
function ifThere<T>(read: () => T): T | null {
	try { return read(); } catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw Object.assign(new Error(UNREADABLE), { statusCode: 503, cause: error });
	}
}
const textIn = (file: string): string | null => ifThere(() => fs.readFileSync(file, "utf8"));

function readSaid(text: string): SaidLine[] {
	// A line cut off by a crash is none.
	return text.split("\n").flatMap((line) => { try { return line ? [JSON.parse(line) as SaidLine] : []; } catch { return []; } }).sort((a, b) => a.at - b.at || a.id - b.id);
}

export function readNotes(roomId: string, id: string): WaitingNotes | null {
	if (!ID.test(id)) return null;
	const text = textIn(fileOf(roomId, id, "json"));
	let kept: Kept & { version?: number };
	try { kept = JSON.parse(text ?? ""); } catch { return null; }
	if (kept?.version !== 1 || kept.id !== id) return null;
	delete kept.version;
	try { return { ...kept, said: readSaid(textIn(fileOf(roomId, id, "said")) ?? "") }; } catch { return { ...kept, said: [], unread: true }; }
}

/** Notes that can't be read right now, by the time in their name: they are told, and hide no others. */
const awayNotes = (id: string): WaitingNotes => ({ id, from: "call", since: parseInt(id.slice(1, -8), 36), seconds: 0, step: "failed", trouble: UNREADABLE, draft: null, said: [], away: true });

/** The oldest first. */
export function listNotes(roomId: string): WaitingNotes[] {
	const names = ifThere(() => fs.readdirSync(folderOf(roomId))) ?? [];
	// What a crash left of notes that are gone. Where it cut off a move, the next start brings them back (windows-renames.ts), so all of theirs stays.
	const there = new Set(names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)));
	const moving = new Set(names.filter((name) => /\.(?:new|aside)$/.test(name)).map((name) => name.split(".")[0]!));
	for (const name of names) {
		const [id, kind] = name.split(".");
		if (kind && ID.test(id!) && !there.has(id!) && !moving.has(id!)) fs.rmSync(path.join(folderOf(roomId), name), { force: true });
	}
	return [...there].flatMap((id) => { try { return readNotes(roomId, id) ?? []; } catch { return awayNotes(id); } }).sort((a, b) => a.since - b.since);
}

/** Null when they are gone meanwhile: then nothing is written. */
export function changeNotes(roomId: string, id: string, change: Partial<Omit<Kept, "id">>): WaitingNotes | null {
	const notes = readNotes(roomId, id);
	if (!notes) return null;
	const { said, unread, ...kept } = { ...notes, ...change };
	writeRoomJson(fileOf(roomId, id, "json"), { version: 1, ...kept });
	return { ...kept, said, unread };
}

export function dropNotes(roomId: string, id: string): void {
	if (!ID.test(id)) return;
	let names: string[];
	try { names = fs.readdirSync(folderOf(roomId)); } catch { return; }
	// Whatever is named after them, also what a crash left half written; the notes themselves last, so a second try finds them.
	for (const name of names.filter((one) => one.startsWith(`${id}.`)).sort((a, b) => Number(a === `${id}.json`) - Number(b === `${id}.json`))) fs.rmSync(path.join(folderOf(roomId), name), { force: true });
}

/** A text of these notes on its way into the room's Files. It goes with them, should the app end in between. */
export function besideNotes(roomId: string, id: string, text: string): string {
	const file = `${path.join(folderOf(roomId), id)}.file`;
	fs.writeFileSync(file, text, { mode: 0o600 });
	return file;
}
