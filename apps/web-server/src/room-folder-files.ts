import { ownFolderLeft, realOf } from "./room-folder-chosen.js";
import { isOwnFolder } from "./room-own-folder.js";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isJunk } from "./command-folder-looks.js";
import { onlyOnline } from "./command-loss.js";
import { programStartsIn } from "./long-folders.js";
import { PersistentRoomShelfError } from "./persistent-room-shelf.js";
import { checkOfficeBytes, SHELF_READ_MAX_FILE_BYTES, shelfOfficeKind } from "./persistent-room-shelf-reading.js";
import { type PersistentRoomCapabilityPolicy, persistentRoomCapabilityPolicyView } from "./persistent-room-workspace-policy.js";
import { persistentRoomFolderLevel, resolvePersistentRoomWorkspacePath } from "./persistent-room-workspace-tools.js";
import { ROOMS_FOLDER } from "./room-box/box-closed.js";
import { FOLDER_LEVEL_LIMIT, type FolderEntry, type FolderFileAction, type FolderLevel, type RoomFolderPlaces } from "./room-folder-shapes.js";
import { roomFence, RoomFilesError } from "./room-files.js";
import { SHELF_UNREADABLE_LINE } from "./shelf-file-unreadable.js";

/**
 * The room's folder and its Also allowed folders as the person's Files panel
 * shows them at the computer: one level at a time, through the room's own
 * fence, and a file in them handed to its own program. Nothing here changes a
 * file; what the person changes is in room-folder-changes.ts. The routes are in room-files-routes.ts; what they answer is in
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
 * Whether Explorer is handed this path to open. It reads its own command line
 * and splits it at a comma outside quotes. The path goes in quotes, but should
 * they ever not hold, `run.bat,notes.docx` would start the script before the
 * comma: a path with one is shown, which starts nothing, and not opened.
 */
const explorerOpens = (real: string): boolean => !real.includes(",");

