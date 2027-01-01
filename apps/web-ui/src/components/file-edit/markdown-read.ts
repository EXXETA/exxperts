import type { Mark, Node } from "prosemirror-model";
import { readFileMarkdown } from "../Markdown";
import { marks, nodes, schema } from "./markdown-schema";

/**
 * A Markdown file as a document to edit, with the words each part was written with kept beside it: a part nobody
 * touched is saved letter for letter as it was (markdown-write.ts).
 */

interface Read {
	type: string;
	value?: string;
	children?: Read[];
	position?: { start: { offset: number; column: number }; end: { offset: number } };
	depth?: number; ordered?: boolean | null; start?: number | null; spread?: boolean | null; checked?: boolean | null;
	lang?: string | null; meta?: string | null; url?: string; title?: string | null; identifier?: string; label?: string | null;
	referenceType?: string; align?: (string | null)[];
}

/** One block at the top of the file as it was read. `gap`: what stood between it and the block before it. */
export interface Origin { node: Node; source: string; gap: string }

/** A stretch of a text's letters and where the file has them. `cuts`: where each letter begins, with the end; null where the stretch can only stay or go as a whole, as a bold word with its signs. */
export interface Piece { start: number; size: number; from: number; to: number; cuts: number[] | null; line: boolean }

/** Where a part stands in the file. */
export interface Place {
	from: number;
	to: number;
	/** What stands before each later line of it: the indent of a list, the signs of a quote. */
	lead: string;
	/** The words of a paragraph, a title or a cell, without what makes them one. */
	words?: { from: number; to: number; pieces: Piece[] };
	/** What a table's row begins and ends with around its cells. */
	row?: { open: string; close: string };
}

export interface ReadMarkdown {
	doc: Node;
	origins: Origin[];
	/** What follows the last block: most often one line end. */
	tail: string;
	/** The file as it was, and the part of it the places count in. */
	whole: string;
	text: string;
	placed: WeakMap<Node, Place>;
}

