import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { renameOver, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath, stateHome } from "../../../pi-package/product-state-paths.js";
import { isJunk } from "./command-folder-looks.js";
import { folderWaitsFollow } from "./folder-waits/folder-waits.js";
import { bothPathsOf, forgetOwnFolder, noteMoved, type OwnFolder, ownFolderOrThrow, readOwnFolder, writeOwnFolder } from "./own-folder-names.js";
import { grantAutomaticRunWithoutAsking } from "./persistent-room-bash-settings.js";
import {
	createPersistentRoomDefaultCapabilityPolicy,
	DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT,
	persistentAgentRootPath,
	type PersistentRoomCapabilityPolicy,
	type PersistentRoomWorkspacePolicyStorageOptions,
	persistentRoomNextFolderKept,
	persistentRoomWorkspaceDefaultPath,
	readPersistentRoomDefaultCapabilityPolicy,
	writePersistentRoomDefaultCapabilityPolicy,
} from "./persistent-room-workspace-policy.js";
import { readAlsoAllowed } from "./room-box/also-allowed.js";
import { realPathOf, ROOMS_FOLDER } from "./room-box/box-closed.js";
import { roomFolderRefusal } from "./room-box/folder-offer.js";
import { stepsFolder } from "./room-file-versions.js";
import { roomFilesAreTheFolder } from "./room-files-folder.js";
import { onlyLooking } from "./saved-text.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { REPO_ROOT } from "./server-install-root.js";

/**
 * A room's own folder: where it works until the person chooses one of theirs,
 * so a new room makes and keeps files, and runs commands where something holds
 * them, with nothing set up. The room's settings hold it as any folder, with
 * `own` as its source.
 *
 * It lies out of sight, `.exxperts rooms/<the room's name>` in the person's home,
 * so no folder they never asked for appears among theirs. Beside the app's own
 * data and not in it: that stays closed to rooms. It is never one already
 * there, and it goes with its room where the person deletes what is in it too
 * (ownFolderToDelete). A room that gets another name takes its folder's along
 * (renameOwnFolder) where that disturbs nothing.
 */

/** Where test versions of the app before 0.18 made them, in sight. One with anything in it is the person's folder now (leaveOpenFolder). */
const OPEN_ROOMS_FOLDER = "Exxperts rooms";
const NAME_LONGEST = 80;
// Names Windows keeps for its devices, with any ending.
const DEVICE_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;

/** Whether rooms here get folders of their own: on a person's own computer. EXXPERTS_OWN_FOLDERS=off keeps rooms without, as before. */
export function ownFoldersHere(): boolean {
	return !isSharedServer() && !roomFilesAreTheFolder() && serverHooks().ignoresStoredWorkspaceSettings?.() !== true && process.env.EXXPERTS_OWN_FOLDERS !== "off";
}

export const isOwnFolder = (policy: PersistentRoomCapabilityPolicy | null): boolean => policy?.roots[0]?.source === "own";

/** A folder's name made from a room's: nothing a disk refuses, no comma, which Windows' Explorer takes for the end of a path, and never a hidden one. */
function folderNameOf(roomName: string): string {
	const name = roomName.normalize("NFC").replace(/[\\/:*?"<>|,\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().replace(/^[. ]+/, "").slice(0, NAME_LONGEST).replace(/[. ]+$/, "").trim();
	return !name ? "Room" : DEVICE_NAME.test(name) ? `${name} room` : name;
}

/** The homes such a folder may lie in, the first that takes it: a data profile's is app data, so its rooms' go to the person's own. */
const homes = (): string[] => [...new Set([stateHome(), process.env.EXXPERTS_REAL_HOME?.trim(), os.homedir()].filter((home): home is string => !!home))];

function nameOf(roomDir: string): string {
	try {
		return String((JSON.parse(fs.readFileSync(path.join(roomDir, "agent.json"), "utf8")) as { displayName?: unknown }).displayName ?? "");
	} catch {
		return "";
	}
}

/** A new name cut short after the folder had it: the files are there. */
const placeOf = ({ path: folder, becomes }: OwnFolder): string => (becomes && !fs.existsSync(folder) && fs.existsSync(becomes) ? becomes : folder);

function readOwn(roomDir: string): string | null {
	const own = readOwnFolder(roomDir);
	return own && placeOf(own);
}

/** The room's settings with its own folder at another place, and all else as it stood. */
function savedAt(roomId: string, current: PersistentRoomCapabilityPolicy, folder: string, store: PersistentRoomWorkspacePolicyStorageOptions): void {
	const { roots } = createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: REPO_ROOT, root: folder, workspaceAccessMode: "localFiles", source: "own", ...store });
	writePersistentRoomDefaultCapabilityPolicy({ ...current, roots }, store);
}

