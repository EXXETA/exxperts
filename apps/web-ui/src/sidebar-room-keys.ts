import { useEffect, useRef, useState } from "react";
import { inSmallWindow } from "./desktop/shell";
import { chordWords, isMacPlatform } from "./platform";
import { t } from "./words";

// The keys that go from room to room without the mouse, on every screen.

const inMacApp = () => document.documentElement.classList.contains("desktop-app-mac");
/** A room by its number: Alt in a browser, which keeps Ctrl and ⌘ with a digit for its own tabs; ⌘ in the Mac app, which has none. */
const numberKey = () => (inMacApp() ? "Meta" : "Alt");

/** The keys as Shortcuts lists them. */
export function roomKeyWords(): { neighbours: string[]; numbers: string[] } {
	const alt = isMacPlatform() ? "⌥" : "Alt+";
	const number = (digit: string) => (inMacApp() ? chordWords(digit) : `${alt}${digit}`);
	return { neighbours: isMacPlatform() ? ["⌥↑", "⌥↓"] : ["Alt+Up", "Alt+Down"], numbers: [t("{key} to 9", { key: number("1") })] };
}

const NUMBERS_AFTER_MS = 500;
const layerOpen = () => !!document.querySelector('[aria-modal="true"], [role="alertdialog"], [role="menu"], [role="listbox"], .mermaid-viewer-overlay');
/** A Mac's ⌥ types in a field and moves its caret by paragraphs, so with words there the key stays the field's. */
const fieldNeeds = (target: EventTarget | null, digit: boolean) => {
	if (!isMacPlatform() || !(target instanceof HTMLElement)) return false;
	if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return digit || target.value !== "";
	return target.isContentEditable;
};

/** `go` opens the room `by` places from the open one, or the one with that number. True while the numbers show on the rows. */
export function useRoomKeys(go: (to: { by: 1 | -1 } | { number: number }) => void): boolean {
	const goRef = useRef(go);
	goRef.current = go;
	const [numbered, setNumbered] = useState(false);
	useEffect(() => {
		// A window of one room has no list to go along, and closes when its room goes.
		if (inSmallWindow()) return;
		let timer = 0;
		let shown = false;
		const rest = () => { window.clearTimeout(timer); timer = 0; shown = false; setNumbered(false); };
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === numberKey() && !event.ctrlKey && !event.shiftKey) {
				if (!event.repeat && !timer && !layerOpen()) timer = window.setTimeout(() => { shown = true; setNumbered(true); }, NUMBERS_AFTER_MS);
				return;
			}
			const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1];
			// Ctrl with Alt is AltGr, which types.
			const alone = !event.ctrlKey && !event.shiftKey && !event.defaultPrevented && !event.isComposing;
			const up = event.key === "ArrowUp";
			const to = !alone ? null
				: event.altKey && !event.metaKey && (up || event.key === "ArrowDown") ? { by: up ? -1 : 1 } as const
				: digit && (inMacApp() ? event.metaKey && !event.altKey : event.altKey && !event.metaKey) ? { number: Number(digit) } : null;
			if (!to) return rest();
			if (layerOpen() || (event.altKey && fieldNeeds(event.target, "number" in to))) return;
			event.preventDefault();
			goRef.current(to);
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (event.key !== numberKey()) return;
			// Alt let go on its own opens the window's menu on Windows and Linux. Here it was held for the numbers.
			if (shown) event.preventDefault();
			rest();
		};
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", rest);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", rest);
		};
	}, []);
	return numbered;
}
