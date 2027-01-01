import fs from "node:fs";
import path from "node:path";

import { isJunk } from "./command-folder-looks.js";
import { keptFolderOf } from "./own-folder-names.js";
import { persistentRoomProtection, unprotectedBy } from "./persistent-room-protection.js";
import { type PersistentRoomCapabilityPolicy, persistentRoomCapabilityPolicyView, readPersistentRoomDefaultCapabilityPolicy, resolvePersistentRoomEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import { readAlsoAllowed } from "./room-box/also-allowed.js";
import { isInside } from "./room-box/box-closed.js";
import { folderGone, soundFolders } from "./room-box/folder-offer.js";
import { goesWith, ownFolderLeft, realOf } from "./room-folder-chosen.js";
import { roomFolderPlaces } from "./room-folder-files.js";
import type { FolderRow, FoldersShown } from "./room-folder-shapes.js";
import { roomShown } from "./room-works-there.js";

function holdsFiles(folder: string): boolean {
	try {
		return fs.readdirSync(folder).some((name) => !isJunk(name));
	} catch {
		return false;
	}
}

const reachesEverything = (roomId: string): boolean =>
	resolvePersistentRoomEffectiveWorkspacePolicy(roomId, "computer").bashEnabled && unprotectedBy(persistentRoomProtection(roomId)) !== null;

export function foldersShown(roomId: string): FoldersShown {
	const { policy, next } = roomShown(roomId), places = roomFolderPlaces(policy);
	const chosen = policy?.roots[0]?.realpath;
	if (!policy || !chosen) return { ...places, above: 0 };
	const changes = persistentRoomCapabilityPolicyView(policy).writeEnabled;
	const listed = readAlsoAllowed(roomId).folders, usable = new Set(soundFolders(listed, chosen, keptFolderOf(roomId)).map((each) => each.path));
	const ownLeft = ownFolderLeft(roomId, policy), own = ownLeft && realOf(ownLeft);
	const began = next ? readPersistentRoomDefaultCapabilityPolicy(roomId)?.roots[0]?.realpath : undefined;
	const rowOf = (folder: string, access: FolderRow["access"], more: Partial<FolderRow> = {}): FolderRow => ({
		name: path.basename(folder) || folder, path: folder, access: changes ? access : "read",
		...(folder === own ? { own: true as const, ...(holdsFiles(folder) ? { holds: true as const } : {}) } : {}), ...more,
	});
	const rows = listed.flatMap((entry): FolderRow[] => {
		if (entry.path === chosen) return [];
		if (entry.path === began) return [rowOf(began, "write", goesWith(entry, chosen) ? { ends: true } : {})];
		if (usable.has(entry.path)) return [rowOf(entry.path, entry.access, changes && entry.access === "read" && !entry.left && entry.path !== own ? { given: true } : {})];
		return !isInside(entry.path, chosen) && !isInside(chosen, entry.path) && folderGone(entry.path) ? [rowOf(entry.path, entry.access, { gone: true })] : [];
	});
	if (began && began !== chosen && !rows.some((each) => each.path === began)) rows.unshift(rowOf(began, "write", began === own ? {} : { ends: true }));
	const at = listed.findIndex((entry) => entry.path === chosen), before = new Set(listed.slice(0, Math.max(at, 0)).map((entry) => entry.path));
	return {
		...places,
		...(next && places.room.state === "open" ? { room: { ...places.room, waits: true as const } } : {}),
		alsoAllowed: rows,
		above: at < 0 && next ? rows.length : rows.filter((each) => before.has(each.path)).length,
		...(reachesEverything(roomId) ? { everywhere: true as const } : {}),
	};
}

export function policyShownFor(roomId: string, asked: unknown): PersistentRoomCapabilityPolicy | null {
	const { policy, next } = roomShown(roomId), chosen = policy?.roots[0]?.realpath;
	return next && chosen && typeof asked === "string" && isInside(asked, chosen) ? policy : readPersistentRoomDefaultCapabilityPolicy(roomId);
}