/**
 * The names the folder had. A test version of the app didn't note them: there the records of the room's steps tell, which
 * name a file by its full path and, in the room's own folder alone, by the way from there too. None that is there still,
 * or that another room had.
 */
function namesBefore(roomId: string, { path: folder, was }: OwnFolder): NonNullable<OwnFolder["was"]> {
	if (was) return was;
	const steps = stepsFolder(roomId), found = new Set<string>(), parents = bothPathsOf(path.dirname(folder));
	for (const step of steps && fs.existsSync(steps) ? fs.readdirSync(steps) : []) {
		try {
			for (const { path: file, shown } of (JSON.parse(fs.readFileSync(path.join(steps!, step), "utf8")) as { files: { path: string; shown: string }[] }).files) {
				const top = path.isAbsolute(shown) || !file.endsWith(path.sep + path.normalize(shown)) ? "" : file.slice(0, -shown.length - 1);
				if (parents.includes(path.dirname(top))) found.add(path.join(path.dirname(folder), path.basename(top)));
			}
		} catch { /* one that can't be read tells nothing */ }
	}
	const others = new Set(found.size === 0 ? [] : fs.readdirSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT).filter((id) => id !== roomId).flatMap((id) => {
		const own = readOwnFolder(path.join(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, id));
		return own ? [own.path, ...(own.was ?? []).map((each) => each.path)] : [];
	}));
	return [...found].filter((each) => each !== folder && !others.has(each) && !fs.existsSync(each)).map((each) => ({ path: each, until: Date.now() }));
}

/** What waits for files under the name the folder left goes on where it is now. Where that can't be read or saved, that name stays noted, and no room gets it (namesHeld), until a later look or start could. */
function waitsGoOn(roomDir: string, own: OwnFolder): void {
	if (!own.left) return;
	try {
		folderWaitsFollow(bothPathsOf(own.left), fs.realpathSync(own.path));
		writeOwnFolder(roomDir, { ...own, left: undefined });
	} catch (error) {
		console.warn(`what waits for files in a room's own folder still looks under its old name: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
	}
}

/** The folder has its new name, and the room's settings say so: the name it had leads there, and what waits for files in it goes on there. */
function nameTaken(roomId: string, roomDir: string, own: OwnFolder, folder: string): void {
	const now = { path: folder, left: own.path, was: [{ path: own.path, until: Date.now() }, ...namesBefore(roomId, own)] };
	writeOwnFolder(roomDir, now);
	waitsGoOn(roomDir, now);
}

/** Ends a new name that was cut short, wherever that was. */
function endNewName(roomId: string, store: PersistentRoomWorkspacePolicyStorageOptions): void {
	const roomDir = persistentAgentRootPath(roomId, store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT), own = readOwnFolder(roomDir);
	if (own && !own.becomes && !own.was) writeOwnFolder(roomDir, { path: own.path, was: namesBefore(roomId, own) });
	if (own) waitsGoOn(roomDir, own);
	if (!own?.becomes) return;
	const folder = placeOf(own);
	if (folder === own.path) {
		// It never had it. Where neither is there its disk may be away.
		if (fs.existsSync(folder)) writeOwnFolder(roomDir, { path: folder, was: own.was });
		return;
	}
	const current = readPersistentRoomDefaultCapabilityPolicy(roomId, store);
	if (current && isOwnFolder(current) && current.roots[0]!.path === own.path) savedAt(roomId, current, folder, store);
	nameTaken(roomId, roomDir, own, folder);
}

/**
 * A room whose own folder a test version made in sight: with anything in it, that folder stays where it is and is the
 * room's as one the person chose, so nothing in it is ever moved, renamed or deleted by the app. An empty one goes, and
 * the room gets one out of sight.
 */
function leaveOpenFolder(roomId: string, store: PersistentRoomWorkspacePolicyStorageOptions): void {
	const roomDir = persistentAgentRootPath(roomId, store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT);
	const own = readOwnFolder(roomDir), current = readPersistentRoomDefaultCapabilityPolicy(roomId, store);
	if (!own || own.becomes || own.left || path.basename(path.dirname(own.path)) !== OPEN_ROOMS_FOLDER) return;
	const works = !!current && isOwnFolder(current), folder = own.path;
	if (fs.existsSync(folder) && (fs.readdirSync(folder).length > 0 || usedByAnother(roomId, folder, store))) {
		if (works) {
			const { roots } = createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: REPO_ROOT, root: folder, workspaceAccessMode: "localFiles", source: "manual", ...store });
			writePersistentRoomDefaultCapabilityPolicy({ ...current, roots }, store);
		}
		// What is noted under a name it had before still leads there.
		noteMoved(roomDir, (own.was ?? []).map((each) => ({ from: each.path, to: folder })));
		forgetOwnFolder(roomDir);
		return;
	}
	const target = makeFolder(path.join(path.dirname(path.dirname(folder)), ROOMS_FOLDER), folderNameOf(nameOf(roomDir)), namesHeld(roomId, store));
	writeOwnFolder(roomDir, { path: target, was: [] });
	if (works) savedAt(roomId, current, target, store);
	giveUp(folder);
}

/** At the start, before another room can take the name one of these had. */
export function endNewNames(): void {
	if (!ownFoldersHere() || !fs.existsSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT)) return;
	for (const entry of fs.readdirSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, { withFileTypes: true })) if (entry.isDirectory() && /^[a-zA-Z0-9_-]+$/.test(entry.name)) {
		try {
			endNewName(entry.name, {});
			leaveOpenFolder(entry.name, {});
		} catch (error) {
			console.warn(`a room's own folder waits for its new name: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
		}
	}
}

