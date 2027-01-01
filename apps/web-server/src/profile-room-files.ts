import fs from "node:fs";
import path from "node:path";

import { ownFolderOrThrow, readOwnFolder } from "./own-folder-names.js";
import { isInside, ROOMS_FOLDER } from "./room-box/box-closed.js";
import { deleteFolderAtNextStart, dropDeletedFolders, filesInFolder, putOwnFolderAway } from "./room-own-folder.js";
import { stateProfileRealHome, stateProfiles } from "./server-install-root.js";

/**
 * The files a profile's rooms made lie beside the profiles, out of sight, so they go with it: with nothing left that
 * leads there, nobody would find them again. A folder the person chose for a room is never among them.
 */

const roomsOf = (profileDir: string): string => path.join(profileDir, ".exxperts", "app", "personalized-agents");
const roomDirsIn = (rooms: string): string[] => (fs.existsSync(rooms) ? fs.readdirSync(rooms, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(rooms, entry.name)) : []);

/** The folders the app keeps for the rooms of this profile. Throws where that can't be told just now. */
export function keptFoldersOfProfile(name: string): string[] {
	const home = stateProfileRealHome(), listed = stateProfiles.listProfiles(home).map((profile) => profile.name).find((each) => each === name);
	if (!listed) return [];
	const others = [home, ...stateProfiles.listProfiles(home).filter((profile) => profile.name !== listed).map((profile) => stateProfiles.profileDir(home, profile.name))]
		.flatMap((dir) => roomDirsIn(roomsOf(dir))).flatMap((dir) => { const own = readOwnFolder(dir); return own ? [own.path, ...(own.becomes ? [own.becomes] : [])] : []; });
	return roomDirsIn(roomsOf(stateProfiles.profileDir(home, listed))).flatMap((dir) => {
		const own = ownFolderOrThrow(dir);
		return own ? [own.path, ...(own.becomes ? [own.becomes] : [])] : [];
	}).filter((folder) => {
		const parent = path.dirname(folder);
		// Only where the app makes them, under their own name: never through a link, and never one another profile's room has.
		return path.basename(parent) === ROOMS_FOLDER && fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() === true
			&& fs.realpathSync(folder) === path.join(fs.realpathSync(parent), path.basename(folder)) && !others.some((other) => isInside(other, folder) || isInside(folder, other));
	});
}

/** For the question before a profile goes: how many files go with it, or null where they can't be counted just now. */
export async function filesOfProfile(name: string): Promise<{ files: number; more: boolean } | null> {
	try {
		const each = await Promise.all(keptFoldersOfProfile(name).map(filesInFolder));
		return { files: each.reduce((sum, { files }) => sum + files, 0), more: each.some(({ more }) => more) };
	} catch {
		return null;
	}
}

/** The profile is gone: so are these. What the disk refuses now goes at the next start. */
export function deleteFilesOfProfile(folders: readonly string[]): void {
	for (const folder of folders) if (!putOwnFolderAway(folder)) deleteFolderAtNextStart(folder);
	void dropDeletedFolders();
}
