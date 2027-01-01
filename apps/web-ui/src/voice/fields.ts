import { useEffect, useState } from "react";

/**
 * Where dictated words may go: any field one writes sentences in, wherever the
 * cursor is. Never one that holds a secret: a key or a password said aloud
 * would stand there in full, and it is heard wrong anyway.
 */

export type Field = HTMLTextAreaElement | HTMLInputElement;

const SECRET_WORDS = /\b(?:api[ -]?keys?|keys?|secrets?|passwords?|passcodes?|passphrases?|tokens?|pin|credentials?)\b/i;
/** The app speaks English, but a page or a form in it may not. */
const SECRET_WORDS_ELSEWHERE = /passwort|kennwort|passphrase|schlüssel|geheimnis|geheimzahl|zugangsdaten|mots? de passe|contraseña|(?<!\p{L})(?:clés?|claves?)(?!\p{L})/iu;

/** Something is typed here, so the room behind it isn't meant. */
export function isTypedIn(element: Element | null): element is HTMLElement {
	if (element instanceof HTMLTextAreaElement) return true;
	if (element instanceof HTMLInputElement) return !["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"].includes(element.type);
	return element instanceof HTMLElement && element.isContentEditable;
}

function holdsSecret(field: Field): boolean {
	if (field.closest("[data-secret]") || /password|one-time-code|cc-/.test(field.autocomplete)) return true;
	// Shown by its eye, a key's field is an ordinary one by its type.
	const masked = getComputedStyle(field).getPropertyValue("-webkit-text-security");
	if (masked && masked !== "none") return true;
	const labelledBy = (field.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => (id ? document.getElementById(id)?.textContent : ""));
	// A long text is about its subject, not itself a key: only a line's own name counts there.
	const names = [field.name, field.id, field.getAttribute("aria-label"), ...labelledBy, ...(field instanceof HTMLInputElement ? [field.placeholder, ...[...(field.labels ?? [])].map((label) => label.textContent)] : [])];
	return names.some((name) => {
		const words = name?.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
		return !!words && (SECRET_WORDS.test(words) || SECRET_WORDS_ELSEWHERE.test(words.normalize("NFC")));
	});
}

/** The element as a field that takes dictated words, or null. */
export function fieldFor(element: Element | null): Field | null {
	if (!(element instanceof HTMLTextAreaElement) && !(element instanceof HTMLInputElement && (element.type === "text" || element.type === "search"))) return null;
	// The stand-in box while a room opens is gone in a moment.
	if (element.disabled || element.readOnly || element.closest(".room-frame") || holdsSecret(element)) return null;
	return element;
}

const WINDOWS = '[aria-modal="true"]';
export const openWindows = (): Element[] => [...document.querySelectorAll(WINDOWS)];

/** Calls back whenever the page has changed, at most once a frame. */
export function watchPage(look: () => void): () => void {
	let waiting = 0;
	const watcher = new MutationObserver(() => {
		if (waiting) return;
		// A timer: a page in the background draws no frames, and a microphone must close there too.
		waiting = window.setTimeout(() => { waiting = 0; look(); }, 16);
	});
	watcher.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal", "hidden", "class", "style"] });
	return () => { watcher.disconnect(); window.clearTimeout(waiting); };
}

/** A window lies over the page; looked at only while `on`. */
export function useWindowOver(on: boolean): boolean {
	const [over, setOver] = useState(false);
	useEffect(() => {
		if (!on) { setOver(false); return; }
		const look = () => setOver(document.querySelector(WINDOWS) !== null);
		look();
		return watchPage(look);
	}, [on]);
	return on && over;
}
