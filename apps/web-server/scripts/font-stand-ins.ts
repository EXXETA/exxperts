// Fonts nobody has, for the checks of how documents are drawn: every letter is one solid block as wide as it is tall,
// so a line drawn with one is told from any real font's by its ink, and "é" is put together from two parts as real
// fonts put it together.

const cat = (...parts: (Buffer | number[])[]) => Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
const u16 = (...values: number[]) => cat(...values.map((value) => [(value >> 8) & 255, value & 255]));
const u32 = (...values: number[]) => cat(...values.map((value) => u16(value >>> 16, value & 0xffff)));
const padded = (bytes: Buffer) => cat(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));

export type BlockFont = { family: string; style?: "Regular" | "Bold" | "Italic" | "Bold Italic"; group?: string; weight?: number; /** The maker lets no copy leave the computer. */ restricted?: boolean };

const UNITS = 1000;

/** A block from the line up to `height`, its first corner rounded so the outline has a point off the curve. */
function block(height: number, from = 0): Buffer {
	const flags = [1, 1, 1, 0, 1], xs = [20, 940, 0, -900, -40], ys = [from, 0, height - from, 0, -20];
	return cat(u16(1, 20, from, 960, height), u16(4), u16(0), flags, u16(...xs), u16(...ys));
}

/** The tables of one face, by name. */
function faceTables({ family, style = "Regular", group, weight, restricted }: BlockFont): Record<string, Buffer> {
	const bold = style.includes("Bold"), italic = style.includes("Italic");
	// 0 nothing, 1 the space, 2 a letter, 3 a mark, 4 a letter and a mark together.
	const together = cat(u16(0xffff, 20, 0, 960, 1000), u16(0x0023, 2, 0, 0), u16(0x0003, 3, 0, 0));
	const glyphs = [block(300), Buffer.alloc(0), block(800), block(1000, 850), together].map(padded);
	const starts = [0];
	for (const glyph of glyphs) starts.push(starts.at(-1)! + glyph.length);
	const spans: [number, number, number][] = [[0x20, 0x20, 1], [0x21, 0x7e, 2], [0xe9, 0xe9, 4]];
	const groups = spans.flatMap(([first, last, glyph]) => Array.from({ length: last - first + 1 }, (_, index) => u32(first + index, first + index, glyph)));
	const segments = [...spans.flatMap(([first, last, glyph]) => Array.from({ length: last - first + 1 }, (_, index) => [first + index, glyph] as const)), [0xffff, 0] as const];
	const count = segments.length, power = 2 ** Math.floor(Math.log2(count));
	const narrow = cat(u16(count * 2, power * 2, Math.log2(power), (count - power) * 2), u16(...segments.map(([code]) => code)), u16(0), u16(...segments.map(([code]) => code)), u16(...segments.map(([code, glyph]) => (glyph - code) & 0xffff)), u16(...segments.map(() => 0)));
	const cmap = cat(u16(0, 2), u16(3, 1), u32(20), u16(3, 10), u32(20 + 6 + narrow.length), u16(4, 6 + narrow.length, 0), narrow, u16(12, 0), u32(16 + groups.length * 12, 0, groups.length), ...groups);
	const names: [number, string][] = [[1, family], [2, style], [3, `${family} ${style}`], [4, style === "Regular" ? family : `${family} ${style}`], [5, "Version 1.0"], [6, `${family}-${style}`.replaceAll(" ", "")], ...(group ? [[16, group] as [number, string]] : [])];
	const words = names.map(([, text]) => Buffer.from(text, "utf16le").swap16());
	let at = 0;
	const name = cat(u16(0, names.length, 6 + names.length * 12), ...names.map(([kind], index) => { const row = u16(3, 1, 0x409, kind, words[index]!.length, at); at += words[index]!.length; return row; }), ...words);
	const os2 = cat(u16(4, UNITS, weight ?? (bold ? 700 : 400), 5, restricted ? 2 : 0), Buffer.alloc(20), u16(0), Buffer.alloc(10), u32(1, 0, 0, 0), Buffer.from("TEST"), u16((bold ? 32 : 0) | (italic ? 1 : 0) | (bold || italic ? 0 : 64), 0x20, 0xe9, 800, 0xff38, 0, 1000, 200), u32(1, 0), u16(500, 700, 0, 0x20, 1));
	return {
		"OS/2": os2,
		cmap,
		glyf: cat(...glyphs),
		head: cat(u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5), u16(0, UNITS), Buffer.alloc(16), u16(0, 0, UNITS, UNITS), u16((bold ? 1 : 0) | (italic ? 2 : 0), 8, 2, 1, 0)),
		hhea: cat(u32(0x00010000), u16(1000, 0xff38, 0, UNITS, 0, 0, UNITS, 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length)),
		hmtx: u16(...glyphs.flatMap((_, index) => [UNITS, index === 1 ? 0 : 20])),
		loca: u32(...starts),
		maxp: cat(u32(0x00010000), u16(glyphs.length, 5, 1, 10, 2, 1, 0, 0, 0, 0, 0, 0, 2, 1)),
		name,
		post: cat(u32(0x00030000), Buffer.alloc(28)),
	};
}

