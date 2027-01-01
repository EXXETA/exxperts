import fs from "node:fs";
import { Transform, type Readable } from "node:stream";
import zlib from "node:zlib";
import yauzl from "yauzl";
import { COPY_FORM, type CopyContents, type CopyPlace, placeInCopy } from "./copy-parts.js";
import { crc32 } from "./copy-zip.js";

/**
 * Reads a copy that comes in. It may be cut short, damaged, or made by someone to do harm, so its list is read whole
 * before anything is taken out of it, and one entry no copy has, such as a link or a way out of the folder, refuses all
 * of it. Every file is held against the sum and the size the list gives.
 */

/** Why a file can't be used, in words for the person who chose it. */
export class CopyFault extends Error {
	constructor(message: string, readonly why: "not a copy" | "not whole" | "damaged" | "newer" | "unsafe" | "too big") { super(message); }
}
const FAULTS = {
	"not a copy": "This isn't a copy of exxperts. Choose the file you saved with Save a copy.",
	"not whole": "This copy isn't whole: its end is missing. Copy the file over again, or save a new one.",
	"damaged": "This copy is damaged, so nothing was brought in. Copy the file over again, or save a new one.",
	"newer": "This copy was saved by a newer exxperts. Update this one first, then choose it again.",
	"unsafe": "This file holds something no copy of exxperts has, so nothing was brought in. Only bring in a copy you saved yourself.",
	"too big": "There is more in this copy than exxperts can bring in.",
} as const;
export const fault = (why: keyof typeof FAULTS): CopyFault => new CopyFault(FAULTS[why], why);

export const MOST_ENTRIES = 1_000_000;
const MOST_CONTENTS = 32 * 1024 * 1024;
const FILE_KIND = 0o170000, PLAIN_FILE = 0o100000;

export type CopyEntry = { at: Exclude<CopyPlace, { of: "contents" | "read me" }>; entry: yauzl.Entry };

export interface OpenCopy {
	contents: CopyContents;
	entries: CopyEntry[];
	/** Entries of a kind this app doesn't know: a newer one's, left in the file. */
	unknown: number;
	read(entry: yauzl.Entry): Promise<Readable>;
	words(entry: yauzl.Entry, most: number): Promise<Buffer>;
	close(): void;
}

const open = (file: string): Promise<yauzl.ZipFile> => new Promise((resolve, reject) => {
	yauzl.open(file, { lazyEntries: true, autoClose: false, validateEntrySizes: false }, (error, zip) => (error || !zip ? reject(error ?? new Error("no zip")) : resolve(zip)));
});

/** Passes an entry's bytes on and ends in a fault where they aren't the ones that were put in. */
function held(entry: yauzl.Entry): Transform {
	let sum = 0, size = 0;
	return new Transform({
		transform(bytes: Buffer, _encoding, done) {
			sum = crc32(bytes, sum);
			size += bytes.length;
			done(size > entry.uncompressedSize ? fault("damaged") : null, bytes);
		},
		flush(done) { done(sum === entry.crc32 >>> 0 && size === entry.uncompressedSize ? null : fault("damaged")); },
	});
}

