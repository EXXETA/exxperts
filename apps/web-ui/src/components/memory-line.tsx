// Every memory action in the chat is one quiet line, with one look: that the room learned something (learned-line.tsx) and
// what a forget asked in the chat did (forgotten-notes-row.tsx). It says what was done, never a note's words. It brightens
// under the pointer as the steps above it do. A press, Enter or Space leads to the notes in Memory, or, where Memory holds
// them no more, opens it with their words and the way back. What goes wrong is said under it, open or closed.

import { type ButtonHTMLAttributes, Children, type ReactNode, type RefObject } from "react";
import { BrainIcon, UndoIcon } from "./icons";

export function MemoryLine({ words, open, onToggle, onGo, notes, children, beside, after, status, at }: {
	words: string;
	/** Whether the body shows; only with onToggle. */
	open?: boolean;
	/** Without it (or onGo) the line is its words alone. */
	onToggle?: () => void;
	/** A press goes elsewhere: the line is one button and opens nothing; in place of onToggle. */
	onGo?: () => void;
	/** The notes the line is about, opened. */
	notes?: ReactNode;
	/** What the line offers, opened: Undo and the like. */
	children?: ReactNode;
	/** A button at the line's end, open or closed. */
	beside?: ReactNode;
	/** Said under the line whether or not it is open: a refusal, or what an Undo left. */
	after?: ReactNode;
	/** The words just changed to say an outcome (back in memory): a screen reader says them. */
	status?: boolean;
	/** The line on the page, for what brings it into view (memory-line-links.ts). */
	at?: RefObject<HTMLDivElement>;
}) {
	const body = Children.toArray([notes, children]);
	const said = <span className="memory-line-words"><MemorySign />{words}</span>;
	const head = onGo
		? <button type="button" className="learned-line-head" onClick={onGo}>{said}</button>
		: onToggle
		? <button type="button" className="learned-line-head" aria-expanded={open === true} onClick={onToggle}>{said}</button>
		: <div className="learned-line-head">{said}</div>;
	return (
		<div ref={at} className={`learned-line memory-line${status ? " quiet-line" : ""}${beside === undefined ? "" : " learned-note"}`} {...(status ? { role: "status" } : {})}>
			{beside === undefined ? head : <div className="learned-note-row">{head}{beside}</div>}
			{onToggle && open && body.length > 0 && <div className="learned-notes">{body}</div>}
			{after}
		</div>
	);
}

/** Before every line about memory, so it is never read as the answer's own last words. */
export const MemorySign = () => <span className="memory-line-sign"><BrainIcon size={15} /></span>;

/** What a line about memory offers, as a quiet word at its end: a word needs no pointing at to be understood. */
export function LineAct({ className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
	return <button type="button" {...rest} className={`learned-act${className ? ` ${className}` : ""}`} />;
}

/** The way back at a line's end, where the place the line leads to has none: a sign seen as the line is pointed at or reached by key. It takes no room, so nothing moves. */
export function LineUndo({ does = "Undo", about, busy, onUndo }: { /** The way back by its own name, as "Remove" for a folder that was given. */ does?: string; about: string; busy: boolean; onUndo: () => void }) {
	return <span className="line-undo"><button type="button" title={does} aria-label={`${does}: ${about}`} disabled={busy} onClick={onUndo}><UndoIcon size={13} /></button></span>;
}
