// What the message being written replies to, and what the messages on the page reply to.
//
// The box's quotes stand beside its words: they leave it, wait and come back with them (BoxDraft.quotes). Once sent, a
// message's quotes are looked up by its id, whichever way it goes on: in a queue, held, on a line, sent again, edited.

import { useEffect, useSyncExternalStore } from "react";
import { readReplyQuotes, REPLY_QUOTES_MAX, type ReplyQuote, sameQuote } from "./reply-quote";

const NONE: readonly ReplyQuote[] = [];
const listeners = new Set<() => void>();
const watch = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const tellAll = (): void => { for (const tell of [...listeners]) tell(); };

let box: readonly ReplyQuote[] = NONE;
let full = false;
/** The room whose box takes a reply now, and how it takes the keys. */
let open: { readonly roomId: string; readonly focus: () => void } | null = null;

export const boxQuotes = (): readonly ReplyQuote[] => box;

export function setBoxQuotes(quotes: readonly ReplyQuote[] = NONE): void {
	if (box === quotes && !full) return;
	[box, full] = [quotes.length > 0 ? quotes : NONE, false];
	tellAll();
}

export const dropBoxQuote = (quote: ReplyQuote): void => setBoxQuotes(box.filter((each) => !sameQuote(each, quote)));

/** The next message replies to this as well. One too many stays out, and the box says so. */
export function replyTo(...quotes: ReplyQuote[]): void {
	const added = [...box, ...quotes.filter((quote) => !box.some((each) => sameQuote(each, quote)))];
	[box, full] = [added.slice(0, REPLY_QUOTES_MAX), added.length > REPLY_QUOTES_MAX];
	tellAll();
	open?.focus();
}

export const useBoxQuotes = (): readonly ReplyQuote[] => useSyncExternalStore(watch, boxQuotes);
/** One more was pressed than a message takes. */
export const useBoxQuotesFull = (): boolean => useSyncExternalStore(watch, () => full);

/** The room's box is there: its messages offer Reply until the returned call. */
export function openReplyBox(roomId: string, focus: () => void): () => void {
	const mine = { roomId, focus };
	open = mine;
	tellAll();
	return () => {
		if (open !== mine) return;
		open = null;
		tellAll();
	};
}
export const useTakesReply = (roomId: string | null): boolean => useSyncExternalStore(watch, () => roomId !== null && open?.roomId === roomId);

/** By message id. Kept as long as the page: what a message replies to never changes. */
const sent = new Map<string, readonly ReplyQuote[]>();
/** A message the room took while it answered stands in the chat under its bubble's id. */
export const quotesOf = (id: string): readonly ReplyQuote[] => sent.get(id) ?? (id.startsWith("out-") ? sent.get(id.slice("out-".length)) : undefined) ?? NONE;
export const useQuotesOf = (id: string): readonly ReplyQuote[] => useSyncExternalStore(watch, () => quotesOf(id));

export function keepQuotes(id: string, quotes: readonly ReplyQuote[] = NONE): void {
	if (quotes.length === 0 || sent.has(id) || quotes.some((quote) => gone.has(quote.of))) return;
	sent.set(id, quotes);
	tellAll();
}

/** Words brought together in one message bring what each replied to: every quote once, and as many as one message takes. */
export function joinQuotes(...lists: ReadonlyArray<readonly ReplyQuote[] | undefined>): readonly ReplyQuote[] {
	const all: ReplyQuote[] = [];
	for (const quote of lists.flatMap((list) => list ?? [])) if (!all.some((each) => sameQuote(each, quote))) all.push(quote);
	return all.slice(0, REPLY_QUOTES_MAX);
}

const gone = new Set<string>();
/** Deleted messages: what quoted them loses those words here too. */
export function quotesGone(ids: readonly string[]): void {
	for (const id of ids) gone.add(id);
	const left = (quotes: readonly ReplyQuote[]) => quotes.filter((quote) => !gone.has(quote.of));
	for (const [id, quotes] of sent) if (left(quotes).length < quotes.length) sent.set(id, left(quotes));
	if (left(box).length < box.length) box = left(box);
	tellAll();
}

/** The field a message goes to the server with; nothing for one that replies to nothing. */
export function quotesField(id: string): { quotes?: readonly ReplyQuote[] } {
	const quotes = quotesOf(id);
	return quotes.length > 0 ? { quotes } : {};
}

/**
 * A message gets its id as it goes: it takes the box's quotes with the box's words (`box`), else those of the messages
 * whose words it says again (`of`). One sent on under the id it had keeps its own.
 */
export function quotesGoWith(id: string, from: { box?: boolean; of?: ReadonlyArray<string | undefined> }): void {
	if (from.box) {
		const quotes = box;
		setBoxQuotes();
		keepQuotes(id, quotes);
	} else keepQuotes(id, joinQuotes(...(from.of ?? []).map((of) => (of === undefined ? undefined : quotesOf(of)))));
}

/** What the server says the messages it names reply to, wherever in its frame they stand. */
export function readQuotesIn(frame: unknown): void {
	const said = (frame ?? {}) as Record<string, unknown>;
	const named = [{ id: said.promptId ?? said.id, quotes: said.quotes }, ...Object.values(said).flatMap((list) => (Array.isArray(list) ? list : []))] as Array<{ id?: unknown; quotes?: unknown } | null>;
	for (const message of named) if (typeof message?.id === "string" && message.quotes !== undefined) keepQuotes(message.id, readReplyQuotes(message.quotes));
}

/** What the reply key does in the open room's chat (components/reply-quote.tsx); null outside one. */
let byKey: (() => void) | null = null;
export const replyByKey = (): (() => void) | null => byKey;
export function useKeyForReply(now: (() => void) | null): void {
	useEffect(() => {
		byKey = now;
		return () => { if (byKey === now) byKey = null; };
	}, [now]);
}
