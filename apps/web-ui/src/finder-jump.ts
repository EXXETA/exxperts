import { useEffect, useRef, useSyncExternalStore } from "react";
import type { FoundFile, FoundMessage, FoundNote } from "./finder-api";
import { drawEveryTurn, turnsWait } from "./draw-turns";
import { showWords } from "./show-words";
import { t } from "./words";

/**
 * From a found note, message, file or report to its place on the page: once its room is open, the Memory tab at the note,
 * the file beside the chat, or the chat at the message or the report, briefly lit. The place is looked for in the page, since a note's topic may be folded, a message may
 * stand in a part of the chat not read yet, above a cleared screen, or in an answer's folded steps.
 */
type Nothing = { file?: undefined; note?: undefined; message?: undefined; place?: undefined; alone?: undefined };
type JumpTo<T> = { roomId: string } & T & Omit<Nothing, keyof T>;
export type FinderJump = JumpTo<{ file: FoundFile }> | JumpTo<{ note: FoundNote; /** The memory shows over the page, with no room open under it. */ alone?: boolean }> | JumpTo<{ message: FoundMessage; /** The keyboard goes to the message too: what was pressed may be gone. */ keys?: boolean }> | JumpTo<{ place: PlaceInChat }>;

/** Where a person was in a room's chat: the message at its top and how far that stood below the chat's edge; at the chat's end, none. */
export interface PlaceInChat {
	roomId: string;
	itemId?: string;
	from?: string;
	above?: number;
}

/** What the room's page does for a jump. */
export interface JumpPage {
	/** The room whose chat is on screen; null while none is, or one is opening. */
	roomId: string | null;
	openNotes: () => void;
	/** Takes away the panel that covers the chat on a phone, or a file filling the window. */
	uncoverChat: () => void;
	/** Opens one of the room's files beside its chat; false while the room's files aren't known yet. */
	openFile: (file: FoundFile) => boolean;
	/** Clear screen keeps messages out of view. */
	cleared: boolean;
	showCleared: () => void;
	/** Earlier parts of the chat are not read yet. */
	more: boolean;
	loadEarlier: () => void;
}

const LOOKS_EVERY_MS = 60;
/** A room may take a while to open; once it shows, its place is there soon or not at all (deleted meanwhile). */
const ROOM_WAIT_MS = 20_000;
const PLACE_WAIT_MS = 6_000;
const LIT_MS = 2_400;

let wanted: FinderJump | null = null;
const listeners = new Set<() => void>();
const set = (next: FinderJump | null): void => {
	wanted = next;
	for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
};
const now = () => wanted;

export const jumpTo = (jump: FinderJump): void => set(jump);

const one = <T extends HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);

/** Lit through an attribute the page's own drawing never touches. */
function light(place: HTMLElement): void {
	for (const lit of document.querySelectorAll("[data-found]")) lit.removeAttribute("data-found");
	place.setAttribute("data-found", "");
	window.setTimeout(() => place.removeAttribute("data-found"), LIT_MS);
}

function showNote(note: FoundNote): boolean {
	const row = one(`.memory-panel [data-note="${CSS.escape(note.noteId)}"]`);
	if (!row) {
		// Its History, or a search in it, may stand in front of the notes.
		(one(`.memory-panel button[aria-label="${t("Back to the notes")}"]`) ?? one(`.memory-panel button[aria-label="${t("Search")}"][aria-expanded="true"]`))?.click();
		return false;
	}
	if (row.hidden) {
		// Among the older notes of a long subject.
		row.closest(".note-topic")?.querySelector<HTMLElement>(".note-older")?.click();
		return false;
	}
	row.scrollIntoView({ block: "center", behavior: "auto" });
	// The next Tab goes into the note; its light says where that is, so the row itself draws no ring.
	row.tabIndex = -1;
	row.focus({ preventScroll: true });
	light(row);
	return true;
}

const messageRow = (message: Pick<FoundMessage, "itemId" | "from">): HTMLElement | undefined =>
	[...document.querySelectorAll<HTMLElement>(`.messages [data-item="${CSS.escape(message.itemId)}"]`)].find((row) => (row.dataset.from ?? "") === (message.from ?? ""));