/** Whether another room works in this folder, or may use it: its settings would then lead nowhere. */
function usedByAnother(roomId: string, folder: string, store: PersistentRoomWorkspacePolicyStorageOptions): boolean {
	const within = (other: string) => other === folder || other.startsWith(folder + path.sep);
	return fs.readdirSync(store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, { withFileTypes: true }).some((entry) => entry.isDirectory() && entry.name !== roomId && /^[a-zA-Z0-9_-]+$/.test(entry.name)
		&& ((readPersistentRoomDefaultCapabilityPolicy(entry.name, store)?.roots ?? []).some((root) => within(root.path) || within(root.realpath)) || readAlsoAllowed(entry.name).folders.some((each) => within(each.path))));
}

/**
 * Gives the room's own folder the room's new name. Only the folder the app made, still under the name it got from the
 * old one, and only where the new name is free and no other room uses it; whether the room is at work is the caller's to
 * know. Anything else, as a file in it that Windows holds open, leaves it under its old name, which the room goes on
 * using. Returns the folder's new place, or null.
 */
export function renameOwnFolder(roomId: string, oldName: string, newName: string, store: PersistentRoomWorkspacePolicyStorageOptions = {}): string | null {
	if (!ownFoldersHere()) return null;
	const roomDir = persistentAgentRootPath(roomId, store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT);
	const last = readOwnFolder(roomDir);
	if (last) waitsGoOn(roomDir, last);
	const own = readOwnFolder(roomDir), folder = own && placeOf(own), current = readPersistentRoomDefaultCapabilityPolicy(roomId, store);
	if (!own || own.left || !folder || !current || !isOwnFolder(current) || current.roots[0]!.path !== folder || path.basename(path.dirname(folder)) !== ROOMS_FOLDER) return null;
	const [was, next] = [folderNameOf(oldName), folderNameOf(newName)];
	const name = path.basename(folder);
	if (next === was || !(name === was || (name.startsWith(`${was} `) && /^\d+$/.test(name.slice(was.length + 1))))) return null;
	const target = path.join(path.dirname(folder), next);
	let moved = false;
	try {
		const here = fs.lstatSync(folder), there = fs.lstatSync(target, { throwIfNoEntry: false });
		// The same folder answers to both names where only the case differs.
		if (!here.isDirectory() || (there && there.ino !== here.ino) || namesHeld(roomId, store).has(target.toLowerCase()) || usedByAnother(roomId, folder, store)) return null;
		writeOwnFolder(roomDir, { path: folder, becomes: target, was: own.was });
		fs.renameSync(folder, target);
		moved = true;
		savedAt(roomId, current, target, store);
		nameTaken(roomId, roomDir, { path: folder, was: own.was }, target);
		return target;
	} catch (error) {
		console.warn(`a room's own folder kept its name: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
		try {
			if (moved) fs.renameSync(target, folder);
			writePersistentRoomDefaultCapabilityPolicy(current, store);
			writeOwnFolder(roomDir, { path: folder, was: own.was });
		} catch { /* the record says both places, and the next look finds the files */ }
		return null;
	}
}

/** The names, in lower case, that no room may get: another room's, also while its folder is away because it works elsewhere; where another room's new name was cut short, or what waits for files in its folder may still look. */
function namesHeld(roomId: string, store: PersistentRoomWorkspacePolicyStorageOptions): Set<string> {
	const root = store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT;
	return new Set((fs.existsSync(root) ? fs.readdirSync(root) : []).filter((id) => id !== roomId).flatMap((id) => {
		const own = readOwnFolder(path.join(root, id));
		return own ? [own.path, own.becomes, own.left].filter((each) => each !== undefined) : [];
	}).map((each) => each.toLowerCase()));
}

/** The folder that holds the rooms', out of sight on Windows too, where a dot alone hides nothing. */
function makeRoomsFolder(parent: string): void {
	if (fs.mkdirSync(parent, { recursive: true, mode: 0o700 }) === undefined || process.platform !== "win32") return;
	spawnSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "attrib.exe"), ["+h", parent], { windowsHide: true, timeout: 5_000 });
}

/** Makes a new folder under the room's name: one already there is someone's, so the next number is tried. */
function makeFolder(parent: string, name: string, held: ReadonlySet<string>): string {
	makeRoomsFolder(parent);
	for (let count = 1; ; count += 1) {
		const folder = path.join(parent, count === 1 ? name : `${name} ${count}`);
		if (held.has(folder.toLowerCase())) continue;
		try {
			fs.mkdirSync(folder, { mode: 0o700 });
			return folder;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST" || count > 999) throw error;
		}
	}
}

/** Removes a folder just made and not taken, and the one around it if that was made for it. Never one with anything in it. */
function giveUp(folder: string): void {
	for (const each of [folder, path.dirname(folder)]) {
		try {
			fs.rmdirSync(each);
		} catch {
			return;
		}
	}
}

/**
 * Gives a room with no folder its own, or the one it had. Commands start on,
 * held by the room's protection and only while that can run; a room whose
 * folder was taken away keeps them, and whether it may change files, as they
 * stood. A room with settings that can't be read keeps those. Returns the
 * folder made, if one was.
 *
 * `fromBefore`: the room was made by an app whose rooms had no folder of their
 * own, and so ran no commands, whatever its files say of its next folder. An
 * update never gives it more than the person did: its commands stay off, and
 * the room asks for them once a job needs one.
 */
export function giveOwnFolder(roomId: string, store: PersistentRoomWorkspacePolicyStorageOptions = {}, fromBefore = false): string | null {
	if (!ownFoldersHere()) return null;
	const roomDir = persistentAgentRootPath(roomId, store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT);
	endNewName(roomId, store);
	const current = readPersistentRoomDefaultCapabilityPolicy(roomId, store);
	if (current) {
		// One the person removed is made again, empty: the room is told apart from one whose chosen folder is gone.
		const own = isOwnFolder(current) ? readOwn(roomDir) : null;
		if (own && own !== current.roots[0].path && fs.existsSync(own) && !fs.existsSync(current.roots[0].path)) savedAt(roomId, current, own, store);
		else if (isOwnFolder(current)) fs.mkdirSync(current.roots[0].path, { recursive: true, mode: 0o700 });
		return null;
	}
	if (fs.existsSync(persistentRoomWorkspaceDefaultPath(roomId, store))) return null;
	const keeps = persistentRoomNextFolderKept(roomId, store);
	const save = (root: string) => {
		const policy = createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: REPO_ROOT, root, workspaceAccessMode: "localFiles", source: "own", ...store });
		if (roomFolderRefusal(policy.roots[0].realpath, realPathOf(root))) throw new Error("no room may use this folder");
		if (fromBefore) {
			// One the person switched off stays so: a room never asks for those.
			writePersistentRoomDefaultCapabilityPolicy({ ...policy, commands: policy.commands === "switched-off" ? "switched-off" : "off", bashEnabled: false }, store);
			return;
		}
		writePersistentRoomDefaultCapabilityPolicy(keeps ? policy : { ...policy, commands: "automatic", bashEnabled: true }, store);
		if (!keeps) grantAutomaticRunWithoutAsking(roomId, store);
	};
	const { folder, made } = makeOwnFolder(roomId, store, save);
	return made ? folder : null;
}

/** The room's own folder, the one it had or a new one, made on the disk. `save` may refuse a new one: the next place is tried then. */
function makeOwnFolder(roomId: string, store: PersistentRoomWorkspacePolicyStorageOptions, save: (folder: string) => void): { folder: string; made: boolean } {
	const roomDir = persistentAgentRootPath(roomId, store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT), had = readOwn(roomDir);
	if (had) {
		fs.mkdirSync(had, { recursive: true, mode: 0o700 });
		save(had);
		return { folder: had, made: false };
	}
	let refused: unknown;
	for (const home of homes()) {
		const folder = makeFolder(path.join(home, ROOMS_FOLDER), folderNameOf(nameOf(roomDir)), namesHeld(roomId, store));
		try {
			writeOwnFolder(roomDir, { path: folder, was: [] });
			save(folder);
			return { folder, made: true };
		} catch (error) {
			refused = error;
			forgetOwnFolder(roomDir);
			giveUp(folder);
		}
	}
	throw refused;
}

/** Where the room will work once its answer is over, when the person chose its own folder meanwhile. Null where rooms have none. */
export const ownFolderToGoTo = (roomId: string): string | null => (ownFoldersHere() ? makeOwnFolder(roomId, {}, () => {}).folder : null);

/** The same where the room goes on without one if it can't be made, as on a full disk: it then says it has no folder. */
export function ownFolderIfNone(roomId: string, store: PersistentRoomWorkspacePolicyStorageOptions = {}, fromBefore = false): string | null {
	try {
		return giveOwnFolder(roomId, store, fromBefore);
	} catch (error) {
		console.warn(`a room's own folder was not made: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
		return null;
	}
}

/** For a room that is opened or looked at: every room made here has a folder from its start, so one without is from before. */
export const ownFolderForOlderRoom = (roomId: string): string | null => ownFolderIfNone(roomId, {}, true);

/**
 * A folder of files that came with a room from another computer, where they are put together before the room is there:
 * beside the rooms' folders, so that taking it needs no second copy, and hidden, so that nobody mistakes it for one.
 */
const COMING_IN = ".coming-in-";
/** Those being filled now. */
const beingFilled = new Set<string>();
export function folderComingIn(token: string): string {
	let refused: unknown;
	for (const home of homes()) {
		const folder = path.join(home, ROOMS_FOLDER, `${COMING_IN}${token}`);
		try {
			makeRoomsFolder(path.dirname(folder));
			fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
			beingFilled.add(token);
			return folder;
		} catch (error) {
			refused = error;
		}
	}
	throw refused;
}

/** The room is there, or will not be: its folder goes, with what is still in it, and no other. */
export async function dropFolderComingIn(token: string): Promise<void> {
	beingFilled.delete(token);
	await dropFoldersComingIn();
}

/** Removes what is left of such folders, but those being filled. */
export async function dropFoldersComingIn(): Promise<void> {
	for (const home of homes()) {
		const parent = path.join(home, ROOMS_FOLDER);
		for (const name of await fs.promises.readdir(parent).catch((): string[] => [])) {
			if (!name.startsWith(COMING_IN) || beingFilled.has(name.slice(COMING_IN.length))) continue;
			await fs.promises.rm(path.join(parent, name), { recursive: true, force: true }).catch(() => {});
			await fs.promises.rmdir(parent).catch(() => {});
		}
	}
}

/** Makes such a folder a room's own, under the room's name, while the room is being built. */
export function takeAsOwnFolder(roomId: string, folder: string, store: PersistentRoomWorkspacePolicyStorageOptions): void {
	const roomDir = persistentAgentRootPath(roomId, store.persistentAgentsRoot ?? DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT);
	const target = makeFolder(path.dirname(path.dirname(folder)), folderNameOf(nameOf(roomDir)), namesHeld(roomId, store));
	// Windows renames onto no folder, not even an empty one.
	fs.rmdirSync(target);
	renameOver(folder, target);
	writeOwnFolder(roomDir, { path: target, was: [] });
	giveOwnFolder(roomId, store);
}

/** A deleted room's own folder goes only while it is empty: what is in it is the person's. Its place is read before the room goes. */
export function ownFolderOf(roomId: string): string | null {
	return readOwn(persistentAgentRootPath(roomId));
}

export function removeEmptyOwnFolder(folder: string | null): void {
	// A record that names another place is never followed, not even to an empty folder.
	if (folder && path.basename(path.dirname(folder)) === ROOMS_FOLDER) giveUp(folder);
}

/** As a path is compared here: upper and lower case are one, since they are on most Macs and on Windows, and taking two folders for one only keeps files. */
const compared = (folder: string): string => {
	try { return fs.realpathSync.native(folder).toLowerCase(); } catch { return path.resolve(folder).toLowerCase(); }
};
const holds = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);

