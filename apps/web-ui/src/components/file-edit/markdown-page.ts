import { history } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap } from "prosemirror-commands";
import { Fragment, type Node, Slice } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView, type NodeView } from "prosemirror-view";
import { CELL_AMOUNT, CELL_LONG_NAME, CELL_PROSE, EVEN_COLUMNS } from "../Markdown";
import { asAddress, markdownKeys, markdownRules, undoKeys } from "./markdown-commands";
import { type Place, readMarkdown, type ReadMarkdown } from "./markdown-read";
import { isTableCell, marks, nodes, schema } from "./markdown-schema";
import { markdownWriter } from "./markdown-write";
import { below, emptyCells, evenRows } from "./table-edit";
import type { PageForm } from "./page-form";
import { t } from "../../words";

/** A Markdown file as a page to write on: it looks as the panel shows it, with no sign of how it is written. */

/** The same words, held by the nodes of `doc`: what a part nobody touched was written with is known by the node itself. */
function heldBy(read: ReadMarkdown, doc: Node): ReadMarkdown {
	const placed = new WeakMap<Node, Place>();
	const pair = (from: Node, to: Node): void => {
		const its = read.placed.get(from);
		if (its) placed.set(to, its);
		if (!from.isTextblock) from.forEach((child, _, at) => pair(child, to.child(at)));
	};
	pair(read.doc, doc);
	return { ...read, doc, placed, origins: read.origins.map((origin, at) => ({ ...origin, node: doc.child(at) })) };
}

/** An item with a box: the box is ticked by a press, and the cursor never goes into it. */
class TickItem implements NodeView {
	readonly dom = document.createElement("li");
	readonly contentDOM = document.createElement("div");
	private readonly box = document.createElement("input");

	constructor(private node: Node, view: EditorView, at: () => number | undefined) {
		this.dom.className = "task-list-item";
		this.contentDOM.className = "file-edit-item";
		this.box.type = "checkbox";
		this.box.contentEditable = "false";
		this.box.checked = node.attrs.checked;
		this.box.setAttribute("aria-label", t("Done"));
		// The press keeps the keys in the text.
		this.box.addEventListener("mousedown", (event) => event.preventDefault());
		this.box.addEventListener("change", () => {
			const place = at();
			if (place !== undefined) view.dispatch(view.state.tr.setNodeMarkup(place, null, { ...this.node.attrs, checked: this.box.checked }));
		});
		this.dom.append(this.box, this.contentDOM);
	}

	update(node: Node): boolean {
		if (node.type !== nodes.list_item || node.attrs.checked === null) return false;
		this.node = node;
		this.box.checked = this.node.attrs.checked;
		return true;
	}

	stopEvent(event: Event): boolean { return event.target === this.box; }
	ignoreMutation(change: { target: globalThis.Node }): boolean { return !this.contentDOM.contains(change.target); }
}


/** What a table's columns need is marked as the file's page marks it, so a table looks the same while it is edited. */
function tableLooks(doc: Node): Decoration[] {
	const looks: Decoration[] = [];
	doc.descendants((table, at) => {
		if (table.type !== nodes.table) return !table.isTextblock;
		const prose = new Set<number>();
		const cells: { from: number; to: number; row: number; column: number; look: string }[] = [];
		let longNames = false;
		table.forEach((row, rowAt, rowNumber) => row.forEach((cell, cellAt, column) => {
			const from = at + 1 + rowAt + 1 + cellAt, words = cell.textContent.trim();
			const long = words.length > CELL_PROSE;
			if (long && rowNumber > 0) prose.add(column);
			if (column === 0 && words.length > CELL_LONG_NAME) longNames = true;
			cells.push({ from, to: from + cell.nodeSize, row: rowNumber, column, look: long ? "md-cell-prose" : rowNumber > 0 && CELL_AMOUNT.test(words) ? "md-cell-amount" : "" });
		}));
		if (longNames) looks.push(Decoration.node(at, at + table.nodeSize, { "data-long-names": "" }));
		const columns = table.firstChild!.childCount;
		if (!prose.size && columns <= EVEN_COLUMNS) {
			looks.push(Decoration.node(at, at + table.nodeSize, { "data-even": "" }));
			for (let column = 0; column < columns; column++) prose.add(column);
		}
		if (!prose.size) prose.add(table.firstChild!.lastChild!.attrs.align === "right" ? 0 : columns - 1);
		for (const { from, to, row, column, look } of cells) {
			const rest = row === 0 && prose.has(column);
			if (look || rest) looks.push(Decoration.node(from, to, { ...(look ? { class: look } : {}), ...(rest ? { "data-rest": String(Math.min(prose.size, 5)) } : {}) }));
		}
		return false;
	});
	return looks;
}

