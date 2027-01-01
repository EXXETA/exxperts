import { createContext, type ReactNode, type RefObject, useContext, useEffect, useMemo, useState } from "react";
import { type FilePlace, findQuote, fold, placeAddress, type PlaceNow } from "../../../../web-server/src/file-place";
import { fetchJson } from "../../api";
import type { FileHeaders } from "./file-view";

/* A FILE OPENED AT A PLACE an answer rests on. The view goes there at once; the server looks for the words in the file as
   it is now, and where they moved the view follows, where they are gone one line says so. The words are marked with the
   browser's own highlight, so the file stays drawn as it was. */

/** `turn` grows with each press, so the same place pressed again is gone to again. */
export interface OpenedPlace { place: FilePlace; turn: number }

const Shown = createContext<OpenedPlace | null>(null);
/** The place the open file is to be shown at; null where it was opened by itself. */
export const useShownPlace = () => useContext(Shown);

/** `ask`: the route that looks for a place in this file. */
export function PlaceInFile({ opened, ask, headers, children }: { opened: OpenedPlace | undefined; ask: string | null; headers?: FileHeaders; children: ReactNode }) {
	const [now, setNow] = useState<{ of: OpenedPlace; is: PlaceNow } | null>(null);
	useEffect(() => {
		if (!opened || !ask) return;
		const request = new AbortController();
		fetchJson<PlaceNow>(`${ask}${ask.includes("?") ? "&" : "?"}place=${encodeURIComponent(placeAddress(opened.place))}`, { headers, signal: request.signal })
			.then((is) => setNow({ of: opened, is }))
			// The view stands at the place as the answer had it, and nothing is claimed.
			.catch(() => {});
		return () => request.abort();
		// `headers` are fixed for a file.
	}, [opened, ask]);
	const is = now !== null && now.of === opened ? now.is : null;
	const at = is?.state === "there" ? is.at : opened?.place.at;
	const sheet = is?.state === "there" ? is.sheet : opened?.place.sheet;
	const gone = is?.state === "gone";
	const shown = useMemo(() => (opened && !gone ? { turn: opened.turn, place: { ...opened.place, at: at!, ...(sheet ? { sheet } : {}) } } : null), [opened, gone, at, sheet]);
	return (
		<Shown.Provider value={shown}>
			{gone && <p className="file-place-gone" role="status">This file has changed since the answer. The passage is no longer in it.</p>}
			{children}
		</Shown.Provider>
	);
}

// ── Marking words in what is drawn ──────────────────────────────────────────

const NAME = "file-place";
const highlights = () => (typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined" ? CSS.highlights : null);

/** What stands for itself in a drawn file: the words of two of them never run together. */
const APART = "p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote, dt, dd, .file-code-line"; // not shown

interface Drawn { text: string; nodes: Array<{ node: Text; from: number }> }

/** `apart`: a space between any two pieces of text, for a page drawn as many of them. */
function drawnText(root: Node, apart: boolean): Drawn {
	const nodes: Drawn["nodes"] = [];
	let text = "", last: Element | null = null;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		const own = node.parentElement?.closest(APART) ?? null;
		if (nodes.length > 0 && (apart || own !== last)) text += "\n";
		last = own;
		nodes.push({ node, from: text.length });
		text += node.data;
	}
	return { text, nodes };
}

function rangeIn({ nodes }: Drawn, from: number, to: number): Range | null {
	const holding = (at: number) => {
		let low = 0, high = nodes.length;
		while (high - low > 1) {
			const middle = (low + high) >> 1;
			if (nodes[middle]!.from <= at) low = middle;
			else high = middle;
		}
		return nodes[low];
	};
	const first = holding(from), last = holding(to - 1);
	if (!first || !last) return null;
	const range = document.createRange();
	range.setStart(first.node, Math.min(from - first.from, first.node.length));
	range.setEnd(last.node, Math.min(to - last.from, last.node.length));
	return range;
}

