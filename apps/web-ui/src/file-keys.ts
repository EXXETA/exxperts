import { useEffect, type RefObject } from "react";

/* THE KEYS OF AN OPEN FILE. They go to the part of it that scrolls, so that the arrows and Page Down read it at once,
   and back to the row or the card that opened it once it closes. */

const LOOK_EVERY_MS = 60;
/** A file is read, and the list behind it drawn again, within this; after it the keys stay where they are. */
const COMES_WITHIN_MS = 4_000;

/** Whoever writes keeps the keys: a file can open by itself while the person is in the message box. */
const writes = (element: Element | null): boolean => element instanceof HTMLElement && (element.isContentEditable || element.matches("input, textarea, select"));

/** The part of the file that scrolls: a sheet, a text, a PDF's pages. A page in a frame of its own has none that is ours. */
function scrollsIn(viewer: HTMLElement): HTMLElement | null {
	for (const each of viewer.querySelectorAll<HTMLElement>(".artifact-viewer-body, .artifact-viewer-body *")) {
		if (/auto|scroll/.test(getComputedStyle(each).overflowY) && each.clientHeight > viewer.clientHeight / 3) return each;
	}
	return null;
}

/** `opens`: what the button that opens this file carries in `data-opens-file`. */
export function useFileKeys(viewer: RefObject<HTMLElement>, opens: string, name: string): void {
	useEffect(() => {
		const from = document.activeElement;
		let timer: number | undefined;
		// A row that goes as its file opens drops the keys, and the page gives them to what had them before: only a key or
		// a press of the person's own puts them somewhere they should stay.
		let pressed = false;
		const press = () => { pressed = true; };
		const listen = (on: boolean) => { for (const kind of ["pointerdown", "keydown"]) (on ? document.addEventListener : document.removeEventListener).call(document, kind, press, true); };
		if (!writes(from)) {
			listen(true);
			const until = Date.now() + COMES_WITHIN_MS;
			const look = () => {
				// Gone already as this looks first, the row has left the keys with nobody.
				const rowGone = from === document.body || (from instanceof HTMLElement && from.getClientRects().length === 0);
				if (!viewer.current || (document.activeElement !== from && document.activeElement !== document.body && (pressed || !rowGone))) return listen(false);
				const words = scrollsIn(viewer.current);
				if (!words) {
					if (Date.now() < until) timer = window.setTimeout(look, LOOK_EVERY_MS); else listen(false);
					return;
				}
				listen(false);
				words.dataset.fileWords = "";
				// A sheet is a grid with keys of its own, and stays one.
				if (!words.hasAttribute("role")) {
					words.tabIndex = 0;
					words.setAttribute("role", "group");
					words.setAttribute("aria-label", name);
				}
				words.focus({ preventScroll: true });
			};
			look();
		}
		return () => {
			window.clearTimeout(timer);
			listen(false);
			const until = Date.now() + COMES_WITHIN_MS;
			// The list is read again before its rows stand there. A key or a press meanwhile has put the keys elsewhere, and there they stay.
			const back = () => {
				if (document.activeElement !== document.body) return;
				const button = from instanceof HTMLElement && from !== document.body && from.isConnected ? from : document.querySelector<HTMLElement>(`[data-opens-file="${CSS.escape(opens)}"]`);
				if (button) button.focus();
				else if (Date.now() < until) window.setTimeout(back, LOOK_EVERY_MS);
			};
			requestAnimationFrame(back);
		};
	}, [opens]);
}
