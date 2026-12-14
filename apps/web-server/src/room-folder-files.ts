import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PersistentRoomShelfError } from "./persistent-room-shelf.js";
import { checkOfficeBytes, SHELF_READ_MAX_FILE_BYTES, shelfOfficeKind } from "./persistent-room-shelf-reading.js";
import type { PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { persistentRoomFolderLevel, resolvePersistentRoomWorkspacePath } from "./persistent-room-workspace-tools.js";
import { FOLDER_LEVEL_LIMIT, type FolderEntry, type FolderFileAction, type FolderLevel, type RoomFolderPlaces } from "./room-folder-shapes.js";
import { roomFence, RoomFilesError } from "./room-files.js";
import { SHELF_UNREADABLE_LINE } from "./shelf-file-unreadable.js";

/**
 * The room's folder and its Also allowed folders as the person's Files panel
 * shows them at the computer: one level at a time, through the room's own
 * fence, and a file in them handed to its own program. Nothing here changes a
 * file. The routes are in room-files-routes.ts; what they answer is in
 * room-folder-shapes.ts, which the page reads too. A file's bytes reach the
 * page only to be drawn in the side panel, and a copy of a chat file opens in
 * its program from here too, on the same checks.
 */

/** A Mac app a kind opens in: its file's name, where macOS installs apps, and its id, which `open -b` names. */
type MacApp = { file: string; id: string };
const WORD: MacApp = { file: "Microsoft Word.app", id: "com.microsoft.Word" };
const EXCEL: MacApp = { file: "Microsoft Excel.app", id: "com.microsoft.Excel" };
const POWERPOINT: MacApp = { file: "Microsoft PowerPoint.app", id: "com.microsoft.Powerpoint" };
const PREVIEW: MacApp = { file: "Preview.app", id: "com.apple.Preview" };
const TEXT_EDIT: MacApp = { file: "TextEdit.app", id: "com.apple.TextEdit" };
const QUICKTIME: MacApp = { file: "QuickTime Player.app", id: "com.apple.QuickTimePlayerX" };
const PAGES: MacApp = { file: "Pages.app", id: "com.apple.iWork.Pages" };
const NUMBERS: MacApp = { file: "Numbers.app", id: "com.apple.iWork.Numbers" };
const KEYNOTE: MacApp = { file: "Keynote.app", id: "com.apple.iWork.Keynote" };

/**
 * The one list of kinds a click hands to a program, each with the Mac app it
 * opens in: documents, pictures, sound and film whose formats hold no code.
 * Never an app, a script, a shortcut, an installer, a macro file or a web page,
 * and never a kind left off this list. Of Office's kinds only .docx, .xlsx and
 * .pptx are on it: the older, macro, binary and template kinds, add-ins, .rtf,
 * .slk, Office XML and OpenDocument files can carry code, so they never open.
 * On a Mac the app is always named, so a file's own "Open with" choice, which
 * a room's commands could set to an app of theirs, is never followed.
 */
const OPENING_KINDS: ReadonlyMap<string, MacApp> = new Map([
	[".docx", WORD], [".xlsx", EXCEL], [".csv", EXCEL], [".pptx", POWERPOINT],
	[".pdf", PREVIEW], [".png", PREVIEW], [".jpg", PREVIEW], [".jpeg", PREVIEW], [".gif", PREVIEW], [".webp", PREVIEW], [".heic", PREVIEW], [".tif", PREVIEW], [".tiff", PREVIEW], [".bmp", PREVIEW],
	[".txt", TEXT_EDIT], [".md", TEXT_EDIT], [".json", TEXT_EDIT],
	[".mp3", QUICKTIME], [".m4a", QUICKTIME], [".wav", QUICKTIME], [".mp4", QUICKTIME], [".mov", QUICKTIME],
	[".pages", PAGES], [".numbers", NUMBERS], [".key", KEYNOTE],
]);

/**
 * Whether a copy of a chat file of this name may open in its program: a kind on
 * the list, but never a .csv, which a chat file only downloads.
 */
export const chatFileOpens = (name: string): boolean => {
	const kind = path.extname(name).toLowerCase();
	return kind !== ".csv" && OPENING_KINDS.has(kind);
};

/** How each chat file of a listing opens on this computer: as a folder file of its kind does, or null for one `chatFileOpens` refuses. */
export function chatFileOpenings(platform: NodeJS.Platform = process.platform): (name: string) => FolderEntry["opens"] {
	const installed = installedApps();
	return (name) => (chatFileOpens(name) ? fileOpens(name, systemOf(platform), installed) : null);
}

/** Where macOS installs apps: the person's own, the computer's, and the system's. */
const macAppFolders = (): string[] => [path.join(os.homedir(), "Applications"), "/Applications", "/System/Applications"];

/** The Mac app a file of this name opens in, when it is a kind that opens and its app is installed. */
function macAppFor(name: string, installed: (app: MacApp) => boolean): MacApp | null {
	const app = OPENING_KINDS.get(path.extname(name).toLowerCase());
	return app && installed(app) ? app : null;
}

/** Whether an app is installed, asked once per app for one listing or one click. */
function installedApps(): (app: MacApp) => boolean {
	const known = new Map<MacApp, boolean>();
	return (app) => {
		let here = known.get(app);
		if (here === undefined) known.set(app, (here = macAppFolders().some((folder) => fs.existsSync(path.join(folder, app.file)))));
		return here;
	};
}

/**
 * Whether Explorer can be handed this path as one item. It reads its own
 * command line and splits it at a comma, so `run.bat,notes.docx` could reach
 * it as the script before the comma: a path with one gets no action.
 */
const explorerTakes = (real: string): boolean => !real.includes(",");

/** How the file at this path opens on this computer, by its kind: Windows opens a kind on the list in its own program, when Explorer can take the whole path. */
export function fileOpens(real: string, system: RoomFolderPlaces["system"], installed: (app: MacApp) => boolean = installedApps()): FolderEntry["opens"] {
	if (system === "windows") return explorerTakes(real) && OPENING_KINDS.has(path.extname(real).toLowerCase()) ? "open" : null;
	if (system !== "mac") return null;
	const app = macAppFor(real, installed);
	if (!app) return null;
	return app === WORD ? "word" : app === EXCEL ? "excel" : "open";
}

function systemOf(platform: NodeJS.Platform): RoomFolderPlaces["system"] {
	if (platform === "darwin") return "mac";
	if (platform === "win32") return "windows";
	return null;
}

const folderName = (folder: string): string => path.basename(folder) || folder;

/** The places the room reads files from, as the fence opens them now. */
export function roomFolderPlaces(policy: PersistentRoomCapabilityPolicy | null, platform: NodeJS.Platform = process.platform): RoomFolderPlaces {
	const system = systemOf(platform);
	const chosen = policy?.roots[0];
	if (!policy || !chosen) return { room: { state: "none" }, alsoAllowed: [], system };
	const fence = roomFence(policy, () => []);
	if (fence.refused) return { room: { state: "refused" }, alsoAllowed: [], system };
	if (!fence.room) return { room: { state: "moved", name: chosen.displayLabel || chosen.basename }, alsoAllowed: [], system };
	const [room, ...listed] = fence.roots();
	return {
		room: { state: "open", name: folderName(room.path), path: room.path },
		alsoAllowed: listed.map((root) => ({ name: folderName(root.path), path: root.path, access: root.access })),
		system,
	};
}

/**
 * The checked path as it stands on disk now: never a link, at its real
 * spelling. Looked at when checked, and again after the read or right before
 * a program starts, so a folder or file swapped for a link in between is
 * refused. A folder is read from inside it (`readPinned`), so on a Mac a swap
 * there changes nothing it reads. What stays open: a file swapped after the
 * last look, before the system's program opens it, which it does only by path;
 * and on Windows, where Node looks "." up by the folder's name at each call, a
 * folder swapped for a link, put back for the reader's check and swapped again
 * before its read, then put back before the look after it.
 */
function lookAt(real: string): fs.BigIntStats {
	let here: fs.BigIntStats;
	let spelled: string;
	try {
		here = fs.lstatSync(real, { bigint: true });
		spelled = fs.realpathSync.native(real);
	} catch {
		throw new RoomFilesError("path_not_found", `Path not found: ${real}`);
	}
	const same = process.platform === "win32" ? spelled.toLowerCase() === real.toLowerCase() : spelled === real;
	if (here.isSymbolicLink() || !same) throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
	return here;
}

/** The same place as at the check: still no link, and the same file or folder. */
function stillThere(real: string, before: fs.BigIntStats): void {
	const now = lookAt(real);
	if (now.dev !== before.dev || now.ino !== before.ino) throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
}

/**
 * The file a program is about to start on, as when its contents were judged: the same file, and contents not written
 * since. A rewrite in place keeps the inode, but it moves the change time, which only the system sets.
 */
function unchangedSince(real: string, judged: fs.BigIntStats): void {
	if (!sameStamp(lookAt(real), judged)) throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
}

const sameStamp = (now: fs.BigIntStats, then: fs.BigIntStats): boolean =>
	now.dev === then.dev && now.ino === then.ino && now.size === then.size && now.mtimeNs === then.mtimeNs && now.ctimeNs === then.ctimeNs;

/**
 * Run by Node from inside the folder: reads it only when it is still the one
 * checked (the same dev and ino), and prints its plain files and folders as
 * [name, isFolder] pairs, or null when it is not.
 */
const READ_HERE = `const fs = require("node:fs");
const [dev, ino] = process.argv.slice(1);
const here = fs.lstatSync(".", { bigint: true });
const same = String(here.dev) === dev && String(here.ino) === ino;
process.stdout.write(same ? JSON.stringify(fs.readdirSync(".", { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isFile()).map((entry) => [entry.name, entry.isDirectory()])) : "null");`;

/**
 * A checked folder's plain files and folders. Node, started by its own path
 * with the folder as its current folder, holds the folder itself from its
 * start: on a Mac a swap of the name after that reaches nothing it reads, and
 * a swap before it fails its check. The server never changes its own current
 * folder. A folder whose path is too long to be a current folder on Windows
 * can't be read this way and says so.
 */
function readPinned(real: string, checked: fs.BigIntStats): Promise<Array<[string, boolean]>> {
	return new Promise((resolve, reject) => {
		// Nothing of the server's environment: a preload NODE_OPTIONS names, or a NODE_PATH, would be looked up from this folder, which the room's commands can write. Windows keeps only where the system is.
		const env: NodeJS.ProcessEnv = process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
		execFile(process.execPath, ["-e", READ_HERE, String(checked.dev), String(checked.ino)], { cwd: real, env, timeout: 15_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, printed) => {
			if (error) return reject(error);
			let read: unknown;
			try {
				read = JSON.parse(printed);
			} catch (parseError) {
				return reject(parseError);
			}
			if (read === null) return reject(new RoomFilesError("link_refused", `${real} changed while it was being opened.`));
			resolve(read as Array<[string, boolean]>);
		});
	});
}

let pauseForTests: ((real: string) => Promise<void>) | null = null;
/** Smokes only: runs between the check and the read's or the program's start, so a swap can be made there. */
export function pauseAfterCheckForTests(pause: ((real: string) => Promise<void>) | null): void {
	pauseForTests = pause;
}

let judgedReadForTests: ((real: string) => void) | null = null;
/** Smokes only: runs right after a file's first bytes are read for its kind's check, as a download by that read would. */
export function afterJudgedReadForTests(during: ((real: string) => void) | null): void {
	judgedReadForTests = during;
}

let workerStartsForTests: ((real: string) => Promise<(() => void) | undefined>) | null = null;
/** Smokes only: runs as a folder file's view goes to the document worker; what it hands back runs once the worker has answered. */
export function aroundWorkerForTests(around: ((real: string) => Promise<(() => void) | undefined>) | null): void {
	workerStartsForTests = around;
}

/** A path the panel names, refused unless it is in the room's folder or one of its Also allowed folders: the fence also opens the room's skills' folders for reading, which are not the person's to browse here. */
function inThePlaces<T extends { root: { inData?: true; beyond?: true } }>(fenced: T, shown: string): T {
	if (fenced.root.inData || fenced.root.beyond) throw new RoomFilesError("outside_workspace", `${shown} is outside this room's folders.`);
	return fenced;
}

/** One level of a folder the room reads from: folders first, then files, by name. */
export async function listRoomFolderLevel(policy: PersistentRoomCapabilityPolicy, rawPath: string, platform: NodeJS.Platform = process.platform): Promise<FolderLevel> {
	const level = persistentRoomFolderLevel(policy, rawPath);
	const guarded = inThePlaces(level.guarded, rawPath);
	if (!guarded.stat.isDirectory()) throw new RoomFilesError("not_directory", `${rawPath} is not a folder.`);
	const checked = lookAt(guarded.real);
	await pauseForTests?.(guarded.real);
	// Links and anything but plain files and folders are left out, as the room never follows a link.
	const kept = await readPinned(guarded.real, checked);
	stillThere(guarded.real, checked);
	kept.sort(([aName, aFolder], [bName, bFolder]) => Number(bFolder) - Number(aFolder) || aName.toLowerCase().localeCompare(bName.toLowerCase()));
	const system = systemOf(platform);
	const installed = installedApps();
	const entries: FolderEntry[] = [];
	let more = false;
	// Past the limit each name is still judged, so a closed one sorted last is counted as hidden.
	for (const [name, isFolder] of kept) {
		const real = path.join(guarded.real, name);
		if (level.closed(real)) continue;
		if (entries.length >= FOLDER_LEVEL_LIMIT) {
			more = true;
			continue;
		}
		entries.push(isFolder ? { name, path: real, kind: "folder", opens: null } : { name, path: real, kind: "file", opens: fileOpens(real, system, installed) });
	}
	return { entries, hidden: level.leftOut(), more };
}

/**
 * The system's own program for an action, by absolute path, with the file as
 * its last argument. Opening on a Mac names the kind's app; on Windows the
 * file goes to its own program, its path quoted by hand and passed as written
 * (`verbatim`), since Node would leave a path without a space unquoted and
 * quote `/select,` with it. Null where it can't open or show.
 */
export function folderFileCommand(action: FolderFileAction, real: string, platform: NodeJS.Platform = process.platform, installed: (app: MacApp) => boolean = installedApps()): { command: string; args: string[]; verbatim?: true } | null {
	const system = systemOf(platform);
	if (system === "mac") {
		if (action === "show") return { command: "/usr/bin/open", args: ["-R", real] };
		const app = macAppFor(real, installed);
		return app ? { command: "/usr/bin/open", args: ["-b", app.id, real] } : null;
	}
	if (system === "windows") {
		if (!explorerTakes(real)) return null;
		const explorer = path.win32.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe");
		if (action === "show") return { command: explorer, args: [`/select,"${real}"`], verbatim: true };
		return OPENING_KINDS.has(path.extname(real).toLowerCase()) ? { command: explorer, args: [`"${real}"`], verbatim: true } : null;
	}
	return null;
}

/**
 * The Office kinds that open, each only as a zip package, as Word, Excel and PowerPoint write one. Their insides
 * are not read: Office refuses macros in these kinds by their type. An old .doc or .xls, or a password-protected
 * file, under one of these names is no zip, so it does not open.
 */
const OFFICE_ZIPS = new Set([".docx", ".xlsx", ".pptx"]);
const ZIP_START = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/**
 * First bytes Excel reads a .csv by instead of its name: a file starting "ID" is tried as a SYLK
 * sheet, which can hold macros, and an old workbook or a zip opens as itself. A heading row
 * starting "ID," or "ID" and a tab is plain columns, so it opens.
 */
const NOT_PLAIN_TEXT = [Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), ZIP_START, Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.from([0x50, 0x4b, 0x07, 0x08])];

