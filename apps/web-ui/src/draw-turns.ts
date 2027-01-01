// A long chat draws its last turns first, so the room is on screen at once, and a few screens of the ones before them
// after, a few at a time while the page has nothing else to do. Older ones wait until the reader comes near them, or
// something looks for them (drawEveryTurn): a chat of a year, drawn whole each time its room opens, keeps a slow
// computer busy for a minute and holds its memory. A short chat is drawn whole.
import { useEffect, useState } from "react";
import type { ChatPlace } from "./chat-place";
import type { ChatItem } from "./types";

const DRAWN_WHOLE_UP_TO = 8;
/** The turns drawn first: enough to fill the screen, which two long answers do and short ones need more for. */
const DRAWN_FIRST = { least: 2, most: 6, characters: 2_400 };
export const DRAWN_PER_STEP = 5;
/** Drawn before anyone scrolls: enough that a reader who starts to is not waiting for the page. */
const DRAWN_AHEAD = 20;
/** How near the top of what is drawn the reader comes before more is. */
const NEAR_TOP_SCREENS = 2;

const askers = new Set<() => void>();
let waiting = 0;
/** Whether the chat on screen has turns still to draw. */
export const turnsWait = (): boolean => waiting > 0;
/** Something looks for a message by its words or its place, and it may be in a turn not drawn yet: the chat on screen draws all of them. */
export function drawEveryTurn(): void {
	for (const each of [...askers]) each();
}

// The browser's own search and a print see only what is drawn.
if (typeof window !== "undefined") {
	window.addEventListener("keydown", (event) => { if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f") drawEveryTurn(); }, true);
	window.addEventListener("beforeprint", drawEveryTurn);
}

/**
 * Draws the turns that wait, oldest last: `left` of them, of which `leftAtFirst` waited as the chat opened. `draw` draws
 * one step more. The returned function is told of each scroll of `box`.
 */
export function useOlderTurns({ left, leftAtFirst, box, ready, draw }: { left: number; leftAtFirst: number; box: () => HTMLElement | null; ready: () => boolean; draw: () => void }): (el: HTMLElement) => void {
	const [nearTop, setNearTop] = useState(false);
	const [all, setAll] = useState(false);
	useEffect(() => {
		const ask = () => setAll(true);
		askers.add(ask);
		return () => { askers.delete(ask); };
	}, []);
	useEffect(() => {
		waiting = left;
		return () => { waiting = 0; };
	}, [left]);
	useEffect(() => {
		if (left === 0) return;
		const el = box();
		if (!all && leftAtFirst - left >= DRAWN_AHEAD && el && !isNearTop(el)) return;
		return whenIdle(draw, ready);
		// A step drawn above pushes the reader away from the top, which the next look at the box sees.
	}, [left, nearTop, all]);
	return (el) => { if (left > 0) setNearTop(isNearTop(el)); };
}
/** What is drawn so far ends before the view does. */
export const notFull = (el: HTMLElement | null): boolean => el !== null && el.clientHeight > 0 && el.scrollHeight <= el.clientHeight;
const isNearTop = (el: HTMLElement): boolean => el.scrollTop <= el.clientHeight * NEAR_TOP_SCREENS;

function turnsThatFill(items: readonly ChatItem[]): number {
	let turns = 0, characters = 0;
	for (let at = items.length - 1; at >= 0; at--) {
		const item = items[at]!;
		if ((item.kind === "user" || item.kind === "assistant") && item.text) characters += item.text.length;
		if (opensTurn(item) && ++turns >= DRAWN_FIRST.least && (turns === DRAWN_FIRST.most || characters >= DRAWN_FIRST.characters)) return turns;
	}
	return turns;
}

/** The turns of a chat, as groupIntoTurns draws them: each message of the person's opens one, and so does the line of a call (voice/call-fold.ts). */
export const opensTurn = (item: ChatItem): boolean => (item.kind === "user" ? !item.steered : item.kind === "system" && !!item.call?.said);

export const turnCount = (items: readonly ChatItem[]): number => items.reduce((count, item) => (opensTurn(item) ? count + 1 : count), 0);

/** How many of the oldest turns wait as the chat opens: none from the turn before the one the person stood at. */
export function turnsLeftForLater(items: readonly ChatItem[], place: ChatPlace | undefined): number {
	const turns = items.filter(opensTurn);
	if (turns.length <= DRAWN_WHOLE_UP_TO) return 0;
	const last = turns.length - turnsThatFill(items);
	if (!place || place === "end") return last;
	return Math.max(0, Math.min(last, turns.findIndex((item) => item.id === place.turn) - 1));
}

/** The turn a chat is drawn from while its `waits` oldest wait. Named, not counted: a chat that goes on in a new part loses the turns that waited, and as many of its newest would be left out in their place. */
export const turnAfter = (items: readonly ChatItem[], waits: number): string | null => (waits > 0 ? items.filter(opensTurn)[waits]?.id ?? null : null);

/** How many turns stand before that one, and none once it is gone: then all of the chat is drawn. */
export function turnsBefore(items: readonly ChatItem[], turn: string | null): number {
	return turn === null ? 0 : Math.max(0, items.filter(opensTurn).findIndex((item) => item.id === turn));
}

/** Runs once the page is idle, or after a while in any case, and not before `ready`. Returns the way to call it off. */
export function whenIdle(run: () => void, ready: () => boolean): () => void {
	let idle = 0, timer = 0;
	const go = () => {
		if (ready()) run();
		else timer = window.setTimeout(ask, 100);
	};
	const ask = () => {
		if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(go, { timeout: 500 });
		else timer = window.setTimeout(go, 16);
	};
	ask();
	return () => {
		window.clearTimeout(timer);
		if (idle) window.cancelIdleCallback(idle);
	};
}

/** The message the chat's last turn begins with. */
export function newestTurn(items: readonly ChatItem[]): ChatItem | undefined {
	for (let at = items.length - 1; at >= 0; at--) if (opensTurn(items[at]!)) return items[at];
	return undefined;
}
