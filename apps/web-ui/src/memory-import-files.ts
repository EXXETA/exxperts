// The files of another assistant's export, opened on this page: a zip as it was downloaded, or the files in it. Only the
// ones that can hold memory are opened (importFileWanted), so a person's pictures and recordings are never read, and
// nothing goes to the server. The zip is read by its own list at the end of the file, so a large one is never held whole.

import { importFileWanted, type ImportFile } from "../../web-server/src/memory-import-read";

/** Why nothing could be read: the page says it in its own words (memory-import-words.ts). */
export type ImportFileProblem = "not-an-export" | "damaged" | "too-large";

export class ImportFileError extends Error {
	constructor(readonly problem: ImportFileProblem) {
		super(problem);
	}
}

/** The most text one import opens: past it the page itself would run out of memory. */
export const IMPORT_TEXT_MOST_BYTES = 300 * 1024 * 1024;

const END_OF_LIST = 0x06054b50;
const LARGE_END_OF_LIST = 0x06064b50;
const LARGE_END_POINTER = 0x07064b50;
const LISTED_FILE = 0x02014b50;
const LISTED_FILE_BYTES = 46;
/** A size or place this large stands in the entry's large-file field instead. */
const IN_LARGE_FIELD = 0xffffffff;

interface ZipEntry {
	name: string;
	packed: number;
	method: number;
	encrypted: boolean;
	at: number;
}

const damaged = () => new ImportFileError("damaged");
const viewOf = async (blob: Blob) => new DataView(await blob.arrayBuffer());

/** The zip's list of files. Every place it names is checked against the file, so a broken one is said to be broken. */
async function zipEntries(file: Blob): Promise<ZipEntry[]> {
	// The end record is last, before a comment of at most 65,535 bytes.
	const tailAt = Math.max(0, file.size - 65_557);
	const tail = await viewOf(file.slice(tailAt));
	let end = tail.byteLength - 22;
	while (end >= 0 && tail.getUint32(end, true) !== END_OF_LIST) end -= 1;
	if (end < 0) throw damaged();
	let listBytes = tail.getUint32(end + 12, true);
	let listAt = tail.getUint32(end + 16, true);
	if (end >= 20 && tail.getUint32(end - 20, true) === LARGE_END_POINTER) {
		const largeAt = Number(tail.getBigUint64(end - 12, true));
		const large = await viewOf(file.slice(largeAt, largeAt + 56));
		if (large.byteLength < 56 || large.getUint32(0, true) !== LARGE_END_OF_LIST) throw damaged();
		listBytes = Number(large.getBigUint64(40, true));
		listAt = Number(large.getBigUint64(48, true));
	}
	if (listAt + listBytes > file.size || listBytes > 64 * 1024 * 1024) throw damaged();
	const list = await viewOf(file.slice(listAt, listAt + listBytes));
	const entries: ZipEntry[] = [];
	const names = new TextDecoder();
	for (let at = 0; at + LISTED_FILE_BYTES <= list.byteLength; ) {
		if (list.getUint32(at, true) !== LISTED_FILE) throw damaged();
		const nameBytes = list.getUint16(at + 28, true);
		const extraBytes = list.getUint16(at + 30, true);
		const next = at + LISTED_FILE_BYTES + nameBytes + extraBytes + list.getUint16(at + 32, true);
		if (next > list.byteLength) throw damaged();
		let packed = list.getUint32(at + 20, true);
		let place = list.getUint32(at + 42, true);
		if (packed === IN_LARGE_FIELD || place === IN_LARGE_FIELD) {
			const extraEnd = at + LISTED_FILE_BYTES + nameBytes + extraBytes;
			for (let field = extraEnd - extraBytes; field + 4 <= extraEnd; field += 4 + list.getUint16(field + 2, true)) {
				if (list.getUint16(field, true) !== 1) continue;
				// Its values stand in this order, each only where the short one gave way: size, packed size, place.
				let value = field + 4 + (list.getUint32(at + 24, true) === IN_LARGE_FIELD ? 8 : 0);
				if (packed === IN_LARGE_FIELD) { if (value + 8 > extraEnd) throw damaged(); packed = Number(list.getBigUint64(value, true)); value += 8; }
				if (place === IN_LARGE_FIELD) { if (value + 8 > extraEnd) throw damaged(); place = Number(list.getBigUint64(value, true)); }
				break;
			}
		}
		entries.push({
			name: names.decode(new Uint8Array(list.buffer, at + LISTED_FILE_BYTES, nameBytes)),
			packed,
			method: list.getUint16(at + 10, true),
			encrypted: (list.getUint16(at + 8, true) & 1) === 1,
			at: place,
		});
		at = next;
	}
	return entries;
}

/** One file of the zip as text, at most `most` bytes of it: what a file says it unpacks to is not believed. */
async function zipText(file: Blob, entry: ZipEntry, most: number): Promise<{ text: string; bytes: number }> {
	const head = await viewOf(file.slice(entry.at, entry.at + 30));
	if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50 || entry.encrypted || (entry.method !== 0 && entry.method !== 8)) throw damaged();
	const from = entry.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
	const packed = file.slice(from, from + entry.packed);
	const stream: ReadableStream<Uint8Array> = entry.method === 0 ? packed.stream() : packed.stream().pipeThrough(new DecompressionStream("deflate-raw"));
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	const parts: string[] = [];
	let bytes = 0;
	for (;;) {
		let read: ReadableStreamReadResult<Uint8Array>;
		try {
			read = await reader.read();
		} catch {
			throw damaged();
		}
		if (read.done) break;
		bytes += read.value.byteLength;
		if (bytes > most) {
			void reader.cancel().catch(() => {});
			throw new ImportFileError("too-large");
		}
		parts.push(decoder.decode(read.value, { stream: true }));
	}
	parts.push(decoder.decode());
	return { text: parts.join(""), bytes };
}

async function isZip(file: File): Promise<boolean> {
	const start = await viewOf(file.slice(0, 4));
	return start.byteLength === 4 && start.getUint32(0, true) === 0x04034b50;
}

const MEMORY_FILE = /(?:^|\/)memor(?:y|ies)[\w-]*\.json$/i;
const CHATS_FILE = /(?:^|\/)conversations(?:[-_]?\d+)?\.json$/i;

/** The texts of the picked files that can hold memory. */
export async function readImportFiles(files: readonly File[]): Promise<ImportFile[]> {
	const out: ImportFile[] = [];
	let left = IMPORT_TEXT_MOST_BYTES;
	for (const file of files) {
		if (await isZip(file)) {
			const wanted = (await zipEntries(file)).filter((entry) => !entry.name.endsWith("/") && importFileWanted(entry.name));
			// Chats are read only where there is no memory, and they are most of an export's size.
			const memory = wanted.some((entry) => MEMORY_FILE.test(entry.name) && entry.packed > 40);
			for (const entry of wanted) {
				if (memory && CHATS_FILE.test(entry.name)) continue;
				const read = await zipText(file, entry, left);
				left -= read.bytes;
				out.push({ name: entry.name, text: read.text });
			}
			continue;
		}
		// Picked by hand, so its name doesn't have to be one an export uses; a picture or a program is still none.
		if (!/\.(?:json|md|markdown|txt)$/i.test(file.name) && !/^text\/|\/json$/.test(file.type)) continue;
		if (file.size > left) throw new ImportFileError("too-large");
		left -= file.size;
		out.push({ name: file.name, text: await file.text() });
	}
	if (out.length === 0) throw new ImportFileError("not-an-export");
	return out;
}
