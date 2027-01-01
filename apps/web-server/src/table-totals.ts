// Figures the room added up from a table and got wrong, kept out of the notes.
//
// Asked who had helped most, a small AI gave Priya the hours of one day and Marco half an hour too few, and the note said
// so. The table it read stands in the chat, so code adds it up again. A note that gives several of the table's names a
// figure each has to give all of them the same kind of figure: the sum, the number of rows, the least, the most, the
// average, or what one row says. Read only where the whole table stands there; anything else is left as it is.

import type { LearnChatItem, LearnOp } from "./memory-learn-prompt.js";
import { tellingWords } from "./note-provenance.js";

const NUMBER = /^-?\d+(?:[.,]\d+)?$/;
const numberOf = (cell: string) => Number(cell.replace(",", "."));

/** Each name of a table's text columns that stands in several rows somewhere, with those rows' figures, one list for each column of figures. */
interface Table { names: Map<string, number[][]>; sums: number[] }

function tablesIn(text: string): Table[] {
	// Shown in part, or cut: what is missing would be missed in every sum.
	if (/Showing (?:lines|rows) \d/i.test(text) || (/^\[FILE: /m.test(text) && !/^\[\/FILE: /m.test(text))) return [];
	const lines = text.split("\n").map((line) => line.trim());
	const tables: Table[] = [];
	for (const mark of [",", ";", "\t", "|"]) {
		let block: string[][] = [];
		const end = () => {
			const table = block.length >= 4 ? tableOf(block) : null;
			if (table) tables.push(table);
			block = [];
		};
		for (const line of [...lines, ""]) {
			const cells = (mark === "|" ? line.replace(/^\||\|$/g, "") : line).split(mark).map((cell) => cell.trim().replace(/^"(.*)"$/, "$1"));
			if (mark === "|" && cells.length > 1 && cells.every((cell) => /^:?-+:?$/.test(cell))) continue;
			if (cells.length < 2 || (block.length > 0 && block[0]!.length !== cells.length)) end();
			if (cells.length >= 2) block.push(cells);
		}
	}
	return tables;
}

function tableOf(block: readonly string[][]): Table | null {
	const [head, ...rows] = block;
	if (!head || head.some((cell) => NUMBER.test(cell))) return null;
	const columns = head.map((_, at) => rows.map((row) => row[at]!));
	const figures = columns.filter((column) => column.every((cell) => NUMBER.test(cell))).map((column) => column.map(numberOf));
	const names = new Map<string, number[][]>();
	for (const column of columns) {
		if (!column.every((cell) => /\p{L}{2}/u.test(cell) && cell.length <= 40) || new Set(column).size === column.length) continue;
		for (const name of new Set(column)) names.set(name, figures.map((each) => each.filter((_, row) => column[row] === name)));
	}
	return figures.length > 0 ? { names, sums: figures.map(sum) } : null;
}

const sum = (of: readonly number[]) => of.reduce((all, one) => all + one, 0);
const KINDS: ReadonlyArray<(rows: readonly number[], given: number) => boolean> = [
	(rows, given) => Math.abs(sum(rows) - given) < 0.006,
	(rows, given) => rows.length === given,
	(rows, given) => Math.max(...rows) === given,
	(rows, given) => Math.min(...rows) === given,
	(rows, given) => Math.abs(sum(rows) / rows.length - given) < 0.051,
	(rows, given) => rows.includes(given),
];

const escaped = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The figure right behind a name: "**Priya** – 6 hours", "Lena: 8.25", "Marco with 7 hours". */
const givenTo = (name: string, text: string): Array<{ at: number; end: number; value: number }> =>
	[...text.matchAll(new RegExp(String.raw`(?<!\p{L})${escaped(name)}(?!\p{L})[\s*_:=|,(–-]{1,8}(?:(?:with|has|had|did|gave|mit|hat|avec|a|con|tiene|ha)\s+)?(\d+(?:[.,]\d{1,2})?)(?![\p{L}\d]|[.,:'’]\d|-\d)`, "giu"))].map((found) => ({ at: found.index, end: found.index + found[0].length, value: numberOf(found[1]!) }));

/** What each column of figures of the tables read makes, added up; null where something with figures was read that is no whole table. */
export function sumsOfTables(items: readonly LearnChatItem[]): number[] | null {
	const read = items.filter((item) => item.who === "read").map((item) => ({ tables: tablesIn(item.text), figures: item.text.match(/\d+/g)?.length ?? 0 }));
	return read.some((each) => each.tables.length === 0 && each.figures >= 3) ? null : read.flatMap((each) => each.tables.flatMap((table) => table.sums));
}

/** The ops without figures that the table they came from says otherwise. What a note tells beside them stays. */
export function withoutWrongSumsOfATable(ops: readonly LearnOp[], items: readonly LearnChatItem[]): LearnOp[] {
	const tables = items.flatMap((item) => (item.who === "read" ? tablesIn(item.text) : []));
	if (tables.length === 0) return [...ops];
	const typed = items.filter((item) => item.who === "person").map((item) => item.text).join("\n");
	return ops.flatMap((op): LearnOp[] => {
		if (!("text" in op)) return [op];
		for (const { names } of tables) {
			const pairs = [...names].flatMap(([name, columns]) => givenTo(name, op.text).map((given) => ({ ...given, name, columns })));
			if (new Set(pairs.map((pair) => pair.name)).size < 2) continue;
			// What the person says of them is theirs to say: "No, Marco had eight."
			if (pairs.some((pair) => givenTo(pair.name, typed).length > 0)) continue;
			const columns = pairs[0]!.columns.map((_, at) => at);
			if (columns.some((at) => KINDS.some((kind) => pairs.every((pair) => kind(pair.columns[at]!, pair.value))))) continue;
			// Which of them are wrong is no matter: the table is there to be added up again.
			const left = op.text.split(/(?<=[^\d\s][.!?;])\s+|(?<=\d[.!?;])\s+(?=\p{Lu})|\n+/u).filter((sentence) => !pairs.some((pair) => sentence.includes(pair.name))).join(" ").trim();
			return tellingWords(left).length >= 4 ? [{ ...op, text: left }] : [];
		}
		return [op];
	});
}
