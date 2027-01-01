import { type Dirent, lstatSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { comesAgain, isInside, type Look, type LookedAt, ofStamp, type SavedBytes } from "./command-folder-looks.js";
import { isBelow, namesLike, onlyOnline, onlyReads, type Place, type Reach, reachOf, reaches } from "./command-loss.js";
import { type HeldLine, keepRead, listHeld, takeLeft } from "./command-held-left.js";
import { heldFolder, leaveHeld, letGo } from "./room-file-versions.js";

/**
 * What a command could take away for good and what isn't read ahead of it, held in the room's data while the command
 * runs. Without copying where the disk can: as a clone (every Mac, some Linux disks), which stays as it was whatever
 * happens to the file, else as a second name. That one costs next to nothing at any size and holds a file that is
 * deleted or replaced, by whichever program, but not one written over in its place: so what the command's words say it
 * writes into is copied. On another disk than the room's data there is no second name, and all of it is a copy.
 * What was read ahead comes back from the memory; its bytes lie here too, for a command whose end exxperts doesn't see.
 *
 * `open` is what a command that says it deletes or writes over could lose all the same. The person is asked before it.
 */

/** Copying ends here, all of one command's together: past it the start of a command would be felt too long. */
const COPIED_MAX_BYTES = 1024 * 1024 * 1024;
const LONGEST_COPY_MS = 6_000;
/** For files a command only names, which it most often reads. */
const READ_COPIED_MAX_BYTES = 200 * 1024 * 1024;
const LONGEST_READ_COPY_MS = 1_000;
/** How long holding may take where the words say nothing of deleting, and where they do. */
const LONGEST_HOLD_MS = 300;
const LONGEST_TAKING_MS = 5_000;
const MOST_IN_TREES = 250_000;
const AT_ONCE = 16;
/** Kept free on the disk. */
const SPACE_MARGIN_BYTES = 1024 * 1024 * 1024;

/** One file as it was before the command. `whole`: it stays so even when the file itself is written over. */
export interface HeldFile { place: string; size: number; saved: number; whole: boolean }
/** What was in a folder that wasn't looked into, or in one too large for a look: under `place` as it lies below `name`. `was`: how many names each file had, to tell one that went from one that moved. */
export interface HeldFolder { of: number; name: string; place: string; copied: boolean; was: Map<string, number> }
/** `beyond`: outside the folders the room may change, where nothing is kept. `unclear`: words of the command whose place isn't known, so it may be there. */
export interface Open { deletes: string[]; writes: string[]; beyond: string[]; unseen: string[]; unclear: string[] }
export interface Held { files: ReadonlyMap<string, HeldFile>[]; folders: HeldFolder[]; /** The place in the room's data for this command alone. */ place: string | null; open: Open; /** Something of it couldn't be put among the deleted files. */ stays?: boolean; end: () => Promise<void>; /** Leaves it for another look (command-held-left.ts). */ leave: () => void }

export const nothingHeld = (places: readonly LookedAt[]): Held => ({ files: places.map(() => new Map()), folders: [], place: null, open: { deletes: [], writes: [], beyond: [], unseen: [], unclear: [] }, end: async () => {}, leave: () => {} });

/** Disks that said they can't clone, or give no second name into the room's data: asked once. */
const noClones = new Set<string>();
const noNames = new Set<string>();

interface Budget { bytes: number; ms: number }

export async function holdFiles(roomId: string, places: readonly LookedAt[], looks: readonly Look[], ahead: readonly ReadonlyMap<string, SavedBytes>[], command: string, bounded: boolean): Promise<Held> {
	if (places.length === 0 || onlyReads(command)) return nothingHeld(places);
	const reach = asLookedAt(reachOf(command, places[0]!.folder), places), held = nothingHeld(places), { open } = held;
	await takeLeft(roomId);
	const folder = heldFolder(roomId);
	if (!folder) return held;
	held.place = folder;
	held.end = () => letGo(folder);
	held.leave = () => leaveHeld(folder);
	const files = places.map(() => new Map<string, HeldFile>());
	held.files = files;
	const begun = Date.now(), until = begun + (reach.takes ? LONGEST_TAKING_MS : LONGEST_HOLD_MS);
	const free = await freeIn(folder);
	const writing: Budget = { bytes: Math.min(free, COPIED_MAX_BYTES), ms: LONGEST_COPY_MS }, reading: Budget = { bytes: Math.min(free, READ_COPIED_MAX_BYTES), ms: LONGEST_READ_COPY_MS };
	let count = 0;
	const all = looks.flatMap((look, of) => [...look.files, ...look.others].map(([name, stamp]) => ({ of, name, stamp, from: path.join(places[of]!.folder, ...name.split("/")), ...ofStamp(stamp) })))
		.filter((file) => reach.takes || !ahead[file.of]!.has(file.name))
		.map((file) => ({ ...file, over: reaches(reach.over, file.from), named: reaches(reach.named, file.from) || command.includes(path.posix.basename(file.name)) }))
		.sort((a, b) => Number(b.over) - Number(a.over) || Number(b.named) - Number(a.named) || b.saved - a.saved);
	const next = all.values();
	await Promise.all(Array.from({ length: AT_ONCE }, async () => {
		for (const file of next) {
			const at = places[file.of]!, place = path.join(folder, String(count++)), read = ahead[file.of]!.has(file.name);
			// Of those that weren't looked at any more one that was read ahead still comes back.
			const lost = (): void => { if (!read && !reach.packs) { if (file.over) open.writes.push(file.from); else if (reach.takes && (reach.further || file.named)) open.deletes.push(file.from); } };
			if (Date.now() > until && !file.over) { lost(); continue; }
			// One a cloud drive keeps only online has its way back in that drive's own bin.
			const before = await fs.lstat(file.from).catch(() => null);
			if (!before?.isFile() || onlyOnline(before)) continue;
			let whole = !noClones.has(at.root) && await clone(file.from, place, at.root), named = false;
			if (!whole && file.over && !read) whole = await copy(file.from, place, before.size, writing);
			if (!whole && !reach.packs) named = await second(file.from, place, at.root);
			if (!whole && !named && !read) whole = await copy(file.from, place, before.size, reach.takes && (reach.further || file.named) ? writing : file.named ? reading : { bytes: 0, ms: 0 });
			else if (named && file.named && !file.over && !read && !reach.takes && before.size <= reading.bytes) {
				// Named, but by a program that doesn't say whether it writes: a copy while it is cheap, else the second name stays.
				const better = `${place}c`;
				if (await copy(file.from, better, before.size, reading)) { await fs.rename(better, place); whole = true; }
			}
			if (!whole && !named) { lost(); continue; }
			if (!whole && file.over && !read) open.writes.push(file.from);
			// What is held must be the file that was looked at: not a link's end, nor what a folder swapped since leads to.
			const [now, kept] = await Promise.all([fs.lstat(file.from).catch(() => null), fs.lstat(place).catch(() => null)]);
			const right = now?.isFile() && kept?.isFile() && `${now.dev}:${now.ino}` === looks[file.of]!.same.get(file.name) && `${now.mtimeMs}:${now.size}` === file.stamp && kept.size === file.size && (whole || kept.ino === now.ino) && await isInside(at, file.name);
			if (right) {
				// A copy says when it was made: what tells the file again is when it was saved.
				if (whole) await fs.utimes(place, now!.atime, now!.mtime).catch(() => {});
				files[file.of]!.set(file.name, { place, size: file.size, saved: file.saved, whole });
			} else await fs.rm(place, { force: true }).catch(() => {});
		}
	}));
	if (reach.takes) for (const { of, name } of unseen(places, looks, reach)) {
		const place = path.join(folder, `f${count++}`), into: HeldFolder = { of, name, place, copied: noNames.has(places[of]!.root), was: new Map() };
		const from = path.join(places[of]!.folder, ...name.split("/"));
		if (looks[of]!.below || name !== "" ? await holdTree(from, into, places[of]!, writing, until) : false) held.folders.push(into);
		else {
			open.unseen.push(from);
			if (into.was.size) held.folders.push(into);
		}
	}
	if (!bounded) {
		open.beyond.push(...beyond(places, reach));
		open.unclear.push(...new Set(reach.unclear));
	}
	// Written down before the command starts: exxperts may be gone when it ends.
	const read = free > 0 ? ahead.flatMap((all, of) => [...all].filter(([name]) => !files[of]!.get(name)?.whole).map(([name, read]) => ({ of, name, read, same: looks[of]!.same.get(name) ?? "" }))) : [];
	const lines = [
		...files.flatMap((all, of) => [...all].map(([name, { place, whole }]): HeldLine => [path.basename(place), of, name, whole ? "copy" : "name"])),
		...held.folders.map(({ of, name, place, was }): HeldLine => [path.basename(place), of, name, [...was.values()].includes(0) ? "copies" : "names"]),
		...await keepRead(folder, read),
	];
	if (lines.length > 0) await listHeld(folder, places.map(({ root }) => root), lines);
	return held;
}

/** What the command may delete and no look has seen file by file: hidden folders, what builds leave, and in a folder too large for a look what the command names, else all of it. */
function unseen(places: readonly LookedAt[], looks: readonly Look[], reach: Reach): { of: number; name: string }[] {
	return places.flatMap(({ folder }, of) => {
		const look = looks[of]!, all: string[] = [];
		const nameOf = (at: string) => path.relative(folder, at).split(path.sep).join("/");
		const passed = [...look.passed].map((name) => path.join(folder, ...name.split("/")));
		const named = reach.named.filter(({ at }) => isBelow(at, folder));
		if (reach.hidden) for (const at of passed) {
			const inside = named.filter((place) => place.at !== at && isBelow(place.at, at));
			if (reach.further || reaches(named, at)) all.push(nameOf(at));
			else all.push(...inside.map((place) => nameOf(place.at)));
		}
		if (!look.whole) {
			if (reach.further && !(named.length > 0 && named.every(({ at }) => at !== folder))) all.push("");
			else all.push(...named.filter(({ at }) => !look.files.has(nameOf(at)) && !look.others.has(nameOf(at))).map(({ at }) => nameOf(at)));
		}
		const once = [...new Set(all)].filter((name) => !name.split("/").some(comesAgain));
		return once.filter((name) => !once.some((other) => other !== name && (other === "" || name.startsWith(`${other}/`)))).map((name) => ({ of, name }));
	});
}

/** A place without the links on its way: a home or a temporary folder may have two names. `through`: also the one it may be itself. The system's own answer also knows Windows' short names (FERNAN~1), which Node's own walk leaves. */
export function trulyAt(at: string, through = false): string {
	try {
		return through ? realpathSync.native(at) : path.join(realpathSync.native(path.dirname(at)), path.basename(at));
	} catch {
		return at;
	}
}

/** The words' places in the room's folders, each spelled as the folder was looked at, whichever way the command goes there. One that holds such a folder stands for that folder and for itself. */
function asLookedAt(reach: Reach, places: readonly LookedAt[]): Reach {
	const spelled = (place: Place): Place[] => {
		if (places.some(({ folder }) => isBelow(place.at, folder) || isBelow(folder, place.at))) return [place];
		const at = trulyAt(place.at, place.like !== undefined), there = places.find(({ root }) => isBelow(at, root) || isBelow(root, at));
		if (!there) return [place];
		return isBelow(at, there.root) ? [{ ...place, at: path.join(there.folder, path.relative(there.root, at)) }] : [{ ...place, at: there.folder }, { ...place, at }];
	};
	return { ...reach, named: reach.named.flatMap(spelled), over: reach.over.flatMap(spelled), onto: reach.onto.flatMap(spelled), aims: reach.aims.flatMap(spelled) };
}

/** Files and folders the words name outside the room's folders, but for what is meant to be thrown away. */
function beyond(places: readonly LookedAt[], reach: Reach): string[] {
	const twice = (all: readonly string[]): string[] => [...new Set(all.flatMap((place) => [place, trulyAt(place, true)]))];
	const homes = twice([os.homedir()]), passing = twice([path.resolve(process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"), "/tmp", "/var/tmp", "/private/var/folders", "/dev", "/proc", "/bin", "/usr/bin", "/sbin", "/usr/sbin", ...(process.env.SystemRoot ? [process.env.SystemRoot] : [])]);
	// On Windows the temporary folder lies in the home.
	const ownTemporary = passing.filter((place) => homes.some((home) => isBelow(place, home)));
	/** `above`: a folder the room's lies in, which a command names mostly to look into it. */
	const outside = (at: string, above = false): boolean => {
		if (places.some(({ folder, root }) => isBelow(at, folder) || isBelow(at, root) || (!above && isBelow(folder, at)))) return false;
		const either = twice([path.dirname(at)]).map((folder) => path.join(folder, path.basename(at))), below = (above: readonly string[]) => either.some((one) => above.some((place) => isBelow(one, place)));
		return !below(ownTemporary) && (below(homes) || !below(passing));
	};
	const names = [...(reach.takes && !reach.moves ? reach.named : []), ...reach.over, ...reach.onto].filter(({ at, like, deep }) => !deep && (like !== undefined || lstatSync(at, { throwIfNoEntry: false })));
	const aimed = reach.aims.filter(({ at, like }) => like !== undefined ? namesLike(at, like) : lstatSync(at, { throwIfNoEntry: false })).filter(({ at }) => outside(at, true));
	return [...new Set([...names.map(({ at }) => at).filter((at) => outside(at)), ...aimed.map(({ at, like }) => (like === undefined || !places.some(({ folder }) => isBelow(folder, at)) ? at : path.join(at, like)))])];
}

/** Holds a file or a whole folder; false where not all of it could be. */
async function holdTree(from: string, held: HeldFolder, at: LookedAt, budget: Budget, until: number): Promise<boolean> {
	const start = await fs.lstat(from).catch(() => null);
	if (!start) return true;
	if (held.name !== "" && !await isInside(at, held.name)) return true;
	let whole = true;
	const one = async (file: string, place: string, rest: string): Promise<void> => {
		if (Date.now() > until || held.was.size >= MOST_IN_TREES) { whole = false; return; }
		const stat = await fs.lstat(file).catch(() => null);
		if (!stat?.isFile() || onlyOnline(stat)) return;
		if (await second(file, place, at.root)) held.was.set(rest, stat.nlink + 1);
		else if (await copy(file, place, stat.size, budget)) {
			await fs.utimes(place, stat.atime, stat.mtime).catch(() => {});
			held.was.set(rest, 0);
		} else whole = false;
	};
	await fs.mkdir(held.place, { recursive: true, mode: 0o700 });
	if (start.isFile()) await one(from, path.join(held.place, path.basename(from)), path.basename(from));
	if (!start.isDirectory()) return whole;
	const folders = [""];
	for (const folder of folders) {
		if (!whole) break;
		const level: Dirent[] = await fs.readdir(path.join(from, folder), { withFileTypes: true }).catch(() => []);
		const kept = level.filter(({ name }) => !comesAgain(name)), files = kept.filter((entry) => entry.isFile()).values();
		if (folder !== "") await fs.mkdir(path.join(held.place, folder), { mode: 0o700 }).catch(() => {});
		folders.push(...kept.filter((entry) => entry.isDirectory()).map(({ name }) => path.join(folder, name)));
		await Promise.all(Array.from({ length: AT_ONCE }, async () => {
			for (const { name } of files) await one(path.join(from, folder, name), path.join(held.place, folder, name), path.join(folder, name));
		}));
	}
	return whole;
}

export interface Lost { files: number; bytes: number; gone: boolean }
/** After the command: leaves in a held folder only what went, and says how much that is. A file that still has as many names as before only moved. */
export async function lostOf(held: HeldFolder, at: LookedAt): Promise<Lost> {
	const from = path.join(at.folder, ...held.name.split("/")), lost: Lost = { files: 0, bytes: 0, gone: !await fs.lstat(from).catch(() => null) };
	const next = [...held.was].values(), single = held.was.size === 1 && held.was.has(path.basename(from));
	await Promise.all(Array.from({ length: AT_ONCE }, async () => {
		for (const [rest, names] of next) {
			const place = path.join(held.place, rest), kept = await fs.lstat(place).catch(() => null);
			if (!kept) continue;
			const there = await fs.lstat(single ? from : path.join(from, rest)).catch(() => null);
			if (there && (names === 0 || there.ino === kept.ino) || names > 0 && kept.nlink >= names) await fs.rm(place, { force: true }).catch(() => {});
			else {
				lost.files += 1;
				lost.bytes += kept.size;
			}
		}
	}));
	if (lost.files > 0) await dropEmpty(held.place);
	return lost;
}

async function dropEmpty(folder: string): Promise<void> {
	for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) await dropEmpty(path.join(folder, entry.name));
	await fs.rmdir(folder).catch(() => { /* something is in it */ });
}

async function clone(from: string, place: string, root: string): Promise<boolean> {
	try {
		await fs.copyFile(from, place, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE_FORCE);
		return true;
	} catch (error) {
		// One file that can't be read says nothing of its disk.
		if (!["ENOENT", "EACCES", "EPERM", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) noClones.add(root);
		await fs.rm(place, { force: true }).catch(() => {});
		return false;
	}
}

async function second(from: string, place: string, root: string): Promise<boolean> {
	if (noNames.has(root)) return false;
	return fs.link(from, place).then(() => true, (error: NodeJS.ErrnoException) => {
		if (["EXDEV", "ENOTSUP", "ENOSYS", "EOPNOTSUPP"].includes(error.code ?? "")) noNames.add(root);
		return false;
	});
}

/** Whether what is held is only another name of a file that is still somewhere, as where the command moved it out of the folder or over another: a change of that one would change it too. */
export const livesOn = ({ place, whole }: HeldFile): boolean => !whole && (lstatSync(place, { throwIfNoEntry: false })?.nlink ?? 0) > 1;

const freeIn = (folder: string): Promise<number> => fs.statfs(folder).then((disk) => disk.bavail * disk.bsize - SPACE_MARGIN_BYTES, () => 0);
/** What all copies of one command may take together. */
export const mostCopied = async (folder: string): Promise<Budget> => ({ bytes: Math.min(await freeIn(folder), COPIED_MAX_BYTES), ms: LONGEST_COPY_MS });

/** The place of what is held, with bytes no other file shares. As it is where that would take too long or too much room. */
export async function ofItsOwn(one: HeldFile, budget: Budget): Promise<string> {
	if (!livesOn(one)) return one.place;
	const own = `${one.place}o`;
	if (!await copy(one.place, own, one.size, budget)) return one.place;
	await fs.utimes(own, one.saved / 1000, one.saved / 1000);
	return own;
}

/** Copies what fits into the room and the time there is. */
async function copy(from: string, place: string, size: number, budget: Budget): Promise<boolean> {
	if (size > budget.bytes || budget.ms <= 0) return false;
	budget.bytes -= size;
	const begun = Date.now(), stop = begun + budget.ms;
	let read: fs.FileHandle | undefined, write: fs.FileHandle | undefined;
	try {
		read = await fs.open(from, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		const stat = await read.stat();
		if (!stat.isFile()) return false;
		write = await fs.open(place, "wx", stat.mode & 0o777);
		const part = Buffer.allocUnsafe(1024 * 1024);
		for (;;) {
			if (Date.now() > stop) throw new Error("took too long");
			const { bytesRead } = await read.read(part, 0, part.length);
			if (bytesRead === 0) return true;
			await write.write(part, 0, bytesRead);
		}
	} catch {
		await write?.close().catch(() => {});
		write = undefined;
		await fs.rm(place, { force: true }).catch(() => {});
		return false;
	} finally {
		// Several run at once: each takes its share of the time.
		budget.ms -= (Date.now() - begun) / AT_ONCE;
		await read?.close().catch(() => {});
		await write?.close().catch(() => {});
	}
}
