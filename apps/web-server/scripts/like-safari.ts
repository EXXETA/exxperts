// Chromium as Safari gives focus, on a Mac and an iPhone: a pressed button gets none, and what had it loses it. Checks run
// in Chromium, and WebKit on Linux gives a button focus like every other browser, so only this shows the difference here.
// With REAL_WEBKIT=1, on a Mac, a check runs in WebKit itself instead (`npx playwright install webkit` once).
import { type Browser, type BrowserContext, chromium, webkit } from "playwright";

export const realWebkit = process.env.REAL_WEBKIT === "1";
export const safariLaunch = (): Promise<Browser> => (realWebkit ? webkit : chromium).launch();

export async function likeSafari(context: BrowserContext): Promise<BrowserContext> {
	if (!realWebkit) await context.addInitScript(() => {
		Object.defineProperty(Navigator.prototype, "vendor", { value: "Apple Computer, Inc." });
		const takesNone = "button, summary, a[href], input[type='checkbox'], input[type='radio']";
		// What a press does by itself comes after every listener of the page, unless one said no. An object, because a named
		// function carries a helper of the loader's into the page, which hasn't got it.
		const pressed = { handleEvent(event: Event): void {
			const on = event.target instanceof Element ? event.target.closest(takesNone) : null;
			// A press on what can be dragged is left to the browser: only its own answer begins a drag.
			if (!on || event.defaultPrevented || on.closest("[draggable='true']")) return;
			event.preventDefault();
			const around = on.parentElement?.closest<HTMLElement>("[tabindex]:not(button, a), [contenteditable='true']");
			if (around) around.focus({ preventScroll: true });
			else (document.activeElement as HTMLElement | null)?.blur();
		} };
		window.addEventListener("mousedown", () => { window.removeEventListener("mousedown", pressed); window.addEventListener("mousedown", pressed); }, true);
	});
	return context;
}