/** Whether a person chose this folder for a room, this one included, or one in it or around it: what is in it is then never deleted with a room. */
function chosenByPerson(roomId: string, folder: string): boolean {
	const own = compared(folder);
	const meets = (other: string) => { const its = compared(other); return holds(its, own) || holds(own, its); };
	return fs.readdirSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, { withFileTypes: true }).some((entry) => {
		if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(entry.name)) return false;
		const policy = readPersistentRoomDefaultCapabilityPolicy(entry.name);
		const theirs = entry.name === roomId && isOwnFolder(policy) ? policy!.roots.slice(1) : policy?.roots ?? [];
		// The room's own list names its own folder while it works in another (room-folder-chosen.ts): the app put it there.
		return theirs.some((root) => meets(root.path) || meets(root.realpath)) || readAlsoAllowed(entry.name).folders.some((each) => meets(each.path) && !(entry.name === roomId && compared(each.path) === own));
	});
}

/**
 * The room's own folder where it may be deleted with the room, files and all, once the person says so: the one the app
 * made, still where it made it, and no folder a person chose. Null in every other case. Throws where it can't be told just now.
 */
export function ownFolderToDeleteOrThrow(roomId: string): string | null {
	if (!ownFoldersHere()) return null;
	const own = ownFolderOrThrow(persistentAgentRootPath(roomId)), folder = own && placeOf(own);
	if (!folder) return null;
	const parent = path.dirname(folder);
	if (path.basename(parent) !== ROOMS_FOLDER || !homes().some((home) => path.join(home, ROOMS_FOLDER) === parent)) return null;
	// A link put in its place leads to files that are not the room's.
	if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() || fs.realpathSync(folder) !== path.join(fs.realpathSync(parent), path.basename(folder))) return null;
	return chosenByPerson(roomId, folder) ? null : folder;
}