/** How the file at this path opens on this computer, by its kind: Windows opens a kind on the list in its own program, when Explorer can take the whole path. */
export function fileOpens(real: string, system: RoomFolderPlaces["system"], installed: (app: MacApp) => boolean = installedApps()): FolderEntry["opens"] {
	if (system === "windows") return explorerOpens(real) && OPENING_KINDS.has(path.extname(real).toLowerCase()) ? "open" : null;
	if (system !== "mac") return null;
	const app = macAppFor(real, installed);
	if (!app) return null;
	return app === WORD ? "word" : app === EXCEL ? "excel" : app === POWERPOINT ? "powerpoint" : "open";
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
	if (!fence.room) return { room: { state: "moved", name: chosen.displayLabel || chosen.basename, path: chosen.realpath }, alsoAllowed: [], system };
	const [room, ...listed] = fence.roots(), left = ownFolderLeft(policy.agentId, policy);
	return {
		room: { state: "open", name: folderName(room.path), path: room.path, ...(isOwnFolder(policy) ? { own: true as const } : {}), ...(persistentRoomCapabilityPolicyView(policy).writeEnabled ? {} : { readsOnly: true as const }) },
		alsoAllowed: listed.map((root) => ({ name: folderName(root.path), path: root.path, access: root.access, ...(left && root.path === realOf(left) ? { own: true as const } : {}) })),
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
export function lookAt(real: string): fs.BigIntStats {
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
export function stillThere(real: string, before: fs.BigIntStats): void {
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
 * Run by Node from inside the folder, or given its path: reads it only when it is still the one
 * checked (the same dev and ino), and prints its plain files and folders as
 * [name, isFolder, bytes, changed], or null when it is not; a file that is gone
 * by the time its size is read has neither number.
 */
const READ_HERE = `const fs = require("node:fs"), path = require("node:path");
const [dev, ino, folder] = process.argv.slice(1);
const here = fs.lstatSync(folder, { bigint: true });
const same = String(here.dev) === dev && String(here.ino) === ino;
process.stdout.write(same ? JSON.stringify(fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isFile()).map((entry) => {
	const isFolder = entry.isDirectory();
	try { const at = fs.lstatSync(path.join(folder, entry.name)); return [entry.name, isFolder, at.size, Math.round(at.mtimeMs)]; } catch { return [entry.name, isFolder]; }
})) : "null");`;

type ReadEntry = [name: string, isFolder: boolean, bytes?: number, changedMs?: number];

/**
 * A checked folder's plain files and folders. Node, started by its own path
 * with the folder as its current folder, holds the folder itself from its
 * start: on a Mac a swap of the name after that reaches nothing it reads, and
 * a swap before it fails its check. The server never changes its own current
 * folder. A folder whose path is too long to be a current folder on Windows is
 * read by its path, with the same check right before: there "." is looked up by
 * the folder's name as well (lookAt).
 */
function readPinned(real: string, checked: fs.BigIntStats, platform: NodeJS.Platform): Promise<ReadEntry[]> {
	return new Promise((resolve, reject) => {
		// Nothing of the server's environment: a preload NODE_OPTIONS names, or a NODE_PATH, would be looked up from this folder, which the room's commands can write. Windows keeps only where the system is.
		const env: NodeJS.ProcessEnv = process.platform === "win32" && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
		const inside = programStartsIn(real, platform);
		const child = execFile(process.execPath, ["-e", READ_HERE, String(checked.dev), String(checked.ino), inside ? "." : real], { cwd: inside ? real : path.dirname(process.execPath), env, timeout: 15_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, printed) => {
			if (error) return reject(error);
			let read: unknown;
			try {
				read = JSON.parse(printed);
			} catch (parseError) {
				return reject(parseError);
			}
			if (read === null) return reject(new RoomFilesError("link_refused", `${real} changed while it was being opened.`));
			resolve(read as ReadEntry[]);
		});
		// A start that fails also breaks its pipes, and the callback has told of it: uncaught, that would end the server.
		for (const pipe of [child?.stdin, child?.stdout, child?.stderr]) pipe?.on("error", () => {});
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

/** One level of a folder the room reads from, the last changed first. */
export async function listRoomFolderLevel(policy: PersistentRoomCapabilityPolicy, rawPath: string, platform: NodeJS.Platform = process.platform): Promise<Omit<FolderLevel, "changes">> {
	const level = persistentRoomFolderLevel(policy, rawPath);
	const guarded = inThePlaces(level.guarded, rawPath);
	if (!guarded.stat.isDirectory()) throw new RoomFilesError("not_directory", `${rawPath} is not a folder.`);
	const checked = lookAt(guarded.real);
	await pauseForTests?.(guarded.real);
	// Links and anything but plain files and folders are left out, as the room never follows a link.
	const kept = await readPinned(guarded.real, checked, platform);
	stillThere(guarded.real, checked);
	kept.sort((a, b) => (b[3] ?? 0) - (a[3] ?? 0) || a[0].localeCompare(b[0]));
	const system = systemOf(platform);
	const installed = installedApps();
	const entries: FolderEntry[] = [];
	let more = false;
	// Past the limit each name is still judged, so a closed one sorted last is counted as hidden.
	for (const [name, isFolder, bytes, changedMs] of kept) {
		// Office's lock file beside a workbook that is open in Excel, and the like: the system hides them too.
		if (isJunk(name)) continue;
		const real = path.join(guarded.real, name);
		if (level.closed(real)) continue;
		if (entries.length >= FOLDER_LEVEL_LIMIT) {
			more = true;
			continue;
		}
		entries.push(isFolder ? { name, path: real, kind: "folder", opens: null, ...(changedMs === undefined ? {} : { changedMs }) } : { name, path: real, kind: "file", opens: fileOpens(real, system, installed), ...(bytes === undefined ? {} : { bytes, changedMs }) });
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
		const explorer = path.win32.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe");
		if (action === "show") return { command: explorer, args: [`/select,"${real}"`], verbatim: true };
		return explorerOpens(real) && OPENING_KINDS.has(path.extname(real).toLowerCase()) ? { command: explorer, args: [`"${real}"`], verbatim: true } : null;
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

/** Whether a .csv's first bytes are none Excel reads as something else; the rest of it is not read. */
const csvOpens = (head: Buffer): boolean => {
	if (head.toString("latin1", 0, 2) === "ID" && !(head[2] === 0x2c || head[2] === 0x09)) return false;
	return !NOT_PLAIN_TEXT.some((mark) => head.subarray(0, mark.length).equals(mark));
};

/** Whether an Office file is a zip package: its first bytes are a zip's; nothing past them is read. */
const officeZipStarts = (head: Buffer): boolean => head.equals(ZIP_START);

/**
 * The stamp of the contents that passed their kind's check, for a file its
 * program reads by what is inside, read through the file checked at the click
 * (its dev and ino), never waiting on a pipe swapped in since; null when they
 * don't pass, or for anything unexpected. Other kinds open by their name, at
 * the click's stamp. The contents judged are those read between two equal
 * stamps: a file kept only online is downloaded by the first read, which moves
 * its change time, so it is read once more.
 */
async function opensAsNamed(real: string, checked: fs.BigIntStats): Promise<fs.BigIntStats | null> {
	const kind = path.extname(real).toLowerCase();
	const judge = OFFICE_ZIPS.has(kind) ? officeZipStarts : kind === ".csv" ? csvOpens : null;
	if (!judge) return checked;
	return fromItsDrive(real, checked, () => judgedAsNamed(real, checked, judge)).catch(() => null);
}

async function judgedAsNamed(real: string, checked: fs.BigIntStats, judge: (head: Buffer) => boolean): Promise<fs.BigIntStats | null> {
	let file: fs.promises.FileHandle | undefined;
	try {
		file = await fs.promises.open(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		let before = await file.stat({ bigint: true });
		if (before.dev !== checked.dev || before.ino !== checked.ino || !before.isFile()) return null;
		for (let reads = 0; reads < 2; reads++) {
			const { buffer, bytesRead } = await file.read(Buffer.alloc(4), 0, 4, 0);
			const passes = judge(buffer.subarray(0, bytesRead));
			judgedReadForTests?.(real);
			const after = await file.stat({ bigint: true });
			if (sameStamp(after, before)) return passes ? after : null;
			before = after;
		}
		return null;
	} catch {
		return null;
	} finally {
		await file?.close();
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
 * What is marked for "show": the file or folder itself. A room's own folder lies out of sight beside those of the other
 * rooms, so there it is the first thing in it. It is never opened as a folder: one a command made into a program would start.
 */
export function shownFor(real: string): string {
	if (path.basename(path.dirname(real)) !== ROOMS_FOLDER) return real;
	const inside = fs.readdirSync(real).find((name) => !name.startsWith(".") && !isJunk(name));
	return inside ? path.join(real, inside) : real;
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
	const judged = action !== "open" ? checked : guarded.stat.isFile() ? await opensAsNamed(guarded.real, checked) : null;
	const run = judged ? folderFileCommand(action, action === "show" ? shownFor(guarded.real) : guarded.real, platform) : null;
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
 * written, and `carriesMark` reads its downloaded mark back. `action`: shows the copy where it is instead.
 */
export async function openChatFileCopy(copy: string, written: WrittenCopy, carriesMark: () => Promise<boolean>, platform: NodeJS.Platform = process.platform, action: FolderFileAction = "open"): Promise<FolderFileOutcome> {
	if (!chatFileOpens(copy)) return { ok: false, status: 400, code: "not_opened_here" };
	// The file at the copy's name is the one written, not one put there since; its stamp is taken after the downloaded
	// mark (which moves its change time) and before its contents are judged and the mark read back, and holds until the
	// program starts, so a mark taken off after its read moves it too.
	stillThere(copy, written.file);
	const judged = lookAt(copy);
	// Rewritten in place while its mark was set, the same file holds other bytes, which the stamp taken after can't tell.
	if (crypto.createHash("sha256").update(fs.readFileSync(copy)).digest("hex") !== written.digest) throw new RoomFilesError("link_refused", `${copy} changed while it was being opened.`);
	const run = written.file.isFile() && (await opensAsNamed(copy, judged)) !== null ? folderFileCommand(action, copy, platform) : null;
	if (!run) return { ok: false, status: 400, code: "not_opened_here" };
	if (!(await carriesMark())) return { ok: false, status: 500, code: "open_failed" };
	await pauseForTests?.(copy);
	unchangedSince(copy, judged);
	return startProgram(run, action, platform);
}

/** Whether a stored chat file passes its kind's check on its first bytes, judged before any copy of it is made. */
export async function storedFileOpensAsNamed(stored: string): Promise<boolean> {
	try {
		return (await opensAsNamed(stored, fs.lstatSync(stored, { bigint: true }))) !== null;
	} catch {
		return false;
	}
}

/** A plain file the panel names in the room's folders, checked as at a click: no link, inside the places, a name the fence opens for reading. */
export function folderFileToRead(policy: PersistentRoomCapabilityPolicy, rawPath: string, purpose: "read" | "write" = "read"): { real: string; checked: fs.BigIntStats; stat: fs.Stats } {
	const guarded = inThePlaces(resolvePersistentRoomWorkspacePath(policy, rawPath, purpose), rawPath);
	if (!guarded.stat.isFile()) throw new RoomFilesError("not_file", `${rawPath} is not a file.`);
	return { real: guarded.real, checked: lookAt(guarded.real), stat: guarded.stat };
}

/** Where a file the panel shows stands, checked as at a click. */
export const roomFolderFilePath = (policy: PersistentRoomCapabilityPolicy, rawPath: string): string => folderFileToRead(policy, rawPath).real;

/** Reads of files that may be only online, at a time: each holds one of the few threads all reads share, for as long as its drive takes. */
const DRIVE_READS = 2;
let driveWaitMs = 60_000;
/** Smokes only: how long a read waits for a cloud drive. */
export function driveWaitForTests(ms: number): void {
	driveWaitMs = ms;
}
let driveReads = 0;
const nextDriveReads: Array<() => void> = [];

/**
 * Reads a file. One a cloud drive may keep only online is downloaded by the read, or the read fails or never ends: such
 * reads take turns and are waited for only so long. A system keeps some small files that are here in the same way, so
 * only a read that fails says that the file is only online. One given up may still end, and then the file is here.
 */
async function fromItsDrive<T>(real: string, { blocks, size }: fs.BigIntStats, read: () => Promise<T>): Promise<T> {
	if (!onlyOnline({ blocks: Number(blocks), size: Number(size) })) return read();
	const notHere = () => new RoomFilesError("only_online", `${path.basename(real)} is only online and couldn't be downloaded.`);
	let givenUp = false;
	const inTurn = async (): Promise<T> => {
		if (driveReads < DRIVE_READS) driveReads += 1;
		else await new Promise<void>((resolve) => nextDriveReads.push(resolve));
		try {
			if (givenUp) throw notHere();
			return await read();
		} finally {
			const next = nextDriveReads.shift();
			if (next) next();
			else driveReads -= 1;
		}
	};
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([inTurn(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(notHere()), driveWaitMs); })]);
	} catch (e) {
		givenUp = true;
		throw e instanceof RoomFilesError || e instanceof PersistentRoomShelfError ? e : notHere();
	} finally {
		clearTimeout(timer);
	}
}

const tooLarge = () => new PersistentRoomShelfError("file_too_large", SHELF_UNREADABLE_LINE.too_large);

/**
 * A folder file's bytes, for the side panel to draw at the computer: read
 * through the file checked (its dev and ino, no link followed, never waiting
 * on a pipe swapped in since), and handed back only when the path still names
 * that file after the read. Past the size a chat file is read at, nothing is
 * read and it is too large. `stat` is of the file the bytes came from. The
 * server never stands still for a read: one that brings a file from its drive
 * can take minutes.
 */
export async function readRoomFolderFile(policy: PersistentRoomCapabilityPolicy, rawPath: string): Promise<{ real: string; name: string; bytes: Buffer; stat: fs.BigIntStats }> {
	const { real, checked } = folderFileToRead(policy, rawPath);
	await pauseForTests?.(real);
	return fromItsDrive(real, checked, () => readChecked(real, checked));
}

async function readChecked(real: string, checked: fs.BigIntStats): Promise<{ real: string; name: string; bytes: Buffer; stat: fs.BigIntStats }> {
	let file: fs.promises.FileHandle | undefined;
	let bytes: Buffer;
	let here: fs.BigIntStats;
	try {
		try {
			file = await fs.promises.open(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		} catch (e) {
			// Windows knows no name for what a cloud drive's app answers, or doesn't, when it is off.
			if (["UNKNOWN", "ETIMEDOUT"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
			throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
		}
		here = await file.stat({ bigint: true });
		if (here.dev !== checked.dev || here.ino !== checked.ino || !here.isFile()) throw new RoomFilesError("link_refused", `${real} changed while it was being opened.`);
		if (here.size > BigInt(SHELF_READ_MAX_FILE_BYTES)) throw tooLarge();
		// One byte past the limit tells a file that grew since its look from one that fits.
		const room = Buffer.alloc(Number(here.size) + 1);
		let filled = 0;
		while (filled < room.length) {
			const { bytesRead } = await file.read(room, filled, room.length - filled, filled);
			if (bytesRead === 0) break;
			filled += bytesRead;
		}
		if (filled > SHELF_READ_MAX_FILE_BYTES) throw tooLarge();
		bytes = room.subarray(0, filled);
	} finally {
		await file?.close();
	}
	stillThere(real, checked);
	return { real, name: path.basename(real), bytes, stat: here };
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
