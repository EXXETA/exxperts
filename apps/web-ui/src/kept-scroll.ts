import { type RefObject, useLayoutEffect, useRef } from "react";

/** After this long away a page starts at its top again, as it does when it is opened anew. */
const KEPT_FOR_MS = 30 * 60_000;
/** So long a page may take to fill: what comes from the server late makes it long enough to stand where it stood. */
const FILLS_FOR_MS = 3_000;
const HANDS = ["pointerdown", "wheel", "keydown", "touchstart"] as const;
const left = new Map<string, { top: number; at: number; news: ReadonlySet<string> }>();

/**
 * Coming back to a page from a room, the person stands where they left it. `news`: what waits for them at its top, by id;
 * with something new there, the page opens at its top, so that they see it.
 */
export function useKeptScroll(page: RefObject<HTMLElement | null>, name: string, news: readonly string[] = []): void {
	const now = useRef(news);
	now.current = news;
	useLayoutEffect(() => {
		const box = page.current, was = left.get(name);
		if (!box) return;
		const back = was && Date.now() - was.at < KEPT_FOR_MS && now.current.every((id) => was.news.has(id)) ? was.top : 0;
		const stand = () => { box.scrollTop = back; if (box.scrollTop >= back - 1) settled(); };
		const fills = new ResizeObserver(stand), comes = new MutationObserver(() => { for (const part of box.children) fills.observe(part); });
		const late = window.setTimeout(() => settled(), FILLS_FOR_MS);
		// The person's own hand decides from then on.
		const settled = () => { window.clearTimeout(late); fills.disconnect(); comes.disconnect(); for (const hand of HANDS) document.removeEventListener(hand, settled, true); };
		for (const hand of HANDS) document.addEventListener(hand, settled, true);
		for (const part of box.children) fills.observe(part);
		comes.observe(box, { childList: true });
		stand();
		let top = box.scrollTop;
		// Read as it moves: once the page goes, its box has no place any more.
		const moved = () => { top = box.scrollTop; };
		box.addEventListener("scroll", moved, { passive: true });
		return () => {
			settled();
			box.removeEventListener("scroll", moved);
			left.set(name, { top, at: Date.now(), news: new Set(now.current) });
		};
	}, [page, name]);
}
