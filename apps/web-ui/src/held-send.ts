// Messages sent with Enter before their room can take them: kept, for that room alone, until it is ready. Each leaves the
// box at once and stands above it (components/held-bubbles.tsx), so a second one never joins the first. Whoever reads the
// box to keep it reads them with it (`withHeld`), so leaving for another room, or a page that goes away, puts them back
// as words not sent, and the box they come back to lets go of what it shows itself (`landHeld`).

import { useSyncExternalStore } from "react";
import type { BoxAnswer } from "./job-answer-box";
import { boxQuotes, joinQuotes, setBoxQuotes } from "./reply-box";
import { type ReplyQuote, sameQuote } from "./reply-quote";

export interface HeldMessage {
	readonly id: number;
	readonly words: string;
	/** The question of a job it answers. */
	readonly answers?: BoxAnswer | null;
	/** The held message its words were edited from. */
	readonly replaces?: string | null;
	/** Sent before the page knew which rooms it can ask: a room its words begin with is asked, as from the box. */
	readonly early?: true;
	/** What it replies to, which left the box with it. */
	readonly quotes?: readonly ReplyQuote[];
}

/** Sends them in order and says how many went. `waits`: the others can go once the room has the first; else they are
 *  words in the box again. */
export type SendHeld = (messages: readonly HeldMessage[]) => { went: number; waits: boolean };

const NONE: readonly HeldMessage[] = [];
/** By room, and the room whose frame lies over the page, if one does: only its messages may go then. */
let now: { readonly held: ReadonlyMap<string, readonly HeldMessage[]>; readonly frame: string | null } = { held: new Map(), frame: null };
let lastId = 0;
/** The rooms whose box stands on the page, under another room's frame too: what is held for one is read as that box is put away. */
const boxes = new Set<string>();
const listeners = new Set<() => void>();

function set(next: Partial<typeof now>): void {
	now = { ...now, ...next };
	for (const tell of listeners) tell();
}
function setHeld(roomId: string, messages: readonly HeldMessage[]): void {
	const held = new Map(now.held);
	if (messages.length > 0) held.set(roomId, messages);
	else if (!held.delete(roomId)) return;
	set({ held });
}

const heldIn = (roomId: string | null | undefined): readonly HeldMessage[] => (roomId && now.held.get(roomId)) || NONE;
const together = (parts: readonly string[]): string => parts.filter((part) => part.trim()).join("\n\n");

export function holdSend(roomId: string, words: string, more: Pick<HeldMessage, "answers" | "replaces" | "early"> = {}): void {
	if (!words.trim()) return;
	// Sent in the room's frame, the box and what it replies to are still those of the room being left.
	const quotes = more.early ? undefined : boxQuotes();
	setHeld(roomId, [...heldIn(roomId), { ...more, id: ++lastId, words: words.trim(), quotes }]);
	if (!more.early) setBoxQuotes();
}

/** The first `count` of a room's have gone; the others wait on. */
export function heldWent(roomId: string, count: number): void {
	if (count > 0) setHeld(roomId, heldIn(roomId).slice(count));
}

/** What a room held goes nowhere by itself any more: it is words in the box again, or goes with the rest of the room's (Forget, a deleted room). */
export const dropHeldOf = (roomId: string): void => setHeld(roomId, NONE);

/** The room's box stands on the page until the returned call. */
export function boxStands(roomId: string): () => void {
	boxes.add(roomId);
	return () => { boxes.delete(roomId); };
}

/** The room's box was put away with what is held for it. That goes nowhere by itself where the person went on to another room. */
export function heldPutAway(roomId: string): void {
	if (now.frame !== null && now.frame !== roomId) dropHeldOf(roomId);
}

/** A room's frame shows until the returned call. What is held for another goes nowhere: a room whose box still stands puts it away with that (heldPutAway), any other has it in its words already. */
export function keepSendOnlyFor(roomId: string): () => void {
	set({ frame: roomId, held: new Map([...now.held].filter(([each]) => each === roomId || boxes.has(each))) });
	return () => { if (now.frame === roomId) set({ frame: null }); };
}

/** One of them, taken back. */
export function takeBackHeld(id: number): void {
	for (const [roomId, messages] of now.held) {
		const message = messages.find((each) => each.id === id);
		if (!message) continue;
		if (message.quotes?.length) setBoxQuotes(joinQuotes(message.quotes, boxQuotes()));
		return setHeld(roomId, messages.filter((each) => each !== message));
	}
}

/** What the box holds with what is held for its room above it, as words to keep. */
export const withHeld = (roomId: string | null | undefined, words: string): string => (heldIn(roomId).length ? together([...heldIn(roomId).map((message) => message.words), words]) : words);

/** Kept words without the held ones they begin with, which stand above the box. */
export function withoutHeld(roomId: string | null | undefined, words: string): string {
	const first = together(heldIn(roomId).map((message) => message.words));
	if (!first) return words;
	return words === first ? "" : words.startsWith(`${first}\n\n`) ? words.slice(first.length + 2) : words;
}

/** The box took these words. Where the held ones came along elsewhere in them, the box shows them and they are held no more. */
export function landHeld(roomId: string | null | undefined, words: string): void {
	const first = together(heldIn(roomId).map((message) => message.words));
	if (first && withoutHeld(roomId, words) === words && `\n${words}\n`.includes(`\n${first}\n`)) dropHeldOf(roomId!);
}

/** What the held ones reply to, to be kept with their words; and kept quotes without those. */
export const heldQuotes = (roomId: string | null): readonly ReplyQuote[] => joinQuotes(...heldIn(roomId).map((message) => message.quotes));
export const withoutHeldQuotes = (roomId: string | null, quotes: readonly ReplyQuote[] = []): readonly ReplyQuote[] => quotes.filter((quote) => !heldQuotes(roomId).some((each) => sameQuote(each, quote)));

/** What is held for this room, oldest first. `box`: for its box, which sends them, so none while another room's frame lies over it. */
export function useHeldSends(roomId: string | null, box = false): readonly HeldMessage[] {
	const seen = useSyncExternalStore((tell) => { listeners.add(tell); return () => { listeners.delete(tell); }; }, () => now);
	return box && seen.frame !== null && seen.frame !== roomId ? NONE : (roomId && seen.held.get(roomId)) || NONE;
}

export const HELD_SEND_LINE = "Goes out as soon as the room is open.";
/** The same on a phone that can't reach the computer. */
export const HELD_FOR_CONNECTION_LINE = "Goes out as soon as the connection is back.";
