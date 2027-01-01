import { useEffect } from "react";
import { isTouchScreen } from "./platform";

/** Whether the person can see it: it has a size, and nothing is drawn over its middle. */
export function inSight(element: HTMLElement | null): boolean {
	if (!element) return false;
	const box = element.getBoundingClientRect();
	const [left, top, right, bottom] = [Math.max(0, box.left), Math.max(0, box.top), Math.min(window.innerWidth, box.right), Math.min(window.innerHeight, box.bottom)];
	if (right - left < 1 || bottom - top < 1) return false;
	const there = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
	return there !== null && element.contains(there);
}

/**
 * The keys go to the message box, where they answer the room's question and start the next message. False where that
 * would be a surprise: on a touch screen, whose keyboard would come up, and under something that covers the box.
 */
export function keysToChat(): boolean {
	const box = document.querySelector<HTMLTextAreaElement>(".composer-box textarea");
	if (isTouchScreen() || !inSight(box)) return false;
	box!.focus({ preventScroll: true });
	return document.activeElement === box;
}

/** What stood beside or over the chat has closed with the keys in it: without this they are nowhere, and Tab starts at the top of the page. */
export function useKeysBackToChat(open: boolean): void {
	useEffect(() => {
		if (!open) return;
		return () => {
			// Once the page is drawn without it, so that the box is there to be seen.
			requestAnimationFrame(() => {
				const active = document.activeElement;
				// In a narrow window the tab of the place just left may have them; the Chat's own tab was pressed, and keeps them.
				if (active === document.body || active?.matches('.room-places [aria-selected="false"]')) keysToChat();
			});
		};
	}, [open]);
}
