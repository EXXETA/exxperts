import { chainCommands, createParagraphNear, exitCode, liftEmptyBlock, newlineInCode, setBlockType, splitBlock, toggleMark, wrapIn } from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import { type InputRule, InputRule as Rule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from "prosemirror-inputrules";
import type { MarkType, NodeType } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { type Command, type EditorState, Selection, TextSelection } from "prosemirror-state";
import { isMacPlatform } from "../../platform";
import { isTableCell, marks, nodes } from "./markdown-schema";
import { below, cellBelow, emptyCells, inTable, nextCell } from "./table-edit";

/** What the tools, the keys and signs typed at a line's start do to the page. */

/** What a paragraph is, as the tools name it. */
export type BlockKind = "text" | "h1" | "h2" | "h3" | "quote" | "code" | "written" | "table";
export type ListKind = "bullets" | "numbers" | "ticks";

export function blockKind(state: EditorState): BlockKind {
	const { $from } = state.selection;
	const { parent } = $from;
	if (parent.type === nodes.heading) return `h${Math.min(parent.attrs.level, 3)}` as BlockKind;
	if (parent.type === nodes.code_block) return "code";
	if (parent.type === nodes.as_written) return "written";
	if (isTableCell(parent)) return "table";
	for (let depth = $from.depth - 1; depth > 0; depth--) if ($from.node(depth).type === nodes.blockquote) return "quote";
	return "text";
}

/** The innermost list around the cursor, before it and which kind it is. */
function listAround(state: EditorState): { depth: number; kind: ListKind } | null {
	const { $from } = state.selection;
	for (let depth = $from.depth - 1; depth > 0; depth--) {
		if ($from.node(depth).type !== nodes.list_item) continue;
		const list = $from.node(depth - 1);
		return { depth, kind: $from.node(depth).attrs.checked !== null ? "ticks" : list.type === nodes.ordered_list ? "numbers" : "bullets" };
	}
	return null;
}
export const listKind = (state: EditorState): ListKind | null => listAround(state)?.kind ?? null;

const leaveQuote: Command = (state, dispatch) => {
	const { $from, $to } = state.selection;
	const range = $from.blockRange($to, (node) => node.type === nodes.blockquote);
	if (!range) return false;
	dispatch?.(state.tr.lift(range, range.depth - 1).scrollIntoView());
	return true;
};

export function setBlock(kind: BlockKind): Command {
	return (state, dispatch, view) => {
		const now = blockKind(state);
		if (now === "table" || now === "written") return false;
		if (kind === "quote") return now === "quote" ? leaveQuote(state, dispatch) : wrapIn(nodes.blockquote)(state, dispatch);
		if (now === "quote" && kind === "text") return leaveQuote(state, dispatch);
		if (kind === "code") return setBlockType(nodes.code_block)(state, dispatch);
		if (kind === "text") return setBlockType(nodes.paragraph)(state, dispatch);
		// A heading stands on its own: in a list it would be a line of it with a mark in front.
		if (listKind(state)) {
			if (!dispatch) return true;
			let left = state;
			while (liftListItem(nodes.list_item)(left, (tr) => { left = left.apply(tr); dispatch(tr); }) && listKind(left)) { /* out of each list around it */ }
			return setBlockType(nodes.heading, { level: Number(kind[1]) })(view?.state ?? left, dispatch);
		}
		return setBlockType(nodes.heading, { level: Number(kind[1]) })(state, dispatch);
	};
}

export function setList(kind: ListKind): Command {
	return (state, dispatch) => {
		if (blockKind(state) === "table") return false;
		const list = listAround(state);
		const type = kind === "numbers" ? nodes.ordered_list : nodes.bullet_list;
		if (list?.kind === kind) return liftListItem(nodes.list_item)(state, dispatch);
		const checked = kind === "ticks" ? false : null;
		if (list) {
			const at = state.selection.$from.before(list.depth - 1), node = state.doc.nodeAt(at)!;
			if (dispatch) {
				const tr = state.tr;
				if (node.type !== type) tr.setNodeMarkup(at, type, { loose: node.attrs.loose });
				node.forEach((item, offset) => { tr.setNodeMarkup(at + 1 + offset, null, { ...item.attrs, checked: checked === null ? null : item.attrs.checked ?? false }); });
				dispatch(tr);
			}
			return true;
		}
		const plain = state.selection.$from.parent.type === nodes.heading ? setBlockType(nodes.paragraph) : null;
		let from = state;
		if (plain && dispatch) plain(state, (tr) => { from = state.apply(tr); });
		return wrapInList(type)(from, dispatch && ((tr) => {
			const all = plain ? state.tr : tr;
			if (plain) { plain(state, (first) => { for (const step of first.steps) all.step(step); }); for (const step of tr.steps) all.step(step); }
			if (checked !== null) all.doc.nodesBetween(all.selection.from, all.selection.to, (node, pos) => { if (node.type === nodes.list_item) all.setNodeMarkup(pos, null, { checked }); });
			dispatch(all.scrollIntoView());
		}));
	};
}

export const toggle = (type: MarkType): Command => toggleMark(type, null, { removeWhenPresent: false });

export const isMarked = (state: EditorState, type: MarkType): boolean => {
	const { from, $from, to, empty } = state.selection;
	return empty ? !!type.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, type);
};

