import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withFileMutationQueue } from "@exxeta/exxperts-runtime";
import { madeByTask } from "./folder-waits/folder-waits.js";
import { forgetDocumentWords, forgetWordsOf } from "./kept-document-words.js";
import { persistentRoomReadingCacheDirPath, sanitizeShelfFilename, validateShelfFilename } from "./persistent-room-shelf.js";
import { persistentAgentRootPath, type PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { resolvePersistentRoomWorkspacePath } from "./persistent-room-workspace-tools.js";
import { forgetInSteps } from "./room-file-steps.js";
import { comparesAsText, deletedFile, deletedFiles, deletedPlace, forgetDeleted, gaveBack, keepBeforeGoingBack, joinedSince, keepGoneBack, namesDeleted, noteDeleted, renameWithVersions, versionBytes, versionsOf } from "./room-file-versions.js";
import { type FileToChange, folderFile } from "./room-file-edits.js";
import { RoomFilesError } from "./room-files.js";
import { folderFileToRead, lookAt, readRoomFolderFile, stillThere } from "./room-folder-files.js";
import { apart, freeName, moveFree, placeBack, putFolderBack } from "./room-folder-put-back.js";
import type { DeletedFile, KeptVersion, KeptVersions } from "./room-folder-shapes.js";
import { dropUnlockedOf } from "./unlocked-pdfs.js";

/**
 * What the person changes in the room's folders from the Files panel, each on their own click at the computer: a file
 * goes back to an earlier version, gets another name, or is deleted. Only in a folder the room may change too, through the
 * room's fence as at that click, so a link, a closed name or a folder that is only read is refused. Nothing is lost by one
 * press: going back keeps what stood there, and a deleted file waits 30 days (room-file-versions.ts).
 */

const idOf = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");

/** A plain file the room could change, checked as at a click. */
const fileToChange = (policy: PersistentRoomCapabilityPolicy, rawPath: string) => folderFileToRead(policy, rawPath, "write");

/** Whether the person may rename, delete and take back files here: where the room may change them too. */
export function folderTakesChanges(policy: PersistentRoomCapabilityPolicy, folder: string): boolean {
	try {
		const { root } = resolvePersistentRoomWorkspacePath(policy, folder, "write");
		return !root.inData && !root.beyond;
	} catch {
		return false;
	}
}

const savedAt = (stat: fs.BigIntStats): number => Number(stat.mtimeMs);

/** A file whose earlier versions are looked at: where it lies, and how it is read as it is now. */
type FileWithVersions = Pick<FileToChange, "roomId" | "real" | "read">;

const inFolder = (policy: PersistentRoomCapabilityPolicy, rawPath: string): FileWithVersions => ({
	roomId: policy.agentId,
	real: folderFileToRead(policy, rawPath).real,
	async read() {
		const { bytes, stat } = await readRoomFolderFile(policy, rawPath);
		return { bytes, at: savedAt(stat) };
	},
});

export const folderFileVersions = async (policy: PersistentRoomCapabilityPolicy, rawPath: string): Promise<KeptVersions> => versionsOfFile(inFolder(policy, rawPath));
export const folderFileVersion = async (policy: PersistentRoomCapabilityPolicy, rawPath: string, id: string) => versionOfFile(inFolder(policy, rawPath), id);
export const goBackTo = async (policy: PersistentRoomCapabilityPolicy, rawPath: string, id: string, seen?: string) => goBackInFile(folderFile(policy, rawPath, () => fileToChange(policy, rawPath)), id, seen);

/** The versions of a file, the last one as it is on disk now: saved by the person when it isn't the last one kept. None for a file nobody changed here. */
export async function versionsOfFile({ roomId, real, read }: FileWithVersions): Promise<KeptVersions> {
	const kept = versionsOf(roomId, real);
	if (kept.length === 0) return { versions: [], compares: false };
	const { bytes, at } = await read();
	const id = idOf(bytes);
	const now: KeptVersion[] = kept.at(-1)!.id === id ? [] : [{ id, at, bytes: bytes.length, by: "person" }];
	return { versions: [...kept, ...now], compares: comparesAsText(real) || [".docx", ".xlsx", ".pptx", ".pdf"].includes(path.extname(real).toLowerCase()) };
}

/** One version's bytes: a kept one, or the file as it is now. */
export async function versionOfFile({ roomId, real, read }: FileWithVersions, id: string): Promise<{ name: string; bytes: Buffer }> {
	const name = path.basename(real);
	const kept = versionBytes(roomId, real, id);
	if (kept) return { name, bytes: kept };
	const { bytes } = await read();
	if (idOf(bytes) !== id) throw new RoomFilesError("path_not_found", "This version isn't kept any more.");
	return { name, bytes };
}

/** The file as an earlier version had it. The bytes there now are kept first: without room to keep them nothing is written. `seen`: the version the person had before them as the newest; a page from before it was sent names none. */
export async function goBackInFile(file: FileToChange, id: string, seen?: string): Promise<{ from: string }> {
	const { roomId, real } = file;
	return withFileMutationQueue(real, async () => {
		const earlier = versionBytes(roomId, real, id);
		if (!earlier) throw new RoomFilesError("path_not_found", "This version isn't kept any more.");
		let now = await file.read();
		if (seen !== undefined && idOf(now.bytes) !== seen) throw new RoomFilesError("file_changed", "This file was changed again after this list was made. Look at the newest change, then try once more.");
		// Before a command gave this name to another file, the two were apart: only this one goes back.
		if (file.apart && joinedSince(roomId, real, id)) {
			await file.apart();
			const own = await file.read();
			if (!own.bytes.equals(now.bytes)) throw new RoomFilesError("file_changed", "This file was just saved again. Try once more.");
			now = own;
		}
		keepBeforeGoingBack(roomId, real, now);
		file.write(earlier);
		keepGoneBack(roomId, real, earlier);
		return { from: idOf(now.bytes) };
	});
}

/** Another name in the same folder. A name that is taken is refused, never written over. */
export async function renameFolderFile(policy: PersistentRoomCapabilityPolicy, rawPath: string, newName: string): Promise<{ path: string; name: string }> {
	const { real, checked } = fileToChange(policy, rawPath);
	const name = validateShelfFilename(sanitizeShelfFilename(newName));
	const target = path.join(path.dirname(real), name);
	if (target === real) return { path: real, name };
	// The new name is judged too: one the room's tools keep closed, or one other programs run, isn't given here.
	resolvePersistentRoomWorkspacePath(policy, path.dirname(real), "write");
	closedAs(policy, target);
	return withFileMutationQueue(real, async () => {
		const there = fs.lstatSync(target, { bigint: true, throwIfNoEntry: false });
		// On a Mac or Windows the same file answers to its name in other capitals.
		if (there && !(there.dev === checked.dev && there.ino === checked.ino)) throw new RoomFilesError("file_exists", `There is already a file named ${name} here.`);
		stillThere(real, checked);
		renameWithVersions(policy.agentId, real, target, () => fs.renameSync(real, target));
		return { path: target, name };
	});
}

/** Refuses a place the room's tools couldn't write either. */
export function closedAs(policy: PersistentRoomCapabilityPolicy, target: string): void {
	try {
		resolvePersistentRoomWorkspacePath(policy, target, "write");
	} catch (error) {
		// Nothing there yet is what a new name needs; every other refusal stands.
		if (!(error instanceof RoomFilesError && (error.code === "path_not_found" || error.code === "file_not_found"))) throw error;
	}
}

/** Moves a file, also to another disk. */
function move(from: string, to: string): void {
	try {
		fs.renameSync(from, to);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
		fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
		fs.rmSync(from, { force: true });
	}
}

/** Takes the file out of the folder; it waits 30 days in the room's own data for its way back. */
export async function deleteFolderFile(policy: PersistentRoomCapabilityPolicy, rawPath: string): Promise<{ token: string }> {
	const { token, place } = await withFileMutationQueue(fileToChange(policy, rawPath).real, () => takeOut(policy, rawPath));
	// What a PDF with a password says goes at once: put back, it asks for its password again.
	dropUnlockedOf(persistentRoomReadingCacheDirPath(policy.agentId), place);
	return { token };
}

/** The same for a caller that has the file's turn. `hidden`: another file takes its place at once, so no list names it. `noted`: a path the app noted as a command changed it, which may have a name the room's tools never open. */
export async function takeOut(policy: PersistentRoomCapabilityPolicy, rawPath: string, { hidden = false, noted = false }: { hidden?: boolean; noted?: boolean } = {}): Promise<{ token: string; /** Where it waits. */ place: string }> {
	const { real, checked, stat } = noted ? notedFile(policy, rawPath) : fileToChange(policy, rawPath);
	const { token, place } = deletedPlace(policy.agentId);
	// Noted first: a file moved without a note would have no way back.
	noteDeleted(policy.agentId, { token, path: real, bytes: stat.size, saved: stat.mtimeMs, ...(hidden ? { hidden } : {}) });
	try {
		stillThere(real, checked);
		move(real, place);
	} catch (error) {
		gaveBack(policy.agentId, token);
		throw error;
	}
	return { token, place };
}

function notedFile(policy: PersistentRoomCapabilityPolicy, file: string): { real: string; checked: fs.BigIntStats; stat: fs.Stats } {
	const real = placeBack(policy, file), stat = fs.lstatSync(real);
	if (!stat.isFile()) throw new RoomFilesError("not_file", `${path.basename(real)} is not a file.`);
	return { real, checked: lookAt(real), stat };
}

/** The files deleted from folders this room still opens. */
export function deletedFolderFiles(policy: PersistentRoomCapabilityPolicy): DeletedFile[] {
	return deletedFiles(policy.agentId)
		.filter((each) => goesBack(policy, each))
		.map((each) => ({ token: each.token, name: path.basename(each.path), folder: path.dirname(each.path), at: each.at, bytes: each.bytes, ...(each.files ? { files: each.files } : {}) }));
}

/** What the person deleted goes where they could delete it; what a command did, wherever it took it from. */
function goesBack(policy: PersistentRoomCapabilityPolicy, { path: place, by, files }: { path: string; by?: "room"; files?: number }): boolean {
	if (by !== "room") return folderTakesChanges(policy, path.dirname(place));
	try {
		placeBack(policy, files ? path.join(place, "x") : place);
		return true;
	} catch {
		return false;
	}
}

/** Puts a deleted file back where it was, beside one that took its name since. */
export async function putBackFolderFile(policy: PersistentRoomCapabilityPolicy, token: string): Promise<{ path: string; name: string }> {
	const back = await putBack(policy, token);
	// In a folder a task watches it is nothing new.
	await madeByTask(back.path);
	return back;
}

async function putBack(policy: PersistentRoomCapabilityPolicy, token: string): Promise<{ path: string; name: string }> {
	const deleted = deletedFile(policy.agentId, token);
	if (!deleted) throw new RoomFilesError("path_not_found", "This file isn't kept any more.");
	if (deleted.files) {
		await putFolderBack(policy, deleted.path, deleted.place);
		gaveBack(policy.agentId, token, deleted.path);
		return { path: deleted.path, name: path.basename(deleted.path) };
	}
	if (deleted.by === "room") {
		// Kept without room for a copy it can be the file a command moved elsewhere too: it comes back with bytes of its own, or not yet.
		await apart(deleted.place);
		const wanted = placeBack(policy, deleted.path), into = path.dirname(wanted);
		fs.mkdirSync(into, { recursive: true });
		const name = freeName(path.basename(wanted), (candidate) => fs.lstatSync(path.join(into, candidate), { throwIfNoEntry: false }) !== undefined);
		moveFree(deleted.place, placeBack(policy, path.join(into, name)));
		gaveBack(policy.agentId, token, path.join(into, name));
		return { path: path.join(into, name), name };
	}
	const folder = resolvePersistentRoomWorkspacePath(policy, path.dirname(deleted.path), "write");
	if (folder.root.inData || folder.root.beyond || !folder.stat.isDirectory()) throw new RoomFilesError("outside_workspace", "Its folder doesn't open any more.");
	const checked = lookAt(folder.real);
	const name = freeName(path.basename(deleted.path), (candidate) => fs.existsSync(path.join(folder.real, candidate)));
	const target = path.join(folder.real, name);
	closedAs(policy, target);
	stillThere(folder.real, checked);
	move(deleted.place, target);
	gaveBack(policy.agentId, token, target);
	return { path: target, name };
}

/** The files of what waits deleted, a file or a folder: where each lies now. */
async function filesOf({ place, files }: { place: string; files?: number }): Promise<string[]> {
	if (!files) return [place];
	return (await fs.promises.readdir(place, { recursive: true, withFileTypes: true })).filter((each) => each.isFile()).map((each) => path.join(each.parentPath, each.name));
}

/** What the app read out of it: a search's text by the path it had, a locked PDF's words by its bytes. A folder that can't be looked through keeps nothing from going. */
async function forgetWhatItSaid(roomId: string, deleted: { path: string; place: string; files?: number }): Promise<void> {
	const files = await filesOf(deleted).catch(() => null), room = persistentAgentRootPath(roomId);
	if (!files) return forgetDocumentWords(room);
	forgetWordsOf(room, files.map((file) => path.join(deleted.path, path.relative(deleted.place, file))));
	for (const file of files.filter((each) => !deleted.files || /\.pdf$/i.test(each))) {
		dropUnlockedOf(persistentRoomReadingCacheDirPath(roomId), file);
		await new Promise((next) => setImmediate(next));
	}
}

/** The person wants it gone now: first what was read out of it, then the file with the versions kept of it, then what the steps' records tell of its words. */
export async function removeDeletedFile(policy: PersistentRoomCapabilityPolicy, token: string): Promise<void> {
	if (!namesDeleted(token)) throw new RoomFilesError("path_not_found", "This file isn't kept any more.");
	const deleted = deletedFile(policy.agentId, token);
	if (deleted) await forgetWhatItSaid(policy.agentId, deleted);
	const { files, versions } = forgetDeleted(policy.agentId, token, true);
	forgetInSteps(policy.agentId, new Set(files), new Set(versions));
}
