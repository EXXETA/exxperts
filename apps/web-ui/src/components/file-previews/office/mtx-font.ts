// Unpacks the packed kind of embedded font, MicroType Express, as its published format describes it: an adaptive
// Huffman code over copies of earlier bytes, and outlines written more tightly than in the font itself. What comes out
// is an ordinary TrueType font without its hints (small programs that shift outlines to a screen's pixels), which a
// slide drawn at a screen's full sharpness doesn't need. Everything here is written by whoever made the file, so each
// length is checked before it is believed, and a font that doesn't add up is no font.

/** The font, or nothing when the bytes don't add up or it would be larger than `most`. */
export function unpackMtxFont(packed: Uint8Array, most: number): Uint8Array | undefined {
	try {
		if (packed.length < 11) return undefined;
		// A version, how far back copies reach, then where the second and third parts start: they hold hints alone.
		const version = packed[0]!;
		const second = (packed[4]! << 16) | (packed[5]! << 8) | packed[6]!;
		if (second <= 10 || second > packed.length) return undefined;
		return trueType(unpackCopies(packed.subarray(10, second), version, most), most);
	} catch {
		return undefined;
	}
}

const wrong = () => new Error("The font's packing doesn't add up");

/** Reads bits, the highest of each byte first. Past the end there is nothing, and a font that reads on is refused. */
class Bits {
	private at = 0;
	private left = 0;
	private byte = 0;
	constructor(private readonly bytes: Uint8Array) {}
	bit(): number {
		if (this.left === 0) {
			if (this.at >= this.bytes.length) throw wrong();
			this.byte = this.bytes[this.at++]!;
			this.left = 8;
		}
		return (this.byte >> --this.left) & 1;
	}
	number(length: number): number {
		let value = 0;
		for (let index = 0; index < length; index++) value = value * 2 + this.bit();
		return value;
	}
}

const ROOT = 1;

/** A code whose words get shorter as they are used: a tree kept in order of use, both ends changing it alike. */
export class AdaptiveCode {
	readonly up: Int32Array;
	readonly left: Int32Array;
	readonly right: Int32Array;
	readonly symbol: Int32Array;
	readonly weight: Int32Array;
	readonly place: Int32Array;

	constructor(range: number) {
		const size = 2 * range;
		this.up = new Int32Array(size);
		this.left = new Int32Array(size).fill(-1);
		this.right = new Int32Array(size).fill(-1);
		this.symbol = new Int32Array(size).fill(-1);
		this.weight = new Int32Array(size).fill(1);
		this.place = new Int32Array(range);
		for (let at = 2; at < size; at++) this.up[at] = at >> 1;
		for (let at = 1; at < range; at++) [this.left[at], this.right[at]] = [2 * at, 2 * at + 1];
		for (let index = 0; index < range; index++) {
			this.symbol[range + index] = index;
			this.place[index] = range + index;
		}
		this.weigh(ROOT);
		// What each code starts out expecting: the big one its commonest copies, the small ones everything alike.
		if (range > 256 && range < 512) {
			this.used(this.place[256]!);
			this.used(this.place[257]!);
			for (let index = 0; index < 12; index++) this.used(this.place[range - 3]!);
			for (let index = 0; index < 6; index++) this.used(this.place[range - 2]!);
		} else for (let round = 0; round < 2; round++) for (let index = 0; index < range; index++) this.used(this.place[index]!);
	}

	private weigh(at: number): number {
		if (this.symbol[at]! < 0) this.weight[at] = this.weigh(this.left[at]!) + this.weigh(this.right[at]!);
		return this.weight[at]!;
	}

	private swap(a: number, b: number) {
		const { up, left, right, symbol, weight, place } = this;
		const upA = up[a]!, upB = up[b]!;
		for (const list of [left, right, symbol, weight]) [list[a], list[b]] = [list[b]!, list[a]!];
		[up[a], up[b]] = [upA, upB];
		for (const at of [a, b]) {
			if (symbol[at]! < 0) up[left[at]!] = up[right[at]!] = at;
			else place[symbol[at]!] = at;
		}
	}