/** The link at the cursor or in what is marked, whole. */
export function linkHere(state: EditorState): { from: number; to: number; href: string } | null {
	const { $from, from, to, empty } = state.selection;
	const at = empty ? $from : state.doc.resolve(from + 1 <= to ? from + 1 : from);
	const mark = marks.link.isInSet(at.marks()) ?? marks.link.isInSet(at.nodeAfter?.marks ?? []) ?? marks.link.isInSet(at.nodeBefore?.marks ?? []);
	if (!mark) return null;
	let [start, end] = [at.pos, at.pos];
	at.parent.forEach((node, offset) => {
		const [first, last] = [at.start() + offset, at.start() + offset + node.nodeSize];
		if (!mark.isInSet(node.marks)) return;
		// Only the runs that reach the cursor without a gap.
		if (first <= end && last >= start) { start = Math.min(start, first); end = Math.max(end, last); }
	});
	return { from: start, to: end, href: mark.attrs.href };
}

/** What a person types as an address: a page's, a mail's, or a place in the same folder. Never one that runs something. */
export function asAddress(typed: string): string | null {
	const address = typed.trim();
	if (!address || /^(javascript|data|vbscript|file):/i.test(address.replace(/[\s\u0000-\u001f]/g, ""))) return null;
	if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(address)) return `mailto:${address}`;
	if (/^(www\.|[\w-]+(\.[\w-]+)*\.(com|org|net|ch|de|eu|io|dev|app)(\/|$))/i.test(address)) return `https://${address}`;
	return address;
}

export function setLink(address: string): Command {
	return (state, dispatch) => {
		const there = linkHere(state);
		const { from, to } = there ?? state.selection;
		const mark = marks.link.create({ href: address });
		const tr = state.tr;
		if (from === to) tr.insert(from, state.schema.text(address.replace(/^mailto:/, ""), [mark]));
		else tr.removeMark(from, to, marks.link).addMark(from, to, mark);
		dispatch?.(tr.removeStoredMark(marks.link).scrollIntoView());
		return true;
	};
}

export const removeLink: Command = (state, dispatch) => {
	const there = linkHere(state);
	if (!there) return false;
	dispatch?.(state.tr.removeMark(there.from, there.to, marks.link));
	return true;
};

/** Enter: a new item, a new paragraph; a new line where text is written as it is. */
const onEnter = chainCommands(emptyCells, cellBelow, newlineInCode, splitItem, createParagraphNear, liftEmptyBlock, splitBlock);
/** The next item of a list with boxes gets an empty box. */
function splitItem(state: EditorState, dispatch?: Parameters<Command>[1]): boolean {
	return splitListItem(nodes.list_item, listKind(state) === "ticks" ? { checked: false } : undefined)(state, dispatch);
}