/** From where to where a range of what is drawn stands in its text. */
function standsAt({ nodes }: Drawn, range: Range): readonly [from: number, to: number] {
	const inside = nodes.filter(({ node }) => range.intersectsNode(node));
	const first = inside[0], last = inside.at(-1);
	if (!first || !last) return [0, 0];
	return [first.from + (first.node === range.startContainer ? range.startOffset : 0), last.from + (last.node === range.endContainer ? range.endOffset : last.node.length)];
}

/** Where a view expects the words: the line or row itself, which is marked whole where the words can't be, or a heading they stand under. */
export interface Near { range: Range; under?: true }

/** The words' ranges in what is drawn, each at its nearest to where they are expected. */
export function rangesOf(root: Node, words: readonly string[], near: Near | null): Range[] {
	for (const apart of [false, true]) {
		const drawn = drawnText(root, apart);
		const folded = fold(drawn.text);
		const [expected, until] = near ? standsAt(drawn, near.range) : [0, 0];
		const away = ([at]: readonly [number, number]) => (at < expected ? expected - at : at > until ? at - until : 0);
		const found = words.flatMap((each) => {
			const places = findQuote(folded, each).filter(({ parts }) => !near?.under || parts[0]![0] >= expected);
			const nearest = places.sort((a, b) => away(a.parts[0]!) - away(b.parts[0]!))[0];
			return nearest?.parts ?? [];
		}).flatMap(([from, to]) => rangeIn(drawn, from, to) ?? []);
		if (found.length > 0) return found;
	}
	return near && !near.under ? [near.range] : [];
}

/** Marks the words, and leaves them marked until another place is, or the view goes. */
export function markRanges(ranges: readonly Range[]): () => void {
	const all = highlights();
	if (!all || ranges.length === 0) return () => {};
	const mark = new Highlight(...ranges);
	all.set(NAME, mark);
	return () => { if (all.get(NAME) === mark) all.delete(NAME); };
}

/** Brings a range a third down its scrolling box, and into its width. */
export function bringIntoView(range: Range): void {
	const at = range.getBoundingClientRect();
	let box = range.startContainer.parentElement;
	while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
	if (!box) return;
	const inside = box.getBoundingClientRect();
	box.scrollTop += at.top - inside.top - inside.height / 3;
	if (at.left < inside.left || at.right > inside.right) box.scrollLeft += at.left - inside.left - 24;
}

/**
 * For a view that is drawn as the page's own elements: goes to the place and marks its words once `drawn` is there, and
 * marks them again when their elements are drawn anew, as when a code's colours come.
 */
export function usePlaceInView(root: RefObject<HTMLElement | null>, drawn: unknown, near: (root: HTMLElement, place: FilePlace) => Near | null): void {
	const shown = useShownPlace();
	useEffect(() => {
		const box = root.current;
		if (!shown || !box) return;
		let unmark = () => {};
		let frame = 0;
		const mark = (goes: boolean) => {
			unmark();
			// Being written in, the text is the person's.
			if (box.querySelector(".file-edit")) return;
			const expected = near(box, shown.place);
			const ranges = rangesOf(box, shown.place.words, expected);
			unmark = markRanges(ranges);
			const first = ranges[0] ?? expected?.range;
			if (goes && first) bringIntoView(first);
		};
		mark(true);
		const watch = new MutationObserver(() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => mark(false));
		});
		watch.observe(box, { childList: true, subtree: true });
		return () => {
			watch.disconnect();
			cancelAnimationFrame(frame);
			unmark();
		};
		// `near` is the view's own and fixed.
	}, [shown, drawn, root]);
}

/** The element a view expects the words in, as a place. */
export function nearElement(element: Element | null | undefined, under?: true): Near | null {
	if (!element) return null;
	const range = document.createRange();
	range.selectNodeContents(element);
	return { range, ...(under ? { under } : {}) };
}
