/** How wide and high a PNG, JPEG, GIF or WebP file is, read from its first bytes; null where they don't say. */
export function pictureSize(bytes: Buffer): { width: number; height: number } | null {
	const of = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
	try {
		if (bytes.readUInt32BE(0) === 0x89504e47) return of(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
		if (bytes[0] === 0xff && bytes[1] === 0xd8) {
			for (let at = 2; at + 9 < bytes.length;) {
				if (bytes[at] !== 0xff) { at += 1; continue; }
				const marker = bytes[at + 1]!;
				// The frame's own header, whichever way it is written: not a table, which share the range.
				if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return of(bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5));
				at += marker === 0xff ? 1 : 2 + (marker >= 0xd0 && marker <= 0xd9 ? 0 : bytes.readUInt16BE(at + 2));
			}
			return null;
		}
		if (/^GIF8[79]a/.test(bytes.toString("latin1", 0, 6))) return of(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
		if (bytes.toString("latin1", 8, 12) !== "WEBP") return null;
		const kind = bytes.toString("latin1", 12, 16);
		if (kind === "VP8X") return of(1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3));
		if (kind === "VP8L") return of(1 + (bytes.readUInt32LE(21) & 0x3fff), 1 + ((bytes.readUInt32LE(21) >> 14) & 0x3fff));
		return of(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff);
	} catch {
		return null;
	}
}