function directory(tables: Record<string, Buffer>, start: number): { head: Buffer; body: Buffer } {
	const tags = Object.keys(tables).sort(), power = Math.floor(Math.log2(tags.length)), head = [u32(0x00010000), u16(tags.length, 2 ** power * 16, power, (tags.length - 2 ** power) * 16)], body: Buffer[] = [];
	let at = start + 12 + tags.length * 16;
	for (const tag of tags) {
		const whole = padded(tables[tag]!);
		let sum = 0;
		for (let word = 0; word < whole.length; word += 4) sum = (sum + whole.readUInt32BE(word)) >>> 0;
		head.push(Buffer.from(tag), u32(sum, at, tables[tag]!.length));
		body.push(whole);
		at += whole.length;
	}
	return { head: cat(...head), body: cat(...body) };
}

/** One font file. */
export function blockFont(font: BlockFont): Buffer {
	const { head, body } = directory(faceTables(font), 0);
	return cat(head, body);
}

/** Several faces in one file, as Windows and macOS keep some of theirs (.ttc). */
export function blockCollection(fonts: BlockFont[]): Buffer {
	const starts: number[] = [], faces: Buffer[] = [];
	let at = 12 + fonts.length * 4;
	for (const font of fonts) {
		starts.push(at);
		const { head, body } = directory(faceTables(font), at), face = cat(head, body);
		faces.push(face);
		at += face.length;
	}
	return cat(Buffer.from("ttcf"), u32(0x00010000, fonts.length, ...starts), ...faces);
}

/** A font as a document carries it: an Embedded OpenType header, then the font, scrambled as Office scrambles it. */
export function embeddedFont(font: Buffer, packed = false): Buffer {
	const words = (text: string) => { const bytes = Buffer.from(text, "utf16le"), length = Buffer.alloc(2); length.writeUInt16LE(bytes.length); return cat(length, bytes, u16(0)); };
	const head = Buffer.alloc(82);
	head.writeUInt32LE(font.length, 4);
	head.writeUInt32LE(0x00020001, 8);
	head.writeUInt32LE(0x10000000 | (packed ? 4 : 0), 12);
	head.writeUInt16LE(0x504c, 34);
	const whole = cat(head, words("Blocks"), words("Regular"), words("1"), words("Blocks"), u16(0), font.map((byte) => byte ^ 0x50) as Buffer);
	whole.writeUInt32LE(whole.length, 0);
	return whole;
}

/** The block font "Blocks Packed" in the packed form (MicroType Express) PowerPoint for Windows writes, made once by a script of our own. */
export const PACKED_BLOCKS = Buffer.from(
	"AxAAAAADtAADuAAFXArFhzc5bPVnKipb0/Ho+kRJRVXXVJYuOmIybHAQQDEk6r55KXpJFUASCNS7+TkFI/uBEqecIOaV6GvwGAs9i2X7NRP9HIVbIOg9rJ6UJACqlr5LRuIBQRsokDDS5mwEC/CEiNTcDM2uhFC2uRJFaGE6OWVRZAkDBQYzaFo9q1Dc4VAjUke2ZdpCl14qcc1ybF/Jr46zYwfKavxsGrKCYxd71b6mVjqd6VQRQEuAFUFFCEtC/ygYB5XFPHAVSPkWIIQLYLADQkQSMEAG7ku7/Nw3x7x/xH852Z25ZYFy1nHotoupMpOpeeH385QXkKRkSTTTSTRTQU7M6M5M4MzMyMxMwK/K+K9L8LDLCLBLAMbMaMZMeLIZQcacYcCcAbwyIyUyQuMuIj5oRdJdBo5oxf5fxfJfB1J1Bnpnhl4lwrhmg/Q/A9Q9LQ2gnPCNAjAhPOeVr7XTtnTa6Zc8pywITPhbCPaC0MDoVYXIXbNQXQXweQe2otTZizMEulYjvxiYcWuPDfF7OtQHFN32ODWmiXC9wWxP3EJgtgc7sNfBwseMcKVSfDKZBGg8o5WYXeAPIK+9d/2qBLHqwImPFioL+LFRX2WBrmykAObAQE5sBAu/ofRv6EE93QdcWtPiQI08B/nNAXFzQCpazi+NZxHxktakgk1fC4NXwuLV8N6BfFlAvgNQLoTS10Na13XC0Od1oc0toc4loc1bQ5cbQ51bQ5UbQ5tbQZVrQJpqAJcZAJxJAJhZAJXSAUJFsSQ0KhIBL5JSAUlK9kpC7JSEiSkm8lKS6QglYrEFJToKSsQUk3IpKgRSX0ikKmapAtAlKBArBDuqkB0NIik0EUtn7QjdFruzkXIse4RajV5K28lNPhpqcNNXhpr4av8NavDTZw1W7kcsxucNN3hrf4arZzHLMcHDTh4acnDSCmcRzG4acvDTm4aY/DSYwKTOBXXghGPU9d2wVWToyyHpXV1Z7PRfLKX+GVgqjsnuX93fqOxTKEpW/UkLteK6nectzlTzJfh6STYS4GndIEkoZogf0Ml2ySLUk0NTpYdnGtGTpZZ7HPC5uo45FmM3M1RCxGJpqLFMpFVRCojMzgQeRoqhUSGzbk6ihjTj3qoOgOwyC1BeG0aQTTNlaO7XVTDAovNclg8FsFsQwQoQuz+rkbi6EtwSWFoCznaAab7XY9rIGbE/DC6GvL2bT1blAx16bzwq3mbi5TnV47Al0W8eZwwZUoM7CQYh09pWuxMAAAAAAAAAAAA=",
	"base64",
);