	used(from: number) {
		const { up, weight } = this;
		let at = from;
		for (; at !== ROOT; at = up[at]!) {
			const own = weight[at]!;
			let other = at - 1;
			if (weight[other] === own) {
				do other--;
				while (weight[other] === own);
				other++;
				if (other > ROOT) {
					this.swap(at, other);
					at = other;
				}
			}
			weight[at] = own + 1;
		}
		weight[ROOT]!++;
	}

	read(bits: Bits): number {
		let at = ROOT;
		do at = bits.bit() ? this.right[at]! : this.left[at]!;
		while (this.symbol[at]! < 0);
		const symbol = this.symbol[at]!;
		this.used(at);
		return symbol;
	}
}

/** The bytes a copy may reach back into before anything was written: patterns fonts are full of. */
export function mtxPrelude(): Uint8Array {
	const bytes = new Uint8Array(2 * 32 * 96 + 4 * 256);
	let at = 0;
	for (let high = 0; high < 32; high++) for (let low = 0; low < 96; low++) [bytes[at++], bytes[at++]] = [high, low];
	for (let value = 0; value < 256; value++) for (let index = 0; index < 4; index++) bytes[at++] = value;
	return bytes;
}

/** How many groups of three bits a distance may take in a text of `length` bytes. */
export function mtxDistanceGroups(length: number): number {
	let groups = 1;
	while (1 + 2 ** (3 * groups) - 1 < length) groups++;
	return groups;
}

function unpackCopies(packed: Uint8Array, version: number, most: number): Uint8Array {
	const bits = new Bits(packed);
	// From the second version on a first bit says whether runs of one byte were folded once more.
	const runs = version !== 1 && bits.bit() === 1;
	const prelude = mtxPrelude(), distances = new AdaptiveCode(8), lengths = new AdaptiveCode(8);
	const length = bits.number(24);
	if (length > most) throw wrong();
	const groups = mtxDistanceGroups(prelude.length + length), same2 = 256 + 8 * groups;
	const symbols = new AdaptiveCode(same2 + 3);
	const all = new Uint8Array(prelude.length + length);
	all.set(prelude);
	for (let at = prelude.length; at < all.length; ) {
		const symbol = symbols.read(bits);
		if (symbol < 256) all[at++] = symbol;
		else if (symbol >= same2) {
			all[at] = all[at - 2 * (symbol - same2 + 1)]!;
			at++;
		} else {
			let part = (symbol - 256) % 8, size = part & 3, distance = 0;
			const distanceGroups = Math.floor((symbol - 256) / 8) + 1;
			while (part & 4) {
				part = lengths.read(bits);
				size = size * 4 + (part & 3);
				if (size > all.length) throw wrong();
			}
			size += 2;
			for (let group = 0; group < distanceGroups; group++) distance = distance * 8 + distances.read(bits);
			distance += 1;
			if (distance >= 512) size++;
			let from = at - distance - size + 1;
			if (from < 0 || at + size > all.length) throw wrong();
			for (let index = 0; index < size; index++) all[at++] = all[from++]!;
		}
	}
	const bytes = all.subarray(prelude.length);
	return runs ? unfoldRuns(bytes, most) : bytes;
}

/** Undoes the folding of runs: a chosen byte, then how many, then what; a count of nothing is that byte itself. */
function unfoldRuns(bytes: Uint8Array, most: number): Uint8Array {
	const mark = bytes[0];
	let size = 0;
	for (let at = 1; at < bytes.length; at++) {
		if (bytes[at] !== mark) size++;
		else if (bytes[++at] === 0) size++;
		else size += bytes[at++]!;
	}
	if (!(size <= most)) throw wrong();
	const out = new Uint8Array(size);
	for (let at = 1, to = 0; at < bytes.length; at++) {
		if (bytes[at] !== mark) out[to++] = bytes[at]!;
		else if (bytes[++at] === 0) out[to++] = mark!;
		else {
			const count = bytes[at++]!;
			out.fill(bytes[at]!, to, to + count);
			to += count;
		}
	}
	return out;
}

