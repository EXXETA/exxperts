import fs from "node:fs";
import { once } from "node:events";
import zlib from "node:zlib";
import { promisify } from "node:util";

/**
 * Writes a zip as it is sent, so a copy of any size takes neither memory nor a second place on the disk. Each entry's sum
 * and size follow its bytes, and the list of all entries comes last: a file cut short has no list, and no program takes
 * it for whole. Everything is squeezed, what is squeezed already only lightly, since some programs can't read an entry
 * that is stored as it is and tells its size afterwards.
 */

const CHUNK = 256 * 1024;
const FOUR_BYTES = 0xffffffff;
/** From here on an entry's sizes are written in eight bytes; well under four gigabytes, as a squeezed file can come out larger. */
const LARGE = 2 ** 31;
const SQUEEZED = /\.(?:jpe?g|png|gif|webp|heic|avif|mp[34]|m4[av]|mov|mkv|webm|avi|ogg|opus|flac|aac|zip|gz|tgz|bz2|xz|zst|7z|rar|docx|xlsx|pptx|potx|odt|ods|odp|epub|pdf|jar|dmg|woff2?)$/i;

let table: Uint32Array | null = null;
/** The sum a zip keeps of its entries. Node has it built in from 20.15 on. */
export function crc32(bytes: Uint8Array, before = 0): number {
	const builtIn = (zlib as unknown as { crc32?: (data: Uint8Array, value?: number) => number }).crc32;
	if (builtIn) return builtIn(bytes, before);
	table ??= Uint32Array.from({ length: 256 }, (_, n) => {
		let value = n;
		for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
		return value >>> 0;
	});
	let sum = ~before >>> 0;
	for (const byte of bytes) sum = table[(sum ^ byte) & 0xff]! ^ (sum >>> 8);
	return ~sum >>> 0;
}

const deflateRaw = promisify<Buffer, zlib.ZlibOptions, Buffer>(zlib.deflateRaw);

interface Written { name: Buffer; crc: number; packed: number; size: number; at: number; time: number; day: number }

/** A time as a zip keeps it: local, in steps of two seconds, from 1980 on. */
function dosTime(at: Date): { time: number; day: number } {
	const year = Math.min(Math.max(at.getFullYear(), 1980), 2107);
	return { time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), day: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate() };
}

function bytesOf(...fields: [size: 2 | 4 | 8, value: number][]): Buffer {
	const out = Buffer.alloc(fields.reduce((sum, [size]) => sum + size, 0));
	let at = 0;
	for (const [size, value] of fields) {
		if (size === 2) out.writeUInt16LE(value, at);
		else if (size === 4) out.writeUInt32LE(value, at);
		else out.writeBigUInt64LE(BigInt(value), at);
		at += size;
	}
	return out;
}

// Names are UTF-8 (0x800), sizes follow the bytes (0x8).
const FLAGS = 0x808;
const DEFLATE = 8;

/** One file of the disk, or words made for the copy. */
export type ZipEntry = { name: string; words: string | Buffer } | { name: string; file: string };

/** A file gone or closed to the app since it was listed: it is left out, and the copy goes on. */
const GONE = new Set(["ENOENT", "EACCES", "EPERM", "EBUSY", "ELOOP", "ENOTDIR", "EISDIR"]);

export class ZipWriter {
	private readonly written: Written[] = [];
	private at = 0;
	/** Bytes read so far, before they are squeezed. */
	read = 0;
	/** Files that were there when the copy was planned and could not be read. */
	readonly missed: string[] = [];

	get entries(): number { return this.written.length; }
	get size(): number { return this.at; }

	private sent(bytes: Buffer): Buffer {
		this.at += bytes.length;
		return bytes;
	}

