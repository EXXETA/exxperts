import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { renameOver, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";

/**
 * The person's own picture on a room's door, one PNG per room under ~/.exxperts/app/room-pictures/. The page makes it small
 * and turns it into a PNG before it sends it, so no other format and no SVG is ever kept or sent back. It goes to no AI.
 */

const PICTURE_MOST_BYTES = 400_000, PICTURE_MOST_SIDE = 512;
const HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A room's id as it names a folder too; anything else gets no file. */
export const pictureFile = (id: string): string | null => (/^[\w-]{1,120}$/.test(id) ? path.join(productAppStatePath(), "room-pictures", `${id}.png`) : null);

/** The PNG in a page's data URL, or null when it is anything else or too large. */
export function pictureIn(data: unknown): Buffer | null {
	const text = typeof data === "string" && data.length < PICTURE_MOST_BYTES * 1.4 ? /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(data)?.[1] : undefined;
	if (!text) return null;
	const bytes = Buffer.from(text, "base64");
	if (bytes.length < 45 || bytes.length > PICTURE_MOST_BYTES || !bytes.subarray(0, 8).equals(HEAD) || bytes.toString("latin1", 12, 16) !== "IHDR") return null;
	const wide = bytes.readUInt32BE(16), high = bytes.readUInt32BE(20);
	return wide > 0 && high > 0 && wide <= PICTURE_MOST_SIDE && high <= PICTURE_MOST_SIDE ? bytes : null;
}

/** What names a picture: the same picture has the same name, so a page that has it asks no more for it. */
export const pictureName = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16);

const waiting = (file: string): string => `${file}.new`;

/** Writes a new picture beside the room's own, which stands until the answer is called: a choice that isn't saved in the end costs nobody the picture they had. */
export function keepPicture(id: string, bytes: Buffer): () => void {
	const file = pictureFile(id);
	if (!file) throw new Error("no place for this room's picture");
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(waiting(file), bytes);
	return () => renameOver(waiting(file), file);
}

/** The new one wasn't taken after all. */
export function dropNewPicture(id: string): void {
	const file = pictureFile(id);
	try { if (file) fs.rmSync(waiting(file), { force: true }); } catch { /* the next one is written over it */ }
}

export function readPicture(id: string): Buffer | null {
	const file = pictureFile(id);
	try { return file ? fs.readFileSync(file) : null; } catch { return null; }
}

export function dropPicture(id: string): void {
	const file = pictureFile(id);
	try { if (file) fs.rmSync(file, { force: true }); } catch { /* it goes with the next change */ }
	dropNewPicture(id);
}
