import { useSyncExternalStore } from "react";

/**
 * Whether the finder shows, and the rooms this window was in, newest first. Apart from the finder itself, so the
 * sidebar's search field, or anything else, opens it with one call and draws nothing of it.
 */
let open = false;
const listeners = new Set<() => void>();
const set = (next: boolean): void => {
	if (open === next) return;
	open = next;
	for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
};
const isOpen = () => open;

let begun = "", asked = "";
/** Opens the finder, with these words in its field where there are any. From an answer of "Ask all rooms" they were just asked: asking them again would lead in a circle. */
export const openFinder = (words?: unknown, justAsked = false): void => { begun = typeof words === "string" ? words : ""; asked = justAsked ? begun.trim() : ""; set(true); };
/** Opened from such an answer. */
export const finderFromAsk = (): boolean => asked !== "";
export const finderJustAsked = (words: string): boolean => words !== "" && words === asked;
/** The words the finder opens with. */
export const finderBegins = (): string => begun;
/** The words in it now: it is drawn anew where the page around it changes, as when a room is left just then, and goes on with them. */
export const finderHolds = (words: string): void => { begun = words; };
export const closeFinder = (): void => set(false);
export const useFinderOpen = (): boolean => useSyncExternalStore(subscribe, isOpen, isOpen);

const VISITS_KEY = "exxperts.finder-visits";
const VISITS = 30;
let visits: string[] | null = null;

/** The rooms opened in this window, newest first. Their last use on the server says nothing of a room only looked at. */
export function roomVisits(): readonly string[] {
	if (visits) return visits;
	try {
		const kept: unknown = JSON.parse(sessionStorage.getItem(VISITS_KEY) ?? "[]");
		visits = Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
	} catch {
		visits = [];
	}
	return visits;
}

export function noteRoomVisit(roomId: string): void {
	if (roomVisits()[0] === roomId) return;
	visits = [roomId, ...roomVisits().filter((id) => id !== roomId)].slice(0, VISITS);
	try {
		sessionStorage.setItem(VISITS_KEY, JSON.stringify(visits));
	} catch { /* kept for as long as the page stands */ }
}
