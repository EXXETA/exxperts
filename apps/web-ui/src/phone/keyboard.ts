// The phone's on-screen keyboard: whether it is up, for the bar and for 43-phone-app.css (`html.phone-typing`), and a field
// it would cover comes into view with its button. The message box has its own way up (phone-viewport.ts).
import { useSyncExternalStore } from "react";

const TYPES = "input, textarea, select, [contenteditable='true']";
/** Shorter than any on-screen keyboard, taller than a browser's own bars as they come and go. */
const KEYBOARD_AT_LEAST_PX = 140;
const GAP_PX = 12;

const root = document.documentElement;
const view = window.visualViewport;
const listeners = new Set<() => void>();
let up = false, width = window.innerWidth, tallest = view?.height ?? 0;

/** The keyboard is up when something takes words and the part of the page in view is that much shorter than it was. */
function look(): void {
	if (!view) return;
	if (window.innerWidth !== width) { width = window.innerWidth; tallest = 0; }
	tallest = Math.max(tallest, view.height);
	const now = !!document.activeElement?.matches(TYPES) && view.scale <= 1.01 && tallest - view.height >= KEYBOARD_AT_LEAST_PX;
	if (now !== up) {
		up = now;
		root.classList.toggle("phone-typing", up);
		for (const listener of listeners) listener();
	}
	if (up) revealField();
}

/** Scrolls what the field stands in until the field and the button beside it are above the keyboard. */
function revealField(): void {
	const field = document.activeElement;
	if (!view || !root.classList.contains("phone-app") || !field || field.closest(".composer")) return;
	const under = (field.closest("form") ?? field).getBoundingClientRect().bottom + GAP_PX - (view.offsetTop + view.height);
	if (under <= 0) return;
	for (let around = field.parentElement; around; around = around.parentElement) {
		const before = around.scrollTop;
		around.scrollTop += under;
		if (around.scrollTop - before > 0) return;
	}
}

// The field that takes the focus next is known a moment later, and the keyboard's last step comes without an event on some phones.
const lookSoon = () => { requestAnimationFrame(look); window.setTimeout(look, 350); };
view?.addEventListener("resize", lookSoon);
document.addEventListener("focusin", lookSoon);
document.addEventListener("focusout", lookSoon);

const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useKeyboardUp = (): boolean => useSyncExternalStore(watch, () => up);