/** A sent mail or a changed event stands in a step's row, under as many as two folds: each is opened as a press would, one a look. */
function showChange(message: FoundMessage, page: JumpPage): boolean {
	const id = CSS.escape(message.itemId);
	const call = one(`.messages .call-entry[data-open="0"][data-holds~="${id}"] > button`);
	const card = one(`.messages .wk-card[data-steps~="${id}"]`);
	if (!card) {
		if (call) call.click();
		else if (page.cleared) page.showCleared();
		else if (turnsWait()) drawEveryTurn();
		else if (page.more) page.loadEarlier();
		return false;
	}
	const row = card.querySelector<HTMLElement>(`[data-step="${id}"]`);
	const closed = card.dataset.open === "0" ? card.querySelector<HTMLElement>("button.wk-head") : row ? row.querySelector<HTMLElement>('.wk-open[aria-expanded="false"]') : card.querySelector<HTMLElement>(".wk-more");
	if (closed) {
		closed.click();
		return false;
	}
	// Still unfolding, its rows are not where they will be.
	if (card.querySelector(".wk-body")?.getAnimations().length) return false;
	toMessage(card, message, row ?? undefined);
	return true;
}

function showTaskChange(message: FoundMessage, page: JumpPage): boolean {
	if (!showReport(message.itemId, page)) return false;
	const row = one(`.messages [data-job="${CSS.escape(message.itemId)}"]`);
	// Its letter opens with the row, a moment later.
	if (row) window.setTimeout(() => {
		row.querySelector<HTMLDetailsElement>("details.job-how")?.setAttribute("open", "");
		showWords(row, row, wordsToShow(message), foundIn(message));
	}, LOOKS_EVERY_MS);
	return true;
}

function keysTo(row: HTMLElement | undefined): void {
	const bubble = row?.querySelector<HTMLElement>(".bubble") ?? row;
	if (!bubble) return;
	bubble.tabIndex = -1;
	bubble.focus({ preventScroll: true });
}

function showMessage(message: FoundMessage, page: JumpPage): boolean {
	if (message.jobId) return showTaskChange(message, page);
	if (message.did) return showChange(message, page);
	const row = messageRow(message);
	if (!row) {
		const folded = one(`.messages :is(.wk-turn, .call-entry)[data-open="0"][data-holds~="${CSS.escape(message.itemId)}"] button`);
		if (folded) folded.click();
		else if (page.cleared) page.showCleared();
		else if (turnsWait()) drawEveryTurn();
		else if (page.more) page.loadEarlier();
		return false;
	}
	// A long message shows its first lines only: opened, so the words looked for are there to see.
	const more = row.querySelector<HTMLButtonElement>('.user-message-toggle[aria-expanded="false"]');
	if (more && wordsToShow(message)) {
		more.click();
		return false;
	}
	toMessage(row, message);
	// An answer above that is still being drawn (a picture, a formula) can push it away again: looked at once more, unless the reader has moved on.
	const box = row.closest<HTMLElement>(".messages");
	let moved = false;
	const moves = () => { moved = true; };
	for (const kind of ["wheel", "touchstart", "keydown", "pointerdown"]) box?.ownerDocument.addEventListener(kind, moves, { capture: true, once: true, passive: true });
	window.setTimeout(() => {
		for (const kind of ["wheel", "touchstart", "keydown", "pointerdown"]) document.removeEventListener(kind, moves, true);
		const again = messageRow(message);
		if (moved || !again || !box) return;
		const at = again.getBoundingClientRect(), view = box.getBoundingClientRect();
		if (at.bottom < view.top + 40 || at.top > view.bottom - 40) toMessage(again, message);
	}, 900);
	return true;
}

/** Back at the message that stood at the top, as far from it as before. Nothing is lit: the person knows the place. */
function showPlace(place: PlaceInChat, page: JumpPage): boolean {
	const chat = one(".messages");
	if (!chat) return false;
	if (!place.itemId) {
		chat.scrollTop = chat.scrollHeight;
		return true;
	}
	const row = messageRow({ itemId: place.itemId, from: place.from });
	if (!row) {
		if (page.cleared) return true;
		if (turnsWait()) drawEveryTurn();
		else if (page.more) page.loadEarlier();
		return false;
	}
	chat.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
	const move = () => { chat.scrollTop += row.getBoundingClientRect().top - chat.getBoundingClientRect().top - (place.above ?? 0); };
	move();
	// What stands above may still be drawn, and takes another height then.
	requestAnimationFrame(move);
	return true;
}

