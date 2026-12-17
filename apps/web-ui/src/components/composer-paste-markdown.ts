/**
 * What a formatted paste becomes in the composer's words: the markdown the
 * clipboard's HTML carries, or null when it carries none of the formatting
 * the composer draws — then the plain text paste goes on as it always did.
 * Only the elements below count as formatting; anything else gives its
 * words, and the skipped elements give nothing at all, so a paste can never
 * carry a tag, an address or a script into the box.
 */

type Note = (tag: string, el: Element) => void;

// The DOM's node kinds by number, so the converter runs where a browser runs it and where jsdom runs the smoke.
const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

const SKIPPED_TAGS = new Set(["script", "style", "noscript", "template", "iframe", "object", "embed", "form", "input", "button", "select", "textarea", "canvas", "video", "audio", "svg", "math"]);
const FORMATTED_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "ul", "ol", "li", "strong", "b", "em", "i", "s", "del", "strike", "code", "pre"]);

/** The words of one line: non-breaking spaces made plain, runs of blanks made one, the tail clean, the leading indent kept (a list's). */
function tidyLine(line: string): string {
	const lead = line.match(/^[ \t]*/)?.[0] ?? "";
	const body = line.slice(lead.length);
	return lead + body.replace(/[ \t]+/g, " ").replace(/ $/, "");
}

/** The words an inline stretch of HTML carries: each element by its own rule below, text as it is. */
function inlineOf(el: Element, note: Note): string {
	let out = "";
	for (const child of Array.from(el.childNodes)) {
		if (child.nodeType === TEXT_NODE) {
			out += child.textContent ?? "";
			continue;
		}
		if (child.nodeType !== ELEMENT_NODE) continue;
		out += inlineElementOf(child as Element, note);
	}
	return out;
}

/** One inline element by its rule: emphasis as its marks, a link as its words and its address, code in backticks, the skipped elements as nothing, anything unknown as its words. */
function inlineElementOf(el: Element, note: Note): string {
	const tag = el.tagName.toLowerCase();
	note(tag, el);
	if (SKIPPED_TAGS.has(tag)) return "";
	if (tag === "br") return "\n";
	if (tag === "code") return `\`${(el.textContent ?? "").trim()}\``;
	if (tag === "pre") return "```\n" + ((el.querySelector("code") ?? el).textContent ?? "").trim() + "\n```";
	if (tag === "a") {
		const words = inlineOf(el, note);
		const href = (el.getAttribute("href") ?? "").trim();
		return href !== "" && !/^javascript:/i.test(href) ? `[${words}](${href})` : words;
	}
	if (tag === "strong" || tag === "b") return `**${inlineOf(el, note)}**`;
	if (tag === "em" || tag === "i") return `*${inlineOf(el, note)}*`;
	if (tag === "s" || tag === "del" || tag === "strike") return `~~${inlineOf(el, note)}~~`;
	return inlineOf(el, note);
}

/** One list as its lines: each item on its own, a nested list indented past its parent's marker. */
function listOf(list: Element, indent: string, note: Note): string {
	const ordered = list.tagName.toLowerCase() === "ol";
	const lines: string[] = [];
	let number = 0;
	for (const child of Array.from(list.children)) {
		if (child.tagName.toLowerCase() !== "li") continue;
		number += 1;
		const prefix = indent + (ordered ? `${number}. ` : "- ");
		let open = "";
		for (const part of Array.from(child.childNodes)) {
			if (part.nodeType === TEXT_NODE) {
				open += part.textContent ?? "";
				continue;
			}
			if (part.nodeType !== ELEMENT_NODE) continue;
			const el = part as Element;
			if (el.tagName.toLowerCase() === "ul" || el.tagName.toLowerCase() === "ol") {
				const word = tidyLine(open.replace(/\u00A0/g, " "));
				open = "";
				if (word !== "") lines.push(prefix + word);
				lines.push(listOf(el, " ".repeat(prefix.length), note));
				continue;
			}
			open += inlineElementOf(el, note);
		}
		const word = tidyLine(open.replace(/\u00A0/g, " "));
		if (word !== "") lines.push(prefix + word);
	}
	return lines.join("\n");
}

/** The blocks a stretch of HTML holds, in order: headings, paragraphs, lists and fences as their own, loose words gathered between them as one line. */
function blocksOf(parent: ParentNode, note: Note): string[] {
	const blocks: string[] = [];
	let loose = "";
	const flush = (): void => {
		const line = tidyLine(loose.replace(/\u00A0/g, " "));
		loose = "";
		if (line !== "") blocks.push(line);
	};
	for (const child of Array.from(parent.childNodes)) {
		if (child.nodeType === TEXT_NODE) {
			loose += child.textContent ?? "";
			continue;
		}
		if (child.nodeType !== ELEMENT_NODE) continue;
		const el = child as Element;
		const tag = el.tagName.toLowerCase();
		note(tag, el);
		if (SKIPPED_TAGS.has(tag)) continue;
		if (tag === "br") {
			loose += "\n";
			continue;
		}
		if (/^h[1-6]$/.test(tag)) {
			flush();
			const words = inlineOf(el, note).trim();
			if (words !== "") blocks.push(`${"#".repeat(Number(tag[1]))} ${words}`);
			continue;
		}
		if (tag === "pre") {
			flush();
			blocks.push("```\n" + ((el.querySelector("code") ?? el).textContent ?? "").trim() + "\n```");
			continue;
		}
		if (tag === "ul" || tag === "ol") {
			flush();
			const list = listOf(el, "", note);
			if (list !== "") blocks.push(list);
			continue;
		}
		if (tag === "p" || tag === "div") {
			flush();
			// A div with blocks of its own is those blocks; a div with only words is one line.
			const pieces = tag === "div" ? blocksOf(el, note) : [inlineOf(el, note)];
			for (const piece of pieces) if (tidyLine(piece.replace(/\u00A0/g, " ")) !== "") blocks.push(piece);
			continue;
		}
		loose += inlineElementOf(el, note);
	}
	flush();
	return blocks;
}

/** The markdown a clipboard's HTML string carries, in the one guarded step the composer's paste handler takes: null when it carries no formatting the composer draws, or when its HTML cannot be parsed or walked — the caller then lets the plain text paste go on. */
export function richPasteMarkdownOf(html: string): string | null {
	let parsed: Document | null = null;
	try {
		parsed = new DOMParser().parseFromString(html, "text/html");
	} catch {
		return null;
	}
	try {
		return parsed ? pasteMarkdownOf(parsed.body) : null;
	} catch {
		// A clipboard can hold HTML no walk finishes in: the plain text paste goes on instead.
		return null;
	}
}

/** The markdown `root`'s HTML carries, or null when it carries none of the formatting the composer draws — the caller then lets the plain text paste go on. */
export function pasteMarkdownOf(root: ParentNode): string | null {
	const seen = { formatted: false };
	const note: Note = (tag, el) => {
		if (tag === "a") {
			if (el.hasAttribute("href")) seen.formatted = true;
		} else if (FORMATTED_TAGS.has(tag)) seen.formatted = true;
	};
	const text = blocksOf(root, note)
		.filter((block) => block.trim() !== "")
		.join("\n\n")
		.replace(/\u00A0/g, " ")
		.split("\n")
		.map(tidyLine)
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	if (!seen.formatted || text === "") return null;
	return text;
}
