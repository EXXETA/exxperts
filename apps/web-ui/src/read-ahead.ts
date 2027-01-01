// A room is read as the pointer comes to rest on it or presses it, so its messages are there by the time it is open.
// One room at a time, the one under the pointer; the read is called off when the pointer leaves it unpressed.
import { parseAppRouteHash } from "./app-route";
import type { PersistentAgentId } from "./types";

/** Long enough that a pointer on its way across the list reads none of the rooms it passes. */
const REST_MS = 30;
/** A read this long after its answer came no longer stands for the room's own read as it opens: it is asked again. On its way it stands however slow the line is. */
const FRESH_MS = 1_000;

interface Reading { agentId: PersistentAgentId; threadId: string; /** When its answer came; null while it is on its way. */ came: number | null; answer: Promise<unknown>; stop: AbortController; held: boolean }
let reading: Reading | null = null;
const isFresh = ({ came }: Reading): boolean => came === null || performance.now() - came < FRESH_MS;

/** Starts reading, unless this very conversation is on its way. `held`: a press asked for it, so leaving the row doesn't stop it, nor does another row that comes under the pointer as the list goes in its new order: that one isn't read. */
export function readAhead<T>(agentId: PersistentAgentId, threadId: string, held: boolean, read: (signal: AbortSignal) => Promise<T>): Promise<T> | null {
	const same = reading?.agentId === agentId && reading.threadId === threadId && isFresh(reading) ? reading : null;
	if (same) {
		same.held ||= held;
		return same.answer as Promise<T>;
	}
	if (!held && reading?.held && reading.came === null) return null;
	reading?.stop.abort();
	const stop = new AbortController();
	const answer = read(stop.signal);
	// Nobody may be waiting for it: a failure is the opening's to tell, which reads again.
	const now: Reading = { agentId, threadId, came: null, answer, stop, held };
	const done = () => { now.came = performance.now(); };
	answer.then(done, done);
	reading = now;
	return answer;
}

/** The read of this conversation begun a moment ago, for the opening to take as its own; null when there is none. */
export function takeReadAhead<T>(agentId: PersistentAgentId, threadId: string): Promise<T> | null {
	if (reading?.agentId !== agentId || reading.threadId !== threadId || !isFresh(reading)) return null;
	const { answer } = reading;
	reading = null;
	return answer as Promise<T>;
}

/** The pointer went elsewhere: the read is called off, unless a press asked for the room. */
export function stopReadAhead(): void {
	if (!reading || reading.held) return;
	reading.stop.abort();
	reading = null;
}

/** Tells the room whose link the pointer or the keyboard rests on, and with `pressed` at a press on it; then `left`. */
export function watchRoomLinks(over: (agentId: PersistentAgentId, pressed: boolean) => void, left: () => void): () => void {
	let link: Element | null = null, timer = 0;
	const roomOf = (at: Element | null): PersistentAgentId | null => {
		const route = at ? parseAppRouteHash(at.getAttribute("href") ?? "") : null;
		return route?.screen === "room" && !route.linked ? route.agentId : null;
	};
	const linkAt = (event: Event) => (event.target instanceof Element ? event.target.closest('a[href^="#/room/"]') : null);
	const come = (event: Event) => {
		const next = linkAt(event);
		if (next === link) return;
		const agentId = roomOf(next), before = roomOf(link);
		link = next;
		// The same room by another link of it, or its row drawn anew under a still pointer.
		if (agentId !== null && agentId === before) return;
		window.clearTimeout(timer);
		if (before) left();
		if (agentId) timer = window.setTimeout(() => over(agentId, false), REST_MS);
	};
	const press = (event: PointerEvent) => {
		if (event.button !== 0) return;
		const agentId = roomOf(linkAt(event));
		if (!agentId) return;
		window.clearTimeout(timer);
		over(agentId, true);
	};
	const goneFromPage = (event: PointerEvent) => { if (!event.relatedTarget) come(new Event("pointerout")); };
	document.addEventListener("pointerover", come, { passive: true });
	document.addEventListener("focusin", come);
	document.addEventListener("pointerout", goneFromPage, { passive: true });
	document.addEventListener("pointerdown", press, { capture: true, passive: true });
	return () => {
		window.clearTimeout(timer);
		document.removeEventListener("pointerover", come);
		document.removeEventListener("focusin", come);
		document.removeEventListener("pointerout", goneFromPage);
		document.removeEventListener("pointerdown", press, { capture: true });
	};
}
