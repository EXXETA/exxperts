import { useSyncExternalStore } from "react";
import { ServiceUnreachableError } from "../api";

// Whether this phone reaches the computer, and what waits until it does. no-connection.tsx asks and shows it.

// Kept from one page to the next, each of which shows the line itself.
let lostNow = false;
/** When the computer could be reached again, by this page's clock; 0 while it never was lost. */
let backAt = 0;
const watchers = new Set<() => void>();
export function setLost(is: boolean): void {
	if (lostNow === is) return;
	lostNow = is;
	window.clearTimeout(settling);
	settling = 0;
	if (!is) {
		backAt = Date.now();
		settling = window.setTimeout(() => { settling = 0; for (const watcher of watchers) watcher(); }, TELLS_WITHIN_MS);
	}
	// The page moves down by the line's height (43-phone-app.css), so it covers nothing.
	document.documentElement.classList.toggle("phone-lost", is);
	for (const watcher of watchers) watcher();
}
function watch(watcher: () => void): () => void {
	watchers.add(watcher);
	return () => { watchers.delete(watcher); };
}

export const noConnectionNow = (): boolean => lostNow;

/** Whether this phone can't reach the computer now: what was sent waits, and nothing works on it yet. Never true on another screen. */
export const useNoConnection = (): boolean => useSyncExternalStore(watch, () => lostNow, () => false);

/** Longer than a phone takes to tell whether the connection it had still lives (wake.ts, ANSWER_WITHIN_MS). */
const TELLS_WITHIN_MS = 1_300;
let settling = 0;
/** Whether a message waits on this page now: there is no connection, or it is back and the old one may still turn out to be gone. */
export const sendsWaitNow = (): boolean => lostNow || settling !== 0;
export const useSendsWait = (): boolean => useSyncExternalStore(watch, sendsWaitNow, () => false);

/** When this phone last came back from no connection: what waited for it has waited for nothing else before. */
export const connectionBackAt = (): number => backAt;

/** How long a request may have failed before the phone knows that it has no connection. */
const NOTICED_WITHIN_MS = 8_000;
/** Resolves true once a lost connection is back, false when none was lost: the request then failed for another reason. */
function onceBack(): Promise<boolean> {
	return new Promise((resolve) => {
		let lost = lostNow;
		const timer = window.setTimeout(() => { if (!lost) end(false); }, NOTICED_WITHIN_MS);
		const unwatch = watch(() => { if (lostNow) lost = true; else end(true); });
		function end(back: boolean): void {
			window.clearTimeout(timer);
			unwatch();
			resolve(back);
		}
	});
}

/**
 * Sends what the person pressed on a phone, and again each time the connection is back, until the computer answered. For
 * what may arrive late and twice: a tick, or an answer that names its question. Never for a yes that lets a room act.
 */
export async function sendOnceBack<T>(send: () => Promise<T>): Promise<T> {
	for (;;) {
		try {
			return await send();
		} catch (error) {
			if (!(error instanceof ServiceUnreachableError) || !document.documentElement.classList.contains("phone-app") || !(await onceBack())) throw error;
		}
	}
}
