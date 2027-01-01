import { inSmallWindow } from "./shell";

/**
 * Zooming makes a page narrower in its own pixels, so at the width of a phone the app's window would turn into the
 * phone's page: other bars, bigger buttons, no list of rooms. A person who zooms wants the same app, only bigger. So in
 * the app's own window the phone's page begins at 560 where a browser has it at 760, and the shell ends zooming in before
 * that (zoomIn in apps/desktop/src/app-menu.ts).
 */
const BEGINS = 560;
const later = typeof window !== "undefined" && navigator.userAgent.includes("ExxpertsDesktop") && !inSmallWindow();

/** A media query as the style sheets have it, with the width a phone's page begins at in this window. */
export const narrowMedia = (media: string): string =>
	later ? media.replace(/max-width: 7[26]0px/g, `max-width: ${BEGINS}px`).replace(/min-width: 7[26]1px/g, `min-width: ${BEGINS + 1}px`) : media;

/** The same in all style sheets of the page. */
export function narrowsLater(): void {
	const move = (rules: CSSRuleList) => {
		for (const rule of rules) {
			if (rule instanceof CSSMediaRule && narrowMedia(rule.media.mediaText) !== rule.media.mediaText) rule.media.mediaText = narrowMedia(rule.media.mediaText);
			if ("cssRules" in rule) move(rule.cssRules as CSSRuleList);
		}
	};
	if (later) for (const sheet of document.styleSheets) move(sheet.cssRules);
}
