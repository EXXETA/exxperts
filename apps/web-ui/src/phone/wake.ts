import { knownRemoteClientContext } from "../remote-client-context";

// Back from a phone's sleep: its connections are gone, though the page may not have been told.

/** Away at least this long, a phone may have dropped the connection. */
const MAY_HAVE_DROPPED_MS = 3_000;
let lost = false;
/** The computer could not be reached a moment ago (no-connection.tsx): the connection is gone, though it calls itself open. */
export const noteLost = (): void => { lost = true; };
/** Whether a phone's connection may be gone after `hiddenFor` out of sight, or since the computer was out of reach. */
export function mayHaveDropped(hiddenFor: number): boolean {
	const may = (hiddenFor >= MAY_HAVE_DROPPED_MS || lost) && knownRemoteClientContext()?.remote === true;
	lost = false;
	return may;
}
/** How long an answer may take before the connection counts as gone. Too soon only costs a quiet new connection. */
const ANSWER_WITHIN_MS = 1_000;
/** For this long after a wake a failed try is followed by the next at once: the phone's own network is coming back. */
const COMING_BACK_MS = 6_000;
export const COMING_BACK_RETRY_MS = 300;

let wokeAt = -Infinity;
export const markWoke = (): void => { wokeAt = performance.now(); };
export const comingBack = (): boolean => performance.now() - wokeAt < COMING_BACK_MS;

/** Ends the connection now, as if its loss had been told: a phone may wait long for the real word. */
function endHere(ws: WebSocket): void {
	const told = ws.onclose;
	ws.onclose = ws.onmessage = ws.onerror = null;
	try { ws.close(); } catch {}
	told?.call(ws, new CloseEvent("close", { code: 1006 }));
}

/** Long enough for a look at another app and back, short enough to run before the phone puts the page to sleep. */
const PUT_AWAY_AFTER_MS = 1_500;
/** Whether the page is out of sight on a phone, where a room is not held open: the computer has to know that nobody looks. */
export const putAway = (): boolean => document.visibilityState !== "visible" && knownRemoteClientContext()?.remote === true;

/**
 * Lets a room go once the phone's page is put away. A sleeping phone keeps the connection open for minutes, and the room
 * would take the person for being there: no notification of its question, and none of its answer.
 */
export function letGoOnceAway(ws: WebSocket): void {
	window.setTimeout(() => { if (putAway() && ws.readyState === WebSocket.OPEN) endHere(ws); }, PUT_AWAY_AFTER_MS);
}

/** Asks the server on `ws` for a word. With none in time, the connection ends here as if its loss had been told, and `lost` runs. */
export function dropIfDead(ws: WebSocket, lost: () => void): void {
	const alive = () => { window.clearTimeout(timer); ws.removeEventListener("message", alive); ws.removeEventListener("close", alive); };
	const timer = window.setTimeout(() => {
		alive();
		endHere(ws);
		lost();
	}, ANSWER_WITHIN_MS);
	ws.addEventListener("message", alive);
	ws.addEventListener("close", alive);
	try { ws.send(JSON.stringify({ type: "still_here" })); } catch {}
}
