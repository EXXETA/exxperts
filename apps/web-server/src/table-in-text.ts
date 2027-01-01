/**
 * The table a text is: what a room writes under an Excel file's name, which the app makes into a real one
 * (table-as-workbook.ts). The page reads this too, through files-asked.ts, so nothing here needs the server.
 */
import type { Sheet, SheetCell } from "./room-jobs/sheet-file";
import { cellsNamed } from "./cells-named";
import { putFormulasRight } from "./table-formulas";

/** Above this the text is no table somebody wrote by hand, and reading it would hold the app. */
const TEXT_MAX = 2_000_000;

/** The rows of a text with `separator` between cells, a cell in quotes holding whatever it likes; undefined where a quote never ends. */
function rowsOf(text: string, separator: string): string[][] | undefined {
	const rows: string[][] = [[]];
	let cell = "", quoted = false, began = false, blank = true;
	for (let at = 0; at < text.length; at++) {
		const letter = text[at]!;
		if (quoted) {
			if (letter !== '"') cell += letter;
			else if (text[at + 1] === '"') cell += text[++at];
			else quoted = false;
		} else if (letter === '"' && blank && !began) {
			quoted = began = true;
			cell = "";
		} else if (letter === separator || letter === "\n") {
			rows.at(-1)!.push(cell.trim());
			cell = "";
			began = false;
			blank = true;
			if (letter === "\n") rows.push([]);
		} else {
			cell += letter;
			// Kept as it grows: a cell of a whole text would be looked through again at each quote in it.
			if (blank && letter.trim()) blank = false;
		}
	}
	if (quoted) return undefined;
	rows.at(-1)!.push(cell.trim());
	return rows;
}

