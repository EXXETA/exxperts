/**
 * A PDF with a password, opened for the room by the person who typed it in the open file. The password goes from the request to
 * the document's reader, a process of its own, over the channel between the two, so it stands in no process list, file or log,
 * and it ends with that process. What is kept is what the room may read (unlocked-pdfs.ts).
 */
import crypto from "node:crypto";
import path from "node:path";
import { persistentRoomReadingCacheDirPath, PersistentRoomShelfError } from "./persistent-room-shelf.js";
import { rasterizePdfPages, runShelfParseWorker, SHELF_RASTER_PAGES_PER_READ, shelfPdfExtractionIsBlank } from "./persistent-room-shelf-reading.js";
import { withPrivateCopy } from "./persistent-room-workspace-tools.js";
import { keepUnlockedPdf } from "./unlocked-pdfs.js";

/** Of a scan, whose pages are kept as pictures. */
export const UNLOCKED_SCAN_MOST_PAGES = 40;
/** Longer than any PDF takes: its own rules end at 127 bytes. */
const MOST_PASSWORD_CHARS = 1_000;

// Each unlock starts a reader or several: one at a time, whoever asks.
let turn: Promise<unknown> = Promise.resolve();

/** Throws `wrong_password` where the file stays shut, and what the reader throws for a file it can't read. A scan's pages are kept only for a file in the chat: of one in a folder a room reads words alone. */
export function unlockPdf(roomId: string, file: { name: string; bytes: Buffer; inChat: boolean }, password: unknown): Promise<{ pages: number | null }> {
	if (typeof password !== "string" || !password || password.length > MOST_PASSWORD_CHARS) return Promise.reject(new PersistentRoomShelfError("wrong_password", "That password doesn't open the file."));
	const work = turn.then(() => readWith(roomId, file, password));
	turn = work.catch(() => undefined);
	return work;
}

async function readWith(roomId: string, { name, bytes, inChat }: { name: string; bytes: Buffer; inChat: boolean }, password: string): Promise<{ pages: number | null }> {
	const hash = crypto.createHash("sha256").update(bytes).digest("hex");
	return withPrivateCopy(path.basename(name), bytes, async (copy) => {
		const { text, pages, truncated } = await runShelfParseWorker(copy, "pdf", password);
		const pictures: Array<{ page: number; jpeg: Buffer }> = [];
		if (inChat && shelfPdfExtractionIsBlank("pdf", text)) {
			const most = Math.min(pages ?? 1, UNLOCKED_SCAN_MOST_PAGES);
			for (let first = 1; first <= most; first += SHELF_RASTER_PAGES_PER_READ) {
				for (const { page, dataBase64 } of (await rasterizePdfPages(copy, first, password)).pages) if (page <= most) pictures.push({ page, jpeg: Buffer.from(dataBase64, "base64") });
			}
		}
		keepUnlockedPdf(persistentRoomReadingCacheDirPath(roomId), hash, { text, pages, truncated }, pictures);
		return { pages };
	});
}