/** The same for who deletes: what can't be told stays. */
export const ownFolderToDelete = (roomId: string): string | null => onlyLooking(() => ownFolderToDeleteOrThrow(roomId), null);

const FILES_COUNTED = 5000;
/** How many files are in a folder, for the question that deletes them; `more` where counting stopped. Links count as one and are not followed. */
export async function filesInFolder(folder: string): Promise<{ files: number; more: boolean }> {
	let files = 0;
	const left = [folder];
	while (left.length > 0) {
		const at = left.pop()!;
		for (const entry of await fs.promises.readdir(at, { withFileTypes: true })) {
			if (entry.isDirectory()) left.push(path.join(at, entry.name));
			else if (!isJunk(entry.name) && ++files >= FILES_COUNTED) return { files, more: true };
		}
	}
	return { files, more: false };
}

const DELETED = /^\.deleted-[0-9a-f-]{36}$/;
/**
 * Takes a deleted room's folder out of sight in one step, so that no half of it is ever left under its name;
 * dropDeletedFolders empties it. False where the disk refuses, as for a file open on Windows: the folder is then as it was.
 */
export function putOwnFolderAway(folder: string, roomsFolder = path.dirname(folder)): boolean {
	try {
		fs.renameSync(folder, path.join(roomsFolder, `.deleted-${randomUUID()}`));
		return true;
	} catch (error) {
		console.warn(`a deleted room's own folder stays: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
		return false;
	}
}

/**
 * A deleted chat's own folder that the disk refused, tried again at each start. It is known by its number on the disk and
 * the moment it was made as well as by its place: once the person deleted it, another room may get a folder of that name.
 */
interface LeftFolder { path: string; ino: string; born: string; at: number }
const leftFoldersFile = (): string => productAppStatePath("folders-to-delete.json");
function leftFolders(): LeftFolder[] {
	try {
		const all: unknown = JSON.parse(fs.readFileSync(leftFoldersFile(), "utf8"));
		return Array.isArray(all) ? all.filter((each): each is LeftFolder => typeof each?.path === "string" && typeof each.ino === "string" && typeof each.born === "string" && typeof each.at === "number") : [];
	} catch {
		return [];
	}
}
function keepLeftFolders(all: readonly LeftFolder[]): void {
	if (all.length > 0) writeFileAtomic(leftFoldersFile(), JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
	else fs.rmSync(leftFoldersFile(), { force: true });
}
const asOnDisk = (folder: string): Pick<LeftFolder, "path" | "ino" | "born"> => {
	const { ino, birthtimeNs } = fs.lstatSync(folder, { bigint: true });
	return { path: folder, ino: String(ino), born: String(birthtimeNs) };
};

/** Has the next start delete this folder, where what is in it is still as it is now. */
export function deleteFolderAtNextStart(folder: string): void {
	try {
		keepLeftFolders([...leftFolders().filter((each) => each.path !== folder), { ...asOnDisk(folder), at: Date.now() }]);
	} catch (error) {
		console.warn(`a deleted chat's own folder stays: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
	}
}

/** Whether somebody saved a file in it after this moment, as from the program that had it open: it is their work then. */
async function savedInSince(folder: string, at: number): Promise<boolean> {
	for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) {
		const place = path.join(folder, entry.name);
		if (entry.isDirectory() ? await savedInSince(place, at) : (await fs.promises.lstat(place)).mtimeMs > at) return true;
	}
	return false;
}

