/**
 * The texts of the documents in a room's folders, kept in the room's own data so a search doesn't read a hundred PDFs
 * again each time. Only what a search made of a file stands here, and it can be made again: a changed file is read anew,
 * and a text goes when its file is gone, when the room may no longer open its folder, and with the room.
 *
 * One file a document, named by its path and by what the disk says of it now, so there is no list to keep in step: a
 * line of JSON that says which file it is, then the text.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** What the disk says of a file. The last is the time its bytes or its name last changed, which no program sets back. */
export interface DocumentOnDisk {
	real: string;
	size: number;
	mtimeMs: number;
	ctimeMs: number;
}

/** A document's text, or why a search gets none from it. */
export type DocumentWords = { text: string; truncated: boolean } | { why: "scan" | "unreadable" };

const KEPT_BYTES = 100 * 1024 * 1024;
const FOLDER = "folder-documents";

/** Where they stand below the room's `runtime/reading-cache`. */
export const keptDocumentsDir = (readingCacheDir: string): string => path.join(readingCacheDir, FOLDER);

const digest = (text: string): string => crypto.createHash("sha256").update(text).digest("hex").slice(0, 24);
const nameOf = (file: DocumentOnDisk, reader: number): string => `${digest(file.real)}-${digest(`${reader}:${file.size}:${file.mtimeMs}:${file.ctimeMs}`)}.txt`;

export async function keptDocumentWords(dir: string, file: DocumentOnDisk, reader: number): Promise<DocumentWords | null> {
	try {
		const kept = await fs.promises.readFile(path.join(dir, nameOf(file, reader)), "utf-8");
		const end = kept.indexOf("\n");
		const head = JSON.parse(kept.slice(0, end)) as { real?: unknown; why?: unknown; truncated?: unknown };
		if (head.real !== file.real) return null;
		return head.why === "scan" || head.why === "unreadable" ? { why: head.why } : { text: kept.slice(end + 1), truncated: head.truncated === true };
	} catch {
		return null;
	}
}

/** Keeps a document's text in the place of the ones it had. A disk that takes no more costs the next search a read, never this one. */
export async function keepDocumentWords(dir: string, file: DocumentOnDisk, reader: number, words: DocumentWords): Promise<void> {
	const name = nameOf(file, reader);
	const temporary = path.join(dir, `.${name}.${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
	try {
		await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
		const head = "why" in words ? { real: file.real, why: words.why } : { real: file.real, truncated: words.truncated };
		await fs.promises.writeFile(temporary, `${JSON.stringify(head)}\n${"why" in words ? "" : words.text}`, { encoding: "utf-8", mode: 0o600, flag: "wx" });
		await fs.promises.rename(temporary, path.join(dir, name));
		const same = `${digest(file.real)}-`;
		for (const other of await fs.promises.readdir(dir)) if (other.startsWith(same) && other !== name) await fs.promises.rm(path.join(dir, other), { force: true });
	} catch {
		await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
	}
}

/** The path a kept text says it is of, read from its first line alone; null where there is none. */
async function pathOf(kept: string): Promise<string | null> {
	const handle = await fs.promises.open(kept, "r");
	try {
		const { buffer, bytesRead } = await handle.read(Buffer.alloc(70_000), 0, 70_000, 0);
		const head = buffer.subarray(0, bytesRead).toString("utf-8");
		const real = (JSON.parse(head.slice(0, head.indexOf("\n"))) as { real?: unknown }).real;
		return typeof real === "string" ? real : null;
	} catch {
		return null;
	} finally {
		await handle.close();
	}
}

/**
 * Takes away the texts whose files a search no longer found: `there` are the documents it saw, and `gone` says of any
 * other path whether its text goes. Past the size a room keeps, the ones made longest ago go too.
 */
export async function tidyDocumentWords(dir: string, there: readonly DocumentOnDisk[], gone: (real: string) => boolean): Promise<void> {
	let names: string[];
	try {
		names = await fs.promises.readdir(dir);
	} catch {
		return;
	}
	const seen = new Set(there.map((file) => digest(file.real)));
	const left: Array<{ kept: string; bytes: number; made: number }> = [];
	for (const name of names) {
		const kept = path.join(dir, name);
		try {
			const stat = await fs.promises.stat(kept);
			// One being written by another search has a dot in front; one left by a crash goes after an hour.
			if (name.startsWith(".")) {
				if (Date.now() - stat.mtimeMs > 3_600_000) await fs.promises.rm(kept, { force: true });
				continue;
			}
			if (!seen.has(name.slice(0, 24))) {
				const real = await pathOf(kept);
				if (real === null || gone(real)) {
					await fs.promises.rm(kept, { force: true });
					continue;
				}
			}
			left.push({ kept, bytes: stat.size, made: stat.mtimeMs });
		} catch {
			// Gone meanwhile.
		}
	}
	let bytes = left.reduce((sum, each) => sum + each.bytes, 0);
	for (const each of left.sort((one, other) => one.made - other.made)) {
		if (bytes <= KEPT_BYTES) break;
		await fs.promises.rm(each.kept, { force: true }).catch(() => undefined);
		bytes -= each.bytes;
	}
}

/** Takes away the texts of these files, by the paths they had, given the room's own folder. */
export function forgetWordsOf(roomDir: string, files: readonly string[]): void {
	const dir = keptDocumentsDir(path.join(roomDir, "runtime", "reading-cache"));
	try {
		const names = fs.readdirSync(dir);
		if (names.length === 0) return;
		const gone = new Set(files.map(digest));
		// One that a search left half written has a dot in front.
		for (const name of names) if (gone.has(name.replace(/^\./, "").slice(0, 24))) fs.rmSync(path.join(dir, name), { force: true });
	} catch {
		// None are kept, or the next search tidies.
	}
}

/** Takes them all away, given the room's own folder: a folder it could open went, and the next search makes those of the others again. */
export function forgetDocumentWords(roomDir: string): void {
	try {
		fs.rmSync(keptDocumentsDir(path.join(roomDir, "runtime", "reading-cache")), { recursive: true, force: true });
	} catch {
		// What stays is looked at again by the next search, which opens nothing the room may not.
	}
}
