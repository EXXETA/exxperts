import { baseKeymap } from "prosemirror-commands";
import { history } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { Fragment, type Node, Schema, Slice } from "prosemirror-model";
import { type Command, Plugin } from "prosemirror-state";
import type { PageForm } from "./page-form";
import { undoKeys } from "./markdown-commands";

/** A text or a file of code as it is written, line by line, in the letters the panel shows it in. */

const schema = new Schema({
	nodes: {
		doc: { content: "line+" },
		line: { content: "text*", toDOM: () => ["div", { class: "file-code-line" }, 0], parseDOM: [{ tag: "div" }, { tag: "p" }], whitespace: "pre" },
		text: {},
	},
});

const linesOf = (text: string): Fragment => Fragment.fromArray(text.split("\n").map((line) => schema.nodes.line.create(null, line ? schema.text(line) : null)));

function written(doc: Node): string {
	const lines: string[] = [];
	doc.forEach((line) => { lines.push(line.textContent); });
	return lines.join("\n");
}

const tab: Command = (state, dispatch) => { dispatch?.(state.tr.insertText("\t").scrollIntoView()); return true; };

const lines = new Plugin({
	props: {
		// As wide as the last line's number, as where the file is read: the empty line behind a last line end isn't counted there.
		attributes: ({ doc }): Record<string, string> => ({ style: `--digits: ${String(Math.max(1, doc.childCount - (doc.lastChild!.childCount ? 0 : 1))).length}` }),
		clipboardTextParser: (text) => new Slice(linesOf(text.replace(/\r\n?/g, "\n")), 1, 1),
		clipboardTextSerializer: (slice) => { const each: string[] = []; slice.content.forEach((line) => { each.push(line.textContent); }); return each.join("\n"); },
		// Only the words of what is pasted, whatever they looked like where they come from.
		handlePaste(view, event) {
			const text = event.clipboardData?.getData("text/plain");
			if (!text) return false;
			view.dispatch(view.state.tr.replaceSelection(new Slice(linesOf(text.replace(/\r\n?/g, "\n")), 1, 1)).scrollIntoView());
			return true;
		},
	},
});

export function plainForm(text: string, className: string): PageForm {
	const page = (of: string) => schema.nodes.doc.create(null, linesOf(of));
	return {
		doc: page(text),
		write: written,
		again: (next) => ({ doc: page(next), write: () => written }),
		plugins: [keymap(undoKeys), keymap({ Tab: tab, "Shift-Tab": () => true }), keymap(baseKeymap), history(), lines],
		className,
	};
}