const newLine: Command = (state, dispatch) => {
	if (inTable(state) || state.selection.$from.parent.type.spec.code) return state.selection.$from.parent.type.spec.code ? newlineInCode(state, dispatch) : true;
	dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
	return true;
};

/** At a heading's or a quote's first letter Backspace makes it a plain paragraph, as it does with an item of a list. */
const plainAtStart: Command = (state, dispatch) => {
	const { $cursor } = state.selection as TextSelection;
	if (!$cursor || $cursor.parentOffset > 0) return false;
	if ($cursor.parent.type === nodes.heading || ($cursor.parent.type === nodes.code_block && $cursor.parent.content.size === 0)) return setBlockType(nodes.paragraph)(state, dispatch);
	const item = $cursor.depth > 1 ? $cursor.node(-1) : null;
	if ($cursor.index(-1) !== 0) return false;
	if (item?.type === nodes.list_item && $cursor.node(-2).firstChild === item) return liftListItem(nodes.list_item)(state, dispatch);
	return item?.type === nodes.blockquote ? leaveQuote(state, dispatch) : false;
};

/** Down from the last line of a box that ends the page goes under it. */
const under: Command = (state, dispatch, view) => {
	const { $head, empty } = state.selection;
	if (!empty || !(view?.endOfTextblock("down") ?? false)) return false;
	const depth = $head.parent.type.spec.code ? $head.depth : inTable(state) ? $head.depth - 2 : 0;
	if (!depth) return false;
	if (inTable(state) && $head.index(depth) < $head.node(depth).childCount - 1) return false;
	const after = $head.after(depth);
	if (Selection.findFrom(state.doc.resolve(after), 1, true)) return false;
	dispatch?.(below(state.tr, after));
	return true;
};

const indent = (by: 1 | -1): Command => (state, dispatch) => {
	if (inTable(state)) return nextCell(by)(state, dispatch);
	if (state.selection.$from.parent.type.spec.code) {
		if (by > 0) dispatch?.(state.tr.insertText("\t").scrollIntoView());
		return true;
	}
	(by > 0 ? sinkListItem(nodes.list_item) : liftListItem(nodes.list_item))(state, dispatch);
	// The keys stay in the text: out of it leads Escape.
	return true;
};

export const markdownKeys: Record<string, Command> = {
	Enter: onEnter,
	"Shift-Enter": newLine,
	"Mod-Enter": chainCommands(exitCode, newLine),
	Backspace: chainCommands(undoInputRule, emptyCells, plainAtStart),
	Delete: emptyCells,
	Tab: indent(1),
	"Shift-Tab": indent(-1),
	ArrowDown: under,
	// Held here also where nothing can be bold: outside the text the same keys move the sidebar and go to the chat.
	"Mod-b": chainCommands(toggle(marks.strong), () => true),
	"Mod-i": chainCommands(toggle(marks.em), () => true),
	"Mod-e": toggle(marks.code),
	"Mod-Shift-x": toggle(marks.strike),
	"Mod-Alt-0": setBlock("text"),
	"Mod-Alt-1": setBlock("h1"),
	"Mod-Alt-2": setBlock("h2"),
	"Mod-Alt-3": setBlock("h3"),
	"Mod-Shift-7": setList("numbers"),
	"Mod-Shift-8": setList("bullets"),
	"Mod-Shift-9": setList("ticks"),
};
export const undoKeys: Record<string, Command> = { "Mod-z": undo, "Shift-Mod-z": redo, ...(isMacPlatform() ? {} : { "Mod-y": redo }) };

