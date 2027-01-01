import fs from "node:fs/promises";
import path from "node:path";

import { lookAt, ofStamp, type SavedBytes } from "./command-folder-looks.js";
import { type HeldFolder, lostOf } from "./command-held-files.js";
import { whereItIsNow } from "./own-folder-names.js";
import { deletedFiles, keepRemoved, leaveHeld, leftHeld, letGo, type Removed } from "./room-file-versions.js";

/**
 * What was held for a command whose end nobody saw, as when exxperts was closed or the computer went off while it ran,
 * or what couldn't be put among the deleted files as it ended. What the command took away by then lies there alone, so
 * it is looked through once more before it goes: at the room's next command, or as its deleted files are listed.
 */

/** Beside what is held: the folders it comes from, then a line for each file and folder. */
const LIST = "list.jsonl";
/** The files read ahead of the command, one after the other in one file: a thousand small ones cost as little time as one. */
const READ = "read";
type HeldApart = [place: string, of: number, name: string, how: "name" | "copy" | "names" | "copies"];
type HeldRead = [place: typeof READ, of: number, name: string, how: "read", start: number, stamp: string, mode: number, same: string];
export type HeldLine = HeldApart | HeldRead;

/** Writes down what so far only the memory holds: a command that writes over a file in its place takes a second name's bytes along. Nothing where the disk has no room for it. */
export async function keepRead(held: string, files: readonly { of: number; name: string; same: string; read: SavedBytes }[]): Promise<HeldLine[]> {
	let start = 0;
	const lines = files.map(({ of, name, same, read }): HeldLine => [READ, of, name, "read", (start += read.bytes.length) - read.bytes.length, read.stamp, read.mode, same]);
	if (lines.length === 0) return [];
	const place = path.join(held, READ);
	return fs.writeFile(place, Buffer.concat(files.map(({ read }) => read.bytes), start), { mode: 0o600, flag: "wx" }).then(() => lines, async () => {
		await fs.rm(place, { force: true }).catch(() => {});
		return [];
	});
}

export const listHeld = (held: string, roots: readonly string[], lines: readonly HeldLine[]): Promise<void> => fs.writeFile(path.join(held, LIST), [roots, ...lines].map((line) => `${JSON.stringify(line)}\n`).join(""), { mode: 0o600 });
export const listMore = (held: string, line: HeldLine): Promise<void> => fs.appendFile(path.join(held, LIST), `${JSON.stringify(line)}\n`);

const KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/** Past this many files they are kept as one folder, as they lay. */
const MOST_ALONE = 200;

export async function takeLeft(roomId: string): Promise<void> {
	for (const held of leftHeld(roomId)) {
		try {
			if (await putAway(roomId, held)) await letGo(held);
			else leaveHeld(held);
		} catch {
			leaveHeld(held);
		}
	}
}

interface Gone { of: number; name: string; removed: Removed }

/** Which of the files that were read ahead aren't as they were, with the bytes they had. `known`: all of them, also those a second name is held of: its bytes may be the new ones. */
async function readSince(roomId: string, held: string, roots: readonly string[], lines: readonly HeldRead[]): Promise<{ gone: Gone[]; known: Set<string> }> {
	const gone: Gone[] = [], known = new Set<string>(), all = lines.length > 0 ? await fs.readFile(path.join(held, READ)) : Buffer.alloc(0);
	const waits = new Set(lines.length > 0 ? deletedFiles(roomId).map(({ path: file, bytes, saved }) => `${saved}:${bytes} ${file}`) : []);
	let still: Set<string> | undefined;
	for (const [, of, name, , start, stamp, mode, same] of lines) {
		known.add(`${of}:${name}`);
		const was = ofStamp(stamp), from = path.join(roots[of]!, ...name.split("/")), there = await statOf(from);
		if (there && there.size === was.size && Math.abs(there.mtimeMs - was.saved) < 2) continue;
		// Put away before, where not all of it could be.
		if (waits.has(`${stamp} ${from}`) || await statOf(path.join(held, `l${of}`, ...name.split("/")))) continue;
		// Under another name it was only moved.
		still ??= new Set((await Promise.all(roots.map((root) => lookAt(root)))).flatMap(({ files, same }) => [...files].map(([name, stamp]) => `${same.get(name)} ${stamp}`)));
		if (!still.has(`${same} ${stamp}`)) gone.push({ of, name, removed: { path: from, ...was, mode, bytes: all.subarray(start, start + was.size) } });
	}
	return { gone, known };
}

