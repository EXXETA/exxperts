import type { Node, ResolvedPos } from "prosemirror-model";
import { type Command, type EditorState, TextSelection, type Transaction } from "prosemirror-state";
import { isTableCell, nodes } from "./markdown-schema";

/** Writing in a table: from cell to cell, and rows and columns more or fewer. A cell is one line, as Markdown has it. */

interface Place { table: Node; /** Before the table. */ at: number; row: number; column: number }

function placeOf($at: ResolvedPos): Place | null {
	for (let depth = $at.depth; depth > 1; depth--) {
		if (!isTableCell($at.node(depth))) continue;
		return { table: $at.node(depth - 2), at: $at.before(depth - 2), row: $at.index(depth - 2), column: $at.index(depth - 1) };
	}
	return null;
}

export const inTable = (state: EditorState): boolean => placeOf(state.selection.$from) !== null;

/** Before the cell of a row and column. */
function cellAt(table: Node, at: number, row: number, column: number): number {
	let place = at + 1;
	for (let each = 0; each < row; each++) place += table.child(each).nodeSize;
	place += 1;
	const inRow = table.child(row);
	for (let each = 0; each < Math.min(column, inRow.childCount - 1); each++) place += inRow.child(each).nodeSize;
	return place;
}

const intoCell = (tr: Transaction, at: number, row: number, column: number): Transaction => {
	const table = tr.doc.nodeAt(at)!;
	const place = cellAt(table, at, Math.min(row, table.childCount - 1), column);
	return tr.setSelection(TextSelection.create(tr.doc, place + 1, place + 1 + tr.doc.nodeAt(place)!.content.size)).scrollIntoView();
};

/** As many cells as the head has, each lined up as its column is. */
const emptyRow = (table: Node): Node => {
	const cells: Node[] = [];
	table.firstChild!.forEach((cell) => { cells.push(nodes.table_cell.create({ align: cell.attrs.align })); });
	return nodes.table_row.create(null, cells);
};

export const addRow: Command = (state, dispatch) => {
	const place = placeOf(state.selection.$from);
	if (!place) return false;
	const { table, at, row, column } = place;
	const after = cellAt(table, at, row, 0) - 1 + table.child(row).nodeSize;
	dispatch?.(intoCell(state.tr.insert(after, emptyRow(table)), at, row + 1, column));
	return true;
};

export const addColumn: Command = (state, dispatch) => {
	const place = placeOf(state.selection.$from);
	if (!place) return false;
	const { table, at, row, column } = place;
	const tr = state.tr;
	for (let each = table.childCount - 1; each >= 0; each--) {
		const cell = cellAt(table, at, each, column);
		tr.insert(cell + tr.doc.nodeAt(cell)!.nodeSize, (each === 0 ? nodes.table_head : nodes.table_cell).create());
	}
	dispatch?.(intoCell(tr, at, row, column + 1));
	return true;
};

export const deleteTable: Command = (state, dispatch) => {
	const place = placeOf(state.selection.$from);
	if (!place) return false;
	const { table, at } = place;
	const tr = state.tr.replaceWith(at, at + table.nodeSize, nodes.paragraph.create());
	dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 1)));
	return true;
};

/** Not the head: Markdown has no table without one. */
export const deleteRow: Command = (state, dispatch) => {
	const place = placeOf(state.selection.$from);
	if (!place || place.row === 0) return false;
	const { table, at, row, column } = place;
	const from = cellAt(table, at, row, 0) - 1;
	dispatch?.(intoCell(state.tr.delete(from, from + table.child(row).nodeSize), at, Math.min(row, table.childCount - 2), column));
	return true;
};

export const deleteColumn: Command = (state, dispatch) => {
	const place = placeOf(state.selection.$from);
	if (!place || place.table.firstChild!.childCount < 2) return false;
	const { table, at, row, column } = place;
	const tr = state.tr;
	for (let each = table.childCount - 1; each >= 0; each--) {
		if (table.child(each).childCount <= column) continue;
		const cell = cellAt(table, at, each, column);
		tr.delete(cell, cell + tr.doc.nodeAt(cell)!.nodeSize);
	}
	dispatch?.(intoCell(tr, at, row, Math.max(0, column - 1)));
	return true;
};

/** Tab goes to the next cell, and past the last one a new row begins. */
export const nextCell = (by: 1 | -1): Command => (state, dispatch) => {
	const place = placeOf(state.selection.$from);
	if (!place) return false;
	const { table, at, row, column } = place;
	const width = table.child(row).childCount;
	const next = row * width + column + by;
	if (next < 0) return true;
	if (next >= table.childCount * width) {
		dispatch?.(intoCell(state.tr.insert(at + table.nodeSize - 1, emptyRow(table)), at, row + 1, 0));
		return true;
	}
	dispatch?.(intoCell(state.tr, at, Math.floor(next / width), next % width));
	return true;
};

/** Enter goes to the cell below, and out of the table under the last. */
export const cellBelow: Command = (state, dispatch) => {
	const place = placeOf(state.selection.$from);
	if (!place) return false;
	const { table, at, row, column } = place;
	if (row + 1 < table.childCount) dispatch?.(intoCell(state.tr, at, row + 1, column));
	else dispatch?.(below(state.tr, at + table.nodeSize));
	return true;
};

/** The text after a block, in a new paragraph where another box stands or the file ends. */
export function below(tr: Transaction, after: number): Transaction {
	const next = tr.doc.resolve(after).nodeAfter;
	if (next?.type !== nodes.paragraph) tr.insert(after, nodes.paragraph.create());
	return tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
}

/** What is marked reaches over several cells: they are emptied, and the table keeps its rows and columns. */
export const emptyCells: Command = (state, dispatch) => {
	const { $from, $to, from, to } = state.selection;
	const [first, last] = [placeOf($from), placeOf($to)];
	if (!first || !last || first.at !== last.at || (first.row === last.row && first.column === last.column)) return false;
	const tr = state.tr;
	const cells: [number, number][] = [];
	state.doc.nodesBetween(from, to, (node, pos) => {
		if (isTableCell(node)) cells.push([Math.max(from, pos + 1), Math.min(to, pos + 1 + node.content.size)]);
	});
	for (const [start, end] of cells.reverse()) if (end > start) tr.delete(start, end);
	dispatch?.(tr.setSelection(TextSelection.create(tr.doc, from)).scrollIntoView());
	return true;
};

/** Every row has as many cells as the head, whatever was pasted or taken away. */
export function evenRows(state: EditorState): Transaction | null {
	const tr = state.tr;
	const short: [number, Node[]][] = [];
	state.doc.descendants((node, pos) => {
		if (node.type !== nodes.table) return !node.isTextblock;
		let width = 0;
		node.forEach((row) => { width = Math.max(width, row.childCount); });
		node.forEach((row, offset, at) => {
			const missing = width - row.childCount;
			if (missing > 0) short.push([pos + 1 + offset + row.nodeSize - 1, Array.from({ length: missing }, () => (at === 0 ? nodes.table_head : nodes.table_cell).create())]);
		});
		return false;
	});
	for (const [at, cells] of short.reverse()) tr.insert(at, cells);
	return tr.docChanged ? tr : null;
}
