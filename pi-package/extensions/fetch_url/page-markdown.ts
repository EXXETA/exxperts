import { NodeHtmlMarkdown } from "node-html-markdown";

/**
 * A page's elements as Markdown. The converter reads its whole answer again at each piece it adds, so its time grows with
 * the square of the page: a long encyclopedia article took forty seconds. A long page therefore goes to it in parts, cut
 * where a new block begins, between a table's rows or a list's points.
 */

/** A part this long takes the converter some milliseconds. */
const PART_CHARS = 30_000;
/** Elements that only hold others, so a long one is cut inside. */
const HOLDERS = new Set(["BODY", "DIV", "MAIN", "ARTICLE", "SECTION", "CENTER", "FORM", "FIELDSET", "DETAILS", "FIGURE", "ASIDE", "HEADER"]);
/** Elements that begin on a line of their own: a cut before one changes no line. */
const BLOCKS = new Set([...HOLDERS, "P", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "TABLE", "PRE", "BLOCKQUOTE", "HR", "DL"]);

interface Part {
	html: string;
	/** What stands between the part before and this one. */
	after: "\n" | "\n\n";
	/** How many points of a numbered list came before this part of it. */
	counted?: number;
}

const htmlOf = (node: Node): string => (node.nodeType === 1 ? (node as Element).outerHTML : node.nodeType === 3 ? (node.textContent ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : "");

/** Its children one after the other: jsdom's own lists look through all of them for each. */
function* childrenOf(node: Node): Generator<Element> {
	for (let child = node.firstChild; child; child = child.nextSibling) yield child as Element;
}

/** Puts pieces of the same element together up to a part's length, each part in that element's own tag again. */
function wrapped(parts: Part[], pieces: string[], wrap: (inner: string) => string, between: Part["after"], counts = false): void {
	let inner = "", done = 0, held = 0, first = true;
	const flush = (): void => {
		if (!inner) return;
		parts.push({ html: wrap(inner), after: first ? "\n\n" : between, ...(counts ? { counted: done } : {}) });
		done += held;
		inner = "";
		held = 0;
		first = false;
	};
	for (const piece of pieces) {
		if (inner.length + piece.length > PART_CHARS) flush();
		inner += piece;
		held += 1;
	}
	flush();
}

function cutTable(parts: Part[], table: Element): void {
	const rows: Element[] = [];
	let caption = "";
	for (const child of childrenOf(table)) {
		if (child.tagName === "TR") rows.push(child);
		else if (child.tagName === "CAPTION") caption = child.outerHTML;
		else if (/^T(HEAD|BODY|FOOT)$/.test(child.tagName ?? "")) for (const row of childrenOf(child)) if (row.tagName === "TR") rows.push(row);
	}
	// Its head stands over each part, so a part read by itself still names its columns.
	const head = rows[0]?.querySelector("th") && rows[0].outerHTML.length < 2_000 ? rows.shift()!.outerHTML : "";
	const before = parts.length;
	wrapped(parts, rows.map((row) => row.outerHTML), (inner) => `<table>${parts.length === before ? caption : ""}${head}${inner}</table>`, "\n\n");
}

function cut(parts: Part[], holder: Element): void {
	let run = "";
	const flush = (): void => {
		if (run.trim()) parts.push({ html: run, after: "\n\n" });
		run = "";
	};
	for (const child of childrenOf(holder)) {
		const html = htmlOf(child), tag = child.tagName ?? "";
		if (BLOCKS.has(tag) && run.length + html.length > PART_CHARS) flush();
		if (html.length <= PART_CHARS) run += html;
		else if (HOLDERS.has(tag)) cut(parts, child);
		else if (tag === "TABLE") cutTable(parts, child);
		else if (tag === "UL" || tag === "OL") wrapped(parts, [...childrenOf(child)].filter((each) => each.nodeType === 1).map(htmlOf), (inner) => `<${tag}>${inner}</${tag}>`, "\n", tag === "OL");
		else run += html;
	}
	flush();
}

export function markdownOf(root: Element): string {
	const html = root.innerHTML;
	if (html.length <= PART_CHARS) return NodeHtmlMarkdown.translate(html).trim();
	const parts: Part[] = [];
	cut(parts, root);
	let all = "";
	for (const part of parts) {
		let words = NodeHtmlMarkdown.translate(part.html).trim();
		if (!words) continue;
		if (part.counted) words = words.replace(/^(\d+)(?=\. )/gm, (_, number: string) => String(Number(number) + part.counted!));
		all += (all ? part.after : "") + words;
	}
	return all;
}
