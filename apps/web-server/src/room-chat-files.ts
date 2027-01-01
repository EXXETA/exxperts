import fs from "node:fs";
import path from "node:path";

import { persistentRoomShelfDirPath } from "./persistent-room-shelf.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * The files added in the chat, as a room's commands reach them: the room's
 * folder of them, opened for reading beside its skills' folders, so "make me a
 * spreadsheet from this" needs no copy the person would find twice, nor one
 * that stays when they delete the file.
 */

/** That folder, where commands may read it: none before a file was added, and never through a link. */
export function chatFilesForCommands(roomId: string): string[] {
	if (isSharedServer()) return [];
	const folder = persistentRoomShelfDirPath(roomId);
	try {
		return fs.lstatSync(folder).isDirectory() && fs.readdirSync(folder).some((name) => !name.startsWith(".")) ? [folder] : [];
	} catch {
		return [];
	}
}

/** Each of those files by its full path. */
export function chatFilePaths(roomId: string): string[] {
	return chatFilesForCommands(roomId).flatMap((folder) => {
		try {
			return fs.readdirSync(folder).filter((name) => !name.startsWith(".")).map((name) => path.join(folder, name));
		} catch {
			return [];
		}
	});
}

/** What the model reads beside the room's folder, in a room whose commands run. */
export function chatFilesLine(roomId: string): string {
	const [folder] = chatFilesForCommands(roomId);
	return folder ? `\n\nCommands can read the files added in the chat in ${folder}, each under its name in the list of files. They can't change them: write what you make from one into the room's folder.` : "";
}
