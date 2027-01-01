import fs from "node:fs";
import type { Readable } from "node:stream";

// RFC 8187's attr-char: the only bytes a filename* value carries as they are; it carries every other as %XX.
const ATTR_CHAR = /^[A-Za-z0-9!#$&+.^_`|~-]$/;

/**
 * A download's content-disposition, naming its file. Node refuses a header with a letter past U+00FF, such as the dash
 * and quotes Word writes, so such a name goes as its UTF-8 bytes in filename* (RFC 6266 with RFC 8187), beside a plain
 * one with "_" for each such letter. Quotes, backslashes and control characters are taken out first, so the name never
 * leaves its quotes or adds to the header.
 */
export function attachmentNamed(name: string): string {
	const basename = name.replace(/["\\]/g, "").replace(/[\x00-\x1f\x7f]/g, "");
	if (/^[\x20-\x7e]*$/.test(basename)) return `attachment; filename="${basename}"`;
	const encoded = Array.from(Buffer.from(basename, "utf8"), (byte) => {
		const char = String.fromCharCode(byte);
		return ATTR_CHAR.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
	}).join("");
	return `attachment; filename="${basename.replace(/[^\x20-\x7e]/gu, "_")}"; filename*=UTF-8''${encoded}`;
}

/** The file's bytes as a stream once it is open; null when it is gone or can't be opened, whose error would name its path. */
export async function openedFile(file: string): Promise<Readable | null> {
	try {
		return (await fs.promises.open(file, "r")).createReadStream();
	} catch {
		return null;
	}
}
