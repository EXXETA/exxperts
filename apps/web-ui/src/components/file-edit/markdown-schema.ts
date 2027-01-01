import { type DOMOutputSpec, type Node, Schema } from "prosemirror-model";
import { codeLanguageLabel } from "../../code-highlight";

/**
 * What a Markdown file is made of while a person edits it. Only what the panel shows as formatted text has a form here;
 * everything else (a formula, a picture, HTML, a footnote, the lines between --- at the top) keeps the words it is
 * written with, in a box of its own, so nothing a file holds is lost by opening it.
 */

const level = (tag: number) => ({ tag: `h${tag}`, attrs: { level: Math.min(tag, 6) } });
const cell = (tag: "th" | "td") => ({ tag, getAttrs: (dom: HTMLElement) => ({ align: /^(left|center|right)$/.exec(dom.style.textAlign || dom.getAttribute("align") || "")?.[0] ?? null }) });

export const schema = new Schema({
	nodes: {
		doc: { content: "block+" },
		paragraph: { content: "inline*", group: "block", parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
		heading: {
			content: "inline*", group: "block", defining: true, attrs: { level: { default: 1 } },
			parseDOM: [1, 2, 3, 4, 5, 6].map(level),
			toDOM: (node) => [`h${node.attrs.level}`, { "data-anchor": "" }, 0],
		},
		blockquote: { content: "block+", group: "block", defining: true, parseDOM: [{ tag: "blockquote" }], toDOM: () => ["blockquote", 0] },
		bullet_list: { content: "list_item+", group: "block", attrs: { marker: { default: "-" }, loose: { default: false } }, parseDOM: [{ tag: "ul" }], toDOM: (node) => ["ul", node.attrs.loose ? { class: "is-loose" } : {}, 0] },
		ordered_list: {
			content: "list_item+", group: "block", attrs: { start: { default: 1 }, marker: { default: "." }, loose: { default: false } },
			parseDOM: [{ tag: "ol", getAttrs: (dom) => ({ start: (dom as HTMLOListElement).start ?? 1 }) }],
			toDOM: (node) => ["ol", { ...(node.attrs.start === 1 ? {} : { start: node.attrs.start }), ...(node.attrs.loose ? { class: "is-loose" } : {}) }, 0],
		},
		/** `checked`: null for a plain item, else whether its box is ticked. `apart`: whether an empty line stands before it, null where the list decides. */
		list_item: { content: "block+", defining: true, attrs: { checked: { default: null }, apart: { default: null } }, parseDOM: [{ tag: "li" }], toDOM: () => ["li", 0] },
		code_block: {
			content: "text*", marks: "", group: "block", code: true, defining: true, attrs: { info: { default: "" } },
			parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
			// Under a line of its own as in the file's page (CodeBlock.tsx), with the language where it names one.
			toDOM: (node) => ["div", { class: "code-block" }, ["div", { class: "figure-strip code-block-tools", contenteditable: "false" }, ["span", { class: "figure-strip-label" }, node.attrs.info ? codeLanguageLabel(node.attrs.info.split(" ")[0]) : ""]], ["pre", ["code", { spellcheck: "false" }, 0]]],
		},
		/** A part kept in the words it is written with. */
		as_written: {
			content: "text*", marks: "", group: "block", code: true, defining: true,
			toDOM: () => ["pre", { class: "file-edit-as-written" }, ["code", { spellcheck: "false" }, 0]],
		},
		rule: { group: "block", attrs: { written: { default: "---" } }, parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] },
		table: { content: "table_row+", group: "block", isolating: true, attrs: { head: { default: null } }, parseDOM: [{ tag: "table" }], toDOM: (): DOMOutputSpec => ["div", { class: "md-table-frame" }, ["div", { class: "md-table-scroll" }, ["table", ["tbody", 0]]]] },
		table_row: { content: "(table_head | table_cell)+", parseDOM: [{ tag: "tr" }], toDOM: () => ["tr", 0] },
		table_head: { content: "inline*", isolating: true, attrs: { align: { default: null } }, parseDOM: [cell("th")], toDOM: (node) => ["th", node.attrs.align ? { style: `text-align: ${node.attrs.align}` } : {}, 0] },
		table_cell: { content: "inline*", isolating: true, attrs: { align: { default: null } }, parseDOM: [cell("td")], toDOM: (node) => ["td", node.attrs.align ? { style: `text-align: ${node.attrs.align}` } : {}, 0] },
		text: { group: "inline" },
		/** A line end inside a paragraph, which the page shows as a space. */
		soft_break: { group: "inline", inline: true, selectable: false, leafText: () => " ", toDOM: () => ["span", { class: "file-edit-soft" }, " "] },
		hard_break: { group: "inline", inline: true, selectable: false, attrs: { written: { default: "\\" } }, leafText: () => "\n", parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
		/** The same as `as_written`, within a line. */
		written: { group: "inline", inline: true, atom: true, attrs: { source: {} }, leafText: (node) => node.attrs.source, toDOM: (node) => ["span", { class: "file-edit-written" }, node.attrs.source] },
	},
	marks: {
		link: {
			inclusive: false,
			/** `written`: "bare" for an address standing alone, "angle" for one in < >, or the [label] it points with. */
			attrs: { href: {}, title: { default: null }, written: { default: null } },
			parseDOM: [{ tag: "a[href]", getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute("href"), title: (dom as HTMLElement).getAttribute("title") }) }],
			// No address in the page: a press sets the cursor, and never leaves the app.
			toDOM: (mark) => ["a", { role: "link", title: mark.attrs.href }, 0],
		},
		em: { attrs: { sign: { default: "*" } }, parseDOM: [{ tag: "i" }, { tag: "em" }, { style: "font-style=italic" }], toDOM: () => ["em", 0] },
		strong: {
			attrs: { sign: { default: "**" } },
			parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (dom) => ((dom as HTMLElement).style.fontWeight === "normal" ? false : null) }, { style: "font-weight", getAttrs: (value) => (/^(bold(er)?|[6-9]\d{2})$/.test(value as string) ? null : false) }],
			toDOM: () => ["strong", 0],
		},
		strike: { parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }], toDOM: () => ["del", 0] },
		code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", { spellcheck: "false" }, 0] },
	},
});

export const { nodes, marks } = schema;
export const isTableCell = (node: Node): boolean => node.type === nodes.table_cell || node.type === nodes.table_head;