const statOf = (file: string) => fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
	if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
	throw error;
});

/** Whether nothing of it is needed here any more. */
async function putAway(roomId: string, held: string): Promise<boolean> {
	const text = await fs.readFile(path.join(held, LIST), "utf-8").catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return "";
		throw error;
	});
	const { mtimeMs: at } = await fs.stat(held);
	if (text === "" || Date.now() - at > KEPT_MS) return true;
	const [heldFrom, ...lines] = text.split("\n").flatMap((line): unknown[] => {
		// The last line may have been cut off.
		try { return line ? [JSON.parse(line)] : []; } catch { return []; }
	}) as [string[], ...HeldLine[]];
	const roots = heldFrom.map((root) => whereItIsNow(roomId)(root, at));
	// A disk that isn't there now has lost nothing.
	for (const root of roots) if (!await statOf(root)) return false;
	const { gone, known } = await readSince(roomId, held, roots, lines.filter((line): line is HeldRead => line[3] === "read")), folders: Removed[] = [];
	for (const [base, of, name, how] of lines) {
		if (how === "read" || known.has(`${of}:${name}`)) continue;
		const place = path.join(held, base), from = path.join(roots[of]!, ...name.split("/")), kept = await statOf(place);
		if (!kept) continue;
		if (how === "name" || how === "copy") {
			const there = await statOf(from);
			if (there && (there.ino === kept.ino && there.dev === kept.dev || there.size === kept.size && Math.abs(there.mtimeMs - kept.mtimeMs) < 2)) continue;
			// It has another name still: it was only moved.
			if (how === "name" && kept.nlink > 1) continue;
			gone.push({ of, name, removed: { path: from, size: kept.size, saved: kept.mtimeMs, held: place } });
			continue;
		}
		const folder: HeldFolder = { of, name: "", place, copied: how === "copies", was: new Map() };
		await listInto(place, "", folder.was, how === "copies" ? 0 : 2);
		const went = await lostOf(folder, { folder: from, root: from });
		if (went.files > 0) folders.push({ path: from, size: went.bytes, saved: 0, files: went.files, held: place });
	}
	const removed = gone.length > MOST_ALONE ? await asFolders(held, roots, gone) : gone.map((one) => one.removed);
	const tokens = await keepRemoved(roomId, [...removed, ...folders]);
	return tokens.every((token) => token !== null);
}

async function listInto(top: string, below: string, into: Map<string, number>, names: number): Promise<void> {
	for (const entry of await fs.readdir(path.join(top, below), { withFileTypes: true })) {
		const rest = path.join(below, entry.name);
		if (entry.isDirectory()) await listInto(top, rest, into, names);
		else into.set(rest, names);
	}
}

async function asFolders(held: string, roots: readonly string[], gone: readonly Gone[]): Promise<Removed[]> {
	const all = new Map<number, Removed & { files: number; held: string }>();
	for (const { of, name, removed } of gone) {
		const one = all.get(of) ?? { path: roots[of]!, size: 0, saved: 0, files: 0, held: path.join(held, `l${of}`) };
		const to = path.join(one.held, ...name.split("/"));
		// In the list first: cut off again, they are still found.
		if (!all.has(of)) await listMore(held, [`l${of}`, of, "", "names"]);
		await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
		if (removed.bytes) {
			await fs.writeFile(to, removed.bytes, { mode: removed.mode, flag: "wx" });
			await fs.utimes(to, removed.saved / 1000, removed.saved / 1000);
		} else await fs.rename(removed.held!, to);
		all.set(of, Object.assign(one, { files: one.files + 1, size: one.size + removed.size }));
	}
	return [...all.values()];
}
