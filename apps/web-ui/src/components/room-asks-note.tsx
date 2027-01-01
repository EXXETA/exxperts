import { useLayoutEffect, useRef } from "react";
import { roomNeedsAnswer } from "../../../web-server/src/room-box/card-text";
import { CloseIcon } from "./icons";
import { RoomDoor } from "./room-door";
import { questionTitle } from "../question-title";
import { said } from "../words";

/** A room that waits for the person's answer, and what it asks, where the server says it. */
export interface RoomThatAsks {
	agentId: string;
	displayName: string;
	asks?: string;
}

/**
 * Another room asks something: a small note that says which room and what, and leads there. It never answers: a yes is
 * given in the room, beside what it is for. It takes no focus, and its place in the page is there before it has words, so
 * a screen reader hears them as they come. `onlyHeard`: the list of rooms stands beside the page and shows it, so
 * nothing lies over the chat. `atFoot`: on a phone something else than the chat fills the page, whose buttons stand at
 * its top.
 */
export function RoomAsksNote({ note: asks, atFoot = false, onlyHeard = false, onOpen, onClose }: { note: RoomThatAsks | null; atFoot?: boolean; onlyHeard?: boolean; onOpen: (agentId: string) => void; onClose: () => void }) {
	const note = onlyHeard ? null : asks;
	const from = useRef<HTMLElement | null>(null);
	// At the foot a notice with Undo comes to the same place: it stands above the note (38-phone.css).
	const box = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!note || !atFoot || !box.current) return;
		const { style } = document.documentElement;
		style.setProperty("--room-note-foot", `${box.current.offsetHeight + 8}px`);
		return () => { style.removeProperty("--room-note-foot"); };
	}, [note, atFoot]);
	// Over the chat of a phone it would lie on the first words: the chat begins under it (60-calm.css).
	const overChat = note !== null && !atFoot;
	useLayoutEffect(() => {
		document.documentElement.toggleAttribute("data-another-asks", overChat);
		return () => document.documentElement.removeAttribute("data-another-asks");
	}, [overChat]);
	// Closed by the keyboard, the keys go back to where they came from.
	const close = () => {
		const back = from.current;
		onClose();
		if (back?.isConnected) back.focus({ preventScroll: true });
	};
	return (
		<div
			ref={box}
			className={`room-asks-note${note ? " is-shown" : ""}${atFoot ? " is-at-foot" : ""}`}
			onFocus={(event) => {
				const before = event.relatedTarget;
				if (!event.currentTarget.contains(before)) from.current = before instanceof HTMLElement ? before : null;
			}}
			onKeyDown={(event) => {
				if (event.key !== "Escape") return;
				event.stopPropagation();
				event.preventDefault();
				close();
			}}
		>
			{note && <RoomDoor id={note.agentId} name={note.displayName} size={24} light="input-needed" />}
			<p role="status" className={onlyHeard ? "sr-only" : undefined}>
				{asks && (asks.asks ? <><b>{asks.displayName} asks:</b> {questionTitle(asks.asks)}</> : `${said(roomNeedsAnswer(asks.displayName))}.`)}
			</p>
			{note && <button type="button" className="rs-btn rs-btn-sm" onClick={() => onOpen(note.agentId)} aria-label={`Open ${note.displayName}`}>Open</button>}
			{note && <button type="button" className="rs-btn rs-btn-quiet rs-btn-icon rs-btn-sm" onClick={close} aria-label="Close" title="Close"><CloseIcon size={14} /></button>}
		</div>
	);
}
