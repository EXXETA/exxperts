// Unpacks bzip2 from standard input to standard output, for the voice models
// (voice.ts) on a computer whose tar can't: the one older Windows versions
// bring knows no bzip2. A program of its own, so the minute of computing it
// takes stands in nobody's way.
//
// The archive was checked against its pinned digest before this starts, so
// bzip2's own checksums are not looked at a second time.
import { once } from "node:events";
import { pathToFileURL } from "node:url";

const BLOCK_START = 0x314159265359;
const STREAM_END = 0x177245385090;
const SYMBOLS_PER_TABLE = 50;
const LONGEST_CODE = 20;

export class DamagedBzip2 extends Error {
	constructor() {
		super("This is not a whole bzip2 file.");
		this.name = "DamagedBzip2";
	}
}

/** Reads bits from pieces as they come. `ensure` is awaited before a block, so the reading inside one never waits. */
class Bits {
	#pieces;
	#bytes = Buffer.alloc(0);
	#at = 0;
	#held = 0;
	#count = 0;
	#ended = false;

	constructor(pieces) {
		this.#pieces = pieces[Symbol.asyncIterator]();
	}

	/** Has this many bytes ready, or all there are. */
	async ensure(wanted) {
		const pieces = [this.#bytes.subarray(this.#at)];
		let have = pieces[0].length;
		while (have < wanted && !this.#ended) {
			const { value, done } = await this.#pieces.next();
			if (done) this.#ended = true;
			else {
				pieces.push(value);
				have += value.length;
			}
		}
		this.#bytes = pieces.length === 1 ? pieces[0] : Buffer.concat(pieces);
		this.#at = 0;
	}

	get empty() {
		return this.#at >= this.#bytes.length;
	}

	/** Up to 24 bits. */
	read(count) {
		while (this.#count < count) {
			if (this.#at >= this.#bytes.length) throw new DamagedBzip2();
			this.#held = ((this.#held << 8) | this.#bytes[this.#at++]) >>> 0;
			this.#count += 8;
		}
		this.#count -= count;
		const value = (this.#held >>> this.#count) & ((1 << count) - 1);
		this.#held &= (1 << this.#count) - 1;
		return value;
	}

	read48() {
		return this.read(24) * 0x1000000 + this.read(24);
	}

	/** A new stream begins on a whole byte. */
	toByte() {
		this.#count = 0;
		this.#held = 0;
	}
}

/** For each code length: its last code, and what to take from a code to find its symbol. */
function codeTable(lengths) {
	const last = new Int32Array(LONGEST_CODE + 2).fill(-1);
	const offset = new Int32Array(LONGEST_CODE + 2);
	const symbols = new Uint16Array(lengths.length);
	let code = 0;
	let placed = 0;
	let shortest = LONGEST_CODE + 1;
	for (let length = 1; length <= LONGEST_CODE; length++) {
		offset[length] = placed - code;
		for (let symbol = 0; symbol < lengths.length; symbol++) {
			if (lengths[symbol] !== length) continue;
			symbols[placed++] = symbol;
			code++;
			shortest = Math.min(shortest, length);
		}
		last[length] = code - 1;
		code <<= 1;
	}
	return { last, offset, symbols, shortest };
}

function readSymbol(bits, { last, offset, symbols, shortest }) {
	let length = shortest;
	let code = bits.read(length);
	while (code > last[length]) {
		if (++length > LONGEST_CODE) throw new DamagedBzip2();
		code = (code << 1) | bits.read(1);
	}
	return symbols[code + offset[length]];
}

function readTables(bits, symbolCount) {
	const tableCount = bits.read(3);
	const selectorCount = bits.read(15);
	if (tableCount < 2 || tableCount > 6 || selectorCount === 0) throw new DamagedBzip2();
	const order = Array.from({ length: tableCount }, (_, i) => i);
	const selectors = new Uint8Array(selectorCount);
	for (let i = 0; i < selectorCount; i++) {
		let place = 0;
		while (bits.read(1)) if (++place >= tableCount) throw new DamagedBzip2();
		const [table] = order.splice(place, 1);
		order.unshift(table);
		selectors[i] = table;
	}
	const tables = order.map(() => {
		const lengths = new Uint8Array(symbolCount);
		let length = bits.read(5);
		for (let symbol = 0; symbol < symbolCount; symbol++) {
			while (bits.read(1)) length += bits.read(1) ? -1 : 1;
			if (length < 1 || length > LONGEST_CODE) throw new DamagedBzip2();
			lengths[symbol] = length;
		}
		return codeTable(lengths);
	});
	return { selectors, tables };
}

/** One block's bytes, in the order they were sorted in; returns how many. `next` holds them in its low bytes. */
function readBlock(bits, next, counts) {
	const used = bits.read(16);
	const values = [];
	for (let group = 0; group < 16; group++) {
		if (!(used & (0x8000 >> group))) continue;
		const inGroup = bits.read(16);
		for (let i = 0; i < 16; i++) if (inGroup & (0x8000 >> i)) values.push(group * 16 + i);
	}
	if (values.length === 0) throw new DamagedBzip2();
	const recent = Uint8Array.from(values);
	const blockEnd = values.length + 1;
	const { selectors, tables } = readTables(bits, values.length + 2);
	let size = 0;
	let run = 0;
	let runDigit = 1;
	let left = 0;
	let group = 0;
	let table = tables[0];
	const put = (value, times) => {
		if (size + times > next.length) throw new DamagedBzip2();
		next.fill(value, size, size + times);
		counts[value] += times;
		size += times;
	};
	for (;;) {
		if (left === 0) {
			if (group >= selectors.length) throw new DamagedBzip2();
			table = tables[selectors[group++]];
			left = SYMBOLS_PER_TABLE;
		}
		left--;
		const symbol = readSymbol(bits, table);
		if (symbol <= 1) {
			// A run's length, in digits 1 and 2.
			run += runDigit << symbol;
			runDigit *= 2;
			if (run > next.length) throw new DamagedBzip2();
			continue;
		}
		if (run > 0) {
			put(recent[0], run);
			run = 0;
			runDigit = 1;
		}
		if (symbol === blockEnd) return size;
		const place = symbol - 1;
		const value = recent[place];
		recent.copyWithin(1, 0, place);
		recent[0] = value;
		if (size >= next.length) throw new DamagedBzip2();
		next[size++] = value;
		counts[value]++;
	}
}

/** Unpacks what comes in pieces, a block at a time. */
export async function* unbzip2(pieces) {
	const bits = new Bits(pieces);
	for (let first = true; ; first = false) {
		await bits.ensure(16);
		if (bits.empty && !first) return;
		const level = bits.read(24) === 0x425a68 ? bits.read(8) - 0x30 : 0;
		if (level < 1 || level > 9) throw new DamagedBzip2();
		const most = level * 100_000;
		const next = new Uint32Array(most);
		for (;;) {
			// A block never takes more room packed than unpacked, but for its tables.
			await bits.ensure(most + most / 4 + 50_000);
			const mark = bits.read48();
			bits.read(24);
			bits.read(8);
			if (mark === STREAM_END) break;
			if (mark !== BLOCK_START) throw new DamagedBzip2();
			// Blocks scrambled against slow sorting: no bzip2 has written one in 25 years.
			if (bits.read(1)) throw new DamagedBzip2();
			const origin = bits.read(24);
			const starts = new Uint32Array(256);
			const size = readBlock(bits, next, starts);
			if (origin >= size) throw new DamagedBzip2();
			yield unsorted(next, starts, size, origin);
		}
		bits.toByte();
	}
}

/** The block's bytes in their own order, with the runs of four and more written out. */
function unsorted(next, starts, size, origin) {
	let sum = 0;
	for (let value = 0; value < 256; value++) {
		const count = starts[value];
		starts[value] = sum;
		sum += count;
	}
	for (let i = 0; i < size; i++) next[starts[next[i] & 0xff]++] |= i << 8;
	let out = Buffer.allocUnsafe(size + size / 2 + 1024);
	let written = 0;
	let same = 0;
	let before = -1;
	let at = next[origin] >>> 8;
	for (let i = 0; i < size; i++) {
		const entry = next[at];
		const value = entry & 0xff;
		at = entry >>> 8;
		const times = same === 4 ? value : 1;
		if (written + times > out.length) {
			const larger = Buffer.allocUnsafe(out.length * 2 + times);
			out.copy(larger, 0, 0, written);
			out = larger;
		}
		if (same === 4) {
			out.fill(before, written, written + times);
			same = 0;
			before = -1;
		} else {
			out[written] = value;
			same = value === before ? same + 1 : 1;
			before = value;
		}
		written += times;
	}
	return out.subarray(0, written);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	// The reader ends early when it has all it wants, or gave up: its own exit says which.
	process.stdout.on("error", () => process.exit(1));
	try {
		for await (const bytes of unbzip2(process.stdin)) if (!process.stdout.write(bytes)) await once(process.stdout, "drain");
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
