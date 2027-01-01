import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { RoomFilesError } from "./room-files.js";
import { versionsOf } from "./room-file-versions.js";

/**
 * What a room's write tool may not put its words over. It writes plain text: under the name of a document or a picture
 * that is a file no program opens, and what was there is gone. Nor does it write over what the person changed beside the
 * chat until it has read that: it would write from an older text it still holds.
 */

/** Names whose files are no text, whatever they hold. */
const NO_TEXT: ReadonlySet<string> = new Set([
	".doc", ".docx", ".docm", ".dotx", ".dotm", ".xls", ".xlsx", ".xlsm", ".xlsb", ".xltx", ".xltm", ".ppt", ".pptx", ".pptm", ".potx", ".ppsx", ".odt", ".ods", ".odp", ".pages", ".numbers", ".key",
	".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".heic", ".ico", ".mp3", ".m4a", ".wav", ".ogg", ".mp4", ".mov", ".webm", ".avi", ".mkv",
	".zip", ".gz", ".tgz", ".7z", ".rar", ".tar", ".sqlite", ".db", ".woff", ".woff2", ".ttf", ".otf", ".msg", ".pst", ".exe", ".dmg", ".iso",
]);

const noText = (shown: string) => new RoomFilesError("not_text", `${shown} is not a plain text file, and this tool writes only plain text: no program could open it any more. Nothing was written. Make or change such a file with a command and a program for its kind, or write a text file under another name.`);

export function refuseNoTextName(real: string, shown: string, content = ""): void {
	const kind = path.extname(real).toLowerCase();
	if (NO_TEXT.has(kind) && !(kind === ".key" && isTextKey(real, content))) throw noText(shown);
}

/** "server.key" is a server's key, a text, and "talk.key" a Keynote deck: what is written or stands there tells them apart. */
function isTextKey(real: string, content: string): boolean {
	if (content.trimStart().startsWith("-----BEGIN ")) return true;
	try {
		const there = fs.statSync(real);
		if (!there.isFile() || there.size > 1_000_000) return false;
		const now = fs.readFileSync(real);
		return now.length > 0 && !now.subarray(0, 2).equals(Buffer.from("PK")) && holdsText(now);
	} catch { return false; }
}

/** A zero byte stands in no text but one of two bytes a letter, which says so at its start. */
const holdsText = (bytes: Buffer): boolean => {
	const start = bytes.subarray(0, 8192);
	return !start.includes(0) || (start[0] === 0xff && start[1] === 0xfe) || (start[0] === 0xfe && start[1] === 0xff);
};

/** When a room last read a file, or wrote it: this process's own, so after a start it reads once more. */
const lastSeen = new Map<string, number>();
const SEEN_KEPT = 5_000;
const seenKey = (roomId: string, real: string): string => `${roomId}\n${real}`;

/** `at`: when the reading began. */
export function roomSawFile(roomId: string, real: string, at: number = Date.now()): void {
	const key = seenKey(roomId, real);
	lastSeen.delete(key);
	lastSeen.set(key, at);
	if (lastSeen.size > SEEN_KEPT) lastSeen.delete(lastSeen.keys().next().value!);
}

/** Throws where the file that is there now may not be written over. */
export function refuseUnseen(roomId: string, real: string, shown: string, now: Buffer): void {
	if (!holdsText(now)) throw noText(shown);
	let last: ReturnType<typeof versionsOf>[number] | undefined;
	try {
		last = versionsOf(roomId, real).at(-1);
	} catch { /* a list that can't be read holds nobody up */ }
	if (last?.editing === undefined || last.at <= (lastSeen.get(seenKey(roomId, real)) ?? 0) || last.id !== crypto.createHash("sha256").update(now).digest("hex")) return;
	throw new RoomFilesError("changed_since_read", `The person changed ${shown} themselves and you haven't read it since. Nothing was written. Read it first, then write it with their changes in it.`);
}
