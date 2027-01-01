import { type MutableRefObject, useCallback, useRef } from "react";

const standing = new WeakMap<HTMLElement, Map<string, number>>();

/** One more, or one less, of what `mark` speaks of: the element carries the attribute as long as there is one. */
export function countMark(element: HTMLElement, mark: string, by: 1 | -1): void {
	const counts = standing.get(element) ?? new Map<string, number>();
	const now = (counts.get(mark) ?? 0) + by;
	counts.set(mark, now);
	standing.set(element, counts);
	element.toggleAttribute(mark, now > 0);
}

/** What the page tells its styles that it shows, as `data-shows-…` on the page itself:
 *  `bar` a room's bar, `rooms` the list of rooms, `drawer` that list as a drawer on a narrow window, `page` a page beside
 *  it, `first-run` the first start, `file` an open file, a report or a question on the side, `limit` the line about a spending limit, and `place`
 *  what the line about a folder gives way to: a panel that says the same, or a web page, and `talk` the chat with all rooms, whose
 *  box lies at the page's foot. */
export type PageMark = "bar" | "rooms" | "drawer" | "page" | "first-run" | "file" | "limit" | "place" | "talk";

/** The ref of an element the page speaks of so. A `html:has()` would do the same, but once the browser has tried one,
 *  each button that comes or goes in the message box, so each first letter too, has it style every button and icon of
 *  the chat anew: a third of a second in a chat of a thousand messages. */
export function usePageMark<T extends HTMLElement>(mark: PageMark, also?: MutableRefObject<T | null>): (element: T | null) => void {
	const marked = useRef(false);
	return useCallback((element: T | null) => {
		if (also) also.current = element;
		if (marked.current === (element !== null)) return;
		marked.current = element !== null;
		countMark(document.documentElement, `data-shows-${mark}`, element ? 1 : -1);
	}, [mark, also]);
}