export async function openCopy(file: string): Promise<OpenCopy> {
	let zip: yauzl.ZipFile;
	try {
		zip = await open(file);
	} catch {
		// A zip starts with these four bytes and ends with its list: one without the other was cut.
		throw fault(await startsAsZip(file) ? "not whole" : "not a copy");
	}
	const read = (entry: yauzl.Entry): Promise<Readable> => new Promise((resolve, reject) => {
		// Unpacked and counted here: the reader's own count, where it finds one wrong, leaves whoever reads waiting for ever.
		const packed = entry.compressionMethod === 8, opened = (error: Error | null, stream?: Readable): void => {
			if (error || !stream) return reject(fault("damaged"));
			const unpack = packed ? zlib.createInflateRaw() : null, checked = held(entry);
			for (const each of [stream, unpack]) each?.on("error", () => checked.destroy(fault("damaged")));
			checked.once("close", () => { stream.destroy(); unpack?.destroy(); });
			resolve((unpack ? stream.pipe(unpack) : stream).pipe(checked));
		};
		if (packed) zip.openReadStream(entry, { decompress: false, decrypt: null, start: null, end: null }, opened as never);
		else zip.openReadStream(entry, opened as never);
	});
	const words = async (entry: yauzl.Entry, most: number): Promise<Buffer> => {
		if (entry.uncompressedSize > most) throw fault("unsafe");
		const parts: Buffer[] = [];
		for await (const bytes of await read(entry)) parts.push(bytes as Buffer);
		return Buffer.concat(parts);
	};
	try {
		if (zip.entryCount > MOST_ENTRIES) throw fault("too big");
		const entries: CopyEntry[] = [], seen = new Set<string>();
		let contentsAt: yauzl.Entry | null = null, unknown = 0;
		await new Promise<void>((resolve, reject) => {
			let since = 0;
			zip.on("error", (error: Error) => reject(/invalid|absolute|relative|characters/i.test(error.message) && /path|characters/i.test(error.message) ? fault("unsafe") : fault("damaged")));
			zip.on("end", resolve);
			zip.on("entry", (entry: yauzl.Entry) => {
				const refused = refusalOf(entry, seen);
				if (refused) return reject(refused);
				const at = entry.fileName.endsWith("/") ? null : placeInCopy(entry.fileName)!;
				if (at === "unknown") unknown += 1;
				else if (at?.of === "contents") contentsAt = entry;
				else if (at && at.of !== "read me") entries.push({ at: at as CopyEntry["at"], entry });
				// The list of a large copy is long: the server's other work goes on between two stretches of it.
				if ((since += 1) % 500 === 0) setImmediate(() => zip.readEntry()); else zip.readEntry();
			});
			zip.readEntry();
		});
		if (!contentsAt) throw fault("not a copy");
		const contents = contentsFrom(await words(contentsAt, MOST_CONTENTS));
		if (contents.form > COPY_FORM) throw fault("newer");
		if (contents.entries !== zip.entryCount) throw fault("not whole");
		return { contents, entries, unknown, read, words, close: () => zip.close() };
	} catch (error) {
		zip.close();
		throw error instanceof CopyFault ? error : fault("damaged");
	}
}

function refusalOf(entry: yauzl.Entry, seen: Set<string>): CopyFault | null {
	const name = entry.fileName, kind = (entry.externalFileAttributes >>> 16) & FILE_KIND;
	const folder = name.endsWith("/");
	// Locked with a password, or squeezed in a way a copy never is.
	if (entry.generalPurposeBitFlag & 0x1 || (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)) return fault("not a copy");
	if (folder ? placeInCopy(`${name}x`) === null : (kind !== 0 && kind !== PLAIN_FILE) || placeInCopy(name) === null) return fault("unsafe");
	if (seen.has(name)) return fault("unsafe");
	seen.add(name);
	return null;
}

function contentsFrom(bytes: Buffer): CopyContents {
	let raw: CopyContents;
	try {
		raw = JSON.parse(bytes.toString("utf8")) as CopyContents;
	} catch {
		throw fault("damaged");
	}
	if (raw?.is !== "exxperts copy" || !Number.isInteger(raw.form) || raw.form < 1) throw fault("not a copy");
	if (raw.form > COPY_FORM) return raw;
	if (!Array.isArray(raw.rooms) || !Number.isInteger(raw.entries) || typeof raw.madeAt !== "string" || !Number.isFinite(Date.parse(raw.madeAt)) || typeof raw.app !== "string") throw fault("damaged");
	return raw;
}

async function startsAsZip(file: string): Promise<boolean> {
	const handle = await fs.promises.open(file, "r");
	try {
		const { bytesRead, buffer } = await handle.read(Buffer.alloc(4), 0, 4, 0);
		return bytesRead === 4 && buffer.readUInt32LE(0) === 0x04034b50;
	} finally {
		await handle.close();
	}
}
