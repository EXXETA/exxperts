import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePageMark } from "../page-marks";

/** A piece of the page drawn once and moved into each screen that shows it, instead of made anew by each. */
export interface KeptPiece {
	host: HTMLElement;
	/** How far each part of it was scrolled, which a node loses as it is moved. */
	scrolled: Map<Element, number>;
	/** What in it had the keys as its last screen went. */
	focused: HTMLElement | null;
}

export function useKeptPiece(): KeptPiece {
	const [piece] = useState<KeptPiece>(() => {
		const host = document.createElement("div");
		host.className = "kept-place";
		const scrolled = new Map<Element, number>();
		host.addEventListener("scroll", (event) => { if (event.target instanceof Element && host.isConnected) scrolled.set(event.target, event.target.scrollTop); }, { capture: true, passive: true });
		return { host, scrolled, focused: null };
	});
	return piece;
}

/** Where a screen shows the piece. */
export function KeptPlace({ piece }: { piece: KeptPiece }) {
	const place = useRef<HTMLDivElement | null>(null);
	const markRef = usePageMark("rooms", place);
	useLayoutEffect(() => {
		const { host, scrolled } = piece;
		if (host.parentNode !== place.current) place.current!.append(host);
		for (const [part, top] of scrolled) {
			if (!host.contains(part)) scrolled.delete(part);
			else if (part.scrollTop !== top) part.scrollTop = top;
		}
		const back = piece.focused;
		piece.focused = null;
		if (back && host.contains(back) && document.activeElement === document.body) back.focus({ preventScroll: true });
		// Runs while the old screen still stands.
		return () => { piece.focused = host.contains(document.activeElement) ? document.activeElement as HTMLElement : null; };
	}, [piece]);
	return <div className="kept-place" ref={markRef} />;
}

/** The piece itself, once for the whole app, after the screen that shows it: its place is there before it is drawn. */
export function keptPiece(piece: KeptPiece, children: ReactNode): ReactNode {
	return createPortal(children, piece.host);
}