/** Reads a table's values one after the other; reading past its end throws. */
class Reader {
	private readonly view: DataView;
	constructor(private readonly bytes: Uint8Array, public at = 0) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}
	u8() {
		return this.view.getUint8(this.at++);
	}
	u16() {
		return this.view.getUint16((this.at += 2) - 2);
	}
	s16() {
		return this.view.getInt16((this.at += 2) - 2);
	}
	/** A whole number up to 65535 in one to three bytes. */
	count() {
		const first = this.u8();
		return first === 253 ? this.u16() : first === 255 ? this.u8() + 253 : first === 254 ? this.u8() + 506 : first;
	}
	take(length: number) {
		if (this.at + length > this.bytes.length) throw wrong();
		return this.bytes.subarray(this.at, (this.at += length));
	}
}

/** Bytes written one after the other into a list that grows. */
class Writer {
	bytes = new Uint8Array(1 << 16);
	at = 0;
	constructor(private readonly most: number) {}
	private room(length: number) {
		if (this.at + length > this.most) throw wrong();
		if (this.at + length <= this.bytes.length) return;
		const larger = new Uint8Array(Math.max(this.bytes.length * 2, this.at + length));
		larger.set(this.bytes);
		this.bytes = larger;
	}
	u8(value: number) {
		this.room(1);
		this.bytes[this.at++] = value;
	}
	u16(value: number) {
		this.room(2);
		this.bytes[this.at++] = (value >> 8) & 255;
		this.bytes[this.at++] = value & 255;
	}
	put(bytes: Uint8Array) {
		this.room(bytes.length);
		this.bytes.set(bytes, this.at);
		this.at += bytes.length;
	}
	even() {
		if (this.at % 2) this.u8(0);
	}
}

/** Tables that are hints, or sizes worked out with them: the font does without. */
const HINTS = new Set(["cvt ", "fpgm", "prep", "hdmx", "VDMX", "LTSH", "gasp", "DSIG"]);

/** Turns the tight form back into a TrueType font: its outlines written out, the list of where each starts made anew. */
function trueType(tight: Uint8Array, most: number): Uint8Array {
	const view = new DataView(tight.buffer, tight.byteOffset, tight.byteLength), count = view.getUint16(4);
	const tables = new Map<string, Uint8Array>();
	for (let index = 0; index < count; index++) {
		const at = 12 + index * 16, tag = String.fromCharCode(...tight.subarray(at, at + 4)), from = view.getUint32(at + 8), length = view.getUint32(at + 12);
		// The outlines' length is the one they had in the font, and where each starts was left out.
		if (tag === "glyf") tables.set(tag, tight.subarray(from));
		else if (tag !== "loca" && !HINTS.has(tag)) {
			if (from + length > tight.length) throw wrong();
			tables.set(tag, tight.subarray(from, from + length));
		}
	}
	const glyf = tables.get("glyf"), maxp = tables.get("maxp"), head = new Uint8Array(tables.get("head") ?? []);
	if (!glyf || !maxp || maxp.length < 6 || head.length < 54) throw wrong();
	const glyphs = (maxp[4]! << 8) | maxp[5]!, reader = new Reader(glyf), out = new Writer(most);
	const starts = new DataView(new ArrayBuffer((glyphs + 1) * 4));
	for (let glyph = 0; glyph < glyphs; glyph++) {
		starts.setUint32(glyph * 4, out.at);
		writeGlyph(reader, out);
		out.even();
	}
	starts.setUint32(glyphs * 4, out.at);
	head[50] = 0;
	head[51] = 1;
	tables.set("glyf", out.bytes.subarray(0, out.at));
	tables.set("loca", new Uint8Array(starts.buffer));
	tables.set("head", head);
	return joined(tables);
}

const EXPLICIT_BOX = 0x7fff;

