import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allocateShelfFilename } from "./persistent-room-shelf.js";
import type { PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { resolvePersistentRoomWorkspacePath } from "./persistent-room-workspace-tools.js";
import { RoomFilesError } from "./room-files.js";

/**
 * Where something a room's command took away belongs, also under a name the room's own tools never open: a command can
 * delete a hidden folder or a file of keys, and the person's press brings it back there. Only for paths the app noted
 * itself, below a folder the room may change now, and never through a link.
 */
export function placeBack(policy: PersistentRoomCapabilityPolicy, place: string): string {
	for (let up = path.dirname(place); ; up = path.dirname(up)) {
		const there = fs.lstatSync(up, { throwIfNoEntry: false });
		if (there && !there.isDirectory()) break;
		if (there && fs.realpathSync(up) !== up) break;
		if (there && opens(policy, up)) return place;
		if (up === path.dirname(up)) break;
	}
	throw new RoomFilesError("outside_workspace", "Its folder doesn't open any more.");
}

function opens(policy: PersistentRoomCapabilityPolicy, folder: string): boolean {
	try {
		const { root, stat } = resolvePersistentRoomWorkspacePath(policy, folder, "write");
		return !root.inData && !root.beyond && stat.isDirectory();
	} catch {
		return false;
	}
}

/** Moves a file to a name nothing has, also to another disk. */
export function moveFree(from: string, to: string): void {
	try {
		fs.linkSync(from, to);
		fs.unlinkSync(from);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") throw error;
		fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
		const { atime, mtime } = fs.lstatSync(from);
		fs.utimesSync(to, atime, mtime);
		fs.rmSync(from, { force: true });
	}
}

const SPACE_MARGIN_BYTES = 16 * 1024 * 1024;

/** A copy at a name nothing has, whole or not at all, with the time of the first. */
export async function copyTo(from: string, to: string, { atime, mtime }: fs.Stats): Promise<void> {
	try {
		await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
		await fs.promises.utimes(to, atime, mtime);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new RoomFilesError("file_exists", `There is already a file named ${path.basename(to)} here.`);
		fs.rmSync(to, { force: true });
		throw error;
	}
}

/** Takes the name off a file that has another one too: what is written into it from then on is this name's alone. */
export async function apart(real: string): Promise<void> {
	const stat = fs.lstatSync(real), own = path.join(path.dirname(real), `.${path.basename(real)}.${crypto.randomBytes(4).toString("hex")}`);
	if (!stat.isFile() || stat.nlink < 2) return;
	const disk = fs.statfsSync(path.dirname(real));
	if (disk.bavail * disk.bsize < stat.size + SPACE_MARGIN_BYTES) throw new RoomFilesError("no_space", "There isn't enough space on this disk.");
	await copyTo(real, own, stat);
	try {
		// Saved again while it was copied, it stays as it is.
		const now = fs.lstatSync(real);
		if (now.ino !== stat.ino || now.size !== stat.size || now.mtimeMs !== stat.mtimeMs) throw new RoomFilesError("file_changed", "This file was just saved again. Try once more.");
		fs.renameSync(own, real);
	} catch (error) {
		fs.rmSync(own, { force: true });
		throw error;
	}
}

/** The name itself where it is free, else that name with a number. A hidden file stays one. */
export function freeName(wanted: string, taken: (name: string) => boolean): string {
	if (!taken(wanted)) return wanted;
	const [dots] = /^\.*/.exec(wanted)!;
	return dots + allocateShelfFilename(wanted.slice(dots.length), (name) => taken(dots + name));
}

/** Files that lie together again before the server goes on with its other work. */
const AT_ONCE = 200;

/** Brings back the files a folder lost, each where it was, or beside one that has its name by now. `held` keeps only what couldn't be placed. */
export async function putFolderBack(policy: PersistentRoomCapabilityPolicy, folder: string, held: string): Promise<{ beside: number }> {
	placeBack(policy, path.join(folder, "x"));
	let beside = 0, moved = 0;
	const down = async (from: string, to: string): Promise<void> => {
		const there = fs.lstatSync(to, { throwIfNoEntry: false });
		// A file or a link has the folder's name now: what was in it comes beside that.
		const into = there && !there.isDirectory() ? path.join(path.dirname(to), freeName(path.basename(to), (name) => fs.existsSync(path.join(path.dirname(to), name)))) : to;
		if (into !== to) beside += 1;
		fs.mkdirSync(into, { recursive: true });
		for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
			if (entry.isDirectory()) { await down(path.join(from, entry.name), path.join(into, entry.name)); continue; }
			await apart(path.join(from, entry.name));
			const taken = (name: string) => fs.lstatSync(path.join(into, name), { throwIfNoEntry: false }) !== undefined;
			const name = freeName(entry.name, taken);
			if (name !== entry.name) beside += 1;
			moveFree(path.join(from, entry.name), path.join(into, name));
			if (++moved % AT_ONCE === 0) await new Promise((next) => setImmediate(next));
		}
		fs.rmdirSync(from);
	};
	await down(held, folder);
	return { beside };
}
