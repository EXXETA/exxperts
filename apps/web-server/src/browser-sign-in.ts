import crypto from "node:crypto";
import { AUTH_COOKIE_NAME, AUTH_TOKEN, OLDER_AUTH_COOKIE_NAME, PORT } from "./server-app.js";
import { signInLink } from "./server-install-root.js";

// How a normal browser proves itself. A browser sends a cookie to every port of this computer, so any other local
// server a person opens in it is handed the cookie too. So the cookie is never the token, and alone it opens only the
// page and what a page's elements load by themselves; everything else also needs the page key, which the page keeps in
// its own storage, and that a browser keeps apart by port.

const derived = (words: string) => crypto.createHmac("sha256", AUTH_TOKEN).update(words).digest("hex");

const COOKIE_VALUE = derived("browser cookie");
const PAGE_KEY = derived("browser page key");

export const PAGE_KEY_HEADER = "x-exxperts-page-key";
/** A WebSocket can't carry a header of the page's: its key stands in the list of protocols, after the one the server answers. */
const PAGE_KEY_PROTOCOL = "exxperts-key.";

/** Loaded by an image, a frame or a link of the page, which can send no header. Each reads one thing and changes nothing. */
const WITHOUT_PAGE_KEY: ReadonlySet<string> = new Set([
	"/api/artifacts/:taskId/*",
	"/api/copy/save/:id",
	"/api/persistent-agents/:id/browser/receipts/:item",
	"/api/persistent-agents/:id/files/:name",
	"/api/persistent-agents/:id/files/:name/view",
	"/api/persistent-agents/:id/look/picture",
	"/api/usage/export.csv",
]);

export function sameSecret(candidate: string, secret: string): boolean {
	if (!candidate) return false;
	const one = Buffer.from(candidate), other = Buffer.from(secret);
	// timingSafeEqual requires equal lengths; a length mismatch is a non-match by definition.
	return one.length === other.length && crypto.timingSafeEqual(one, other);
}

// The values are hex strings, so no decoding is needed; a hand-rolled parse keeps this dependency-free.
export function cookieValue(cookieHeader: unknown, name: string): string {
	for (const part of String(cookieHeader ?? "").split(";")) {
		const separator = part.indexOf("=");
		if (separator === -1) continue;
		if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
	}
	return "";
}

/** The names under which this browser still holds the token itself, from before the cookie had a value of its own. */
function olderCookies(cookies: unknown): string[] {
	return [AUTH_COOKIE_NAME, OLDER_AUTH_COOKIE_NAME].filter((name) => sameSecret(cookieValue(cookies, name), AUTH_TOKEN));
}

/** "older": the cookie is the token itself, so nothing more is asked of it, and nobody is signed out by an update. */
export function browserCookie(cookies: unknown): "now" | "older" | null {
	if (sameSecret(cookieValue(cookies, AUTH_COOKIE_NAME), COOKIE_VALUE)) return "now";
	return olderCookies(cookies).length > 0 ? "older" : null;
}

/** `route`: the pattern the server matched, never the address as sent, which can spell the same route in other ways. */
export function needsPageKey(method: string, route: string | undefined): boolean {
	if (!route || !/^\/(?:api|ws)(?:\/|$)/.test(route)) return false;
	return !((method === "GET" || method === "HEAD") && WITHOUT_PAGE_KEY.has(route));
}

export function carriesPageKey(headers: Record<string, unknown>): boolean {
	if (sameSecret(String(headers[PAGE_KEY_HEADER] ?? ""), PAGE_KEY)) return true;
	return String(headers["sec-websocket-protocol"] ?? "").split(",").some((one) => {
		const protocol = one.trim();
		return protocol.startsWith(PAGE_KEY_PROTOCOL) && sameSecret(protocol.slice(PAGE_KEY_PROTOCOL.length), PAGE_KEY);
	});
}

// Not Secure on purpose: the app is plain http on loopback by design (SECURITY.md).
const setCookie = (name: string, value: string, seconds: number) => `${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}`;

/** This port's cookie, and an end to an older one that holds the token. */
export const signedInCookies = (cookies: unknown): string[] => [
	setCookie(AUTH_COOKIE_NAME, COOKIE_VALUE, 31536000),
	...olderCookies(cookies).filter((name) => name !== AUTH_COOKIE_NAME).map((name) => setCookie(name, "", 0)),
];

/** Codes that went already, each until it would have ended anyway. */
const spent = new Map<string, number>();

function goesOnce(kind: "open" | "page", code: string): boolean {
	const now = Date.now();
	for (const [one, ends] of spent) if (ends <= now) spent.delete(one);
	const ends = signInLink.codeEnds(AUTH_TOKEN, kind, code, now);
	if (ends === null || spent.has(code)) return false;
	spent.set(code, ends);
	return true;
}

/**
 * Where a sign-in link leads, or null for one that is no good. The page finds a code in its address and fetches its
 * key with it, so the key itself stands in no address. A link opened again by the browser it signed in still leads on:
 * a browser that reads links ahead opens each twice.
 */
export function afterSignInLink(query: Record<string, unknown> | undefined, cookies: unknown): string | null {
	const code = String(query?.open ?? "");
	const good = sameSecret(String(query?.token ?? ""), AUTH_TOKEN)
		|| (code !== "" && (goesOnce("open", code) || (browserCookie(cookies) === "now" && signInLink.codeEnds(AUTH_TOKEN, "open", code) !== null)));
	return good ? `/?signed-in=${signInLink.mintCode(AUTH_TOKEN, "page")}` : null;
}

/** The page's key, for a page that shows its code or whose browser still holds an older cookie; null for any other. */
export function pageKeyFor(code: string, cookies: unknown): string | null {
	const fromLink = browserCookie(cookies) === "now" && code !== "" && goesOnce("page", code);
	return fromLink || olderCookies(cookies).length > 0 ? PAGE_KEY : null;
}

/** What shows a program on this computer that this server knows the token, without telling it. */
export const proofFor = (asked: unknown): string | null => (typeof asked === "string" ? signInLink.proof(AUTH_TOKEN, PORT, asked) : null);