const isWritten = (row: readonly string[]): boolean => row.some(Boolean);
/** How many formulas name a cell in their own row, as "=B4*C4" does in row 4. */
const inTheirRow = (rows: readonly string[][]): number => rows.reduce((sum, row, at) => sum + row.filter((cell) => cell.startsWith("=") && cellsNamed(cell).some(({ rows: [from, to] }) => from === at + 1 && to === at + 1)).length, 0);
/** How many sums end in the line right above them, as a total's does. */
const endsAbove = (rows: readonly string[][]): number => {
	let above = 0;
	return rows.reduce((sum, row, at) => {
		const last = above, found = row.filter((cell) => /^=\s*SUM\(/i.test(cell) && cellsNamed(cell).some(({ rows: [from, to] }) => from < to && to >= last && to <= at)).length;
		if (isWritten(row)) above = at + 1;
		return sum + found;
	}, 0);
};
/** The rows without the empty lines, which stay where formulas count them: "=SUM(B2:B5)" names the row after one by its place in the file. */
function withoutGaps(rows: readonly string[][]): string[][] {
	const written = rows.filter(isWritten);
	if (written.length === rows.length || !written.some((row) => row.some((cell) => cell.startsWith("=")))) return written;
	return (inTheirRow(rows) - inTheirRow(written) || endsAbove(rows) - endsAbove(written)) >= 0 ? [...rows] : written;
}

const SIGN = String.raw`(?:CHF|EUR|USD|GBP|Fr\.|[$€£])`;
/** "1.200,50" and "1200,50", as most of Europe writes them. */
const COMMA_AMOUNT = new RegExp(String.raw`^(-?(?:${SIGN}\s?)?-?)(\d{1,3}(?:[.'’\s]\d{3})+|\d+)(?:,(\d{1,10}))?(\s?${SIGN})?$`);
const COMMA_CENTS = new RegExp(String.raw`^-?(?:${SIGN}\s?)?-?(?:\d{1,3}(?:[.'’\s]\d{3})+|\d+),\d\d(?:\s?${SIGN})?$`), DOT_CENTS = new RegExp(String.raw`^-?(?:${SIGN}\s?)?-?[\d,'’]+\.\d{1,2}(?:\s?${SIGN})?$`);
/** "1.200 €" is twelve hundred, but "1.759 €" may be the price of a litre and "0.329 €" that of a kilowatt hour. */
const EURO_DOT = /^-?\d{1,3}(?:\.\d{3})+\s?(?:€|EUR)$/, SURELY_THOUSANDS = /^-?(?:\d{2,3}\.\d{3}|\d\.\d00|\d{1,3}(?:\.\d{3}){2,})\s?(?:€|EUR)$/;
const COMMA_TENTH = /^-?\d+,\d$/, COUNTS_CELLS = /\bCOUNT\w*\([^()]*\)/gi;
/** The columns in which "1.200 €" can only be an amount of money: beside a whole "450 €", or round or large itself. */
function eurosWritten(rows: readonly string[][]): Set<number> {
	const columns = rows[0]!.map((_, column) => rows.map((row) => row[column] ?? ""));
	return new Set(columns.flatMap((cells, column) => {
		const dotted = cells.filter((cell) => EURO_DOT.test(cell));
		return dotted.length > 0 && !dotted.some((cell) => /^-?0/.test(cell)) && (dotted.every((cell) => SURELY_THOUSANDS.test(cell)) || cells.some((cell) => /^-?\d{3}\s?(?:€|EUR)$/.test(cell))) ? [column] : [];
	}));
}
/** The columns with "7,5" that a formula works with: there it is seven and a half, elsewhere it may be the seventh and the fifth. Counting them is no work with them. */
function tenthsCounted(rows: readonly string[][]): Set<number> {
	const tenths = new Set(rows.flatMap((row) => row.flatMap((cell, column) => (COMMA_TENTH.test(cell) ? [column] : []))));
	const named = rows.flat().filter((cell) => cell.startsWith("=")).flatMap((cell) => cellsNamed(cell.replace(COUNTS_CELLS, "")));
	return new Set([...tenths].filter((column) => named.some(({ columns: [from, to] }) => from <= column + 1 && column + 1 <= to)));
}
/** Amounts written with a comma as Excel counts them. Only where the table writes them so: "1.200" is 1200 beside "450,50", and else it may be 1.2. Euros and tenths say so for their own column alone. */
function commasRead(rows: string[][]): string[][] {
	const cells = rows.flat().filter((cell) => !cell.startsWith("="));
	if (cells.some((cell) => DOT_CENTS.test(cell))) return rows;
	const columns = cells.some((cell) => COMMA_CENTS.test(cell)) ? null : new Set([...eurosWritten(rows), ...tenthsCounted(rows)]);
	return rows.map((row) => row.map((cell, column) => (columns && !columns.has(column) ? cell : cell.replace(COMMA_AMOUNT, (whole, before: string, digits: string, cents?: string, after?: string) => (/^0\d|^0\./.test(digits) ? whole : `${before}${digits.replace(/[^\d]/g, "")}${cents ? `.${cents}` : ""}${after ?? ""}`)))));
}

/** "Rent: 1200", line after line: a name and what it comes to. Only amounts and formulas, so that a text with colons is none. */
const NAMED_AMOUNT = new RegExp(String.raw`^\s*(?:[-*•]\s+)?([^:=\d\n][^:=\n]{0,80}?)\s*:\s*(=.+|-?(?:${SIGN}\s?)?-?\d[\d.,'’]*(?:\s?${SIGN})?)\s*$`);
function namedAmounts(lines: readonly string[]): string[][] | undefined {
	if (lines.length < 2) return undefined;
	// A long row of spaces would be tried from each of them.
	const rows = lines.map((line) => (/\s{200}/.test(line) ? null : NAMED_AMOUNT.exec(line)));
	return rows.every((row) => row !== null) ? rows.map((row) => [row[1]!.trim(), row[2]!.trim()]) : undefined;
}

const MARKDOWN_LINE = /^\s*\|.*\|\s*$/, MARKDOWN_RULE = /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/;
function markdownRows(lines: readonly string[]): string[][] | undefined {
	if (!lines.every((line) => MARKDOWN_LINE.test(line)) || !MARKDOWN_RULE.test(lines[1] ?? "")) return undefined;
	return lines.filter((_, at) => at !== 1).map((line) => line.trim().slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|").replace(/^\*\*(.+)\*\*$/, "$1")));
}

/** A number as a number, so that it adds up. "007" and a card's 16 digits stay what was written. */
const valueOf = (cell: string): SheetCell => (/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/.test(cell) ? Number(cell) : cell || null);

/**
 * Every row as long as the head, or shorter at its end: a formula with a comma that isn't in quotes shows here. The cell
 * over the names may be empty (",Jan,Feb"), and a line of its own such as "Fixed costs" may head the rows below it.
 */
function isTable([head, ...rows]: readonly string[][]): boolean {
	if (!head || head.length < 2 || !head.slice(1).every(Boolean) || !rows.every((row) => row.length <= head.length)) return false;
	return rows.filter((row) => row.length > 1).length > rows.filter((row) => row.length === 1).length;
}

/** The table this text is, its first row as the head where it is one; undefined where it is no table, such as lines of prose with commas. */
export function tableIn(text: string): Sheet | undefined {
	const plain = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").trim();
	if (!plain || plain.length > TEXT_MAX) return undefined;
	const lines = plain.split("\n").filter((line) => line.trim());
	const read = [markdownRows(lines), ...["\t", ";", ","].map((separator) => rowsOf(plain, separator)), namedAmounts(lines)];
	const found = read.find((each) => each && isTable(each.filter(isWritten)));
	return found && putFormulasRight(commasRead(withoutGaps(found)), valueOf);
}

/** Whether a write under this name is made into an Excel file. */
export const makesWorkbook = (file: string, content: unknown): boolean => /\.xlsx$/i.test(file.trim()) && typeof content === "string" && tableIn(content) !== undefined;
