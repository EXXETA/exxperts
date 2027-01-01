import fs from "node:fs";
import path from "node:path";

import { folderToWorkIn, forgetFolderToWorkIn, leaveForOwnFolder, ownFolderIsRead, saveChosenFolder } from "./room-folder-chosen.js";
import { hasPersistentAgentTurnInFlight } from "./persistent-agents.js";
import { createPersistentRoomDefaultCapabilityPolicy, DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, deletePersistentRoomDefaultCapabilityPolicy, type PersistentRoomCapabilityPolicy, readPersistentRoomDefaultCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { roomFolderRefusal } from "./room-box/folder-offer.js";
import { isOwnFolder, ownFolderIfNone } from "./room-own-folder.js";
import { REPO_ROOT } from "./server-install-root.js";

/** What the page tells the person: the folder the room works in now, or, with `stays`, that it goes on where it was, as this one can't be used any more. */
export interface WorksThere { folder: string; own?: true; stays?: true }

const workingIn = (roomId: string, before: PersistentRoomCapabilityPolicy, folder: string, own?: true): PersistentRoomCapabilityPolicy =>
	createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: REPO_ROOT, root: folder, workspaceAccessMode: before.workspaceAccessMode, source: own ? "own" : "manual" });

const canGoOnIn = (folder: string): boolean => fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true && roomFolderRefusal(folder) === null;

/** The room works in its own folder again. What it may do stands as it was. False where it did already. */
export function backToOwnFolder(roomId: string, left = false): boolean {
	const worked = readPersistentRoomDefaultCapabilityPolicy(roomId);
	leaveForOwnFolder(roomId, left);
	const { deleted } = isOwnFolder(worked) ? { deleted: false } : deletePersistentRoomDefaultCapabilityPolicy(roomId);
	ownFolderIfNone(roomId);
	return deleted;
}

/**
 * Another folder was chosen while the room answered: once the answer is over the room works there. Judged once more, as
 * anything may have happened to the folder meanwhile. Null where nothing was chosen.
 */
export function worksThereNow(roomId: string): WorksThere | null {
	if (hasPersistentAgentTurnInFlight(roomId)) return null;
	const next = folderToWorkIn(roomId), before = readPersistentRoomDefaultCapabilityPolicy(roomId);
	forgetFolderToWorkIn(roomId);
	if (!next || !before) return null;
	const name = path.basename(next.folder) || next.folder;
	if (next.own) {
		backToOwnFolder(roomId, true);
		return { folder: name, own: true };
	}
	if (!canGoOnIn(next.folder)) return { folder: name, stays: true };
	saveChosenFolder(roomId, workingIn(roomId, before, next.folder), true);
	return { folder: name };
}

/**
 * The room's folder as the page shows it: from the press on, the one the room goes on in, while the answer still ends
 * where it began. For the page alone: what the room may reach is read from what is saved.
 */
export function roomShown(roomId: string): { policy: PersistentRoomCapabilityPolicy | null; next?: WorksThere } {
	const policy = readPersistentRoomDefaultCapabilityPolicy(roomId), next = folderToWorkIn(roomId);
	if (!policy || !next || !hasPersistentAgentTurnInFlight(roomId) || !(next.own ? fs.existsSync(next.folder) : canGoOnIn(next.folder))) return { policy };
	try {
		const there = workingIn(roomId, policy, next.folder, next.own);
		if (!next.own && there.roots[0]?.realpath !== next.folder) return { policy };
		return { policy: there, next: { folder: path.basename(next.folder) || next.folder, ...(next.own ? { own: true as const } : {}) } };
	} catch {
		return { policy };
	}
}

/** At the start: rooms whose answer was cut short after the press, and the ones an older app left with other rights in their own folder. */
export function worksThereAfterStop(): void {
	if (!fs.existsSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT)) return;
	for (const entry of fs.readdirSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, { withFileTypes: true })) if (entry.isDirectory() && /^[a-zA-Z0-9_-]+$/.test(entry.name)) {
		try {
			worksThereNow(entry.name);
			ownFolderIsRead(entry.name);
		} catch (error) {
			console.warn(`a room goes on in the folder it had: ${(error as NodeJS.ErrnoException).code ?? "unknown"}`);
		}
	}
}
