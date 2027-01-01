import path from "node:path";

/**
 * What a page's bytes say: a text in the letters it is written in, and the words of a document that a link leads to.
 */

/** The start of a page, where it names its letters. */
const NAMED_WITHIN = 4_096;
/** What a document may weigh: more than a page, as timetables and reports do. */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

/** Types a document comes as, and the ones that say nothing of what comes. */
export const mayBeDocument = (contentType: string): boolean => /pdf|openxmlformats|msword|ms-excel|ms-powerpoint|octet-stream|x-download|force-download|\/zip/.test(contentType);
/** Whether these first bytes are a PDF's or those of an Office file, which is a zip. */
export const beginsAsDocument = (head: Buffer): boolean => head.subarray(0, 5).toString("latin1") === "%PDF-" || head.subarray(0, 4).toString("latin1") === "PK\x03\x04";

/**
 * A page as text. Its letters are named by its first bytes, its address's answer, or itself, in the order a browser asks.
 * Read as UTF-8 whatever it said, an older page lost every accent and umlaut.
 */
export async function decodePage(bytes: Buffer, contentType: string): Promise<string> {
	const mark = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? "utf-8" : undefined;
	const named = mark ?? /charset\s*=\s*["']?\s*([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]{0,200}charset\s*=\s*["']?\s*([\w-]+)|<\?xml[^>]{0,100}encoding\s*=\s*["']([\w-]+)/i.exec(bytes.subarray(0, NAMED_WITHIN).toString("latin1"))?.slice(1).find(Boolean);
	// Many a page names UTF-8 and isn't, so that is judged by its bytes like one that names nothing. The same names stand for Windows-1252 in a browser.
	if (named && !/^(?:utf-?8|us-ascii|iso-?8859-?1|latin-?1|windows-1252)$/i.test(named)) {
		try {
			return new TextDecoder(named).decode(bytes);
		} catch {
			// No letters this computer knows by that name.
		}
	}
	const { decodeText } = await import("../../../apps/web-server/src/persistent-room-shelf-reading.js");
	return decodeText(bytes).replace(/^\ufeff/, "");
}

export type DocumentWords = { kind: string; title: string; text: string; pages: number | null; cut: boolean } | { unreadable: string };

/**
 * The words of a PDF, Word, PowerPoint or Excel file behind an address, or null for anything else. Read by the workers
 * that read a room's own files, in a process of their own with their limits, and nothing of it is kept.
 */
export async function documentWords(bytes: Buffer, url: string, signal?: AbortSignal): Promise<DocumentWords | null> {
	const { runShelfParseWorker, shelfPdfExtractionIsBlank, sniffShelfFileBuffer, workbookTable } = await import("../../../apps/web-server/src/persistent-room-shelf-reading.js");
	let title = path.posix.basename(new URL(url).pathname);
	try {
		title = decodeURIComponent(title);
	} catch {
		// Shown as it stands.
	}
	const { kind } = sniffShelfFileBuffer(bytes, title);
	if (kind !== "pdf" && kind !== "docx" && kind !== "pptx" && kind !== "xlsx") return null;
	try {
		if (kind === "xlsx") {
			const { text, truncated } = await workbookTable(bytes, "sheet.xlsx", signal);
			return { kind, title, text, pages: null, cut: truncated };
		}
		const { withPrivateCopy } = await import("../../../apps/web-server/src/persistent-room-workspace-tools.js");
		const { text, pages, truncated } = await withPrivateCopy(`page.${kind}`, bytes, (copy) => runShelfParseWorker(copy, kind));
		if (shelfPdfExtractionIsBlank(kind, text)) return { unreadable: "it is a PDF of pictures, a scan most likely, with no text in it" };
		return { kind, title, text: text.trim(), pages, cut: truncated };
	} catch (error) {
		return { unreadable: error instanceof Error ? error.message : String(error) };
	}
}
