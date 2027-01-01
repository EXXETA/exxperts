import { useSyncExternalStore } from "react";

// Whether the pointer is over the rooms in the left column, or the keyboard in the column. One watch for the whole page, since each screen draws a
// column of its own: the one that comes must know that the pointer already rests on it.
const COLUMN = "aside.rooms-sidebar";
// Beside the list no click can miss its row: from there, a room may move.
const LIST = `${COLUMN} .rooms-sidebar-scroll`;
const inColumn = (target: EventTarget | null) => target instanceof Element && !!target.closest(COLUMN);

let pointer = false;
let keyboard = false;
let inUse = false;
const listeners = new Set<() => void>();

function settle(): void {
	if (inUse === (pointer || keyboard)) return;
	inUse = !inUse;
	for (const listener of [...listeners]) listener();
}

/** A click leaves the focus on what was clicked: only the keyboard's own focus counts, or the list would stay still long after. */
function readKeyboard(): void {
	keyboard = inColumn(document.activeElement) && document.activeElement!.matches(":focus-visible");
	settle();
}

let watching = false;
function watch(): void {
	if (watching) return;
	watching = true;
	// A finger doesn't rest on a row, so only a mouse or a pen holds the list.
	document.addEventListener("pointerover", (event) => { pointer = event.pointerType !== "touch" && event.target instanceof Element && !!event.target.closest(LIST); settle(); }, { capture: true, passive: true });
	document.documentElement.addEventListener("pointerleave", () => { pointer = false; settle(); });
	document.addEventListener("focusin", readKeyboard);
	document.addEventListener("focusout", () => queueMicrotask(readKeyboard));
}

export function useSidebarInUse(): boolean {
	return useSyncExternalStore((listener) => {
		watch();
		listeners.add(listener);
		// The column before this one took its focus with it, and no event says so.
		readKeyboard();
		return () => listeners.delete(listener);
	}, () => inUse);
}