/** At the start: puts away what an earlier end of a chat had to leave. A folder that isn't the one it left, that a room uses or that somebody saved something in is the person's, and is left for good. */
export async function putLeftFoldersAway(): Promise<void> {
	const all = leftFolders(), still: LeftFolder[] = [];
	if (all.length === 0 || !ownFoldersHere()) return;
	for (const each of all) {
		try {
			const now = asOnDisk(each.path);
			if (now.ino !== each.ino || now.born !== each.born || !homes().some((home) => path.join(home, ROOMS_FOLDER) === path.dirname(each.path))) continue;
			if (await savedInSince(each.path, each.at) || chosenByPerson("", each.path)) continue;
			if (!putOwnFolderAway(each.path)) still.push(each);
		} catch (error) {
			// Gone, moved or renamed by its person. What can't be looked at now is looked at by the next start.
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") still.push(each);
		}
	}
	// One left while this looked is for the next start.
	keepLeftFolders([...leftFolders().filter(({ path: folder, at }) => !all.some((each) => each.path === folder && each.at === at)), ...still]);
}

/** Deletes the folders deleted rooms left (putOwnFolderAway): after a delete, and at the start for one a stop cut short. Returns how many are left. */
export async function dropDeletedFolders(): Promise<number> {
	let left = 0;
	if (!ownFoldersHere()) return left;
	for (const home of homes()) {
		const parent = path.join(home, ROOMS_FOLDER);
		let dropped = false;
		for (const name of await fs.promises.readdir(parent).catch((): string[] => [])) {
			if (!DELETED.test(name)) continue;
			try {
				await fs.promises.rm(path.join(parent, name), { recursive: true, force: true, maxRetries: 3 });
				dropped = true;
			} catch {
				left += 1;
			}
		}
		if (dropped) await fs.promises.rmdir(parent).catch(() => {});
	}
	return left;
}