/** The lines between --- at a file's very top, which hold facts about it, not text. */
const FRONT_MATTER = /^---[ \t]*\n(?:[\w-]+:|#).*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/;

const asWritten = (source: string): Node => nodes.as_written.create(null, source ? schema.text(source) : null);

/** Where a link's label ends and what it points with begins. */
const refersWith = (node: Read, source: string): string => (node.referenceType === "full" ? source.slice(source.lastIndexOf("[")) : `[${node.label ?? node.identifier ?? ""}]`);

const LEAD = /^[ \t>]*/;

/** A line without what stands before it in its list or quote; null where it stands further left. */
function without(line: string, lead: string): string | null {
	let at = 0;
	for (const sign of lead) {
		if (line[at] === sign) at += 1;
		else if (sign === ">" || (line[at] !== ">" && line[at - 1] !== ">" && line.slice(at).trim() !== "")) return null;
	}
	return line.slice(at);
}

/** The same where the two are set in with other signs, a tab for some spaces: by how far in the words stand. */
function setIn(line: string, lead: string): string | null {
	const past = (column: number, sign: string): number => (sign === "\t" ? column + 4 - (column % 4) : column + 1);
	const wants = [...lead].reduce(past, 0);
	let at = 0, column = 0;
	for (; column < wants && (line[at] === " " || line[at] === "\t"); at += 1) column = past(column, line[at]!);
	return column >= wants || line.slice(at).trim() === "" ? " ".repeat(Math.max(0, column - wants)) + line.slice(at) : null;
}

/** The words of a part, its later lines without what stands before them. */
export function apart(source: string, lead: string): string | null {
	const [first, ...rest] = source.split("\n");
	const lines = rest.map((line) => without(line, lead) ?? (lead.includes(">") ? null : setIn(line, lead)));
	return lines.includes(null) ? null : [first, ...lines].join("\n");
}

/** Where each letter of `words` begins in the source that starts at `from`, with the end; null where they can't be told. A sign may stand there with a stroke before it, or by its name. */
function cutsOf(source: string, from: number, words: string): number[] | null {
	const cuts: number[] = [];
	let at = 0;
	while (cuts.length < words.length) {
		const letter = words[cuts.length]!;
		const named = source[at] === "&" ? /^&(?:#\d{1,7}|#x[\da-f]{1,6}|\w+);/i.exec(source.slice(at, at + 40))?.[0] : undefined;
		cuts.push(from + at);
		if (source[at] === "\\" && source[at + 1] === letter && /[!-/:-@[-`{-~]/.test(letter)) at += 2;
		else if (named && !(letter === "&" && words.startsWith(named, cuts.length - 1))) at += named.length;
		else if (source[at] === letter) at += 1;
		else return null;
	}
	cuts.push(from + at);
	return source.slice(at).trim() === "" ? cuts : null;
}

class Reader {
	readonly placed = new WeakMap<Node, Place>();
	private readonly targets = new Map<string, Read>();

	constructor(private readonly text: string, tree: Read) {
		const look = (node: Read): void => {
			if (node.type === "definition" && node.identifier && !this.targets.has(node.identifier)) this.targets.set(node.identifier, node);
			node.children?.forEach(look);
		};
		look(tree);
	}

	/** Empty for an address the reader found by itself in a text: it stands there without its place. */
	source(node: Read): string {
		return node.position ? this.text.slice(node.position.start.offset, node.position.end.offset) : "";
	}

	/** What later lines of a part begin with that starts at `from`: only signs of lists and quotes can stand before it. */
	private lead(from: number): string {
		return this.text.slice(this.text.lastIndexOf("\n", from - 1) + 1, from).replace(/\[[ xX]\][ \t]+$/, "").replace(/[^ \t>]/g, " ");
	}

	inline(children: readonly Read[] | undefined, on: readonly Mark[] = []): Node[] {
		return (children ?? []).flatMap((node): Node[] => {
			const source = this.source(node);
			switch (node.type) {
				case "text": return (node.value ?? "").split("\n").flatMap((part, at) => [...(at ? [nodes.soft_break.create(null, null, on)] : []), ...(part ? [schema.text(part, on)] : [])]);
				case "break": return [nodes.hard_break.create({ written: source.startsWith("\\") ? "\\" : "  " }, null, on)];
				case "emphasis": return this.inline(node.children, marks.em.create({ sign: source[0] }).addToSet(on));
				case "strong": return this.inline(node.children, marks.strong.create({ sign: source.slice(0, 2) }).addToSet(on));
				case "delete": return this.inline(node.children, marks.strike.create().addToSet(on));
				case "inlineCode": return node.value ? [schema.text(node.value.replaceAll("\n", " "), marks.code.create().addToSet(on))] : [];
				case "link": return this.inline(node.children, marks.link.create({ href: node.url ?? "", title: node.title ?? null, written: source[0] === "[" ? null : source[0] === "<" ? "angle" : "bare" }).addToSet(on));
				case "linkReference": {
					const target = this.targets.get(node.identifier ?? "");
					if (target) return this.inline(node.children, marks.link.create({ href: target.url ?? "", title: target.title ?? null, written: refersWith(node, source) }).addToSet(on));
				}
			}
			// A picture, a formula, HTML, a footnote's number.
			return [nodes.written.create({ source: source.replace(/\n[ \t>]*/g, "\n") }, null, on)];
		});
	}

	/** Which letters of a text stand where, between two places of the file. */
	private pieces(children: readonly Read[], from: number, to: number): Piece[] {
		const pieces: Piece[] = [];
		let start = 0;
		const add = (size: number, piece: Omit<Piece, "start" | "size">): void => { if (size) pieces.push({ start, size, ...piece }); start += size; };
		for (let at = 0; at < children.length;) {
			let next = at + 1;
			// An address found in a text took the places of the words around it: they are looked at as one.
			if (!children[at]!.position) while (next < children.length && !children[next]!.position) next += 1;
			const some = children.slice(at, next), nodesOf = this.inline(some);
			const begins = children[at]!.position?.start.offset ?? (at ? children[at - 1]!.position!.end.offset : from);
			const ends = some.at(-1)!.position?.end.offset ?? children[next]?.position?.start.offset ?? to;
			const size = nodesOf.reduce((sum, node) => sum + node.nodeSize, 0);
			const lines = nodesOf.every((node) => node.isText || node.type === nodes.soft_break) ? this.lines(nodesOf.map((node) => (node.isText ? node.text : "\n")).join(""), begins, ends) : null;
			if (lines && some.every((node) => node.type === "text" || !node.position)) for (const { size: each, ...piece } of lines) add(each, piece);
			else add(size, { from: begins, to: ends, cuts: null, line: some[0]!.type === "break" });
			at = next;
		}
		// The indent after a line's end belongs to that end, not to the words behind it.
		pieces.forEach((piece, at) => { if (piece.line && pieces[at + 1]) piece.to = pieces[at + 1]!.from; });
		return pieces;
	}

	private lines(words: string, from: number, to: number): Omit<Piece, "start">[] | null {
		const said = words.split("\n"), written = this.text.slice(from, to).split("\n");
		if (said.length !== written.length) return null;
		const out: Omit<Piece, "start">[] = [];
		let at = from, ended = from;
		for (const [n, line] of written.entries()) {
			const begins = at + (n ? LEAD.exec(line)![0].length : 0), cuts = cutsOf(this.text.slice(begins, at + line.length), begins, said[n]!);
			if (!cuts) return null;
			if (n) out.push({ size: 1, from: ended, to: begins, cuts: null, line: true });
			out.push({ size: said[n]!.length, from: begins, to: cuts.at(-1)!, cuts, line: false });
			ended = cuts.at(-1)!;
			at += line.length + 1;
		}
		return out;
	}

	private place(node: Node, read: Read, more: Partial<Place> = {}): Node {
		const { start: { offset: from }, end: { offset: to } } = read.position!;
		this.placed.set(node, { from, to, lead: this.lead(from), ...more });
		return node;
	}

	private wordsAt(children: readonly Read[] | undefined, from: number, to: number): Pick<Place, "words"> {
		return { words: { from, to, pieces: this.pieces(children ?? [], from, to) } };
	}

	private heading(node: Read): Node {
		const { start: { offset: from }, end: { offset: to } } = node.position!, source = this.source(node);
		const signs = /^#{1,6}[ \t]+/.exec(source)?.[0].length;
		const ends = signs === undefined ? source.lastIndexOf("\n") : source.replace(/(?:[ \t]+#+)?[ \t]*$/, "").length;
		return this.place(nodes.heading.create({ level: node.depth }, this.inline(node.children)), node, node.children?.length ? this.wordsAt(node.children, from + (signs ?? 0), ends > 0 ? from + ends : to) : {});
	}

	private row(node: Read, first: boolean, width: number, align: Read["align"]): Node {
		const type = first ? nodes.table_head : nodes.table_cell, all = node.children ?? [], last = Math.min(width, all.length) - 1;
		const source = this.source(node), { start: { offset: from }, end: { offset: to } } = node.position!;
		const close = /(?<!\\)\|[ \t]*$/.exec(source)?.[0] ?? "";
		const cells = Array.from({ length: width }, (_, column) => {
			const each = all[column], inside = this.inline(each?.children).filter((part) => part.type !== nodes.soft_break && part.type !== nodes.hard_break);
			// A row with more in it than the head has columns: the page hides the rest, so it is shown here, not lost at the first change.
			const more = column === width - 1 ? all.slice(width).map((part) => this.source(part)).join("").replace(/\|\s*$/, "").trimEnd() : "";
			if (more) inside.push(nodes.written.create({ source: ` ${more}` }));
			const cell = type.create({ align: align?.[column] ?? null }, inside);
			if (!each) return cell;
			const begins = each.position!.start.offset + (this.text[each.position!.start.offset] === "|" ? 1 : 0), ends = Math.max(begins, column === last ? to - close.length : each.position!.end.offset);
			const raw = this.text.slice(begins, ends), at = begins + (raw.trim() ? raw.length - raw.trimStart().length : Math.min(1, raw.length));
			return this.place(cell, each, { from: begins, to: ends, ...(more ? {} : this.wordsAt(each.children, at, raw.trim() ? begins + raw.trimEnd().length : at)) });
		});
		return this.place(nodes.table_row.create(null, cells), node, { from, to, row: { open: source.startsWith("|") ? "|" : "", close } });
	}

	block(node: Read, top: boolean): Node {
		switch (node.type) {
			case "paragraph": {
				// The box of an item stands before its words, and is none of them.
				const from = node.children?.[0]?.position?.start.offset ?? node.position!.start.offset;
				return this.place(nodes.paragraph.create(null, this.inline(node.children)), node, { from, lead: this.lead(from), ...this.wordsAt(node.children, from, node.position!.end.offset) });
			}
			case "heading": return this.heading(node);
			case "thematicBreak": return this.place(nodes.rule.create({ written: this.source(node) }), node);
			case "blockquote": return this.place(nodes.blockquote.create(null, this.blocks(node.children, false)), node);
			case "code": return this.place(nodes.code_block.create({ info: [node.lang, node.meta].filter(Boolean).join(" ") }, node.value ? schema.text(node.value) : null), node);
			case "list": {
				const items = (node.children ?? []).map((item, at, all) => {
					const apart = at === 0 ? null : (this.text.slice(all[at - 1]!.position!.end.offset, item.position!.start.offset).match(/\n/g)?.length ?? 0) > 1;
					return this.place(nodes.list_item.create({ checked: item.checked ?? null, apart }, this.blocks(item.children, false)), item);
				});
				const loose = !!node.spread || !!node.children?.some((item) => item.spread);
				const sign = this.source(node.children![0]!);
				if (!node.ordered) return this.place(nodes.bullet_list.create({ marker: sign[0], loose }, items), node);
				return this.place(nodes.ordered_list.create({ start: node.start ?? 1, marker: /^\d+([.)])/.exec(sign)?.[1] ?? ".", loose }, items), node);
			}
			case "table": {
				const width = Math.max(node.children![0]!.children?.length ?? 0, 1);
				// The line under the head, with its dashes as they were lined up.
				return this.place(nodes.table.create({ head: this.source(node).split("\n")[1]?.replace(LEAD, "").trimEnd() ?? null }, node.children!.map((row, at) => this.row(row, at === 0, width, node.align))), node);
			}
		}
		return this.place(asWritten(top ? this.source(node) : apart(this.source(node), this.lead(node.position!.start.offset)) ?? node.value ?? this.source(node)), node);
	}

	/** What holds no block, as an empty item, holds an empty paragraph. */
	blocks(children: readonly Read[] | undefined, top: boolean): Node[] {
		const read = (children ?? []).map((child) => this.block(child, top));
		return read.length ? read : [nodes.paragraph.create()];
	}
}

/** An underlined heading right below lines such as "[1]: address" is told as if it began with them: every part begins where the one before it ends. */
function inOrder(node: Read, text: string): void {
	let ended = 0;
	for (const child of node.children ?? []) {
		if (!child.position) continue;
		if (child.position.start.offset < ended) child.position.start.offset = ended + /^[\s>]*/.exec(text.slice(ended, child.position.end.offset))![0].length;
		ended = child.position.end.offset;
		inOrder(child, text);
	}
}

/** Null for a file whose Markdown can't be told part by part: it is edited as it is written. */
export function readMarkdown(whole: string): ReadMarkdown | null {
	const front = FRONT_MATTER.exec(whole)?.[0] ?? "";
	const text = whole.slice(front.length);
	const tree = readFileMarkdown(text) as Read | null;
	if (!tree) return null;
	inOrder(tree, text);
	const reader = new Reader(text, tree);
	const origins: Origin[] = front ? [{ node: asWritten(front.replace(/\n$/, "")), source: front.replace(/\n$/, ""), gap: "" }] : [];
	let at = 0, before = front.endsWith("\n") ? "\n" : "";
	for (const child of tree.children ?? []) {
		// A block's own indent belongs to it: without it a line of code would be a paragraph.
		const start = text.lastIndexOf("\n", child.position!.start.offset - 1) + 1;
		const from = start >= at && /^[ \t]*$/.test(text.slice(start, child.position!.start.offset)) ? start : child.position!.start.offset;
		origins.push({ node: reader.block(child, true), source: text.slice(from, child.position!.end.offset), gap: before + text.slice(at, from) });
		at = child.position!.end.offset;
		before = "";
	}
	const doc = nodes.doc.create(null, origins.length ? origins.map(({ node }) => node) : [nodes.paragraph.create()]);
	return { doc, origins, tail: before + text.slice(at), whole, text, placed: reader.placed };
}