	/** An entry's bytes for the file being sent. A file is read as far as it went when it was opened: a chat goes on being written. */
	async *entry(entry: ZipEntry): AsyncGenerator<Buffer> {
		if ("words" in entry) {
			yield* this.whole(entry.name, Buffer.isBuffer(entry.words) ? entry.words : Buffer.from(entry.words), new Date());
			return;
		}
		let handle: fs.promises.FileHandle;
		try {
			// Never through a link laid in its place since, and never waiting on a pipe.
			handle = await fs.promises.open(entry.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
		} catch (error) {
			if (!GONE.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
			this.missed.push(entry.name);
			return;
		}
		try {
			const stat = await handle.stat();
			if (!stat.isFile()) this.missed.push(entry.name);
			else if (stat.size <= CHUNK) yield* this.whole(entry.name, await upTo(handle, stat.size), stat.mtime);
			else yield* this.streamed(entry.name, handle, stat);
		} finally {
			await handle.close().catch(() => {});
		}
	}

	private open(name: string, changed: Date, large: boolean): { start: Buffer; one: Written } {
		const label = Buffer.from(name), { time, day } = dosTime(changed);
		const extra = large ? bytesOf([2, 1], [2, 16], [8, 0], [8, 0]) : Buffer.alloc(0);
		const one: Written = { name: label, crc: 0, packed: 0, size: 0, at: this.at, time, day };
		return { start: Buffer.concat([bytesOf([4, 0x04034b50], [2, large ? 45 : 20], [2, FLAGS], [2, DEFLATE], [2, time], [2, day], [4, 0], [4, large ? FOUR_BYTES : 0], [4, large ? FOUR_BYTES : 0], [2, label.length], [2, extra.length]), label, extra]), one };
	}

	private close(one: Written, large: boolean): Buffer {
		this.written.push(one);
		const wide = large ? 8 : 4;
		return bytesOf([4, 0x08074b50], [4, one.crc], [wide, one.packed], [wide, one.size]);
	}

	private async *whole(name: string, bytes: Buffer, changed: Date): AsyncGenerator<Buffer> {
		const { start, one } = this.open(name, changed, false);
		const packed = await deflateRaw(bytes, { level: SQUEEZED.test(name) ? 1 : 6 });
		Object.assign(one, { crc: crc32(bytes), packed: packed.length, size: bytes.length });
		this.read += bytes.length;
		yield this.sent(Buffer.concat([start, packed, this.close(one, false)]));
	}

	private async *streamed(name: string, handle: fs.promises.FileHandle, { size, mtime }: fs.Stats): AsyncGenerator<Buffer> {
		const large = size >= LARGE, { start, one } = this.open(name, mtime, large);
		yield this.sent(start);
		const deflate = zlib.createDeflateRaw({ level: SQUEEZED.test(name) ? 1 : 6, chunkSize: CHUNK });
		const closed = new Promise<void>((resolve) => deflate.once("close", resolve));
		const feed = (async () => {
			try {
				for (let left = size; left > 0 && !deflate.destroyed;) {
					const bytes = await upTo(handle, Math.min(CHUNK, left));
					if (bytes.length === 0) break;
					left -= bytes.length;
					one.crc = crc32(bytes, one.crc);
					one.size += bytes.length;
					this.read += bytes.length;
					// Given up in between, it closes and never drains.
					if (!deflate.destroyed && !deflate.write(bytes)) await Promise.race([once(deflate, "drain"), closed]);
				}
				if (!deflate.destroyed) deflate.end();
			} catch (error) {
				deflate.destroy(error as Error);
			}
		})();
		try {
			for await (const bytes of deflate as AsyncIterable<Buffer>) {
				one.packed += bytes.length;
				yield this.sent(bytes);
			}
		} finally {
			// A reader that left takes the squeezing with it, which frees a read still waiting on it.
			deflate.destroy();
			await feed;
		}
		yield this.sent(this.close(one, large));
	}

	/** The list of everything in the file, its last bytes. */
	*end(): Generator<Buffer> {
		const from = this.at;
		for (const one of this.written) {
			const wide = [one.size, one.packed, one.at].filter((value) => value >= FOUR_BYTES);
			const extra = wide.length ? bytesOf([2, 1], [2, wide.length * 8], ...wide.map((value): [8, number] => [8, value])) : Buffer.alloc(0);
			const short = (value: number) => Math.min(value, FOUR_BYTES);
			// Made on Unix, so the rights stand: a plain file for its owner, never a program and never a link.
			const head = bytesOf([4, 0x02014b50], [2, (3 << 8) | 45], [2, wide.length ? 45 : 20], [2, FLAGS], [2, DEFLATE], [2, one.time], [2, one.day], [4, one.crc], [4, short(one.packed)], [4, short(one.size)],
				[2, one.name.length], [2, extra.length], [2, 0], [2, 0], [2, 0], [4, (0o100644 << 16) >>> 0], [4, short(one.at)]);
			yield this.sent(Buffer.concat([head, one.name, extra]));
		}
		const size = this.at - from, count = this.written.length;
		if (count >= 0xffff || size >= FOUR_BYTES || from >= FOUR_BYTES) {
			const at = this.at;
			yield this.sent(Buffer.concat([bytesOf([4, 0x06064b50], [8, 44], [2, (3 << 8) | 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, from]), bytesOf([4, 0x07064b50], [4, 0], [8, at], [4, 1])]));
		}
		const count16 = Math.min(count, 0xffff);
		yield this.sent(bytesOf([4, 0x06054b50], [2, 0], [2, 0], [2, count16], [2, count16], [4, Math.min(size, FOUR_BYTES)], [4, Math.min(from, FOUR_BYTES)], [2, 0]));
	}
}

/** The next bytes of a file, fewer only at its end. */
async function upTo(handle: fs.promises.FileHandle, size: number): Promise<Buffer> {
	const bytes = Buffer.allocUnsafe(size);
	let got = 0;
	while (got < size) {
		const { bytesRead } = await handle.read(bytes, got, size - got, null);
		if (bytesRead === 0) break;
		got += bytesRead;
	}
	return got === size ? bytes : bytes.subarray(0, got);
}