/** Signs around words, once the last is typed: the words get their look and the signs go. */
function marked(sign: RegExp, type: MarkType): InputRule {
	return new Rule(sign, (state, match, start, end) => {
		const [whole, before, words] = match as unknown as [string, string, string];
		const from = start + before.length;
		if (!words || state.doc.rangeHasMark(from, end, marks.code)) return null;
		const lead = whole.slice(before.length).indexOf(words);
		const tr = state.tr;
		tr.delete(from + lead + words.length, end).delete(from, from + lead).addMark(from, from + words.length, type.create());
		return tr.removeStoredMark(type);
	});
}

const listRule = (sign: RegExp, type: NodeType, attrs?: (match: RegExpMatchArray) => Record<string, unknown>): InputRule => wrappingInputRule(sign, type, attrs, (match, node) => type === nodes.ordered_list && node.childCount + node.attrs.start === Number(match[1]));

export const markdownRules = inputRules({ rules: [
	textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading, (match) => ({ level: match[1]!.length })),
	wrappingInputRule(/^>\s$/, nodes.blockquote),
	listRule(/^([-*+])\s$/, nodes.bullet_list, (match) => ({ marker: match[1] })),
	listRule(/^(\d{1,9})([.)])\s$/, nodes.ordered_list, (match) => ({ start: Number(match[1]), marker: match[2] })),
	textblockTypeInputRule(/^```$/, nodes.code_block),
	new Rule(/^\[([ xX]?)\]\s$/, (state, match, start, end) => {
		const { $from } = state.selection;
		const checked = /x/i.test(match[1]!);
		const tr = state.tr.delete(start, end);
		if ($from.depth > 1 && $from.node(-1).type === nodes.list_item && $from.index(-1) === 0) return tr.setNodeMarkup($from.before(-1), null, { ...$from.node(-1).attrs, checked });
		const range = tr.doc.resolve(start).blockRange();
		return range && $from.depth === 1 ? tr.wrap(range, [{ type: nodes.bullet_list }, { type: nodes.list_item, attrs: { checked } }]) : null;
	}),
	new Rule(/^---$/, (state, _, start) => {
		const { $from } = state.selection;
		if ($from.depth !== 1) return null;
		const tr = state.tr.replaceWith($from.before(), $from.after(), [nodes.rule.create(), nodes.paragraph.create()]);
		return tr.setSelection(TextSelection.create(tr.doc, start + 1));
	}),
	marked(/(^|[\s(])\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/, marks.strong),
	marked(/(^|[\s(])\*([^\s*](?:[^*]*[^\s*])?)\*$/, marks.em),
	marked(/(^|[\s(])_([^\s_](?:[^_]*[^\s_])?)_$/, marks.em),
	marked(/(^|[\s(])~~([^\s~](?:[^~]*[^\s~])?)~~$/, marks.strike),
	marked(/(^|[\s(])`([^`]+)`$/, marks.code),
	// An address is a link once it ends, as it is when the file is read.
	new Rule(/(?:^|[\s(])(https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]'"])\s$/, (state, match, start, end) => {
		const from = start + match[0]!.indexOf(match[1]!), to = from + match[1]!.length;
		if (state.doc.rangeHasMark(from, Math.min(to, end), marks.link) || state.doc.rangeHasMark(from, Math.min(to, end), marks.code)) return null;
		return state.tr.insertText(" ", end).addMark(from, to, marks.link.create({ href: match[1], written: "bare" })).removeStoredMark(marks.link);
	}),
] });

/** Two columns with a head and a row, after the paragraph the cursor is in, or in its place where it is empty. */
export const insertTable: Command = (state, dispatch) => {
	const { $from } = state.selection;
	if ($from.depth !== 1 || $from.parent.type.spec.code) return false;
	const cells = (type: NodeType) => nodes.table_row.create(null, [type.create(), type.create()]);
	const table = nodes.table.create(null, [cells(nodes.table_head), cells(nodes.table_cell)]);
	const empty = $from.parent.content.size === 0;
	const at = empty ? $from.before() : $from.after();
	const tr = state.tr.replaceWith(at, empty ? $from.after() : at, table);
	dispatch?.(tr.setSelection(TextSelection.create(tr.doc, at + 3)).scrollIntoView());
	return true;
};
