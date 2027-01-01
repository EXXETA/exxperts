/**
 * Looking at a folder a person chose, for files that arrive in it: which are there, which of them are new, and which are
 * whole. Nothing here follows a link or opens a file of a key's name, and a folder is judged again before a file is taken.
 *
 * All of it waits for the disk without holding the server: a drive that went away can keep a read for minutes.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { markFromOutside } from "../from-outside-mark.js";
import { moveForeignFileOntoShelf, sanitizeShelfFilename } from "../persistent-room-shelf.js";
import { SHELF_READ_MAX_FILE_BYTES } from "../persistent-room-shelf-reading.js";
import { keptFolderOf } from "../own-folder-names.js";
import { roomFolderRefusal } from "../room-box/folder-offer.js";
import { isKeyFilename } from "../room-files.js";
import { type FileWanted, isWanted } from "./folder-wait-offer.js";

export type FolderTrouble = "gone" | "denied" | "refused";
/** One file as it is told from another: its number on the disk, its length and when it was last written. */
export interface FileMark { ino: string; size: number; mtime: number }
export interface FoundFile { name: string; mark: FileMark }

export const sameMark = (one: FileMark, other: FileMark): boolean => one.ino === other.ino && one.size === other.size && one.mtime === other.mtime;

/** What a program writes beside or instead of a file while it is on its way. */
const ON_ITS_WAY = /(?:\.(?:crdownload|part|partial|download|opdownload|tmp|temp|filepart|icloud)|~)$/i;
/** An office program's own mark that a file is open, and what the computer keeps for itself. */
const NOT_FILES = /^(?:~\$|\.|desktop\.ini$|thumbs\.db$|icon\r$)/i;

/** The names in a folder, files alone. Nothing of what is in them is read. */
export interface FolderNames { dev: string; /** When the folder's own list last changed. */ changed: number; files: string[]; onTheirWay: string[]; empty: boolean }