/** A report stands in the chat at the moment it ended, maybe in a part not read yet. */
function showReport(jobId: string, page: JumpPage): boolean {
	const report = one(`.messages [data-job="${CSS.escape(jobId)}"]`) ?? one(`.jobs-dock [data-job="${CSS.escape(jobId)}"]`);
	if (!report) {
		if (page.cleared) page.showCleared();
		else if (turnsWait()) drawEveryTurn();
		else if (page.more) page.loadEarlier();
		return false;
	}
	const name = report.querySelector<HTMLButtonElement>(".job-name");
	if (name?.getAttribute("aria-expanded") === "false") name.click();
	report.closest(".messages")?.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
	report.scrollIntoView({ block: "start", behavior: "auto" });
	light(report);
	return true;
}

function showFile(file: FoundFile, page: JumpPage): boolean {
	return file.jobId ? showReport(file.jobId, page) : page.openFile(file);
}

/** The first words found, with a little after them, which tells the place they stand in. */
function wordsToShow({ text, did, marks: [first] }: FoundMessage): string {
	// A letter's address, subject and text stand apart on the page: no more than the word itself is sure to be in one of them.
	if (first && did) return /^\S+/.exec(text.slice(first[0]))?.[0].replace(/…$/, "") ?? "";
	return first ? text.slice(first[0], Math.max(first[1], first[0] + 24)).replace(/\S*…$/, "") || text.slice(...first) : "";
}

/** How much of those words was looked for: only this is marked. */
const foundIn = ({ marks: [first] }: FoundMessage): number | undefined => first && first[1] - first[0];

/** `lit`: the part of `row` that is lit, where that is not the message itself. */
function toMessage(row: HTMLElement, message: FoundMessage, lit?: HTMLElement): void {
	// The chat follows its newest message until the reader scrolls up, and this is that: as a wheel turned one notch.
	row.closest(".messages")?.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
	row.scrollIntoView({ block: "center", behavior: "auto" });
	light(lit ?? row.querySelector<HTMLElement>(".bubble") ?? row);
	const words = wordsToShow(message);
	if (words) showWords(row, row, words, foundIn(message));
}

/** Runs the jump asked for last, on whichever screen the app shows. */
export function useFinderJump(page: JumpPage): void {
	const pageRef = useRef(page);
	pageRef.current = page;
	const jump = useSyncExternalStore(subscribe, now, now);
	useEffect(() => {
		if (!jump) return;
		const asked = performance.now();
		let arrived = 0;
		let uncovered = false;
		const timer = window.setInterval(() => {
			const at = performance.now();
			const page = pageRef.current;
			if (!jump.alone && page.roomId !== jump.roomId) {
				// Left again, or never opened: the room's own screen says why.
				if (arrived || at - asked > ROOM_WAIT_MS) set(null);
				return;
			}
			arrived ||= at;
			if (jump.note && !jump.alone && !one(".memory-panel")) page.openNotes();
			if ((jump.message || jump.place || jump.file?.jobId) && !uncovered) {
				uncovered = true;
				page.uncoverChat();
				return;
			}
			// Each part read, or topic opened, gives the place its whole time again.
			if ((jump.message || jump.place || jump.file?.jobId) && (page.more || turnsWait()) && at - asked < ROOM_WAIT_MS) arrived = at;
			if ((jump.note ? showNote(jump.note) : jump.file ? showFile(jump.file, page) : jump.place ? showPlace(jump.place, page) : showMessage(jump.message, page)) || at - arrived > PLACE_WAIT_MS) {
				if (jump.message && jump.keys) keysTo(messageRow(jump.message));
				set(null);
			}
		}, LOOKS_EVERY_MS);
		return () => window.clearInterval(timer);
	}, [jump]);
}
