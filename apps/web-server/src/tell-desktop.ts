/**
 * Tells the desktop app, which started this server, that its rooms do something else now, so the dot on its icon and its
 * menu follow at once (apps/desktop/src/main.ts). Only that: the app reads its rooms itself. Started any other way, a
 * server has no channel to tell on, and nothing runs.
 */
import { whatRoomsDo } from "./rooms-at-work.js";

const ROOMS_CHANGED_MESSAGE = "exxperts:rooms-changed";
const LOOK_MS = 2_000;

export function startTellingDesktop(): { stop(): void } {
	if (typeof process.send !== "function") return { stop: () => {} };
	let known = whatRoomsDo(), again = false;
	const timer = setInterval(() => {
		const now = whatRoomsDo(), changed = now !== known;
		known = now;
		// Said once more at the next look: an answer's mark may be written a moment after its end.
		if ((changed || again) && process.connected) process.send?.({ type: ROOMS_CHANGED_MESSAGE }, undefined, undefined, () => { /* the app is gone */ });
		again = changed;
	}, LOOK_MS);
	timer.unref();
	return { stop: () => clearInterval(timer) };
}