/** Looked at again only when the page changed. */
const looks = new Plugin<DecorationSet>({
	state: {
		init: (_, state) => DecorationSet.create(state.doc, tableLooks(state.doc)),
		apply: (tr, before) => (tr.docChanged ? DecorationSet.create(tr.doc, tableLooks(tr.doc)) : before),
	},
	props: {
		decorations(state) {
			const first = state.doc.firstChild!;
			const empty = state.doc.childCount === 1 && first.type === nodes.paragraph && first.content.size === 0;
			return empty ? DecorationSet.create(state.doc, [Decoration.node(0, first.nodeSize, { class: "file-edit-empty", "data-says": t("Write here") })]) : this.getState(state);
		},
	},
});

/** A link that comes with pasted words keeps its address only where a person could have typed it. */
function safe(fragment: Fragment): Fragment {
	const out: Node[] = [];
	fragment.forEach((node) => {
		const link = marks.link.isInSet(node.marks);
		const kept = link && asAddress(link.attrs.href) !== link.attrs.href ? node.mark(link.removeFromSet(node.marks)) : node;
		out.push(kept.isLeaf ? kept : kept.copy(safe(kept.content)));
	});
	return Fragment.fromArray(out);
}

const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, " ").trim();

const page = new Plugin({
	appendTransaction: (changes, _, state) => (changes.some((tr) => tr.docChanged) ? evenRows(state) : null),
	props: {
		nodeViews: { list_item: (node, view, at) => (node.attrs.checked === null ? undefined as unknown as NodeView : new TickItem(node, view, at)) },
		transformPasted: (slice) => new Slice(safe(slice.content), slice.openStart, slice.openEnd),
		/** Words that hold Markdown's signs come in as what they mean. */
		clipboardTextParser(text, _, plain) {
			const read = plain ? null : readMarkdown(text.replace(/\r\n?/g, "\n"));
			if (read) return new Slice(read.doc.content, read.doc.firstChild!.type === nodes.paragraph ? 1 : 0, read.doc.lastChild!.type === nodes.paragraph ? 1 : 0);
			const parts = text.split(/(?:\r\n?|\n)+/).map((part) => nodes.paragraph.create(null, part ? schema.text(part) : null));
			return new Slice(Fragment.fromArray(parts), 1, 1);
		},
		/** A cell takes words on one line, and what is marked over several cells is emptied first. */
		handlePaste(view, event) {
			emptyCells(view.state, view.dispatch);
			if (!isTableCell(view.state.selection.$from.parent)) return false;
			const text = oneLine(event.clipboardData?.getData("text/plain") ?? "");
			if (text) view.dispatch(view.state.tr.insertText(text).scrollIntoView());
			return true;
		},
		handleTextInput(view, from, to, text) {
			if (!emptyCells(view.state, view.dispatch)) return false;
			view.dispatch(view.state.tr.insertText(text));
			return true;
		},
		handleDOMEvents: {
			cut(view, event) {
				if (!emptyCells(view.state)) return false;
				// Copied by the browser's own way first, then only emptied.
				event.clipboardData?.setData("text/plain", view.state.doc.textBetween(view.state.selection.from, view.state.selection.to, "\t"));
				event.preventDefault();
				emptyCells(view.state, view.dispatch);
				return true;
			},
		},
		/** A press under the last block of the page, where that is a table or a box, begins a paragraph there. */
		handleClick(view, _, event) {
			const last = view.state.doc.lastChild!, box = view.dom.lastElementChild?.getBoundingClientRect();
			if (!box || event.clientY <= box.bottom || last.type === nodes.paragraph || (last.isTextblock && last.type === nodes.heading)) return false;
			view.dispatch(below(view.state.tr, view.state.doc.content.size));
			return true;
		},
	},
});

export function markdownForm(text: string): PageForm | null {
	const read = readMarkdown(text);
	if (!read) return null;
	return {
		doc: read.doc,
		write: markdownWriter(read),
		again: (next) => {
			const other = readMarkdown(next);
			return other && { doc: other.doc, write: (doc) => markdownWriter(heldBy(other, doc)) };
		},
		plugins: [markdownRules, keymap(undoKeys), keymap(markdownKeys), keymap(baseKeymap), history(), page, looks],
		className: "file-markdown-page md assistant-markdown file-edit",
	};
}

