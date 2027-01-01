/**
 * The spreadsheets a command made, with their results. A program that writes one leaves a formula without what it gives,
 * so the model, reading its own file back, sees an empty cell and works the total out in its head, and a preview that
 * doesn't calculate shows the person nothing. Right after the command the formulas are calculated outside this process,
 * the results put into the file, and the numbers given to the model beside the command's output.
 */
import fs from "node:fs/promises";
import { constants, statfsSync } from "node:fs";
import path from "node:path";

import { stampOf } from "./command-folder-looks.js";
import { workbookResults } from "./persistent-room-shelf-reading.js";
import type { MadeFile } from "./room-folder-shapes.js";
import { workbookNote } from "./workbook-note.js";

const MOST_WORKBOOKS = 3;
const MOST_BYTES = 10 * 1024 * 1024;
/** What a command's answer may wait for this, all its workbooks together. */
const LONGEST_MS = 10_000;
const SPACE_MARGIN_BYTES = 16 * 1024 * 1024;
const NO_LINK = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/**
 * The file, opened for good: what is read and written is this one, whatever a program the command left running puts at
 * its path meanwhile. It must be a plain file, lie in the folder when looked at after the open, and have no second name,
 * which could be one outside the folder.
 */
async function openMade(folder: string, root: string, name: string): Promise<{ file: fs.FileHandle; writable: boolean } | null> {
	const at = path.join(folder, ...name.split("/"));
	const real = await fs.realpath(at).catch(() => null);
	if (real === null) return null;
	let writable = true;
	const file = await fs.open(real, constants.O_RDWR | NO_LINK).catch(() => {
		writable = false;
		return fs.open(real, constants.O_RDONLY | NO_LINK).catch(() => null);
	});
	if (!file) return null;
	try {
		const opened = await file.stat({ bigint: true });
		const now = await fs.realpath(at);
		const there = await fs.lstat(now, { bigint: true });
		const inside = path.relative(root, now);
		if (opened.isFile() && opened.nlink === 1n && opened.size <= MOST_BYTES && opened.ino === there.ino && opened.dev === there.dev && inside !== "" && inside !== ".." && !inside.startsWith(`..${path.sep}`) && !path.isAbsolute(inside)) return { file, writable };
	} catch {
		// Gone or moved meanwhile.
	}
	await file.close();
	return null;
}

/** Puts the results into the file that was read, if it is still as it was and its disk has room for them. Returns how it stands then, null where nothing was put in. */
async function keepResults(file: fs.FileHandle, before: { mtimeMs: number; size: number }, bytes: Buffer, folder: string): Promise<string | null> {
	const now = await file.stat();
	const disk = statfsSync(folder);
	if (now.mtimeMs !== before.mtimeMs || now.size !== before.size || now.nlink !== 1 || disk.bavail * disk.bsize < bytes.length + SPACE_MARGIN_BYTES) return null;
	for (let at = 0; at < bytes.length;) at += (await file.write(bytes, at, bytes.length - at, at)).bytesWritten;
	await file.truncate(bytes.length);
	// Said outright: Windows may give a file its time only as it is closed.
	const at = new Date();
	await file.utimes(at, at);
	return stampOf(await file.stat());
}

/** What to tell the model about the workbooks a command made or changed in the folder; `root` is the folder's real path from before the command, `shown` how a file's path is said, `saved` told of each the results were put into: how it stood when it was read, and since. */
export async function madeWorkbookNotes(folder: string, root: string, made: readonly MadeFile[], signal?: AbortSignal, shown = (name: string): string => name, saved?: (name: string, was: string, now: string) => void): Promise<string[]> {
	const until = AbortSignal.any([AbortSignal.timeout(LONGEST_MS), ...(signal ? [signal] : [])]);
	const notes: string[] = [];
	for (const { path: name } of made.filter((each) => path.posix.extname(each.path).toLowerCase() === ".xlsx").slice(0, MOST_WORKBOOKS)) {
		if (until.aborted) break;
		const opened = await openMade(folder, root, name);
		if (!opened) continue;
		try {
			const before = await opened.file.stat();
			const results = await workbookResults(await opened.file.readFile(), path.posix.basename(name), until);
			if (!results) continue;
			notes.push(workbookNote(shown(name), results));
			const now = results.bytes && opened.writable && !until.aborted ? await keepResults(opened.file, before, results.bytes, folder) : null;
			if (now) saved?.(name, stampOf(before), now);
		} catch {
			// Unreadable, stopped or out of time: the command's own answer stands as it is.
		} finally {
			await opened.file.close().catch(() => {});
		}
	}
	return notes;
}
