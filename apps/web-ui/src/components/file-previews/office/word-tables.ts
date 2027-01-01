import JSZip from "jszip";
import { deckWithParts } from "./deck-package";

// Widths of tables as other programs write them, and with them many files a program wrote. The engine took them by the letter: the
// table was a line a few points wide, its words gone. It gets them the way Word writes them, which means the same.
//
// - The kind "auto" leaves the width to the columns and the words, whatever number stands beside it: Word's 0.
// - "50%" is said in fiftieths of a percent, 2500.
// - Columns of 100 twentieths of a point, less than a letter's room, only hold the place: the cells say the real widths.

/** Where a table can stand. */
const PARTS = /^word\/(?:document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;
/** A tag of a table: closing or not, its name, its attributes, and whether it closes itself. Quoted values may hold ">". */
const TAG = /<(\/?)(?:[\w.-]+:)?(tbl|tblW|gridCol|tr|tc|tcW|gridSpan)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const MOST_PLACEHOLDER = 100;
/** The width of a usual page between its margins, for columns said in percent. */
const PAGE = 9_000;

/** A place that says a width, and what Word would write there. */
interface Width { readonly from: number; readonly tag: string; word: string }
interface Table { width?: Width; readonly columns: Width[]; cells: (number | undefined)[]; found: boolean }

const said = (tag: string, name: string) => new RegExp(`[\\s:]${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1]?.trim() ?? "";
const saying = (tag: string, value: number) => tag.replace(/([\s:]w\s*=\s*)(?:"[^"]*"|'[^']*')/, `$1"${value}"`);
const percentOf = (tag: string) => Number(/^([\d.]+)%$/.exec(said(tag, "w"))?.[1] ?? NaN);

function wordWidth(tag: string): string {
	const kind = said(tag, "type"), percent = percentOf(tag);
	if (kind === "auto") return Number(said(tag, "w")) === 0 ? tag : saying(tag, 0);
	return percent >= 0 ? saying(tag, Math.round(percent * 50)) : tag;
}

function cellWidth(tag: string): number | undefined {
	const kind = said(tag, "type"), percent = percentOf(tag), width = Number(said(tag, "w"));
	if (percent >= 0) return (percent / 100) * PAGE;
	return kind === "auto" || kind === "nil" ? undefined : kind === "pct" ? (width / 5_000) * PAGE : width;
}

const onlyHolds = ({ tag }: Width) => said(tag, "w") !== "" && Number(said(tag, "w")) <= MOST_PLACEHOLDER;

function tablesOf(xml: string): Width[][] {
	const all: Table[] = [], open: Table[] = [];
	for (const match of xml.matchAll(TAG)) {
		const [tag, closing, name, , empty] = match, from = match.index, table = open.at(-1);
		if (name === "tbl" && closing) open.pop();
		else if (name === "tbl" && !empty) all.push(open[open.length] = { columns: [], cells: [], found: false });
		else if (!table) continue;
		else if (name === "tr" && closing) {
			// The first row where every column has a cell of its own that says its width.
			if (table.found || table.cells.length !== table.columns.length || !table.cells.every((width) => width !== undefined && width > MOST_PLACEHOLDER)) continue;
			table.found = true;
			if (table.columns.every(onlyHolds)) table.columns.forEach((column, at) => { column.word = saying(column.tag, Math.round(table.cells[at]!)); });
		} else if (closing) continue;
		else if (name === "tblW") table.width ??= { from, tag, word: wordWidth(tag) };
		else if (name === "gridCol") table.columns.push({ from, tag, word: tag });
		else if (name === "tr") table.cells = [];
		else if (name === "tc") table.cells.push(undefined);
		else if (table.cells.length) table.cells[table.cells.length - 1] = name === "gridSpan" ? NaN : table.cells.at(-1) ?? cellWidth(tag);
	}
	return all.map(({ width, columns }) => (width ? [width, ...columns] : columns));
}

function written(xml: string, places: { from: number; tag: string; text: string }[]): string {
	const pieces: string[] = [];
	let at = 0;
	for (const { from, tag, text } of places.sort((a, b) => a.from - b.from)) {
		pieces.push(xml.slice(at, from), text);
		at = from + tag.length;
	}
	return pieces.join("") + xml.slice(at);
}

/** A part of a Word file with its tables' widths as Word writes them. */
export const withWordWidths = (xml: string): string => written(xml, tablesOf(xml).flat().map(({ from, tag, word }) => ({ from, tag, text: word })));

/** The Word file as the engine is to read it: the same one where no table is in question. */
export async function withOpenTables(bytes: Uint8Array): Promise<Uint8Array> {
	try {
		const parts = new Map<string, Uint8Array>();
		for (const file of (await JSZip.loadAsync(bytes)).file(PARTS)) {
			const xml = await file.async("string"), open = withWordWidths(xml);
			if (open !== xml) parts.set(file.name, new TextEncoder().encode(open));
		}
		return parts.size > 0 ? deckWithParts(bytes, parts) : bytes;
	} catch {
		// The engine says what is wrong with the file.
		return bytes;
	}
}
