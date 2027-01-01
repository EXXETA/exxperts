import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

/*
 * ROWS THAT STAND STILL (due-reminders.tsx). What waits for the person comes and goes by itself, and a press aimed at one row
 * must not land on another. So while the pointer or the keyboard is in the block of what waits, no row there comes, goes
 * or changes its place, and once they have left, what must move glides.
 */

/** A pointer that has not moved for this long is only lying there: its person reads, and what they read must be true. */
const RESTS_MS = 4_000;

/** Whether the pointer, or the focus of someone at the keyboard, is in the block. */
export function useHeld(block: RefObject<HTMLElement | null>): boolean {
	const [held, setHeld] = useState(false);
	useEffect(() => {
		let pointer = false;
		const look = () => {
			const at = document.activeElement;
			// Focus a mouse press left behind holds nothing: that person has gone on to something else.
			setHeld(pointer || (document.hasFocus() && !!at && !!block.current?.contains(at) && at.matches(":focus-visible")));
		};
		// A pointer at rest that something came up under aims at nothing: only one that moves there does.
		let last: { x: number; y: number } | null = null, rest: ReturnType<typeof setTimeout> | undefined;
		const over = (event: PointerEvent) => {
			const moved = last !== null && (last.x !== event.clientX || last.y !== event.clientY), was = pointer;
			last = { x: event.clientX, y: event.clientY };
			pointer = !!block.current?.contains(event.target as Node) && (pointer || moved);
			clearTimeout(rest);
			if (pointer) rest = setTimeout(gone, RESTS_MS);
			if (pointer !== was) look();
		};
		const gone = () => { clearTimeout(rest); pointer = false; look(); };
		const lifted = (event: PointerEvent) => { if (event.pointerType === "touch") gone(); };
		// The next focus is known only after the old one went.
		const later = () => setTimeout(look);
		const root = document.documentElement;
		document.addEventListener("pointerover", over);
		document.addEventListener("pointermove", over);
		root.addEventListener("pointerleave", gone);
		document.addEventListener("pointerup", lifted);
		document.addEventListener("pointercancel", lifted);
		document.addEventListener("focusin", look);
		document.addEventListener("focusout", later);
		window.addEventListener("blur", later);
		window.addEventListener("focus", look);
		return () => {
			clearTimeout(rest);
			document.removeEventListener("pointerover", over);
			document.removeEventListener("pointermove", over);
			root.removeEventListener("pointerleave", gone);
			document.removeEventListener("pointerup", lifted);
			document.removeEventListener("pointercancel", lifted);
			document.removeEventListener("focusin", look);
			document.removeEventListener("focusout", later);
			window.removeEventListener("blur", later);
			window.removeEventListener("focus", look);
		};
	}, [block]);
	return held;
}

/** A row by its key. `over`: what it stood for has ended while the person's hand was here. */
export interface StillRow { key: string; row: (over: boolean) => ReactNode; ended?: boolean }

/** The rows to show: the newest, or, while held, the ones that stood there when the hold began, each in its place. */
export function useStillRows(rows: readonly StillRow[], held: boolean): readonly StillRow[] {
	const shown = useRef(rows);
	if (!held || shown.current.length === 0) return (shown.current = rows);
	const now = new Map(rows.map((row) => [row.key, row]));
	return (shown.current = shown.current.map((row) => now.get(row.key) ?? (row.ended ? row : { key: row.key, row: () => row.row(true), ended: true })));
}

/** What moves as one: the parts of the block, what stands under it, and the rows inside a part. */
const ROWS = ".list-row";
/** While a page fills for the first time nothing glides. */
const FILLS_MS = 1_000;

/** Whatever a change in the block moves glides to its new place, and what is new there fades in. The start places are set before anything is drawn. */
export function useGlide(block: RefObject<HTMLElement | null>, on: boolean): void {
	const look = useRef<(() => void) | null>(null);
	useLayoutEffect(() => {
		if (!on || !block.current) return;
		const page = block.current.parentElement!, began = performance.now();
		let places = new Map<Element, number>(), width = page.clientWidth;
		const topOf = (part: HTMLElement, within: HTMLElement | null): number => {
			let top = 0;
			for (let at: HTMLElement | null = part; at && at !== page; at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
			return within ? top - topOf(within, null) : top;
		};
		const watch = new ResizeObserver(() => look.current?.());
		look.current = () => {
			const here = block.current;
			if (!here) return;
			const parts = [...here.children] as HTMLElement[];
			const under: HTMLElement[] = [];
			for (let next = here.nextElementSibling; next; next = next.nextElementSibling) under.push(next as HTMLElement);
			const rows = [...here.querySelectorAll<HTMLElement>(ROWS)];
			const moving: Array<[HTMLElement, HTMLElement | null]> = [...parts.map((part) => [part, null] as [HTMLElement, null]), ...rows.map((row) => [row, row.closest<HTMLElement>(".list")] as [HTMLElement, HTMLElement | null]), ...under.map((part) => [part, null] as [HTMLElement, null])];
			const before = places, still = performance.now() - began < FILLS_MS || page.clientWidth !== width || matchMedia("(prefers-reduced-motion: reduce)").matches;
			width = page.clientWidth;
			places = new Map(moving.map(([part, within]) => [part, topOf(part, within)]));
			for (const part of here.children) watch.observe(part);
			if (still) return;
			const timing = { duration: Number.parseFloat(getComputedStyle(page).getPropertyValue("--move-large")) || 0, easing: "ease-out" };
			for (const [part] of moving) {
				const was = before.get(part), is = places.get(part)!;
				if (was === undefined) { if (here.contains(part)) part.animate([{ opacity: 0 }, { opacity: 1 }], timing); continue; }
				if (was === is) continue;
				// One caught on its way starts from where it is seen.
				const shown = getComputedStyle(part).transform, from = was - is + (shown === "none" ? 0 : new DOMMatrixReadOnly(shown).m42);
				part.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], timing);
			}
		};
		watch.observe(block.current);
		look.current();
		return () => { watch.disconnect(); look.current = null; };
	}, [block, on]);
	useLayoutEffect(() => { look.current?.(); });
}
