import path from "node:path";
import { decodeText, previewWorkbook, runShelfParseWorker } from "./persistent-room-shelf-reading.js";
import { withPrivateCopy } from "./persistent-room-workspace-tools.js";
import { comparesAsText } from "./room-file-versions.js";

/**
 * A file's words, one line each, for what the page shows of it in small: the look inside on its card, and what changed
 * between two versions. Read by the same workers, under the same limits, as the room's own reading of the file.
 */

/** Between a table's cells in one line; the page splits on it. */
export const CELL_BREAK = "\t";
const MOST_SHEETS = 5;
const MOST_LINES = 5_000;
/** How much of a file a look inside needs. */
const PEEK_LINES = 14;
const PEEK_COLUMNS = 6;

/** A Markdown table's row from the workbook reader as its cells; null for any other line of it. */
function cellsOf(line: string): string[] | null {
	if (!line.startsWith("| ") || /^\|(?: -{3} \|)+$/.test(line)) return null;
	return line.slice(1, line.endsWith("|") ? -1 : undefined).split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|").replaceAll(CELL_BREAK, " "));
}

async function workbookLines(bytes: Buffer, name: string, most: { rows: number; columns: number; sheets: number }, signal?: AbortSignal): Promise<string[]> {
	const lines: string[] = [];
	for (let sheet = 1, sheets = 1; sheet <= Math.min(sheets, most.sheets) && lines.length < MOST_LINES; sheet += 1) {
		const { text, details } = await previewWorkbook(bytes, name, { sheet, maxRows: most.rows, maxColumns: most.columns }, signal);
		sheets = typeof details.sheetCount === "number" ? details.sheetCount : 1;
		if (sheets > 1 && most.sheets > 1) lines.push(String(details.sheet ?? `Sheet ${sheet}`));
		for (const line of text.split("\n")) {
			const cells = cellsOf(line);
			if (cells) lines.push(cells.join(CELL_BREAK).trimEnd());
		}
	}
	return lines;
}

/** The kinds a look inside is asked of the server for; the page reads pictures, PDFs and plain text by itself. */
export const peeksHere = (name: string): boolean => [".docx", ".xlsx", ".pptx", ".potx"].includes(path.extname(name).toLowerCase());

/** The file's words, or null for a kind that has none to compare: a picture, say. Throws as its reader does when it can't be read. */
export async function wordsOf(bytes: Buffer, name: string, signal?: AbortSignal, small = false): Promise<string[] | null> {
	const kind = path.extname(name).toLowerCase().replace(".potx", ".pptx");
	if (kind === ".xlsx") return workbookLines(bytes, name, small ? { rows: PEEK_LINES, columns: PEEK_COLUMNS, sheets: 1 } : { rows: 500, columns: 50, sheets: MOST_SHEETS }, signal);
	if (kind === ".docx" || kind === ".pptx" || kind === ".pdf") {
		const { text } = await withPrivateCopy(path.basename(name), bytes, (copy) => runShelfParseWorker(copy, kind.slice(1) as "docx" | "pptx" | "pdf"));
		const lines = text.split(/\r?\n/).filter((line) => line.trim());
		return lines.slice(0, small ? PEEK_LINES : MOST_LINES);
	}
	return comparesAsText(name) ? decodeText(bytes).split(/\r?\n/).slice(0, MOST_LINES) : null;
}

// A look inside is asked for each time a card comes into view: kept by the file and its save.
const PEEKS_KEPT = 200;
const peeks = new Map<string, Promise<string[] | null>>();

/** The first lines of a file, read once for each save of it. `save`: what tells one save of it from another. */
export function peekInto(save: string, name: string, read: () => Promise<Buffer>): Promise<string[] | null> {
	const known = peeks.get(save);
	if (known) return known;
	const made = read().then((bytes) => wordsOf(bytes, name, undefined, true));
	peeks.set(save, made);
	made.catch(() => peeks.delete(save));
	if (peeks.size > PEEKS_KEPT) peeks.delete(peeks.keys().next().value as string);
	return made;
}
