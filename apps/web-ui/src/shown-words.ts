// The words of a part of the page as a person reads them there: a line for each block, a mark for each list row, and
// nothing of what is only pressed (Copy on a block of code) or only drawn.

const LINES = /^(?:ADDRESS|ARTICLE|BLOCKQUOTE|DIV|DL|DT|DD|FIGURE|FIGCAPTION|H[1-6]|HR|LI|OL|P|PRE|SECTION|TABLE|TR|UL)$/;

/** Where a line's end is one on the page as well; elsewhere it is a space. */
export const AS_TYPED = "pre, .user-message-content";

/** `asTyped`: a part cut out of such a place. */
export function shownWords(part: Node, asTyped = false): string {
	if (part.nodeType === Node.TEXT_NODE) {
		const words = part.textContent ?? "";
		return asTyped || part.parentElement?.closest(AS_TYPED) ? words : words.replace(/\s+/g, " ");
	}
	if (part instanceof Element) {
		if (part.matches('.file-place, button, svg, style, script, [hidden], [aria-hidden="true"]')) return "";
		if (part.tagName === "BR") return "\n";
		// A formula is drawn twice, once for a screen reader: its source says it once.
		const formula = part.matches(".katex") ? part.querySelector("annotation")?.textContent : null;
		if (formula) return formula;
	}
	const inside = [...part.childNodes].map((each) => shownWords(each, asTyped)).join("");
	if (!(part instanceof Element)) return inside;
	if (/^T[DH]$/.test(part.tagName)) return `${inside.trim()}\t`;
	if (part.tagName === "LI") {
		const list = part.parentElement;
		const mark = list?.tagName === "OL" ? `${((list as HTMLOListElement).start || 1) + [...list.children].indexOf(part)}. ` : "- ";
		return `\n${mark}${inside.trim()}\n`;
	}
	return LINES.test(part.tagName) ? `\n${part.tagName === "PRE" ? inside : inside.trim()}\n` : inside;
}