function writeGlyph(reader: Reader, out: Writer) {
	let contours = reader.s16(), box: Uint8Array | undefined;
	if (contours === EXPLICIT_BOX) {
		contours = reader.s16();
		box = reader.take(8);
	}
	if (contours === 0) return;
	if (contours < 0) {
		out.u16(contours);
		out.put(box ?? reader.take(8));
		return writeParts(reader, out);
	}
	const ends: number[] = [];
	let points = 0;
	for (let contour = 0; contour < contours; contour++) ends.push((points += reader.count() + (contour === 0 ? 1 : 0)) - 1);
	if (points > 65535) throw wrong();
	const flags = reader.take(points), xs = new Int32Array(points), ys = new Int32Array(points);
	let x = 0, y = 0, xMin = 32767, yMin = 32767, xMax = -32768, yMax = -32768;
	for (let point = 0; point < points; point++) {
		const [dx, dy] = step(flags[point]! & 127, reader);
		x += xs[point] = dx;
		y += ys[point] = dy;
		[xMin, yMin, xMax, yMax] = [Math.min(xMin, x), Math.min(yMin, y), Math.max(xMax, x), Math.max(yMax, y)];
	}
	// How many numbers and how many bytes the glyph's hints take in the two other parts.
	reader.count();
	reader.count();
	out.u16(contours);
	if (box) out.put(box);
	else for (const side of [xMin, yMin, xMax, yMax]) out.u16(side);
	for (const end of ends) out.u16(end);
	out.u16(0);
	// Each step is written in the shortest of the font's own three ways: nothing, a byte and its sign, or two bytes.
	for (let point = 0; point < points; point++) {
		const dx = xs[point]!, dy = ys[point]!;
		const short = (value: number, small: number, same: number) => (value === 0 ? same : Math.abs(value) < 256 ? small | (value > 0 ? same : 0) : 0);
		out.u8((flags[point]! & 128 ? 0 : 1) | short(dx, 2, 16) | short(dy, 4, 32));
	}
	for (const steps of [xs, ys]) {
		for (const value of steps) {
			if (value === 0) continue;
			if (Math.abs(value) < 256) out.u8(Math.abs(value));
			else out.u16(value);
		}
	}
}

/** A glyph put together from others, such as é: copied as it stands, its hints left out. */
function writeParts(reader: Reader, out: Writer) {
	let flags: number, hinted = false;
	do {
		flags = reader.u16();
		hinted ||= (flags & 0x100) !== 0;
		out.u16(flags & ~0x100);
		out.put(reader.take(2 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0)));
	} while (flags & 0x20);
	if (hinted) {
		reader.count();
		reader.count();
	}
}

/** One point's step from the last, in one of 128 ways: the smaller the step, the fewer bytes. */
function step(way: number, reader: Reader): [number, number] {
	const sign = (positive: number, value: number) => (positive ? value : -value);
	if (way < 10) return [0, sign(way & 1, ((way & 14) << 7) + reader.u8())];
	if (way < 20) return [sign(way & 1, (((way - 10) & 14) << 7) + reader.u8()), 0];
	if (way < 84) {
		const at = way - 20, both = reader.u8();
		return [sign(way & 1, 1 + (at & 0x30) + (both >> 4)), sign(way & 2, 1 + ((at & 0x0c) << 2) + (both & 15))];
	}
	if (way < 120) {
		const at = way - 84;
		return [sign(way & 1, 1 + (Math.floor(at / 12) << 8) + reader.u8()), sign(way & 2, 1 + ((at % 12 >> 2) << 8) + reader.u8())];
	}
	if (way < 124) {
		const first = reader.u8(), middle = reader.u8(), last = reader.u8();
		return [sign(way & 1, (first << 4) + (middle >> 4)), sign(way & 2, ((middle & 15) << 8) + last)];
	}
	return [sign(way & 1, reader.u16()), sign(way & 2, reader.u16())];
}

function joined(tables: Map<string, Uint8Array>): Uint8Array {
	const names = [...tables.keys()].sort(), power = Math.floor(Math.log2(names.length));
	const start = 12 + names.length * 16, whole = names.reduce((sum, name) => sum + ((tables.get(name)!.length + 3) & ~3), start);
	const font = new Uint8Array(whole), view = new DataView(font.buffer);
	view.setUint32(0, 0x00010000);
	view.setUint16(4, names.length);
	view.setUint16(6, 2 ** power * 16);
	view.setUint16(8, power);
	view.setUint16(10, (names.length - 2 ** power) * 16);
	let at = start;
	names.forEach((name, index) => {
		const table = tables.get(name)!, entry = 12 + index * 16;
		font.set(table, at);
		for (let letter = 0; letter < 4; letter++) font[entry + letter] = name.charCodeAt(letter);
		let sum = 0;
		for (let word = at; word < at + table.length; word += 4) sum = (sum + view.getUint32(word)) >>> 0;
		view.setUint32(entry + 4, sum);
		view.setUint32(entry + 8, at);
		view.setUint32(entry + 12, table.length);
		at += (table.length + 3) & ~3;
	});
	return font;
}
