import { useLayoutEffect, useRef } from "react";

/**
 * Close a transient surface (dialog, overlay) when Escape is pressed.
 *
 * Layers stack: a gateway modal opens over the settings overlay, the upload
 * dialog over the skills tab. One Escape must close only the TOPMOST layer,
 * not the whole pile at once, so every mounted hook registers on a shared
 * stack and a single document listener fires only the newest entry. Mount
 * order is the stacking order: the layer mounted last is the one on top.
 */
/** `leaves`: closing it goes to the page before, so a phone's Back is that already. */
type EscapeEntry = { fire: () => void; openedAt: unknown; leaves: () => boolean };
const escapeStack: EscapeEntry[] = [];
let listenerAttached = false;

function onDocumentKeyDown(event: KeyboardEvent) {
	if (event.key !== "Escape") return;
	const top = escapeStack[escapeStack.length - 1];
	if (top) top.fire();
}

/** A surface that closes on Escape is open: that Escape is its own. */
export function escapeLayerOpen(): boolean {
	return escapeStack.length > 0;
}

/** What Escape would do now, for another way to close what is on top (the browser's Back); false with nothing open. */
export function closeTopLayer(): boolean {
	const top = escapeStack.at(-1);
	top?.fire();
	return top !== undefined;
}
/** The newest surface that closes on Escape: closes it as Escape does, and the place in the history it opened at. For a phone's Back (phone/back.ts). */
export const topEscapeLayer = (): EscapeEntry | undefined => escapeStack[escapeStack.length - 1];

export function useEscapeKey(onEscape: () => void, enabled = true, leaves = false): void {
	const handlerRef = useRef(onEscape);
	handlerRef.current = onEscape;
	const leavesRef = useRef(leaves);
	leavesRef.current = leaves;
	// With the drawing of the surface, not after it: on a busy computer an Escape in between went to what lay under it.
	useLayoutEffect(() => {
		if (!enabled) return;
		const entry: EscapeEntry = { fire: () => handlerRef.current(), openedAt: window.history.state?.appIndex, leaves: () => leavesRef.current };
		escapeStack.push(entry);
		if (!listenerAttached) {
			document.addEventListener("keydown", onDocumentKeyDown);
			listenerAttached = true;
		}
		return () => {
			const index = escapeStack.indexOf(entry);
			if (index !== -1) escapeStack.splice(index, 1);
			if (escapeStack.length === 0 && listenerAttached) {
				document.removeEventListener("keydown", onDocumentKeyDown);
				listenerAttached = false;
			}
		};
	}, [enabled]);
}
