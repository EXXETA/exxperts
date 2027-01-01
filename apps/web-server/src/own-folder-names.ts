import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { persistentAgentRootPath, readPersistentRoomDefaultCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { readAlsoAllowed } from "./room-box/also-allowed.js";
import { homeFolders, isInside, realPathOf, ROOMS_FOLDER } from "./room-box/box-closed.js";
import { onlyLooking, savedJsonOrThrow } from "./saved-text.js";

/**
 * Which folder is a room's own, and the names it had before the room was renamed (room-own-folder.ts). A page that was
 * open meanwhile, the earlier versions and each step's record name a file by its full path: they find it at its new
 * place here. A path found so passes every check any other does.
 */

/** Kept while the room works in another folder, so going back finds its files. */
export const OWN_FOLDER_FILE = "runtime/own-folder.json";
const NAMES_KEPT = 50;
/** What was under way as the folder got its name may still be noted under the one before. */
const UNDER_WAY_MS = 10 * 60 * 1000;

interface Former { path: string; until: number }
/** `becomes`: the name it is just getting. `left`: the one it gave up, while what waits for files may still look there. `was`: the names it had, the newest first; left out by an app that didn't keep them. */
export interface OwnFolder { path: string; becomes?: string; left?: string; was?: Former[] }

const isPlace = (value: unknown): value is string => typeof value === "string" && path.isAbsolute(value);

export function ownFolderOrThrow(roomDir: string): OwnFolder | null {
	const { path: folder, becomes, left, was } = (savedJsonOrThrow(path.join(roomDir, OWN_FOLDER_FILE)) ?? {}) as Record<string, unknown>;
	if (!isPlace(folder)) return null;
	return { path: folder, ...(isPlace(becomes) ? { becomes } : {}), ...(isPlace(left) ? { left } : {}), ...(Array.isArray(was) ? { was: was.filter((each): each is Former => isPlace(each?.path) && typeof each.until === "number") } : {}) };
}

/** The folder the app keeps for this room out of sight, by its real path, whether the room works in it now or not. */
export function keptFolderOf(roomId: string): string | null {
	const own = readOwnFolder(persistentAgentRootPath(roomId));
	return own && path.basename(path.dirname(own.path)) === ROOMS_FOLDER ? realPathOf(own.path) : null;
}

/** Whether a place lies among the folders the app keeps for rooms, and not in this room's. */
export function inAnotherRoomsKeep(place: string, roomId: string): boolean {
	const kept = keptFolderOf(roomId);
	return !(kept && isInside(place, kept)) && homeFolders().some((home) => isInside(place, realPathOf(path.join(home, ROOMS_FOLDER))));
}

export const readOwnFolder = (roomDir: string): OwnFolder | null => onlyLooking(() => ownFolderOrThrow(roomDir), null);

export function writeOwnFolder(roomDir: string, { path: folder, becomes, left, was }: OwnFolder): void {
	const names = was?.filter((each, at) => each.path !== folder && was.findIndex((other) => other.path === each.path) === at).slice(0, NAMES_KEPT);
	writeFileAtomic(path.join(roomDir, OWN_FOLDER_FILE), `${JSON.stringify({ schemaVersion: 1, path: folder, ...(becomes ? { becomes } : {}), ...(left ? { left } : {}), ...(names ? { was: names } : {}) }, null, 2)}\n`, { mode: 0o600 });
}

export const forgetOwnFolder = (roomDir: string): void => fs.rmSync(path.join(roomDir, OWN_FOLDER_FILE), { force: true });

/**
 * What went from the room's own folder into one the person chose (bring-files-along.ts), by its full path before and
 * after: a chat, a step's record and an earlier version name it by the one before.
 */
export interface Moved { from: string; to: string }
const MOVED_FILE = "runtime/moved-files.json";
const MOVED_KEPT = 5000;
const movedOf = (all: unknown): Moved[] => (Array.isArray(all) ? all.filter((each): each is Moved => isPlace(each?.from) && isPlace(each?.to)) : []);
const readMoved = (roomDir: string): Moved[] => onlyLooking(() => movedOf(savedJsonOrThrow(path.join(roomDir, MOVED_FILE))), []);

/** Notes them, the newest first. Throws where what is noted already can't be read just now. */
export function noteMoved(roomDir: string, moved: readonly Moved[]): void {
	if (moved.length === 0) return;
	const file = path.join(roomDir, MOVED_FILE);
	writeFileAtomic(file, `${JSON.stringify([...moved, ...movedOf(savedJsonOrThrow(file))].slice(0, MOVED_KEPT), null, 2)}\n`, { mode: 0o600 });
}

const isIn = (file: string, folder: string): boolean => file === folder || file.startsWith(folder + path.sep);
const realOf = (place: string): string => { try { return fs.realpathSync(place); } catch { return place; } };

/** A folder by its path and its real one, also once it isn't there: the folder around it may be reached through a link. */
export const bothPathsOf = (folder: string): string[] => [...new Set([folder, path.join(realOf(path.dirname(folder)), path.basename(folder))])];

/** Whether another folder has this name by now. The room's own may answer to it still, where only upper and lower case changed or a link leads there. */
function standsElse(folder: string, own: string): boolean {
	const [there, mine] = [folder, own].map((each) => fs.statSync(each, { bigint: true, throwIfNoEntry: false }));
	return there === undefined ? fs.lstatSync(folder, { throwIfNoEntry: false }) !== undefined : there.ino !== mine?.ino || there.dev !== mine.dev;
}

/** Whether the room may open this folder by now, or one in it or around it: another room took the name, and lets it in. */
function opensTo(roomId: string, folder: string): boolean {
	const roots = (readPersistentRoomDefaultCapabilityPolicy(roomId)?.roots ?? []).flatMap((root) => [root.path, root.realpath]);
	return [...roots, ...readAlsoAllowed(roomId).folders.map((each) => each.path)].some((each) => isIn(each, folder) || isIn(folder, each));
}

/** The paths this file had before it went into the folder the person chose, or while the room's own folder had another name: what was written in it and isn't saved lies in the browser under one of them. */
export function pathsBefore(roomId: string, file: string): string[] {
	const own = readOwnFolder(persistentAgentRootPath(roomId)), place = own && bothPathsOf(own.path).find((each) => isIn(file, each));
	const moved = readMoved(persistentAgentRootPath(roomId)).filter(({ to }) => isIn(file, to)).map(({ from, to }) => from + file.slice(to.length));
	if (moved.length > 0) return moved.slice(0, 10);
	return place ? (own.was ?? []).filter((each) => !standsElse(each.path, own.path) && !opensTo(roomId, each.path)).flatMap((each) => bothPathsOf(each.path)).map((each) => each + file.slice(place.length)).slice(0, 10) : [];
}

/**
 * Where a file is now that is named under a name the room's own folder had before; any other path as it is. `at`: when
 * the name was noted. Noted since the folder gave the name up, or asked for now, it leads there only while no other folder
 * has the name: what is meant may be in that one, whether the room may open it or not.
 */
export function whereItIsNow(roomId: string): (file: string, at?: number) => string {
	const renamed = afterNewNames(roomId), moved = readMoved(persistentAgentRootPath(roomId));
	if (moved.length === 0) return renamed;
	return (named, at) => {
		const file = renamed(named, at);
		// One made again where it was is meant itself.
		const went = moved.find(({ from }) => isIn(file, from));
		return went && !fs.existsSync(file) ? went.to + file.slice(went.from.length) : file;
	};
}

function afterNewNames(roomId: string): (file: string, at?: number) => string {
	const own = readOwnFolder(persistentAgentRootPath(roomId));
	if (!own?.was?.length) return (file) => file;
	const now = realOf(own.path);
	const names = own.was.filter((each) => each.path !== own.path).flatMap(({ path: name, until }) => bothPathsOf(name).map((place) => ({ place, until })));
	const looked = new Map<string, boolean>();
	const free = (place: string): boolean => {
		if (!looked.has(place)) looked.set(place, !standsElse(place, now) && !opensTo(roomId, place));
		return looked.get(place)!;
	};
	return (file, at) => {
		const had = names.find(({ place }) => isIn(file, place));
		if (!had || (at !== undefined && at > had.until + UNDER_WAY_MS)) return file;
		return (at !== undefined && at <= had.until) || free(had.place) ? now + file.slice(had.place.length) : file;
	};
}
