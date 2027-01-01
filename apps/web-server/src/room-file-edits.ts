import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withFileMutationQueue, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { persistentAgentRootPath, type PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { textCanBeEdited } from "./plain-text-preview.js";
import { keepPersonsEdit, keepSetAside, versionsAsTheyAre } from "./room-file-versions.js";
import { RoomFilesError } from "./room-files.js";
import { whereItIsNow } from "./own-folder-names.js";
import { folderFileToRead, readRoomFolderFile } from "./room-folder-files.js";
import { apart } from "./room-folder-put-back.js";
import { type EditSaved, type EditText, TEXT_EDITED_MAX_CHARS } from "./room-folder-shapes.js";

/**
 * A text of the room's folders that the person changes themselves, beside the chat. The page names the version it
 * started from with every save, and a file that is another by now is never written over: the page gets the text as it
 * is and puts both together, or asks. What stood there before is kept as an earlier version (room-file-versions.ts).
 */

const SPACE_MARGIN_BYTES = 16 * 1024 * 1024;
const NO_LINK_AT_END = fs.constants.O_NOFOLLOW ?? 0;
const NO_WAIT = fs.constants.O_NONBLOCK ?? 0;
/** The least of a file that a disk writes at once. */
const BLOCK = 512;
/** The longest a cut save was still writing after its note: a file saved later than that was saved by something else. */
const WRITES_WITHIN_MS = 60 * 1000;
/** As long as the earlier versions, which hold both texts too. */
const NOTE_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
const LOOK_AGAIN_MS = 60 * 1000;

export const idOf = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");
const savedAt = (stat: fs.BigIntStats): number => Number(stat.mtimeMs);

const runtimeDir = (roomId: string): string => path.join(persistentAgentRootPath(roomId), "runtime");
const savingDir = (roomId: string): string => path.join(runtimeDir(roomId), "file-saving");
/** A save that is on its way to a file: both texts whole, from before the first byte is written until the last one is on the disk. One for each file, so a save of another file never takes the place of one that couldn't be finished yet. */
const savingPlace = (roomId: string, real: string): string => path.join(savingDir(roomId), `${idOf(Buffer.from(real)).slice(0, 32)}.json`);
interface Saving { path: string; at: number; before: string; after: string }

function savingNotes(roomId: string): string[] {
	try {
		return fs.readdirSync(savingDir(roomId)).filter((name) => name.endsWith(".json")).map((name) => path.join(savingDir(roomId), name));
	} catch {
		return [];
	}
}
export const savedInPart = (roomId: string): boolean => savingNotes(roomId).length > 0;

/** When a room's notes are looked for again. This process knows of each one it leaves itself, so what a kill left is looked for once. */
const lookFrom = new Map<string, number>();
/** Whether a save waits to be finished here: no file call in a room that was looked at and has none. */
export function cutSaveWaits(roomId: string): boolean {
	const now = Date.now();
	if (now < (lookFrom.get(roomId) ?? 0)) return false;
	const waits = savedInPart(roomId);
	lookFrom.set(roomId, waits ? now + LOOK_AGAIN_MS : Infinity);
	return waits;
}

/** What a note says no more is only in the way: one that can't be taken away is found done at the next look. */
function dropNote(note: string): void {
	try {
		fs.rmSync(note, { force: true });
	} catch { /* the next look */ }
}

const noSpace = (words = "There isn't enough space on this disk.") => new RoomFilesError("no_space", words);
const savedAgain = () => new RoomFilesError("file_changed", "This file was just saved again. Try once more.");
function fits(real: string, bytes: number): boolean {
	const disk = fs.statfsSync(path.dirname(real));
	return disk.bavail * disk.bsize >= bytes + SPACE_MARGIN_BYTES;
}

/** The opened file is still the one at its name: a program that saves by renaming puts another there. */
function atItsName(real: string, opened: fs.BigIntStats): void {
	const there = fs.lstatSync(real, { bigint: true, throwIfNoEntry: false });
	if (!there) throw new RoomFilesError("file_changed", "This file isn't there any more.");
	if (there.dev !== opened.dev || there.ino !== opened.ino) throw savedAgain();
}

function wholeOf(fd: number, size: number): Buffer {
	const bytes = Buffer.alloc(size);
	let at = 0;
	for (let read = -1; at < size && read !== 0; at += read) read = fs.readSync(fd, bytes, at, size - at, at);
	return bytes.subarray(0, at);
}

/**
 * Writes a file in place, as the room's own tools write, so its marks, rights and links stay; through the file that was
 * checked and read, never one put there since. `now` is that file as it was read: saved by another program meanwhile,
 * its bytes aren't kept anywhere, so they stay. That is looked at last, right before the first byte: the note takes the
 * disk its time. A power cut in the middle leaves both texts in the room's data, and `finishCutSave` puts the new one in place.
 */
export function writeInPlace(roomId: string, real: string, checked: fs.BigIntStats, now: { bytes: Buffer; stat: fs.BigIntStats }, after: Buffer): fs.BigIntStats {
	if (!fits(real, after.length)) throw noSpace();
	const note = savingPlace(roomId, real);
	const fd = fs.openSync(real, fs.constants.O_RDWR | NO_LINK_AT_END | NO_WAIT);
	const asRead = (): void => {
		const here = fs.fstatSync(fd, { bigint: true });
		if (here.dev !== checked.dev || here.ino !== checked.ino || !here.isFile()) throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
		if (here.mtimeNs !== now.stat.mtimeNs || here.size !== now.stat.size) throw savedAgain();
	};
	let begun = false;
	try {
		asRead();
		const saving: Saving = { path: real, at: Date.now(), before: now.bytes.toString("base64"), after: after.toString("base64") };
		fs.mkdirSync(savingDir(roomId), { recursive: true, mode: 0o700 });
		writeFileAtomic(note, JSON.stringify(saving), { mode: 0o600 });
		// Some disks tell the time of a save only roughly, so the bytes are compared too.
		if (!wholeOf(fd, now.bytes.length).equals(now.bytes)) throw savedAgain();
		asRead();
		atItsName(real, checked);
		begun = true;
		overwrite(fd, after);
		// Another program may write into the same file in the same moment. The person's own bytes are among its versions.
		if (!wholeOf(fd, after.length).equals(after)) {
			begun = false;
			throw savedAgain();
		}
		const left = fs.fstatSync(fd, { bigint: true });
		begun = false;
		atItsName(real, left);
		return left;
	} catch (error) {
		throw (error as NodeJS.ErrnoException).code === "ENOSPC" ? noSpace() : error;
	} finally {
		fs.closeSync(fd);
		// Begun and not ended, the file is in part the one and in part the other: the note stays until it is whole.
		if (begun) lookFrom.delete(roomId);
		else dropNote(note);
	}
}

/** The end is cut only once the new bytes stand there, so at no moment the file is empty. */
function overwrite(fd: number, bytes: Buffer): void {
	for (let at = 0; at < bytes.length;) at += fs.writeSync(fd, bytes, at, bytes.length - at, at);
	fs.ftruncateSync(fd, bytes.length);
	fs.fsyncSync(fd);
}

/**
 * Whether these bytes are what `overwrite` leaves when it is cut. It writes from the front over what is there and cuts the
 * end last, so the file is as long as one of the two texts, or on its way from the shorter to the longer one. Each block
 * is as it was or as it was to be, or the new bytes end in it; past the old end one may also not be written yet.
 */
function cutBetween(now: Buffer, before: Buffer, after: Buffer): boolean {
	const size = now.length;
	if (size !== before.length && size !== after.length && !(before.length < size && size < after.length)) return false;
	const was = Buffer.concat([before, Buffer.alloc(Math.max(0, size - before.length))], size);
	const will = Buffer.concat([after.subarray(0, size), was.subarray(Math.min(size, after.length))], size);
	for (let at = 0; at < size; at += BLOCK) {
		const [is, old, fresh] = [now, was, will].map((whole) => whole.subarray(at, at + BLOCK)) as [Buffer, Buffer, Buffer];
		if (is.equals(old)) continue;
		let to = 0;
		while (to < is.length && is[to] === fresh[to]) to += 1;
		if (!is.subarray(to).equals(old.subarray(to))) return false;
	}
	return true;
}

/**
 * Finishes each save that a power cut, a kill or a full disk ended in the middle. Only where the file still is what such
 * a save leaves: one that another program saved since stays as it is, and the text that didn't arrive is among its
 * earlier versions. The notes of those that can't be finished now stay for the next time, and are given back.
 */
export function finishCutSave(policy: PersistentRoomCapabilityPolicy): string[] {
	const left = savingNotes(policy.agentId).filter((note) => {
		const waits = !finished(policy, note);
		if (!waits) dropNote(note);
		return waits;
	});
	lookFrom.set(policy.agentId, left.length > 0 ? Date.now() + LOOK_AGAIN_MS : Infinity);
	return left;
}

/** False where the file may still be damaged. */
function finished(policy: PersistentRoomCapabilityPolicy, note: string): boolean {
	let real: string | null = null, fd: number | null = null;
	try {
		const notedAt = fs.statSync(note).mtimeMs;
		const saving = readSaving(fs.readFileSync(note, "utf-8"));
		// A torn note: then no byte of the file was written yet.
		if (!saving || Date.now() - saving.at >= NOTE_KEPT_MS) return true;
		real = whereItIsNow(policy.agentId)(saving.path, saving.at);
		const [was, will] = [Buffer.from(saving.before, "base64"), Buffer.from(saving.after, "base64")];
		const file = folderFileToRead(policy, real, "write");
		fd = fs.openSync(file.real, fs.constants.O_RDWR | NO_LINK_AT_END | NO_WAIT);
		const here = fs.fstatSync(fd, { bigint: true });
		if (here.dev !== file.checked.dev || here.ino !== file.checked.ino || !here.isFile()) return false;
		if (here.size > BigInt(Math.max(was.length, will.length)) || Number(here.mtimeMs) > notedAt + WRITES_WITHIN_MS) return true;
		const now = wholeOf(fd, Number(here.size));
		if (now.equals(will) || !cutBetween(now, was, will)) return true;
		if (!fits(file.real, will.length)) return false;
		// Cut once more, the file is as young as this try.
		fs.utimesSync(note, new Date(), new Date());
		overwrite(fd, will);
		return true;
	} catch {
		// Its folder is away or closed to the room just now, or the disk refused. A file that was deleted needs nothing.
		return real !== null && deleted(real);
	} finally {
		if (fd !== null) fs.closeSync(fd);
	}
}

function readSaving(text: string): Saving | null {
	try {
		const saving = JSON.parse(text) as Saving;
		return typeof saving?.path === "string" && typeof saving.at === "number" && typeof saving.before === "string" && typeof saving.after === "string" ? saving : null;
	} catch {
		return null;
	}
}

function deleted(real: string): boolean {
	try {
		return !fs.lstatSync(real, { throwIfNoEntry: false }) && fs.existsSync(path.dirname(real));
	} catch {
		return false;
	}
}

export const notEditable = () => new RoomFilesError("not_editable", "This file can't be changed here. Open it in its own program.");

/** A file's text, only when saving that text gives the same bytes again: one in another alphabet's old code would come back damaged. */
function textOf(bytes: Buffer): string {
	const text = bytes.toString("utf-8");
	if (text.length > TEXT_EDITED_MAX_CHARS || text.includes("\0") || !Buffer.from(text, "utf-8").equals(bytes)) throw notEditable();
	return text;
}

/** A file the person may change beside the chat, wherever it lies: how it is read as it is now, and written over that. */
export interface FileToChange {
	roomId: string;
	/** Where it lies: what its earlier versions go by. */
	real: string;
	read(): Promise<{ bytes: Buffer; at: number }>;
	/** Only over the bytes `read` gave last; the time it is saved at then. */
	write(after: Buffer): number;
	/** Takes the name off a file that has another one too. */
	apart?(): Promise<void>;
}

/** A file of the room's folders. `place` looks it up and refuses one that may not be changed; it is asked again before each write. */
export function folderFile(policy: PersistentRoomCapabilityPolicy, rawPath: string, place: () => ReturnType<typeof folderFileToRead>): FileToChange {
	let now: Awaited<ReturnType<typeof readRoomFolderFile>>;
	return {
		roomId: policy.agentId,
		real: place().real,
		async read() {
			// Read half finished, it would be taken for what somebody wrote.
			if (finishCutSave(policy).includes(savingPlace(policy.agentId, place().real))) throw noSpace("The last save of this file couldn't be finished. Free some space on its disk, then try again.");
			now = await readRoomFolderFile(policy, rawPath);
			return { bytes: now.bytes, at: savedAt(now.stat) };
		},
		write(after) {
			const { real, checked } = place();
			return savedAt(writeInPlace(policy.agentId, real, checked, now, after));
		},
		apart: () => apart(place().real),
	};
}

/** A text of the room's folders: of a kind that is text, in a folder the room may change too. */
const folderText = (policy: PersistentRoomCapabilityPolicy, rawPath: string): FileToChange => folderFile(policy, rawPath, () => {
	const file = folderFileToRead(policy, rawPath, "write");
	if (!textCanBeEdited(file.real)) throw notEditable();
	return file;
});

export const textForEdit = async (policy: PersistentRoomCapabilityPolicy, rawPath: string): Promise<EditText> => textOfFile(folderText(policy, rawPath));

export const textOfFile = (file: FileToChange): Promise<EditText> => withFileMutationQueue(file.real, async () => {
	const { bytes } = await file.read();
	return { version: idOf(bytes), text: textOf(bytes) };
});

/** The save couldn't be written since the file is another by now: its words are for the page to put both together. */
export class ChangedMeanwhile extends Error {
	constructor(readonly now: EditText) {
		super("This file changed meanwhile.");
	}
}

export interface TextSave { from: string; text: string; editing: string; aside?: boolean; /** The person chose it over what is there now, which has to be kept then; "anyway": they know that it can't be. */ over?: boolean | "anyway" }

/** What somebody else wrote and the person's own goes over can't be kept among the earlier versions. Nothing was written. */
export class NotKept extends Error {
	constructor() {
		super("The other version couldn't be kept among this file's earlier versions.");
	}
}

export const saveEditedText = async (policy: PersistentRoomCapabilityPolicy, rawPath: string, save: TextSave): Promise<EditSaved> => saveTextOver(folderText(policy, rawPath), save);

/**
 * Saves what the person wrote over the version they had. `editing` names one go at the file: its saves, a second apart,
 * are one change among the earlier versions. `aside`: they chose the file's own words over theirs, which are only kept.
 * One that couldn't be written stands among the versions no more: the list tells what the file has been.
 */
export async function saveTextOver(file: FileToChange, { from, text, editing, aside = false, over }: TextSave): Promise<EditSaved> {
	if (text.length > TEXT_EDITED_MAX_CHARS || text.includes("\0")) throw notEditable();
	const after = Buffer.from(text, "utf-8");
	return withFileMutationQueue(file.real, async () => {
		const before = await file.read();
		const [is, will] = [idOf(before.bytes), idOf(after)];
		const asItIs = { version: is, at: before.at, bytes: before.bytes.length };
		if (aside) {
			const kept = is === will || keepSetAside(file.roomId, file.real, before, after);
			return { ...asItIs, ...(kept ? {} : { kept: false as const }) };
		}
		// The same save sent twice, as when its first answer was lost, is done already.
		if (is === will) return asItIs;
		// Never over a file whose bytes this text can't hold.
		const now = textOf(before.bytes);
		if (is !== from) throw new ChangedMeanwhile({ version: is, text: now });
		const takeBack = versionsAsTheyAre(file.roomId, file.real, before.bytes);
		const kept = keepPersonsEdit(file.roomId, file.real, before, after, editing);
		if (!kept && over === true) throw new NotKept();
		try {
			return { version: will, at: file.write(after), bytes: after.length, ...(kept ? {} : { kept: false as const }) };
		} catch (error) {
			// Written in part, it is finished later (`finishCutSave`), and is a version then.
			if (kept && !savedInPart(file.roomId)) takeBack();
			throw error;
		}
	});
}
