/**
 * What the rows a room wrote for an Excel file mean, where its formulas and its rows don't fit together. A small AI wrote
 * "Rent,1200 / Food,450 / Phone,40 / Total,=SUM(B2:B4)": it counted a head row that it hadn't written, so the rent was the
 * head, the total counted itself, and the file said 0 while the answer said 1690.
 *
 * Read by the page too (table-in-text.ts), so nothing here needs the server.
 */
import { cellsNamed, countsItself } from "./cells-named";
import type { Sheet, SheetCell } from "./room-jobs/sheet-file";

const isFormula = (cell: SheetCell | undefined): cell is string => typeof cell === "string" && cell.startsWith("=") && cell.length > 1;
/** "2024" over a column is a year, not an amount. */
const isYear = (cell: SheetCell | undefined): boolean => typeof cell === "number" && Number.isInteger(cell) && cell >= 1900 && cell <= 2100;

const CURRENCY = String.raw`(?:CHF|EUR|USD|GBP|Fr\.|[$€£])`;
const AMOUNT = new RegExp(String.raw`^(-)?(${CURRENCY})?\s?(-)?((?:\d{1,3}(?:[,'’]\d{3})+|\d{1,15})(?:\.\d{1,10})?)\s?(${CURRENCY})?$`);
/** "$1,200.50" as a number with what stood beside it. Excel leaves such words out of a sum without a sign of it. */
function amountIn(cell: SheetCell): { value: number; currency?: string } | null {
	const [, minus, before, minusToo, digits, after] = typeof cell === "string" ? AMOUNT.exec(cell) ?? [] : [];
	if (!digits || /^0\d/.test(digits) || (before && after)) return null;
	const value = Number(digits.replace(/[,'’]/g, ""));
	return { value: minus || minusToo ? -value : value, ...(before ?? after ? { currency: before ?? after } : {}) };
}

/** Moves every cell a formula names up by one row. */
const oneRowUp = (formula: string): string => formula.split(/("[^"]*")/).map((part, at) => (at % 2 === 1 ? part : part.replace(/(?<![\w.!'])(\$?[A-Z]{1,3}\$?)(\d{1,7})(?![\w(!])/gi, (whole, column: string, row: string) => (Number(row) > 1 ? `${column}${Number(row) - 1}` : whole)))).join("");

const OWN_COLUMN = /^=\s*SUM\(\s*(\$?[A-Z]{1,3}\$?)(\d{1,7})\s*:\s*(\$?[A-Z]{1,3}\$?)(\d{1,7})\s*\)$/i;
/** Only the total of all lines: "Total income" and "Summe Ausgaben" leave some out on purpose. */
const TOTAL = /^\W*(?:(?:grand |overall )?total|sum|gesamt(?:summe|betrag)?|summe|somme|suma|somma|totale)(?: g[ée]n[ée]rale?)?\W*(?:(?:CHF|EUR|USD|GBP)\W*)?$/iu;
/** "Total costs", "Total hours", "Total 2026": of all lines too, where nothing else in the column adds any up. */
const TOTAL_OF_ALL = /^\W*(?:total|gesamt|summe|suma|somma|totale)\W+(?:(?:der|de|des|di|of)\W+)?(?:amounts?|costs?|hours?|betrag|kosten|stunden|montant|coûts?|heures|importe|costes?|horas|importo|costi|ore|ttc|ht|\d{4})\W*$/iu;

/** The rows with a number above this one in its column, by their place in the file: up to the head, or to a formula, which may be a subtotal. Words and empty cells between them count for nothing, as in a sum. */
function linesAbove(rows: readonly SheetCell[][], at: number, column: number, top: number): { from: number; lines: number[] } {
	const lines: number[] = [];
	let row = at;
	while (row > 0 && !isFormula(rows[row - 1]![column] ?? null)) if (typeof rows[--row]![column] === "number") lines.push(row + top);
	return { from: row + top, lines: lines.reverse() };
}

/** A sum of its own column that counts itself can't be worked out. From the first line on it was meant for all of them, and ends above itself; from a later one on, or with a formula among them, nobody can tell, and it stays for the room to put right. Any other stays as it was written. */
function totalOf(rows: readonly SheetCell[][], at: number, column: number, top: number): string {
	const formula = rows[at]![column] as string, [, first, , second] = OWN_COLUMN.exec(formula) ?? [];
	if (!first || !countsItself(formula, column + 1, at + top)) return formula;
	const { columns, rows: [from] } = cellsNamed(formula)[0]!, begins = Math.max(from, top), above = linesAbove(rows, at, column, top);
	if (columns.some((each) => each !== column + 1) || !above.lines.length || begins > above.lines[0]! || begins < above.from) return formula;
	return `=SUM(${first}${begins}:${second}${at + top - 1})`;
}

/** What the room is told of a total that leaves lines out, as it may not have meant to. The file keeps it as it was written: "Deposit already paid" is left out on purpose. */
export function totalsLeavingOut({ rows, noHead }: Sheet): string[] {
	const top = noHead ? 1 : 2, letters = (column: number): string => (column < 26 ? "" : letters(Math.floor(column / 26) - 1)) + String.fromCharCode(65 + (column % 26));
	return rows.flatMap((row, at) => row.flatMap((cell, column) => {
		const name = String(row[0] ?? ""), above = isFormula(cell) && OWN_COLUMN.test(cell) ? linesAbove(rows, at, column, top).lines : [];
		if (!above.length || !(TOTAL.test(name) || (TOTAL_OF_ALL.test(name) && rows.every((other, place) => place === at || !isFormula(other[column] ?? null))))) return [];
		const { columns, rows: [from, to] } = cellsNamed(cell as string)[0]!, where = `The total in ${letters(column)}${at + top}`;
		if (columns[0] !== column + 1) return [];
		if (columns[1] !== column + 1) return from === to && from !== at + top && above.length > 1 ? [`${where} adds up row ${from} alone.`] : [];
		const out: Array<[number, number]> = [];
		for (const line of above) if (line < from || line > to) out.at(-1)?.[1] === line - 1 ? (out.at(-1)![1] = line) : out.push([line, line]);
		return out.length > 0 ? [`${where} leaves out ${out.map(([one, two]) => (one === two ? `row ${one}` : `rows ${one} to ${two}`)).join(" and ")}.`] : [];
	}));
}

/** The sheet of these rows. `valueOf`: a cell as what it is, a number as one. */
export function putFormulasRight(written: readonly string[][], valueOf: (cell: string) => SheetCell): Sheet {
	const all = written.map((row) => row.map(valueOf)), width = written[0]!.length;
	const anyFormula = (rows: readonly SheetCell[][], fits: (formula: string, column: number, at: number) => boolean): boolean => rows.some((row, at) => row.some((cell, column) => isFormula(cell) && fits(cell, column, at)));
	// ---- the head: words, or years. A number or a formula in it is a first line that has none above.
	const amounts = all[0]!.filter((cell, column) => column > 0 && (typeof cell === "number" || isFormula(cell) || (typeof cell === "string" && amountIn(cell) !== null)));
	const noHead = amounts.length > 0 && (!amounts.every(isYear) || (amounts.length === 1 && anyFormula(all, (formula, column, at) => countsItself(formula, column + 1, at + 1) || cellsNamed(formula).some(({ rows }) => rows[0] === 1))));
	let rows = noHead ? all : all.slice(1);
	const top = noHead ? 1 : 2;
	// "Rent,2000" or "What,2025": where a total counts itself, nobody can tell whether the first line belongs to it.
	const unsure = amounts.length === 1 && isYear(amounts[0]) && anyFormula(all, (formula, column, at) => countsItself(formula, column + 1, at + 1));
	// Written as if there were a head: a total counts itself, or a line names one after the last. Not where a formula is right as it stands: it names the first line, or its own.
	if (noHead && !unsure && anyFormula(rows, (formula, column, at) => countsItself(formula, column + 1, at + 1) || cellsNamed(formula).some(({ rows: [from, to] }) => from === to && to === rows.length + 1))
		&& !anyFormula(rows, (formula, column, at) => cellsNamed(formula).some(({ rows: [from, to] }) => from === 1 || (from === to && from === at + 1 && !countsItself(formula, column + 1, at + 1))))) rows = rows.map((row) => row.map((cell) => (isFormula(cell) ? oneRowUp(cell) : cell)));
	// ---- amounts with a sign or a thousands mark count as numbers where a formula counts them
	const titles = noHead ? Array.from({ length: width }, () => "") : [...written[0]!];
	// Which columns a formula names, read once: where stretches of them begin and end.
	const steps = Array.from({ length: width + 2 }, () => 0);
	for (const row of rows) for (const cell of row) if (isFormula(cell)) for (const { columns: [from, to] } of cellsNamed(cell)) if (from <= width) { steps[from]!++; steps[Math.min(to, width) + 1]!--; }
	let naming = 0;
	for (let column = 0; column < width; column++) {
		naming += steps[column + 1]!;
		if (naming === 0) continue;
		// Two currencies in one column can't be added up: they stay as they were written.
		const signs = [...new Set(rows.map((row) => amountIn(row[column] ?? null)?.currency).filter((sign) => sign !== undefined))];
		if (signs.length > 1) continue;
		rows = rows.map((row) => row.map((cell, at) => (at === column ? amountIn(cell)?.value ?? cell : cell)));
		if (!noHead && signs[0] && !titles[column]!.includes(signs[0])) titles[column] = `${titles[column]} (${signs[0]})`;
	}
	rows = rows.map((row, at) => row.map((cell, column) => (isFormula(cell) && !unsure ? totalOf(rows, at, column, top) : cell)));
	const numbers = (column: number): boolean => rows.some((row) => typeof row[column] === "number");
	return { name: "Sheet1", columns: titles.map((title, at) => ({ title, format: numbers(at) ? "number" as const : "text" as const })), rows, ...(noHead ? { noHead: true as const } : {}) };
}
