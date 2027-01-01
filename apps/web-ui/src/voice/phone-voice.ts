import { isTouchScreen } from "../platform";
import type { VoiceFailure } from "./microphone";

/**
 * Voice on a paired phone: the sound goes to the person's own computer, as
 * everything else a phone says does, and is understood there.
 */

/** A browser hands out the microphone on a secure page only: https, or the computer itself. */
export const mayListen = (): boolean => typeof navigator.mediaDevices?.getUserMedia === "function";

export const NOT_SECURE: VoiceFailure = {
	code: "not_secure",
	message: "The microphone needs a secure address.",
	fix: "Your computer shows how to get one, in Settings, Phone access. The microphone on your phone's keyboard works here too.",
};

/** What a phone may not fetch: a download is started at the computer, by the button that needs it there. */
export function notSetUp(needs: { listening: boolean; speaking: boolean }): VoiceFailure {
	const message = needs.listening && needs.speaking ? "Your computer isn't set up for talking yet." : needs.speaking ? "Your computer has no voice yet." : "Your computer can't understand speech yet.";
	// One place for all of it, and the same one that says how a phone gets its secure address.
	return { code: "not_set_up", message, fix: "There, open Settings, Phone access, and press Download beside “Speaking on your phone”. After that the microphone and calls work here." };
}

/** Trying again changes nothing: someone at the computer has to change something first. */
export const needsComputer = (failure: VoiceFailure): boolean => failure.code === "not_set_up" || failure.code === NOT_SECURE.code;

/** Focus opens the keyboard on a touch screen, over half of what one is looking at. */
export function focusBox(box: HTMLElement | null): void {
	if (!isTouchScreen()) box?.focus();
}

/**
 * A phone that locks or shows another app takes the microphone away, on some
 * without a word to the page.
 */
export function onPutAway(away: () => void): () => void {
	const changed = () => { if (document.hidden) away(); };
	document.addEventListener("visibilitychange", changed);
	return () => document.removeEventListener("visibilitychange", changed);
}

/** Nobody touches a phone they talk with, so it would lock in the middle of a sentence. The function it returns lets it sleep again. */
export function keepAwake(): () => void {
	let over = false;
	let lock: WakeLockSentinel | null = null;
	// Refused on a low battery, say: the phone then locks when it always does.
	void navigator.wakeLock?.request("screen").then((got) => { if (over) void got.release(); else lock = got; }).catch(() => {});
	return () => { over = true; void lock?.release().catch(() => {}); };
}

/** An iPhone switched to silent keeps a page's sound silent too, unless the page says that it was asked to play. */
export function playsAloud(on: boolean): void {
	const session = (navigator as { audioSession?: { type: string } }).audioSession;
	if (session) session.type = on ? "playback" : "auto";
}
