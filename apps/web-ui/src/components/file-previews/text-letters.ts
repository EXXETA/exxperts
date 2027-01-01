/**
 * A text file's letters as the room reads them (decodeText in the server): UTF-16 where it is marked so, UTF-8, or else
 * Windows-1252, which Excel's own "CSV" has on many Windows computers. `cut`: only the file's first bytes.
 */
export function lettersOf(bytes: Uint8Array, cut = false): string {
	const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
	if (wide) return new TextDecoder(wide).decode(bytes, { stream: cut });
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: cut });
	} catch {
		// A UTF-8 file with a broken letter or two still has more that read well.
		const text = new TextDecoder().decode(bytes, { stream: cut });
		let broken = 0, whole = 0;
		for (let at = 0; at < text.length; at++) {
			const code = text.charCodeAt(at);
			if (code === 0xfffd) broken++;
			else if (code > 0x7f) whole++;
		}
		return whole >= broken ? text : new TextDecoder("windows-1252").decode(bytes);
	}
}

export const readText = async (response: Response): Promise<string> => lettersOf(new Uint8Array(await response.arrayBuffer()));