type Read = (length: number, position: number) => Buffer;

/** Whether a .csv's first bytes are none Excel reads as something else; the rest of it is not read. */
const csvOpens = (read: Read): boolean => {
	const head = read(4, 0);
	if (head.toString("latin1", 0, 2) === "ID" && !(head[2] === 0x2c || head[2] === 0x09)) return false;
	return !NOT_PLAIN_TEXT.some((mark) => head.subarray(0, mark.length).equals(mark));
};

/** Whether an Office file is a zip package: its first bytes are a zip's; nothing past them is read. */
const officeZipStarts = (read: Read): boolean => read(4, 0).equals(ZIP_START);

/**
 * The stamp of the contents that passed their kind's check, for a file its
 * program reads by what is inside, read through the file checked at the click
 * (its dev and ino), never waiting on a pipe swapped in since; null when they
 * don't pass, or for anything unexpected. Other kinds open by their name, at
 * the click's stamp. The contents judged are those read between two equal
 * stamps: a file kept only online is downloaded by the first read, which moves
 * its change time, so it is read once more.
 */
function opensAsNamed(real: string, checked: fs.BigIntStats): fs.BigIntStats | null {
	const kind = path.extname(real).toLowerCase();
	const judge = OFFICE_ZIPS.has(kind) ? officeZipStarts : kind === ".csv" ? csvOpens : null;
	if (!judge) return checked;
	let fd: number | undefined;
	try {
		fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		let before = fs.fstatSync(fd, { bigint: true });
		if (before.dev !== checked.dev || before.ino !== checked.ino || !before.isFile()) return null;
		const read: Read = (length, position) => {
			const bytes = Buffer.alloc(length);
			return bytes.subarray(0, fs.readSync(fd!, bytes, 0, length, position));
		};
		for (let reads = 0; reads < 2; reads++) {
			const passes = judge(read);
			judgedReadForTests?.(real);
			const after = fs.fstatSync(fd, { bigint: true });
			if (sameStamp(after, before)) return passes ? after : null;
			before = after;
		}
		return null;
	} catch {
		return null;
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
}

export type FolderFileOutcome = { ok: true } | { ok: false; status: number; code: "not_opened_here" | "open_failed" };

/** The system's program started for one file, by absolute path; whether it started. */
async function startProgram(run: { command: string; args: string[]; verbatim?: true }, action: FolderFileAction, platform: NodeJS.Platform): Promise<FolderFileOutcome> {
	// Windows starts a program asked to hide with its first window hidden: on Show that window is Explorer's own, the one the person asked for.
	const windowsHide = !(action === "show" && platform === "win32");
	// explorer.exe ends with 1 when it did open the file, so on Windows only a program that didn't start fails.
	const failed = await new Promise<boolean>((resolve) => {
		execFile(run.command, run.args, { timeout: 15_000, windowsHide, maxBuffer: 64 * 1024, windowsVerbatimArguments: run.verbatim === true }, (error) => {
			resolve(error !== null && (platform !== "win32" || typeof (error as NodeJS.ErrnoException).code === "string"));
		});
	});
	return failed ? { ok: false, status: 500, code: "open_failed" } : { ok: true };
}

/**
 * Takes an action on a file or folder the room reads from. The path goes
 * through the room's fence again here, at the click: a folder taken off the
 * list since the panel listed it, a link or a closed name never reaches a
 * program. A kind that runs is shown, never opened, and only a plain file
 * opens: a .docx, .xlsx or .pptx only as a zip package, and a .csv
 * only when its first bytes are none Excel reads as a sheet of another kind.
 */
export async function takeFolderFileAction(policy: PersistentRoomCapabilityPolicy, rawPath: string, action: FolderFileAction, platform: NodeJS.Platform = process.platform): Promise<FolderFileOutcome> {
	const guarded = inThePlaces(resolvePersistentRoomWorkspacePath(policy, rawPath, "read"), rawPath);
	const checked = lookAt(guarded.real);
	const judged = action !== "open" ? checked : guarded.stat.isFile() ? opensAsNamed(guarded.real, checked) : null;
	const run = judged ? folderFileCommand(action, guarded.real, platform) : null;
	if (!run || !judged) return { ok: false, status: 400, code: "not_opened_here" };
	await pauseForTests?.(guarded.real);
	// A file opened in its program holds its judged contents; a folder shown holds only its place, as its entries move.
	if (action === "open") unchangedSince(guarded.real, judged);
	else stillThere(guarded.real, checked);
	return startProgram(run, action, platform);
}

/** A chat file's copy as it was written: the file, and a digest of the bytes put in it. */
export type WrittenCopy = { file: fs.BigIntStats; digest: string };

/**
 * A fresh copy of a chat file, made outside the room, opened in its program on
 * the person's click: only a kind `chatFileOpens` takes, and only when the copy
 * passes what a folder file passes at its click (no link, its first bytes as its
 * name says, the same file when the program starts), still holds the bytes
 * written, and `carriesMark` reads its downloaded mark back.
 */
export async function openChatFileCopy(copy: string, written: WrittenCopy, carriesMark: () => Promise<boolean>, platform: NodeJS.Platform = process.platform): Promise<FolderFileOutcome> {
	if (!chatFileOpens(copy)) return { ok: false, status: 400, code: "not_opened_here" };
	// The file at the copy's name is the one written, not one put there since; its stamp is taken after the downloaded
	// mark (which moves its change time) and before its contents are judged and the mark read back, and holds until the
	// program starts, so a mark taken off after its read moves it too.
	stillThere(copy, written.file);
	const judged = lookAt(copy);
	// Rewritten in place while its mark was set, the same file holds other bytes, which the stamp taken after can't tell.
	if (crypto.createHash("sha256").update(fs.readFileSync(copy)).digest("hex") !== written.digest) throw new RoomFilesError("link_refused", `${copy} changed while it was being opened.`);
	const run = written.file.isFile() && opensAsNamed(copy, judged) !== null ? folderFileCommand("open", copy, platform) : null;
	if (!run) return { ok: false, status: 400, code: "not_opened_here" };
	if (!(await carriesMark())) return { ok: false, status: 500, code: "open_failed" };
	await pauseForTests?.(copy);
	unchangedSince(copy, judged);
	return startProgram(run, "open", platform);
}

/** Whether a stored chat file passes its kind's check on its first bytes, judged before any copy of it is made. */
export function storedFileOpensAsNamed(stored: string): boolean {
	try {
		return opensAsNamed(stored, fs.lstatSync(stored, { bigint: true })) !== null;
	} catch {
		return false;
	}
}

/** A plain file the panel names in the room's folders, checked as at a click: no link, inside the places, a name the fence opens for reading. */
function folderFileToRead(policy: PersistentRoomCapabilityPolicy, rawPath: string): { real: string; checked: fs.BigIntStats; stat: fs.Stats } {
	const guarded = inThePlaces(resolvePersistentRoomWorkspacePath(policy, rawPath, "read"), rawPath);
	if (!guarded.stat.isFile()) throw new RoomFilesError("not_file", `${rawPath} is not a file.`);
	return { real: guarded.real, checked: lookAt(guarded.real), stat: guarded.stat };
}

/** Where a file the panel shows stands, checked as at a click. */
export const roomFolderFilePath = (policy: PersistentRoomCapabilityPolicy, rawPath: string): string => folderFileToRead(policy, rawPath).real;

const tooLarge = () => new PersistentRoomShelfError("file_too_large", SHELF_UNREADABLE_LINE.too_large);

/**
 * A folder file's bytes, for the side panel to draw at the computer: read
 * through the file checked (its dev and ino, no link followed, never waiting
 * on a pipe swapped in since), and handed back only when the path still names
 * that file after the read. Past the size a chat file is read at, nothing is
 * read and it is too large.
 */
export async function readRoomFolderFile(policy: PersistentRoomCapabilityPolicy, rawPath: string): Promise<{ real: string; name: string; bytes: Buffer }> {
	const { real, checked } = folderFileToRead(policy, rawPath);
	await pauseForTests?.(real);
	let fd: number | undefined;
	let bytes: Buffer;
	try {
		try {
			fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		} catch {
			throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
		}
		const here = fs.fstatSync(fd, { bigint: true });
		if (here.dev !== checked.dev || here.ino !== checked.ino || !here.isFile()) throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
		if (here.size > BigInt(SHELF_READ_MAX_FILE_BYTES)) throw tooLarge();
		// One byte past the limit tells a file that grew since its look from one that fits.
		const room = Buffer.alloc(Number(here.size) + 1);
		let filled = 0;
		while (filled < room.length) {
			const read = fs.readSync(fd, room, filled, room.length - filled, filled);
			if (read === 0) break;
			filled += read;
		}
		if (filled > SHELF_READ_MAX_FILE_BYTES) throw tooLarge();
		bytes = room.subarray(0, filled);
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
	stillThere(real, checked);
	return { real, name: path.basename(real), bytes };
}

/**
 * A folder Word, Excel or PowerPoint file's own bytes, once the checks a chat
 * file's view makes pass the very bytes `readRoomFolderFile` read: the document
 * worker gets them, never the folder's path, which a swap could point elsewhere
 * while it reads, and no copy is written anywhere. Null for a kind that has no
 * view.
 */
export async function viewRoomFolderFile(policy: PersistentRoomCapabilityPolicy, rawPath: string, signal?: AbortSignal): Promise<Buffer | null> {
	const { real, name, bytes } = await readRoomFolderFile(policy, rawPath);
	if (!shelfOfficeKind(name)) return null;
	const putBack = await workerStartsForTests?.(real);
	try {
		return await checkOfficeBytes(bytes, name, signal);
	} finally {
		putBack?.();
	}
}