const troubleOf = (error: unknown): FolderTrouble => (["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException)?.code ?? "") ? "denied" : "gone");

/** Whether the list changed since; null where the folder can't be reached. */
export async function folderChanged(folder: string): Promise<{ dev: string; changed: number } | FolderTrouble> {
	try {
		const stat = await fs.promises.stat(folder);
		return stat.isDirectory() ? { dev: String(stat.dev), changed: stat.mtimeMs } : "gone";
	} catch (error) {
		return troubleOf(error);
	}
}

/** Whether a room may watch this folder at all: by the rule for a room's own folder, so never a whole home, the system's or the app's, nor what the app keeps for another room. */
export async function watchable(roomId: string | null, folder: string): Promise<{ folder: string } | FolderTrouble> {
	if (!path.isAbsolute(folder)) return "gone";
	try {
		// Asked for first, so a drive that is slow or gone holds nobody up in the rule's own reads.
		const real = await fs.promises.realpath(folder);
		if (!(await fs.promises.stat(real)).isDirectory()) return "gone";
		return roomFolderRefusal(real, roomId === null ? null : keptFolderOf(roomId)) ? "refused" : { folder: real };
	} catch (error) {
		return troubleOf(error);
	}
}

export async function namesIn(folder: string, wanted: FileWanted): Promise<FolderNames | FolderTrouble> {
	const now = await folderChanged(folder);
	if (typeof now === "string") return now;
	try {
		const entries = await fs.promises.readdir(folder, { withFileTypes: true });
		const names = entries.filter((entry) => !NOT_FILES.test(entry.name) && !isKeyFilename(entry.name));
		return {
			...now, empty: entries.length === 0,
			files: names.filter((entry) => entry.isFile() && !ON_ITS_WAY.test(entry.name) && isWanted(wanted, entry.name)).map((entry) => entry.name),
			onTheirWay: names.filter((entry) => ON_ITS_WAY.test(entry.name)).map((entry) => entry.name),
		};
	} catch (error) {
		return troubleOf(error);
	}
}

/** A file as it is now: null for one that is gone, a link, a folder, or the second name of a file that lies elsewhere. */
export async function markOf(folder: string, name: string): Promise<(FileMark & { born: number }) | null> {
	try {
		const stat = await fs.promises.lstat(path.join(folder, name), { bigint: true });
		return stat.isFile() && stat.nlink <= 1n ? { ino: String(stat.ino), size: Number(stat.size), mtime: Number(stat.mtimeMs), born: Number(stat.birthtimeMs) } : null;
	} catch {
		return null;
	}
}

/** The date a Mac gives a file while it still copies it: 24 January 1984. */
const COPYING_FROM = Date.UTC(1984, 0, 23), COPYING_TO = Date.UTC(1984, 0, 26);

/** Whether something shows that the file is still being written: nothing in it yet, or the program's own file beside it. */
export function onItsWay(name: string, mark: FileMark & { born: number }, onTheirWay: readonly string[]): boolean {
	if (mark.size === 0 || (mark.born > COPYING_FROM && mark.born < COPYING_TO)) return true;
	const { name: stem } = path.parse(name);
	return onTheirWay.some((other) => other.startsWith(`${name}.`) || (other.startsWith(`${stem}.`) && other.endsWith(".part")));
}

const ZIPPED = new Set([".zip", ".docx", ".xlsx", ".xlsm", ".pptx", ".odt", ".ods", ".odp", ".pages", ".numbers", ".key"]);
const TAIL_BYTES = 66_000;

/** Whether a file has the end its kind must have. Null for a kind whose end tells nothing. */
export async function hasItsEnd(file: string, size: number): Promise<boolean | null> {
	const kind = path.extname(file).toLowerCase(), wants = kind === ".pdf" ? "%%EOF" : ZIPPED.has(kind) ? "PK\x05\x06" : kind === ".png" ? "IEND" : kind === ".jpg" || kind === ".jpeg" ? "\xff\xd9" : null;
	if (wants === null) return null;
	const opened = await openPlain(file);
	if (!opened) return false;
	try {
		const tail = Buffer.alloc(Math.min(size, TAIL_BYTES));
		await opened.read(tail, 0, tail.length, Math.max(0, size - tail.length));
		return tail.includes(Buffer.from(wants, "latin1"));
	} catch {
		return false;
	} finally {
		await opened.close();
	}
}

/** Opened by its own place, never through a link; null where another program holds it, or it is gone. */
async function openPlain(file: string): Promise<fs.promises.FileHandle | null> {
	try {
		return await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	} catch {
		return null;
	}
}

export const TOO_LARGE_BYTES = SHELF_READ_MAX_FILE_BYTES;

/**
 * Copies a whole file onto the room's Files, and gives its name there. Null where it isn't the file that was looked at any
 * more, or changed while it was read: it is looked at again later. `workDir`: the room's own, where no command reaches.
 */
export async function takeCopy(roomId: string, workDir: string, folder: string, { name, mark }: FoundFile): Promise<string | null> {
	const file = path.join(folder, name), opened = await openPlain(file);
	if (!opened) return null;
	const copy = path.join(workDir, `in-${randomUUID()}`);
	const isIt = async (): Promise<boolean> => {
		const now = await opened.stat({ bigint: true });
		return now.isFile() && now.nlink <= 1n && sameMark(mark, { ino: String(now.ino), size: Number(now.size), mtime: Number(now.mtimeMs) });
	};
	try {
		// The folder may have become a link to another one since it was judged.
		if (!await isIt() || (await fs.promises.realpath(file)).normalize() !== file.normalize()) return null;
		await pipeline(opened.createReadStream({ autoClose: false, start: 0 }), fs.createWriteStream(copy, { flags: "wx", mode: 0o600 }));
		if (!await isIt() || (await fs.promises.stat(copy)).size !== mark.size) return null;
		await markFromOutside([copy]);
		return moveForeignFileOntoShelf(roomId, copy, sanitizeShelfFilename(name), "folder");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw error;
		return null;
	} finally {
		await opened.close().catch(() => {});
		await fs.promises.rm(copy, { force: true }).catch(() => {});
	}
}
