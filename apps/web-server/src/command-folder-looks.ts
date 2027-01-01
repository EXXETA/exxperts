import { constants, type Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { onlyOnline } from "./command-loss.js";
import { PLAIN_TEXT_PREVIEW_EXTENSIONS } from "./plain-text-preview.js";
import { VERSION_MAX_BYTES } from "./room-file-versions.js";

/**
 * What stands in the folders a command may change, before it and after it (command-made-files.ts). A command says nothing
 * beforehand of what it will write, so every look and read here has an end: in a folder too large for it, or on a slow
 * disk, less is seen and the command starts all the same.
 */

/** What a person opens: named under the answer. Never code, which a command in a project changes by the dozen. */
const DOCUMENTS = new Set([".xlsx", ".xlsm", ".docx", ".pptx", ".potx", ".pdf", ".csv", ".md", ".txt", ".html", ".png", ".jpg", ".jpeg"]);
/** Kept a version of too, but never named: other documents, pictures and dates, and everything that is text. */
const KEPT_TOO = new Set([...PLAIN_TEXT_PREVIEW_EXTENSIONS, ".doc", ".xls", ".ppt", ".pptm", ".docm", ".odt", ".ods", ".odp", ".rtf", ".pages", ".numbers", ".htm", ".svg", ".gif", ".webp", ".heic", ".ics", ".vcf", ".bib", ".ipynb", ".drawio"]);
/** What a program writes anew each time it builds a project: a version of it helps nobody, and would push out those of a letter. */
const BUILT = new Set(["dist", "build", "target", "coverage", "venv", "__pycache__"]);

const MOST_ENTRIES = 20_000;
const LONGEST_LOOK_MS = 1_000;
/** In a folder that was once too large: enough to see its first levels again, short enough to be paid at each command. */
const LATER_LOOK_MS = 200;
/** The most one command's start reads ahead, and how long. */
export const MOST_AHEAD_BYTES = 30 * 1024 * 1024;
const MOST_AHEAD_FILES = 2_000;
const LONGEST_READ_MS = 1_000;
const READS_AT_ONCE = 8;

export const isDocument = (name: string): boolean => DOCUMENTS.has(path.extname(name).toLowerCase());

/** What systems and programs leave beside a person's files, and Office's own lock files: never told of nor kept. */
export const isJunk = (name: string): boolean => name.startsWith("~$") || name.startsWith(".~lock.") || name.startsWith("._") || /^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(name);
/** Folders a program fills again from a list beside them. */
const REGROWS = new Set(["node_modules", "__pycache__", ".venv", "venv", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".ipynb_checkpoints", ".gradle", ".next", ".turbo", ".parcel-cache"]);
export const comesAgain = (name: string): boolean => REGROWS.has(name) || isJunk(name);
/** Hidden folders and what packages bring aren't looked into; what a command deletes of them is kept as a whole (command-held-files.ts). */
const passedOver = (name: string): boolean => name.startsWith(".") || name === "node_modules";
/** A hidden file is told of once it was changed or deleted: a program makes new ones all the time. Up to this size it is kept a version of as others are; a larger one, mostly a program's store, isn't read ahead of every command. */
const HIDDEN_MAX_BYTES = 1024 * 1024;

/** Whether the folders below `folder` are looked at too: not where it holds the person's own home, since macOS asks them about some of those. `rules` lets a smoke check Windows' drives on any computer. */
export function looksBelow(folder: string, home: string, rules: path.PlatformPath = path): boolean {
	const toHome = rules.relative(folder, home);
	return toHome === ".." || toHome.startsWith(`..${rules.sep}`) || rules.isAbsolute(toHome);
}

/** A folder a command may change, by its path and its real path as it was before the command. */
export interface LookedAt {
	folder: string;
	root: string;
}

/**
 * The files seen, by path below the folder with "/", each with what tells a change. `whole`: nothing was left out, so a
 * file that wasn't there before is new. `others`: those no version is kept of, which can still be moved or
 * deleted. `same`: what tells a file under another name again. `passed`: the folders that weren't looked into, and those
 * builds fill, of which only the documents are among the files. `below`: whether folders are looked into at all.
 */
export interface Look {
	files: Map<string, string>;
	others: Map<string, string>;
	same: Map<string, string>;
	folders: Set<string>;
	passed: Set<string>;
	below: boolean;
	whole: boolean;
}

export const stampOf = (stat: { mtimeMs: number; size: number }): string => `${stat.mtimeMs}:${stat.size}`;
const sameOf = (stat: { dev: number; ino: number }): string => `${stat.dev}:${stat.ino}`;
export const ofStamp = (stamp: string): { saved: number; size: number } => {
	const [saved, size] = stamp.split(":").map(Number);
	return { saved: saved!, size: size! };
};

/** What tells a change of the file, as it is now; null when it can't be looked at. */
export async function stampNow(file: string): Promise<string | null> {
	return fs.stat(file).then(stampOf, () => null);
}

const nameIn = (folder: string, at: string): string => path.relative(folder, at).split(path.sep).join("/");

/** Fills the look level by level, so what is cut off lies deepest; whether it came to the end. */
async function lookThrough(folder: string, { files, others, same, folders: seen, passed, below }: Look, until: number): Promise<boolean> {
	const folders = [{ at: folder, built: false }];
	let entries = 0;
	for (const { at, built } of folders) {
		// A folder below that can't be read, or went meanwhile, has nothing to name.
		const level: Dirent[] | null = await fs.readdir(at, { withFileTypes: true }).catch(() => null);
		if (level === null && at === folder) return false;
		entries += level?.length ?? 0;
		if (entries > MOST_ENTRIES || Date.now() > until) return false;
		for (const entry of level ?? []) if (entry.isDirectory() && !built && !comesAgain(entry.name) && (passedOver(entry.name) || BUILT.has(entry.name))) passed.add(nameIn(folder, path.join(at, entry.name)));
		const kept = (level ?? []).filter((entry) => !isJunk(entry.name) && (entry.isFile() || !passedOver(entry.name)));
		if (below) for (const entry of kept) if (entry.isDirectory()) {
			folders.push({ at: path.join(at, entry.name), built: built || BUILT.has(entry.name) });
			seen.add(nameIn(folder, path.join(at, entry.name)));
		}
		await Promise.all(kept.filter((entry) => entry.isFile() && (!built || isDocument(entry.name))).map(async (entry) => {
			const file = path.join(at, entry.name);
			const stat = await fs.stat(file).catch(() => null);
			if (!stat) return;
			const name = nameIn(folder, file);
			((entry.name.startsWith(".") ? stat.size <= HIDDEN_MAX_BYTES : isDocument(entry.name) || KEPT_TOO.has(path.extname(entry.name).toLowerCase())) ? files : others).set(name, stampOf(stat));
			same.set(name, sameOf(stat));
		}));
	}
	return true;
}

/** The folder's files as they are now, as far as there is time: a disk that doesn't answer is waited for no longer. `again`: it was too large before. */
export async function lookAt(folder: string, again = false): Promise<Look> {
	const seen: Look = { files: new Map(), others: new Map(), same: new Map(), folders: new Set(), passed: new Set(), below: looksBelow(folder, os.homedir()), whole: false }, longest = again ? LATER_LOOK_MS : LONGEST_LOOK_MS;
	const whole = await Promise.race([lookThrough(folder, seen, Date.now() + longest), pause(longest, false, { ref: false })]);
	return { files: new Map(seen.files), others: new Map(seen.others), same: new Map(seen.same), folders: new Set(seen.folders), passed: new Set(seen.passed), below: seen.below, whole };
}

/** Which of these files look different now, and which went. */
export async function changedOf(folder: string, names: Iterable<string>, before: ReadonlyMap<string, string>): Promise<{ changed: string[]; gone: string[] }> {
	const all = [...names];
	const now = await Promise.all(all.map((name) => fs.lstat(path.join(folder, ...name.split("/"))).then(stampOf, (error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? "gone" : null))));
	return { changed: all.filter((name, at) => now[at] !== null && now[at] !== "gone" && now[at] !== before.get(name)), gone: all.filter((_, at) => now[at] === "gone") };
}

/**
 * Whether the named file is one inside the folder, by its real path as it was before the command. A look follows no link it
 * finds, but a folder, or the room's folder itself, swapped for a link while the look reads it would name what lies beyond.
 */
export async function isInside({ folder, root }: LookedAt, name: string): Promise<boolean> {
	const real = await fs.realpath(path.join(folder, ...name.split("/"))).catch(() => null);
	const toFile = real === null ? null : path.relative(root, real);
	return toFile !== null && toFile !== "" && toFile !== ".." && !toFile.startsWith(`..${path.sep}`) && !path.isAbsolute(toFile);
}

/** A file's bytes with when it was saved, what told a change of it then, and what told it from another put in its place (`same` of a look). */
export interface SavedBytes {
	bytes: Buffer;
	at: number;
	stamp: string;
	same: string;
	mode: number;
}

/** Through an open that follows no link, only while it is a file inside the folder. */
export async function readInside(place: LookedAt, name: string): Promise<SavedBytes | null> {
	if (!(await isInside(place, name))) return null;
	const file = await fs.open(path.join(place.folder, ...name.split("/")), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(() => null);
	if (!file) return null;
	try {
		const stat = await file.stat();
		return stat.isFile() && stat.size <= VERSION_MAX_BYTES && !onlyOnline(stat) ? { bytes: await file.readFile(), at: Math.round(stat.mtimeMs), stamp: stampOf(stat), same: sameOf(stat), mode: stat.mode & 0o777 } : null;
	} catch {
		return null;
	} finally {
		await file.close().catch(() => {});
	}
}

/**
 * The files a command could change, read before it starts, so a change can be undone. Where not all fit: first those the
 * command names, then documents, then the rest, each the last saved first. Kept in memory for this command alone; only
 * one it did change is stored. One map for each of `looks`, in their order. `lastRead`: what was read for the command
 * before, by real path: a file that stands there as it was isn't read again. Another one put in its place is, though it may
 * be of the same size and time.
 */
export async function readAhead(places: readonly LookedAt[], looks: readonly Look[], command: string, lastRead: ReadonlyMap<string, SavedBytes>): Promise<Map<string, SavedBytes>[]> {
	const ahead = places.map(() => new Map<string, SavedBytes>());
	let files = looks.flatMap(({ files: seen }, of) => [...seen].map(([name, stamp]) => { const [at, size] = stamp.split(":").map(Number); return { of, name, stamp, at: at!, size: size! }; })).filter((file) => file.size <= VERSION_MAX_BYTES);
	if (files.length > MOST_AHEAD_FILES || files.reduce((sum, file) => sum + file.size, 0) > MOST_AHEAD_BYTES) {
		const rank = (name: string): number => (command.includes(path.posix.basename(name)) ? 0 : isDocument(name) ? 1 : 2);
		const ranked = files.map((file) => ({ file, rank: rank(file.name) })).sort((a, b) => a.rank - b.rank || b.file.at - a.file.at);
		let left = MOST_AHEAD_BYTES;
		files = ranked.map(({ file }) => file).filter((file) => file.size <= left && ((left -= file.size), true)).slice(0, MOST_AHEAD_FILES);
	}
	const until = Date.now() + LONGEST_READ_MS;
	const again: typeof files = [];
	for (const file of files) {
		const last = lastRead.get(path.join(places[file.of]!.root, file.name));
		if (last?.stamp === file.stamp && last.same === looks[file.of]!.same.get(file.name)) ahead[file.of]!.set(file.name, last);
		else again.push(file);
	}
	const next = again.values();
	const read = Promise.all(Array.from({ length: READS_AT_ONCE }, async () => {
		for (const { of, name } of next) {
			if (Date.now() > until) return;
			const saved = await readInside(places[of]!, name);
			if (saved && Date.now() <= until) ahead[of]!.set(name, saved);
		}
	}));
	if (again.length > 0) await Promise.race([read, pause(LONGEST_READ_MS, undefined, { ref: false })]);
	return ahead;
}
