import fs from "node:fs";
import path from "node:path";

import { bothPathsOf, readOwnFolder } from "./own-folder-names.js";
import { hasPersistentAgentTurnInFlight } from "./persistent-agents.js";
import { persistentAgentRootPath, type PersistentRoomCapabilityPolicy, readPersistentRoomDefaultCapabilityPolicy, writePersistentRoomDefaultCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { type AlsoAllowedFolder, readAlsoAllowed, saveAlsoAllowedFolders, writeRoomJson } from "./room-box/also-allowed.js";
import { isInside, ROOMS_FOLDER } from "./room-box/box-closed.js";
import { isOwnFolder } from "./room-own-folder.js";
import { unfinishedRoomJobs } from "./room-jobs/jobs-store.js";
import { readRoomRuns } from "./room-ran.js";
import { activeRoomLock } from "./server-install-root.js";
import { onlyLooking, savedJsonOrThrow } from "./saved-text.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * A room works in one folder: one its person chose, or its own, which the app keeps for it. Files stay where they were
 * made. The folders it worked in before stay on its list to be read, until the person takes them off, and one they gave
 * it to change files in keeps that. The folder it works in may stand on the list too: what reads the list skips it, so
 * its right is there again when the room moves on. One around the new folder, or inside it, stays only by the person's yes.
 */

/** Whether anything of the room may be at its files now: an answer, a job, a task or a command. */
export const roomAtWork = (roomId: string): boolean =>
	hasPersistentAgentTurnInFlight(roomId) || unfinishedRoomJobs(roomId) > 0 || activeRoomLock(roomId)?.surface === "scheduler" || readRoomRuns(roomId).some((run) => run.outcome === "running");

/** By its real path, as the room's list and fence name it. */
export const realOf = (folder: string): string => { try { return fs.realpathSync(folder); } catch { return folder; } };

/** The room's own folder where the room works in another: null where it has none, or works there. */
export function ownFolderLeft(roomId: string, policy = readPersistentRoomDefaultCapabilityPolicy(roomId)): string | null {
	const own = readOwnFolder(persistentAgentRootPath(roomId));
	return own && policy && !isOwnFolder(policy) && path.basename(path.dirname(own.path)) === ROOMS_FOLDER ? own.path : null;
}

const worksInNow = (roomId: string): string | undefined => {
	const policy = readPersistentRoomDefaultCapabilityPolicy(roomId);
	return isOwnFolder(policy) ? undefined : policy?.roots[0]?.realpath;
};

export const goesWith = (entry: AlsoAllowedFolder, next: string): boolean =>
	entry.left === true && entry.access === "read" && entry.path !== next && (isInside(entry.path, next) || isInside(next, entry.path));

function onList(roomId: string, before: string | undefined, next?: string): void {
	if (isSharedServer()) return;
	const listed = readAlsoAllowed(roomId).folders;
	const added = (folder: string | undefined): AlsoAllowedFolder[] => (folder === undefined || listed.some((each) => each.path === folder) ? [] : [{ path: folder, access: "read", left: true }]);
	const rows = [...added(before), ...listed, ...(next === before ? [] : added(next))].filter((each) => next === undefined || !goesWith(each, next));
	if (rows.length !== listed.length || rows.some((each, at) => each !== listed[at])) saveAlsoAllowedFolders(roomId, rows);
}

/** The room's own folder is always there to be read while the room works in another, also for a room from an app that had it taken off. */
export function ownFolderIsRead(roomId: string): void {
	const own = ownFolderLeft(roomId), place = own ? realOf(own) : null, listed = readAlsoAllowed(roomId).folders;
	// A link put in its place leads to files that are not the room's.
	if (!own || !place || isSharedServer() || !bothPathsOf(own).includes(place) || !fs.existsSync(place) || listed.some((each) => each.path === place)) return;
	saveAlsoAllowedFolders(roomId, [{ path: place, access: "read" }, ...listed]);
}

/** Where the room goes on once its answer is over. `own`: the folder the app keeps for it. */
export interface NextFolder { folder: string; own?: true }
const nextFile = (roomId: string): string => path.join(persistentAgentRootPath(roomId), "runtime", "folder-to-work-in.json");

/** Another folder was chosen while the room answers: the answer ends in the one it began in (room-works-there.ts), which is on the list from now on, so the person may take it off meanwhile. */
export function noteFolderToWorkIn(roomId: string, next: NextFolder): void {
	if (!folderToWorkIn(roomId)) onList(roomId, worksInNow(roomId));
	writeRoomJson(nextFile(roomId), next);
}
export const forgetFolderToWorkIn = (roomId: string): void => fs.rmSync(nextFile(roomId), { force: true });
export function folderToWorkIn(roomId: string): NextFolder | null {
	const noted = onlyLooking(() => savedJsonOrThrow(nextFile(roomId)) as { folder?: unknown; own?: unknown } | null, null);
	return typeof noted?.folder === "string" ? { folder: noted.folder, ...(noted.own === true ? { own: true as const } : {}) } : null;
}

export const goesOnIn = (roomId: string): string | undefined => folderToWorkIn(roomId)?.folder ?? readPersistentRoomDefaultCapabilityPolicy(roomId)?.roots[0]?.realpath;

/** Saves the folder a person chose for the room: from now on it works there, and reads on in the one before. `left`: that one is on the list already. */
export function saveChosenFolder(roomId: string, chosen: PersistentRoomCapabilityPolicy, left = false): void {
	onList(roomId, left ? undefined : worksInNow(roomId), chosen.roots[0]?.realpath);
	writePersistentRoomDefaultCapabilityPolicy(chosen);
	forgetFolderToWorkIn(roomId);
	ownFolderIsRead(roomId);
}

/** What the room worked in is on its list before its own folder takes its place. */
export function leaveForOwnFolder(roomId: string, left = false): void {
	if (!left) onList(roomId, worksInNow(roomId));
	forgetFolderToWorkIn(roomId);
}
