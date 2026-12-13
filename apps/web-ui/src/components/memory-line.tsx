// Every memory action in the chat is one quiet line, with one look: what the room learned (learned-line.tsx) and what a
// forget asked in the chat deleted, kept or took out (forgotten-notes-row.tsx). Closed, it is one line of words, cut at
// its width. A line that opens in place has the arrow the steps above it have, and a press, Enter or Space opens it,
// with the notes and the way to undo it; a line that leads elsewhere is words alone, and a press goes there, since an
// arrow would promise something that opens here. No button stands in the chat while it is closed. What goes wrong is
// said under it, open or closed.
// A line whose words already hold its one note whole shows the note again only where they were cut; with nothing left
// to show, it does not open.

import { Children, useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { WorkIcon } from "./ThinkingRow";

export function MemoryLine({ words, open, onToggle, onGo, notes, wholeInHead, children, after, status, at }: {
	words: string;
	/** Whether the body shows; only with onToggle. */
	open?: boolean;
	/** Without it (or onGo) the line is its words alone. */
	onToggle?: () => void;
	/** A press goes elsewhere: the line is one button and opens nothing; in place of onToggle. */
	onGo?: () => void;
	/** The notes the line is about, opened. */
	notes?: ReactNode;
	/** The words name the line's one note in full: `notes` shows only where the line cuts them. Pass it only once what
	 * the line offers is known, since with nothing offered such a line does not open. */
	wholeInHead?: boolean;
	/** What the line offers, opened: Undo and the like. */
	children?: ReactNode;
	/** Said under the line whether or not it is open: a refusal, or what an Undo left. */
	after?: ReactNode;
	/** The words just changed to say an outcome (back in memory): a screen reader says them. */
	status?: boolean;
	/** The line on the page, for what brings it into view (memory-line-links.ts). */
	at?: RefObject<HTMLDivElement>;
}) {
	const cut = useWordsCut();
	const showNotes = !wholeInHead || cut.value;
	// Its one note whole in the words, and nothing to offer: opened, it would show nothing.
	const opens = onToggle !== undefined && (showNotes || Children.toArray(children).length > 0);
	const body = Children.toArray([showNotes && notes, children]);
	// The arrow keeps its room on a line that does not open, so the words are cut at the same width either way: otherwise
	// words cut beside the arrow would fit without it, and the line would turn from one to the other and back. A line that
	// leads elsewhere never has one, so it keeps no room for it.
	const said = <><span ref={cut.ref} className="memory-line-words">{words}</span>{!onGo && <WorkIcon name="chev" className="wk-caret memory-line-caret" />}</>;
	return (
		<div ref={at} className="learned-line memory-line" {...(status ? { role: "status" } : {})}>
			{onGo
				? <button type="button" className="learned-line-head" onClick={onGo}>{said}</button>
				: opens
				? <button type="button" className="learned-line-head" aria-expanded={open === true} onClick={onToggle}>{said}</button>
				: <div className="learned-line-head">{said}</div>}
			{opens && open && body.length > 0 && <div className="learned-notes">{body}</div>}
			{after}
		</div>
	);
}

/** Whether the words are cut at the line's width: measured after each change of them, and as the line's width changes. */
function useWordsCut(): { ref: (node: HTMLSpanElement | null) => void; value: boolean } {
	const [value, setValue] = useState(false);
	const shown = useRef<HTMLSpanElement | null>(null);
	const watching = useRef<ResizeObserver | null>(null);
	const measure = useCallback(() => {
		const node = shown.current;
		if (node) setValue(node.scrollWidth > node.clientWidth);
	}, []);
	const ref = useCallback((node: HTMLSpanElement | null) => {
		watching.current?.disconnect();
		watching.current = null;
		shown.current = node;
		if (!node || typeof ResizeObserver === "undefined") return;
		watching.current = new ResizeObserver(measure);
		watching.current.observe(node);
	}, [measure]);
	useLayoutEffect(measure);
	return { ref, value };
}
