/**
 * What a room may read of a PDF with a password, once the person typed it in the open file: the words, or a scan's pages as
 * pictures. Never the password, which only the document's reader is given (unlock-pdf.ts), once.
 *
 * It stands in the room's reading cache under the hash of the file's bytes, so a renamed file stays open and a changed one asks
 * again. A copy of the rooms leaves it out with the rest of that cache, and it goes with its file, or once the room has not
 * read it for UNREAD_DAYS: a file in a folder of the person's can go without the app seeing it.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

export interface UnlockedPdf {
	text: string;
	pages: number | null;
	truncated: boolean;
}

const UNREAD_DAYS = 30;
const HASH = /^[0-9a-f]{64}$/;

const holding = (cacheDir: string): string => path.join(cacheDir, "unlocked");
const folderOf = (cacheDir: string, hash: string): string => {
	if (!HASH.test(hash)) throw new Error("not a file's hash");
	return path.join(holding(cacheDir), hash);
};

/** Whole or not at all: a kill in between leaves a folder no hash names, which the next sweep takes. */
export function keepUnlockedPdf(cacheDir: string, hash: string, read: UnlockedPdf, pictures: readonly { page: number; jpeg: Buffer }[]): void {
	const folder = folderOf(cacheDir, hash);
	const made = path.join(holding(cacheDir), `.${randomUUID()}`);
	fs.mkdirSync(made, { recursive: true, mode: 0o700 });
	try {
		fs.writeFileSync(path.join(made, "read.json"), JSON.stringify(read), { mode: 0o600 });
		for (const { page, jpeg } of pictures) fs.writeFileSync(path.join(made, `${page}.jpg`), jpeg, { mode: 0o600 });
		fs.rmSync(folder, { recursive: true, force: true });
		fs.renameSync(made, folder);
	} catch (error) {
		fs.rmSync(made, { recursive: true, force: true });
		throw error;
	}
}

/** Null for a file nobody unlocked here, or one the room has not read for so long that it asks again. */
export function unlockedPdf(cacheDir: string, hash: string): UnlockedPdf | null {
	try {
		const folder = folderOf(cacheDir, hash);
		if (unread(folder)) return null;
		const read = JSON.parse(fs.readFileSync(path.join(folder, "read.json"), "utf-8")) as UnlockedPdf;
		if (typeof read?.text !== "string") return null;
		const now = new Date();
		fs.utimesSync(folder, now, now);
		return { text: read.text, pages: typeof read.pages === "number" ? read.pages : null, truncated: read.truncated === true };
	} catch {
		return null;
	}
}

/** Up to `count` of a scan's kept pages from `first` on. */
export function unlockedPages(cacheDir: string, hash: string, first: number, count: number): Array<{ page: number; mimeType: string; dataBase64: string }> {
	const pages: Array<{ page: number; mimeType: string; dataBase64: string }> = [];
	for (let page = first; page < first + count; page += 1) {
		try {
			pages.push({ page, mimeType: "image/jpeg", dataBase64: fs.readFileSync(path.join(folderOf(cacheDir, hash), `${page}.jpg`)).toString("base64") });
		} catch {
			break;
		}
	}
	return pages;
}

/** Its page count without reading its words, for a list of files; undefined where the file still asks for its password. */
export function unlockedPageCount(cacheDir: string, hash: string): number | null | undefined {
	try {
		const folder = folderOf(cacheDir, hash);
		if (unread(folder)) return undefined;
		return (JSON.parse(fs.readFileSync(path.join(folder, "read.json"), "utf-8")) as UnlockedPdf).pages ?? null;
	} catch {
		return undefined;
	}
}

/** Best-effort, as the rest of the reading cache goes with its file. */
export function dropUnlockedPdf(cacheDir: string, hash: unknown): void {
	try {
		fs.rmSync(folderOf(cacheDir, String(hash)), { recursive: true, force: true });
	} catch {
		// The next sweep takes it.
	}
}

/** The same for a file that goes, by its own bytes. Any other file, and one that can't be read, is passed over. */
export function dropUnlockedOf(cacheDir: string, file: string): void {
	try {
		if (!fs.readdirSync(holding(cacheDir)).some((name) => HASH.test(name)) || !fs.lstatSync(file).isFile()) return;
	} catch {
		return;
	}
	let opened: number | undefined;
	try {
		opened = fs.openSync(file, "r");
		const part = Buffer.alloc(1024 * 1024), hash = createHash("sha256");
		for (let at = 0, read = 0; (read = fs.readSync(opened, part, 0, part.length, at)) > 0; at += read) {
			// A reader looks this far for the mark of a PDF.
			if (at === 0 && !part.subarray(0, Math.min(read, 1024)).includes("%PDF-")) return;
			hash.update(part.subarray(0, read));
		}
		dropUnlockedPdf(cacheDir, hash.digest("hex"));
	} catch {
		// The next sweep takes it.
	} finally {
		if (opened !== undefined) fs.closeSync(opened);
	}
}

export function sweepUnlockedPdfs(cacheDir: string): void {
	let names: string[];
	try {
		names = fs.readdirSync(holding(cacheDir));
	} catch {
		return;
	}
	for (const name of names) {
		const folder = path.join(holding(cacheDir), name);
		// One being written now is young: only what a kill left is old enough.
		if (unread(folder, HASH.test(name) ? UNREAD_DAYS : 1)) fs.rmSync(folder, { recursive: true, force: true });
	}
}

function unread(folder: string, days = UNREAD_DAYS): boolean {
	const stat = fs.statSync(folder, { throwIfNoEntry: false });
	return stat !== undefined && Date.now() - stat.mtimeMs > days * 86_400_000;
}
