/**
 * Whether a page is a check for robots that stands in the way of its site. It
 * is only ever recognised, never answered: passing it is the person's, and the
 * room goes on with the rest of its job meanwhile.
 */

import type { Page } from "playwright";

/** A page that says little else than this stands in the way of the site. */
const SAYS_SO = /unusual traffic|(?:not|are you) a robot|(?:are|you're|you are) (?:a )?human|kein roboter|n'êtes pas un robot|no eres un robot|checking your browser|security verification|captcha/i;
const SHORT_PAGE_CHARS = 3_000;
/** Where the box to tick comes from. It lies in a frame of its own, which the page's text says nothing of. */
const CHECK_FRAMES = /^https:\/\/(?:challenges\.cloudflare\.com|(?:[\w-]+\.)?captcha-delivery\.com|(?:[\w-]+\.)?hcaptcha\.com)\//;
/** The words a room gives for handing such a page over, where the page itself wasn't recognised. */
export const NAMES_ROBOT_CHECK = /just a moment|\brobots?\b|\bhuman\b|captcha|cloudflare/i;

/** Sent to the page: the marks of a whole page that is nothing but a check, with the site's own menu around it or not. */
function isWholePageCheck(): boolean {
	const page = globalThis as any;
	return page._cf_chl_opt !== undefined
		|| (/^(?:just a moment|(?:nur )?einen moment|un instant|un momento|um momento|even geduld|attention required)\b/i.test(page.document.title) && page.document.querySelector('script[src*="/cdn-cgi/"], [name^="cf-"], [id^="cf-"], [id^="challenge-"]') !== null)
		|| page.document.querySelector("#px-captcha, form#captcha-form") !== null;
}

export async function isRobotCheck(page: Page, text: string): Promise<boolean> {
	// A form with the box beside its fields is the site's own, such as a sign-in.
	if (text.length < SHORT_PAGE_CHARS && (SAYS_SO.test(text) || (!/\btextbox\b/.test(text) && page.frames().some((frame) => CHECK_FRAMES.test(frame.url()))))) return true;
	return page.evaluate(isWholePageCheck).catch(() => false);
}
