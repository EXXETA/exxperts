/**
 * A picture of the room's that goes along to be changed, read through the room's own fence, the way a mail's files are
 * (everyday-apps/mail-files.ts). It is drawn anew before it goes: a photo carries where and when it was taken, and which
 * way up it was held, and only what can be seen on it should leave.
 */
import fs from "node:fs";
import path from "node:path";
import { listShelfFiles, PERSISTENT_ROOM_SHELF_RELATIVE_PREFIX, persistentRoomShelfDirPath, PersistentRoomShelfError, resolveShelfFilePath, shelfFilePlace } from "../persistent-room-shelf.js";
import { pictureDrawnAnew, PICTURE_TOO_MANY_PIXELS, SHELF_READ_MAX_FILE_BYTES } from "../persistent-room-shelf-reading.js";
import { persistentRoomWorkspaceToolNamesForPolicy } from "../persistent-room-tool-policy.js";
import { readPersistentRoomDefaultCapabilityPolicy } from "../persistent-room-workspace-policy.js";
import { RoomFilesError } from "../room-files.js";
import { readRoomFolderFile } from "../room-folder-files.js";
import { sharedFileRefusal } from "../sent-file.js";

/** More say less: the model mixes them up. */
export const MOST_PICTURES = 4;

export interface PictureToSend { name: string; bytes: Buffer; mimeType: "image/png" | "image/jpeg"; width: number; height: number }

/** Why a picture can't go along, in words for the room. */
export class CantSend extends Error {}

const quoted = (name: string): string => `"${name.slice(0, 200)}"`;

/** A file of the room's Files, by its name or by the path a room gives for it; null where there is none. */
function attachedFile(roomId: string, asked: string): { name: string; bytes: Buffer } | null {
	const shelf = persistentRoomShelfDirPath(roomId);
	const named = path.dirname(asked) === shelf ? path.basename(asked) : asked.startsWith(PERSISTENT_ROOM_SHELF_RELATIVE_PREFIX) ? asked.slice(PERSISTENT_ROOM_SHELF_RELATIVE_PREFIX.length) : asked;
	const place = shelfFilePlace(roomId, named);
	if (!place) return null;
	let file: string;
	try {
		file = resolveShelfFilePath(place.roomId, place.name).absolutePath;
	} catch (error) {
		if (error instanceof PersistentRoomShelfError) return null;
		throw error;
	}
	const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	try {
		const stat = fs.fstatSync(fd);
		if (!stat.isFile()) return null;
		const shared = sharedFileRefusal(stat, named);
		if (shared) throw new CantSend(shared);
		if (stat.size > SHELF_READ_MAX_FILE_BYTES) throw new CantSend(`${quoted(named)} is too large. Use a smaller copy of it.`);
		return { name: named, bytes: fs.readFileSync(fd) };
	} finally {
		fs.closeSync(fd);
	}
}

async function fromFolder(roomId: string, asked: string): Promise<{ name: string; bytes: Buffer } | null> {
	const policy = readPersistentRoomDefaultCapabilityPolicy(roomId);
	// A room that may not read its folder sends nothing from it either.
	if (!policy || !persistentRoomWorkspaceToolNamesForPolicy(policy).includes("read")) return null;
	try {
		const { name, bytes, stat } = await readRoomFolderFile(policy, asked);
		const shared = sharedFileRefusal(stat, name);
		if (shared) throw new CantSend(shared);
		return { name, bytes };
	} catch (error) {
		if (error instanceof RoomFilesError && (error.code === "file_not_found" || error.code === "path_not_found")) return null;
		if (error instanceof RoomFilesError || error instanceof PersistentRoomShelfError) throw new CantSend(error.message);
		throw error;
	}
}

/** The pictures a room named, ready to go. The question shows their names, and exactly what was read here goes. */
export async function picturesToSend(roomId: string, asked: readonly string[]): Promise<PictureToSend[]> {
	const names = [...new Set(asked.map((name) => String(name).trim()).filter(Boolean))];
	if (names.length > MOST_PICTURES) throw new CantSend(`At most ${MOST_PICTURES} pictures can go along.`);
	const ready: PictureToSend[] = [];
	for (const name of names) {
		const found = attachedFile(roomId, name) ?? await fromFolder(roomId, name);
		if (!found) {
			const pictures = listShelfFiles(roomId).filter((file) => /\.(?:png|jpe?g|webp|gif)$/i.test(file.name)).slice(0, 12).map((file) => file.name);
			throw new CantSend(`There is no file ${quoted(name)} in this room's Files or its folder.${pictures.length > 0 ? ` Pictures in its Files: ${pictures.join(", ")}.` : ""}`);
		}
		try {
			ready.push({ name: found.name, ...await pictureDrawnAnew(found.bytes, found.name) });
		} catch (error) {
			if (error instanceof PersistentRoomShelfError && PICTURE_TOO_MANY_PIXELS.test(error.message)) throw new CantSend(`${quoted(found.name)} has more than 40 megapixels, which is too many to change here. Use a smaller copy.`);
			if (error instanceof PersistentRoomShelfError) throw new CantSend(error.code === "not_image" ? `${quoted(name)} is no picture that can be changed: PNG, JPEG, WebP and GIF can.` : `${quoted(name)} couldn't be read as a picture.`);
			throw error;
		}
	}
	return ready;
}
