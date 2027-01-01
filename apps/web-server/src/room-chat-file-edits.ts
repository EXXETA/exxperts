import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { renameOver, syncFolder } from "@exxeta/exxperts-runtime";
import { PersistentRoomShelfError, resolveShelfFilePath, shelfFilePlace } from "./persistent-room-shelf.js";
import { SHELF_READ_MAX_FILE_BYTES } from "./persistent-room-shelf-reading.js";
import { textCanBeEdited } from "./plain-text-preview.js";
import { type FileToChange, notEditable, saveTextOver, textOfFile, type TextSave } from "./room-file-edits.js";
import { RoomFilesError } from "./room-files.js";
import { IN_FLIGHT_TEMPORARY_MARK } from "./room-files-folder.js";
import { goBackInFile, versionOfFile, versionsOfFile } from "./room-folder-changes.js";

/**
 * A chat file that the person changes beside the chat, at the computer or on a phone that may change the room: the
 * same way as a file of the room's folders (room-file-edits.ts). It lies in the room's own data, so a save puts the
 * whole new file in its place at once.
 */

export function chatFile(roomId: string, name: string): FileToChange {
	// A linked room reads another room's files under this name; they are not its to change.
	if (shelfFilePlace(roomId, name)?.readOnly !== false) throw notEditable();
	const { absolutePath: real } = resolveShelfFilePath(roomId, name);
	let seen: fs.BigIntStats;
	return {
		roomId,
		real,
		async read() {
			const { stat } = resolveShelfFilePath(roomId, name);
			if (stat.size > SHELF_READ_MAX_FILE_BYTES) throw notEditable();
			const fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
			try {
				seen = fs.fstatSync(fd, { bigint: true });
				if (!seen.isFile()) throw new PersistentRoomShelfError("not_file", "Path is not a regular file in this room's Files.");
				return { bytes: fs.readFileSync(fd), at: Number(seen.mtimeMs) };
			} finally {
				fs.closeSync(fd);
			}
		},
		write(after) {
			const temporary = path.join(path.dirname(real), `.edit${IN_FLIGHT_TEMPORARY_MARK}${randomBytes(6).toString("hex")}`);
			try {
				fs.writeFileSync(temporary, after, { flag: "wx", mode: Number(seen.mode & 0o777n), flush: true });
				// Looked at last, right before the new file takes its place: the writing takes the disk its time.
				const here = fs.lstatSync(real, { bigint: true, throwIfNoEntry: false });
				if (!here || here.ino !== seen.ino || here.mtimeNs !== seen.mtimeNs || here.size !== seen.size) throw new RoomFilesError("file_changed", "This file was just saved again. Try once more.");
				renameOver(temporary, real);
			} catch (error) {
				fs.rmSync(temporary, { force: true });
				throw error;
			}
			syncFolder(path.dirname(real));
			return fs.statSync(real).mtimeMs;
		},
	};
}

function chatText(roomId: string, name: string): FileToChange {
	if (!textCanBeEdited(name)) throw notEditable();
	return chatFile(roomId, name);
}

export const chatTextForEdit = async (roomId: string, name: string) => textOfFile(chatText(roomId, name));
export const saveChatText = async (roomId: string, name: string, save: TextSave) => saveTextOver(chatText(roomId, name), save);
export const chatFileVersions = async (roomId: string, name: string) => versionsOfFile(chatFile(roomId, name));
export const chatFileVersion = async (roomId: string, name: string, id: string) => versionOfFile(chatFile(roomId, name), id);
export const goBackInChatFile = async (roomId: string, name: string, id: string, seen?: string) => goBackInFile(chatFile(roomId, name), id, seen);
