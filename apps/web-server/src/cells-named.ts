/** Which cells a formula of a spreadsheet names. Read by the page too, so nothing here needs the server. */

/** Every cell, or stretch of cells, a formula names on its own sheet: its columns and rows, counted from 1. */
const CELLS_NAMED = /(?<![\w.!'$])\$?([A-Z]{1,3})\$?(\d{1,7})(?:\s*:\s*\$?([A-Z]{1,3})\$?(\d{1,7}))?(?![\w(!])/gi;
const columnOf = (name: string): number => [...name.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
export function cellsNamed(formula: string): Array<{ columns: [number, number]; rows: [number, number] }> {
	const order = (a: number, b: number): [number, number] => (a <= b ? [a, b] : [b, a]);
	return [...formula.replace(/"[^"]*"/g, '""').matchAll(CELLS_NAMED)].map(([, column, row, toColumn = column, toRow = row]) => ({ columns: order(columnOf(column!), columnOf(toColumn!)), rows: order(Number(row), Number(toRow)) }));
}
/** Whether the formula in this cell counts the cell itself: Excel warns of it and shows 0. */
export const countsItself = (formula: string, column: number, row: number): boolean => cellsNamed(formula).some(({ columns, rows }) => columns[0] <= column && column <= columns[1] && rows[0] <= row && row <= rows[1]);
