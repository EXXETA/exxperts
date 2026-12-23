// How a browser smoke whose rows remove their routes keeps one. Not a smoke itself: the smokes import it.
import type { BrowserContext } from "playwright";

// A pattern no address matches: `(?!)` asks that the empty text not come next, and it comes next at every place in
// every address. A route keeps the browser's interception on whatever its pattern, so this one keeps it on and handles
// no request.
export const NO_ADDRESS = /(?!)/;

// Checked as each smoke loads this, on addresses of the kinds a page sends: the app's own, with and without a query, its
// socket, another origin at the address the first kept route had, a blank page, a data address and an empty one.
for (const address of [
	"http://127.0.0.1:4321/api/persistent-agents",
	"http://127.0.0.1:4321/auth/session?token=t#/rooms",
	"ws://127.0.0.1:4321/ws?client=page",
	"https://example.com/smoke-kept-route/no-request-goes-here",
	"about:blank",
	"data:text/plain,a",
	"",
]) {
	if (NO_ADDRESS.test(address)) throw new Error(`the kept route's pattern matches "${address}"; it must match no address`);
}

/**
 * A route the context keeps for its whole life, for a smoke whose rows route a page's requests and later remove those
 * routes. Removing the last route of a page and its context turns the browser's request interception off, and a
 * request the page starts at that moment can be left paused for good: never sent, never failed, so the row waiting on
 * it runs out of time. With this route in place the interception never goes off until closeContext removes it.
 * Called right after the context is made, before its first page loads. It matches no address, so every request goes
 * on as it would without it, its headers untouched and without a stop in this process, and a row's own routes, the
 * page's or the context's, run as they did. While interception is on, the browser keeps no HTTP cache for the
 * context's pages, as during any row's own route.
 */
export async function keepARoute(context: BrowserContext): Promise<void> {
	await context.route(NO_ADDRESS, (route) => route.fallback());
}
