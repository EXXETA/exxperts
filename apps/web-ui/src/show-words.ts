// Marks words inside an answer already on screen and brings them into view: with the browser's own highlight, so the
// answer's elements stay as they were rendered.

const NAME = "round-table-words";
const SHOWN_MS = 6_000;
let timer: ReturnType<typeof setTimeout> | undefined;

/** The words as they compare: letters, digits and marks, with quotes and dashes of one kind and no spaces or markdown signs. */
const plain = (char: string): string => (/[\s*_`~#>|]/u.test(char) ? "" : /[\u2018\u2019\u201a\u201b]/.test(char) ? "'" : /[\u201c\u201d\u201e\u00ab\u00bb]/.test(char) ? '"' : /[\u2010-\u2015]/.test(char) ? "-" : char.toLowerCase());

/** `marked`: how many of `words` are marked, from their first; the rest only tells which place is meant. */
function rangeOf(root: HTMLElement, words: string, marked: number): Range | null {
	const looked = [...words].map(plain).join(""), shown = [...words.slice(0, marked)].map(plain).join("").length;
	if (looked.length < 3) return null;
	let all = "";
	const places: { node: Text; at: number }[] = [];
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		for (let at = 0; at < node.data.length; at++) {
			const kept = plain(node.data[at]!);
			for (let i = 0; i < kept.length; i++) places.push({ node, at });
			all += kept;
		}
	}
	const from = all.indexOf(looked);
	if (from < 0) return null;
	const range = document.createRange();
	const first = places[from]!, last = places[from + shown - 1]!;
	range.setStart(first.node, first.at);
	range.setEnd(last.node, last.at + 1);
	return range;
}

/** `card` flashes when the words can't be marked in it, so the person still sees where they were sent. */
export function showWords(card: HTMLElement, answer: HTMLElement, words: string, marked = words.length): void {
	const highlights = typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null;
	const range = highlights && typeof Highlight !== "undefined" ? rangeOf(answer, words, marked) : null;
	const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
	(range?.startContainer.parentElement ?? card).scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
	clearTimeout(timer);
	highlights?.delete(NAME);
	card.classList.remove("is-shown");
	if (range) highlights!.set(NAME, new Highlight(range));
	else {
		void card.offsetWidth;
		card.classList.add("is-shown");
	}
	timer = setTimeout(() => { highlights?.delete(NAME); card.classList.remove("is-shown"); }, SHOWN_MS);
}
