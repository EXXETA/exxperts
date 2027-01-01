import * as dns from "node:dns/promises";
import * as net from "node:net";
import { Agent } from "undici";
import { Type } from "typebox";
import type { ExtensionAPI } from "@exxeta/exxperts-runtime";
import { isSharedServer, serverHooks } from "../../../apps/web-server/src/server-hooks.js";
import { resolveWebSearchSettings } from "../web-search/index.js";
import { classifyAddress } from "./address-class.js";
import { beginsAsDocument, decodePage, documentWords, MAX_DOCUMENT_BYTES, mayBeDocument } from "./page-bytes.js";
import { type PageRead, readPage } from "./page-reader.js";

// Curated, JS-native single-purpose "fetch a URL" tool. Sibling to `web_search`
// in the room web-research lane: outbound-only, no filesystem, no shell. Web
// search finds pages; `fetch_url` reads one the user/agent already has a URL for
// (an article, a docs page, an API returning JSON).
//
// Pipeline: static fetch → readable-content extraction (Readability) → Markdown.
// If the static HTML is JS-empty (a client-rendered SPA), and a local Chromium
// is available, we fall back to rendering the page with Playwright and extract
// again. Everything runs locally — no external models or scraping services.
//
// This runs inside governed rooms, so the primary security surface is SSRF: an
// agent must not reach loopback/link-local/private hosts or cloud metadata
// endpoints. We validate the host before every top-level request, after every
// redirect hop, AND on every subrequest the rendered page tries to make.
//
// The static path is hardened against DNS rebinding: instead of "resolve, check,
// then connect (which may re-resolve)", it validates the address inside the
// connection's own DNS lookup (undici `connect.lookup`), so the IP that is
// checked is exactly the IP that is dialed. The headless-browser path proxies
// every page request through `route.fetch` with per-hop host validation
// (Chromium never dials the network itself), but that fetch resolves DNS
// independently of the guard's lookup, so a residual rebinding gap remains there.

const DEFAULT_MAX_CHARS = 15_000;
const HARD_MAX_CHARS = 50_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MB raw download cap
const MAX_REDIRECTS = 5;
const SITE_FAILED_EXCERPT_CHARS = 2_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** A document weighs more than a page. */
const DOCUMENT_TIMEOUT_MS = 60_000;

// Below this many characters of extracted text we treat the static HTML as
// "empty" (a client-rendered shell) and try the browser fallback. Exported for testing.
export const THIN_TEXT_THRESHOLD = 200;
const BROWSER_NAV_TIMEOUT_MS = 20_000;
/** All of it together, from the start of the browser to the words. Its steps end by themselves in about 35 seconds. */
const RENDER_LIMIT_MS = Number(process.env.EXXPERTS_TEST_RENDER_LIMIT_MS) || 45_000;
// Short settle before the content wait below does the real work; kept low because
// ad/analytics-heavy pages never reach "network idle" and would burn the full budget.
const BROWSER_SETTLE_TIMEOUT_MS = 2_500;
// After navigating, wait until the page actually has meaningful text (SPAs paint
// their shell first and hydrate content later), rather than trusting "network
// idle" — otherwise we read an empty shell and return nothing.
const CONTENT_READY_CHARS = 500;
const CONTENT_WAIT_TIMEOUT_MS = 8_000;
// A short page never gets there: once nothing loads any more, words that stay as they are for this long are all of it.
const CONTENT_STILL_MS = 1_500;
// Fewer may be the word a page shows while it fetches the rest.
const CONTENT_LEAST_CHARS = 40;
// Cap concurrent headless renders so many rooms cannot exhaust memory at once.
const MAX_CONCURRENT_RENDERS = 2;
/** Where a notice about cookies may stand: the page and the first frames in it. */
const NOTICE_FRAMES = 8;
const WAITS_FOR_YES = "_(this page asks about cookies and may show the rest only after a yes, which only the person gives, for example with the page open in a browser)_";

// Present as a mainstream desktop browser. Many sites (Cloudflare and other bot
// walls) reject non-browser user-agents outright, so a plain tool identity would
// fail on a large slice of the real web. The headless-browser fallback uses the
// same identity, removing the "HeadlessChrome" tell.
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const ACCEPT_LANGUAGE = "en-US,en;q=0.9";

// Status codes that typically mean "blocked / challenge / rate-limited" rather
// than a genuinely empty page — worth retrying through the real browser.
const BLOCKED_STATUSES = new Set([403, 429, 503]);

/** A page that says little else than this is a check for robots in the site's place. A site's own words about such checks are longer. */
const ROBOT_CHECK = /unusual traffic|(?:not|are you) a robot|(?:are|you're|you are) (?:a )?human|kein roboter|n'êtes pas un robot|no eres un robot|checking (?:your browser|if the site connection is secure)|security (?:verification|check)|enable javascript and cookies to continue|(?:solve|complete) (?:the|this) captcha/i;
const ROBOT_CHECK_CHARS = 1_500;

let activeRenders = 0;

function isDisabled(): boolean {
	return String(process.env.EXXETA_FETCH_URL_DISABLED ?? "").trim() === "1";
}

export const FETCH_DISABLED = "URL fetching is disabled in this environment.";

/** What the model reads where the web search setting has web pages off: on a shared server, until its admin turns them on. */
export const WEB_PAGES_OFF = "Reading web pages is off on this server. Your admin can turn it on under Web search.";
/** The same, where the admin's page shows no switch: the server can't reach public pages, or its setup doesn't say. */
export const WEB_PAGES_OFF_NO_SWITCH = "Reading web pages is off on this server.";

/** Why no page opens at all, read at each call: fetching switched off for the process, or web pages off in the setting. */
function switchedOff(): string | null {
	if (isDisabled()) return FETCH_DISABLED;
	if (!resolveWebSearchSettings().webPages) return serverHooks().publicPages?.() === "reachable" ? WEB_PAGES_OFF : WEB_PAGES_OFF_NO_SWITCH;
	return null;
}

// Browser fallback is on by default when Chromium is available; set to "off" to
// force the static-only path (a governance kill-switch for the JS-render surface).
function browserFallbackEnabled(): boolean {
	return String(process.env.EXXETA_FETCH_URL_BROWSER ?? "").trim().toLowerCase() !== "off";
}

// Trusted-deployment escape hatch: when set, loopback/private/reserved hosts are
// permitted (e.g. fetching an internal wiki/docs server on a self-hosted setup).
// OFF by default — the SSRF guard blocks private ranges. Analogous to
// pi-web-access's `ssrf.allowRanges`. Governance-owned; do not enable in a
// multi-tenant/untrusted context.
function allowPrivateHosts(): boolean {
	return String(process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE ?? "").trim() === "1";
}

// Optional governance knob: comma-separated host suffixes. When set, only hosts
// matching one suffix may be fetched (curated-allowlist mode). Unset = any
// public host (private ranges still blocked).
function hostAllowlist(): string[] {
	return String(process.env.EXXETA_FETCH_URL_ALLOWLIST ?? "")
		.split(",")
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean);
}

function hostAllowed(hostname: string): boolean {
	const list = hostAllowlist();
	if (list.length === 0) return true;
	const host = hostname.toLowerCase();
	return list.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** Why nothing at this name may open whatever its address is, or null: web pages are off, or an operator's list leaves it out. */
export const webPagesClosedTo = (hostname: string): string | null => switchedOff() ?? (hostAllowed(hostname) ? null : `Host "${hostname}" is not in the configured fetch allowlist.`);

function ipIsBlocked(ip: string): boolean {
	return classifyAddress(ip) !== "public";
}

/**
 * Where a caller that dials for itself may connect for `hostname` (the room browser's own proxy), judged by the
 * reader's rules: a name or literal nothing opens, or one that resolves to a private address, throws. What is checked is
 * what is returned, so a second lookup can't move it. `others`: the name's further addresses, checked alike, for a
 * network where the first doesn't answer.
 */
export async function publicAddressOf(hostname: string): Promise<{ address: string; family: number; others: Array<{ address: string; family: number }> }> {
	const bare = hostname.toLowerCase().replace(/^\[|\]$/g, "");
	const refused = refusedWithoutLookup(`https://${net.isIPv6(bare) ? `[${bare}]` : bare}/`);
	if (refused) throw new Error(refused);
	return new Promise((resolve, reject) => guardedLookup(bare, {}, (error, addresses) => (error || !addresses?.length ? reject(error ?? new Error(`Host "${bare}" did not resolve.`)) : resolve({ ...addresses[0], others: addresses.slice(1) }))));
}

// DNS-rebinding-safe dispatcher: the address is validated inside the connection's
// own resolution, so the checked IP is the connected IP (no re-resolve window).
// Reused across requests; reads the allow-private flag dynamically per lookup.
// undici v7 calls the lookup with `all: true` and expects the address-array form
// `(err, [{ address, family }])`.
function guardedLookup(
	hostname: string,
	_options: unknown,
	callback: (err: NodeJS.ErrnoException | null, addresses?: Array<{ address: string; family: number }>) => void,
): void {
	const literal = net.isIP(hostname);
	if (literal) {
		if (!allowPrivateHosts() && ipIsBlocked(hostname)) return callback(new Error(`Refusing private/reserved address "${hostname}".`));
		return callback(null, [{ address: hostname, family: literal }]);
	}
	dns.lookup(hostname, { all: true })
		.then((addrs) => {
			if (addrs.length === 0) return callback(new Error(`Host "${hostname}" did not resolve.`));
			if (!allowPrivateHosts() && addrs.some((a) => ipIsBlocked(a.address))) {
				return callback(new Error(`Refusing "${hostname}" — it resolves to a private/reserved address.`));
			}
			callback(null, addrs.map((a) => ({ address: a.address, family: a.family })));
		})
		.catch((e) => callback(e as NodeJS.ErrnoException));
}

const guardedDispatcher = new Agent({ connect: { lookup: guardedLookup as any } });

/**
 * What no yes could open, judged from the address alone with no name lookup:
 * fetching switched off, web pages off in the web search setting, another scheme, an internal name, a private or
 * reserved IP literal, a host the operator's list refuses. Null when the
 * address may go on to be judged; the room's web reader runs this before it
 * decides whether to ask, so a card never offers what can't be opened.
 */
export function refusedWithoutLookup(raw: string): string | null {
	const off = switchedOff();
	if (off) return off;
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		return `"${raw}" is not a valid URL.`;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return `Only http and https URLs are allowed (got "${parsed.protocol}").`;
	}
	// URL.hostname keeps the brackets around IPv6 literals ("[::1]"); strip them
	// so the literal-IP guard below sees a value net.isIP() recognises.
	const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	const allowPrivate = allowPrivateHosts();
	if (
		!allowPrivate &&
		(hostname === "localhost" ||
			hostname.endsWith(".localhost") ||
			hostname.endsWith(".local") ||
			hostname.endsWith(".internal"))
	) {
		return `Refusing to fetch internal host "${hostname}".`;
	}
	if (!hostAllowed(hostname)) {
		return `Host "${hostname}" is not in the configured fetch allowlist.`;
	}
	if (net.isIP(hostname) && !allowPrivate && ipIsBlocked(hostname)) return `Refusing to fetch private/reserved address "${hostname}".`;
	return null;
}

// Resolve and validate the host. Returns an error string if the URL must be
// refused, or null if it is safe to fetch.
async function guardUrl(raw: string): Promise<string | null> {
	const refused = refusedWithoutLookup(raw);
	if (refused) return refused;
	const hostname = new URL(raw).hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (net.isIP(hostname)) return null;
	const allowPrivate = allowPrivateHosts();

	// Hostname — resolve every address and block if any is private/reserved.
	let addrs: string[];
	try {
		const looked = await dns.lookup(hostname, { all: true });
		addrs = looked.map((a) => a.address);
	} catch (e) {
		return `Could not resolve host "${hostname}": ${(e as Error).message}`;
	}
	if (addrs.length === 0) return `Host "${hostname}" did not resolve to any address.`;
	if (!allowPrivate && addrs.some((a) => ipIsBlocked(a))) {
		return `Refusing to fetch "${hostname}" — it resolves to a private/reserved address.`;
	}
	// The switch may have gone off while the name was looked up; the request starts right after this, with nothing awaited between.
	return switchedOff();
}

/** The body up to its cap. `goesOn`: asked of the first bytes, whether the rest is wanted at all. */
async function readCapped(res: Response, cap: number, goesOn?: (head: Buffer) => boolean): Promise<{ bytes: Buffer; truncatedBytes: boolean }> {
	const reader = res.body?.getReader();
	if (!reader) return { bytes: Buffer.from(await res.arrayBuffer()), truncatedBytes: false };
	const chunks: Buffer[] = [];
	let total = 0;
	let truncatedBytes = false;
	let asked = goesOn === undefined;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (!value) continue;
		chunks.push(Buffer.from(value));
		total += value.byteLength;
		if (!asked && total >= 8) {
			asked = true;
			if (!goesOn!(Buffer.concat(chunks))) {
				await reader.cancel().catch(() => {});
				break;
			}
		}
		if (total > cap) {
			truncatedBytes = true;
			await reader.cancel().catch(() => {});
			break;
		}
	}
	return { bytes: Buffer.concat(chunks).subarray(0, cap), truncatedBytes };
}

/** The port a connection to this address uses: its own, or its scheme's. */
export function effectivePort(url: URL): number {
	return url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
}

/**
 * Whether a redirect stays where the call was judged: the same host and port,
 * or the one upgrade from http on port 80 to https on port 443 of the same
 * host. Anywhere else is judged afresh, as a call of its own, unless the call
 * follows other hosts (`FOLLOWS_OTHER_HOSTS`).
 */
export function redirectStays(from: URL, to: URL): boolean {
	if (from.hostname !== to.hostname) return false;
	if (effectivePort(from) === effectivePort(to)) return true;
	return from.protocol === "http:" && effectivePort(from) === 80 && to.protocol === "https:" && effectivePort(to) === 443;
}

/** An address with its fragment cut: a fragment never goes to the site, and two addresses that differ only there are one page. */
export function withoutFragment(url: URL): string {
	const copy = new URL(url);
	copy.hash = "";
	return copy.toString();
}

/**
 * The mark the room's web reader puts on a call's input when its address was
 * free by its exact address: the person's own message or a search result. The
 * static fetch then follows a redirect to another host or port, each hop still
 * checked, and the browser renders where it ended; a redirect only the browser
 * meets is handed back as before. A symbol, so no input the model writes can
 * carry it.
 */
export const FOLLOWS_OTHER_HOSTS = Symbol.for("exxperts.fetch_url.followsOtherHosts");

/** A redirect away from the judged host or port: the call ends and the model is told where the page went. */
class MovedAway extends Error {
	constructor(readonly from: string, readonly to: string) {
		super(`The page moved to ${to}`);
	}
}

/** What the model reads when a page sent it somewhere else, which this call didn't open. */
export function movedAwayLine(from: string, to: string): string {
	return `The page at ${from} sent the reader to another address, ${to}, which was not opened. To read it, open that address in a new call.`;
}

const CUT_AT_CAP = `_(truncated: only the first ${MAX_RESPONSE_BYTES / 1024 / 1024} MB were loaded)_`;

interface FetchOutcome {
	finalUrl: string;
	status: number;
	statusText: string;
	contentType: string;
	bytes: Buffer;
	truncatedBytes: boolean;
}

// Static fetch with manual redirect handling so every hop is SSRF-revalidated.
async function fetchStatic(startUrl: string, followsOtherHosts: boolean, signal?: AbortSignal): Promise<FetchOutcome> {
	let currentUrl = startUrl;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const guardError = await guardUrl(currentUrl);
		if (guardError) throw new Error(guardError);

		// The turn's stop and the timer both end the request, and the timer runs until the body is read:
		// a body that trickles in cannot hold the turn open.
		const controller = new AbortController();
		let timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
		const stop = () => controller.abort();
		signal?.addEventListener("abort", stop, { once: true });
		if (signal?.aborted) controller.abort();
		try {
			let res: Response;
			try {
				res = await fetch(currentUrl, {
					redirect: "manual",
					signal: controller.signal,
					// undici extension: the guarded dispatcher pins DNS validation to the
					// connected IP (rebinding-safe). Not in the DOM RequestInit type.
					dispatcher: guardedDispatcher,
					headers: {
						"user-agent": USER_AGENT,
						"accept-language": ACCEPT_LANGUAGE,
						accept: "text/html,application/xhtml+xml,application/json,text/plain,*/*",
					},
				} as any);
			} catch (e) {
				throw new Error(`Request to ${currentUrl} failed: ${(e as Error).message}`);
			}

			if (res.status >= 300 && res.status < 400) {
				const location = res.headers.get("location");
				if (!location) throw new Error(`Redirect (${res.status}) from ${currentUrl} had no Location header.`);
				if (hop === MAX_REDIRECTS) throw new Error(`Too many redirects (>${MAX_REDIRECTS}) starting from ${startUrl}.`);
				await res.body?.cancel().catch(() => {});
				const next = new URL(location, currentUrl);
				if (!followsOtherHosts && !redirectStays(new URL(currentUrl), next)) throw new MovedAway(currentUrl, withoutFragment(next));
				currentUrl = withoutFragment(next);
				continue;
			}

			const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
			// A PDF may come as a page's type or as none; the first bytes tell, and of any other file no more is loaded.
			const document = mayBeDocument(contentType);
			if (document) {
				clearTimeout(timer);
				timer = setTimeout(() => controller.abort(), DOCUMENT_TIMEOUT_MS);
			}
			const { bytes, truncatedBytes } = await readCapped(res, document ? MAX_DOCUMENT_BYTES : MAX_RESPONSE_BYTES, document ? beginsAsDocument : undefined);
			return { finalUrl: currentUrl, status: res.status, statusText: res.statusText, contentType, bytes, truncatedBytes };
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
		}
	}
	throw new Error(`Too many redirects (>${MAX_REDIRECTS}) starting from ${startUrl}.`);
}

// Detect a body that decoded into binary junk rather than text. This happens
// in the wild when a proxy or TLS-inspection layer re-compresses responses but
// mislabels `Content-Encoding`, so the decompressed "text" is still compressed
// bytes. Compressed data decoded as UTF-8 is dense in control characters and
// U+FFFD replacement chars; real text (any language) is not. Exported for testing.
export function looksGarbled(text: string): boolean {
	const sample = text.slice(0, 4000);
	if (sample.length < 64) return false;
	let junk = 0;
	for (const ch of sample) {
		const code = ch.codePointAt(0) ?? 0;
		if (ch === "�" || (code < 32 && code !== 9 && code !== 10 && code !== 13)) junk++;
	}
	return junk / sample.length > 0.1;
}

const GARBLED_EXPLANATION =
	"the response body could not be decoded into readable text. This usually means a proxy or TLS-inspection layer on this network is corrupting compressed responses; it is an environment issue, not a problem with the page.";

function isTextualContentType(contentType: string): boolean {
	if (!contentType) return true; // unknown → attempt as text
	return (
		contentType.startsWith("text/") ||
		contentType.includes("json") ||
		contentType.includes("xml") ||
		contentType.includes("html") ||
		contentType.includes("javascript") ||
		contentType.includes("csv")
	);
}

/** One part of a page's text, and what the header says of it. A cut stands at a line's end where one is near, so that no table row is halved. */
function partOf(text: string, from: number, most: number): { text: string; line: string | null; end: number } {
	const start = Math.min(from, text.length);
	let end = Math.min(start + most, text.length);
	if (end < text.length) {
		const line = text.lastIndexOf("\n", end);
		if (line > start + most * 0.8) end = line + 1;
		// Never between the two halves of one sign.
		else if (/[\ud800-\udbff]/.test(text[end - 1]!)) end -= 1;
	}
	const more = end < text.length ? ` To read on, open the same address with from: ${end}.` : "";
	return { text: text.slice(start, end), end, line: start > 0 || more ? `_(truncated: characters ${start} to ${end} of ${text.length}.${more})_` : null };
}

/** A longer page is an article more often than a way in, and its own words hold the links that matter. */
const LINKS_UNDER_CHARS = 2_500;
export const LINKS_LEAD = "Links on this page, to open with `fetch_url` when the answer is not above:";
export const BESIDE_LEAD = "Beside the main text, the page also says:";

/** The page's words with its links under them, one to a line; a menu that came through as one glued line goes. */
export function withLinks(markdown: string, links: ReadonlyArray<{ name: string; address: string }>): string {
	if (links.length === 0 || markdown.length > LINKS_UNDER_CHARS) return markdown;
	const listed = new Set(links.map(({ address }) => address));
	const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
	const words = markdown.split("\n").map((line) => {
		const each = [...line.matchAll(LINK)];
		if (each.length < 2 || line.replace(LINK, "").trim() !== "") return line;
		return each.filter(([, address]) => !listed.has(address.split("#")[0])).map(([link]) => link).join(" ");
	}).join("\n").replace(/\n{3,}/g, "\n\n").trim();
	return `${words}\n\n${LINKS_LEAD}\n${links.map(({ name, address }) => `- ${name}: ${address}`).join("\n")}`.trim();
}

/** No browser was found that could draw a page. */
const NO_BROWSER = "no browser";

/** What the model reads then, so that the person learns why words are missing and what helps. */
const noBrowserWords = (): string =>
	isSharedServer()
		? "This page may write its text only while a browser shows it, and this server has none, so words may be missing."
		: "This page may write its text only while a browser shows it, and none was found on this computer, so words may be missing. Chrome or Edge on the computer mends that, or Download in the room's Browser tab.";

/**
 * A browser to draw a page in, the same as the rooms' browser runs in, with an empty profile. Its only way out is the
 * guard's proxy: the check of each request below doesn't see a web socket, and an older Chrome lets one through to the
 * person's own network. Loaded here, so that the reader works without Playwright.
 */
const startBrowser = async (): Promise<any | null> =>
	import("../../../apps/web-server/src/room-browser/engine.js").then((engine) => engine.startBrowser()).catch(() => null);

// Wait until the page has rendered meaningful text, so we don't read an empty
// SPA shell. Best-effort: on timeout we read whatever is present.
async function waitForContent(page: any, loaded: boolean): Promise<void> {
	try {
		await page.waitForFunction(
			({ min, still, least }: { min: number; still: number | null; least: number }) => {
				const text = document.body?.innerText?.trim() ?? "";
				if (text.length >= min) return true;
				const seen = (globalThis as any).__textSeen;
				if (seen?.text !== text) (globalThis as any).__textSeen = { text, at: performance.now() };
				return still !== null && text.length >= least && !/(?:\.\.\.|…)$/.test(text) && seen?.text === text && performance.now() - seen.at >= still;
			},
			{ min: CONTENT_READY_CHARS, still: loaded ? CONTENT_STILL_MS : null, least: CONTENT_LEAST_CHARS },
			{ timeout: CONTENT_WAIT_TIMEOUT_MS, polling: 250 },
		);
	} catch {
		// Timed out — the page may genuinely be sparse; read what is there.
	}
}

/**
 * Says no to a notice about cookies, for sites that show their text only once it is answered: by the same plain no, in the
 * same places, as the rooms' browser does on a page the person opens. Never a yes. Where there is no plain no, the page is
 * read as it stands behind the notice.
 */
async function sayNoToNotice(page: any): Promise<boolean> {
	const [{ NOTICE_WORDS, PLAIN_NO }, { sayNoToCookies }] = await Promise.all([import("../../../apps/web-server/src/room-browser/cookie-no.js"), import("../../../apps/web-server/src/room-browser/page-scripts.js")]);
	for (const frame of page.frames().slice(0, NOTICE_FRAMES)) {
		if (await frame.evaluate(sayNoToCookies, { no: PLAIN_NO, notice: NOTICE_WORDS }).catch(() => false)) return true;
	}
	return false;
}

// Render a URL in headless Chromium and return the fully-hydrated HTML. Returns
// null when it is disabled, at the concurrency cap, or the render fails — every
// one of which falls back to the static result — and NO_BROWSER where there is none.
// A page whose script never ends answers nothing more, and a question to it has no time limit of its own: the room
// waited for good, and Stop wasn't heard. So the whole is given up after a while, and at once when the person stops it.
async function renderWithBrowser(url: string, signal?: AbortSignal): Promise<Rendered> {
	if (signal?.aborted) return null;
	const own: OwnBrowser = { open: null, over: false };
	let ends: () => void = () => {};
	const givenUp = new Promise<null>((resolve) => { ends = () => resolve(null); });
	const late = setTimeout(ends, RENDER_LIMIT_MS);
	signal?.addEventListener("abort", ends, { once: true });
	try {
		return await Promise.race([renderIn(own, url), givenUp]);
	} finally {
		clearTimeout(late);
		signal?.removeEventListener("abort", ends);
		own.over = true;
		// Closed, it lets go of every question still open in it, and with that of its place among the renders.
		void own.open?.close().catch(() => {});
	}
}

type Rendered = { html: string; finalUrl: string; asksCookies: boolean } | MovedAway | typeof NO_BROWSER | null;
/** The browser of one render, for whoever gives it up. `over`: given up before it had started. */
interface OwnBrowser { open: { close(): Promise<void> } | null; over: boolean }

async function renderIn(own: OwnBrowser, url: string): Promise<Rendered> {
	if (!browserFallbackEnabled()) return null;
	if (activeRenders >= MAX_CONCURRENT_RENDERS) return null;
	// Claim the render slot before the first await — otherwise concurrent calls
	// all pass the check above before any of them counts itself, exceeding the cap.
	activeRenders++;
	let browser: any = null;
	// A top-level navigation that leaves the judged host or port: it is never made, and the call ends with where it went.
	let movedAway: MovedAway | null = null;
	try {
		browser = await startBrowser();
		if (!browser) return NO_BROWSER;
		if (own.over) return null;
		own.open = browser;
		// serviceWorkers: "block" — service workers make network requests that
		// bypass page.route, which would sidestep the SSRF guard below.
		const context = await browser.newContext({ userAgent: USER_AGENT, acceptDownloads: false, javaScriptEnabled: true, serviceWorkers: "block" });
		const page = await context.newPage();

		// SSRF defense-in-depth: re-validate every subrequest the page makes. The
		// top-level URL was already vetted, but once page JS runs it can try to
		// fetch internal hosts (e.g. cloud metadata). We also drop heavy media we
		// never need for text, which speeds the render and shrinks the surface.
		//
		// Chromium follows redirects internally WITHOUT re-entering this handler
		// (verified: a fulfilled 3xx is followed straight to the network too), so a
		// vetted public URL could otherwise redirect a subrequest to an internal
		// host unchecked. To close that, we perform the request ourselves hop by
		// hop (`route.fetch` with redirects off), guarding every Location target,
		// and fulfill the final response.
		await page.route("**/*", async (route: any) => {
			try {
				const req = route.request();
				const reqUrl = req.url();
				if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) return route.continue();
				const type = req.resourceType();
				if (type === "image" || type === "media" || type === "font") return route.abort();
				let topLevel = false;
				try {
					topLevel = req.isNavigationRequest() && req.frame() === page.mainFrame();
				} catch {
					// A request with no frame is not a top-level navigation.
				}
				let hopUrl = reqUrl;
				if (topLevel && !redirectStays(new URL(url), new URL(hopUrl))) {
					movedAway ??= new MovedAway(url, withoutFragment(new URL(hopUrl)));
					return route.abort();
				}
				let res: any = null;
				for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
					const guardError = await guardUrl(hopUrl);
					if (guardError) return route.abort();
					res = await route.fetch({ url: hopUrl, maxRedirects: 0 });
					if (res.status() < 300 || res.status() >= 400) break;
					const location = res.headers()["location"];
					if (!location) break;
					if (hop === MAX_REDIRECTS) return route.abort();
					const next = new URL(location, hopUrl);
					if (topLevel && !redirectStays(new URL(hopUrl), next)) {
						movedAway ??= new MovedAway(hopUrl, withoutFragment(next));
						return route.abort();
					}
					hopUrl = next.toString();
				}
				return route.fulfill({ response: res });
			} catch {
				return route.abort().catch(() => {});
			}
		});

		await page.goto(url, { waitUntil: "domcontentloaded", timeout: BROWSER_NAV_TIMEOUT_MS });
		// A notice about cookies takes a moment to come, and some sites only render the article once it is answered
		// (removing it in extractReadable is not enough).
		await page.waitForTimeout(500);
		const answered = await sayNoToNotice(page);
		// Wait for the SPA to actually hydrate its content before reading, instead of
		// trusting "network idle" (which often fired before the article appeared and
		// left us reading an empty shell).
		const loaded = await page.waitForLoadState("networkidle", { timeout: BROWSER_SETTLE_TIMEOUT_MS }).then(() => true, () => false);
		await waitForContent(page, loaded);
		// One that came late.
		if (!answered && (await sayNoToNotice(page))) {
			await page.waitForTimeout(400);
			await waitForContent(page, loaded);
		}
		// Remove elements the browser is actually hiding. Responsive designs often
		// render the same text twice (one copy for mobile, one for desktop) and hide
		// one with CSS; jsdom/Readability don't apply CSS, so without this both copies
		// survive as duplicated text ("Attacking Attacking").
		await page
			.evaluate(() => {
				const doc = (globalThis as any).document;
				const win = globalThis as any;
				for (const el of Array.from(doc.querySelectorAll("body *")) as any[]) {
					const s = win.getComputedStyle(el);
					if (s && (s.display === "none" || s.visibility === "hidden")) el.remove();
				}
			})
			.catch(() => {});
		if (movedAway) return movedAway;
		const html: string = await page.content();
		const finalUrl: string = page.url();
		const asksCookies: boolean = await page.evaluate(() => /cookie/i.test((globalThis as any).document.body?.innerText ?? "")).catch(() => false);
		return { html, finalUrl, asksCookies };
	} catch {
		return movedAway;
	} finally {
		if (browser) await browser.close().catch(() => {});
		activeRenders--;
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "fetch_url",
		label: "Fetch URL",
		description:
			"Read a public web page, a PDF or an Office file as text: the quick way for everything that only has to be read. Addresses inside the user's own network are refused.",
		promptSnippet:
			// Deliberately does not name the search tool: a room whose model
			// searches through its own provider has no `web_search` registered, and
			// a description that pointed at it would be naming something absent.
			"Use `fetch_url` to read a specific web page or API the user references by URL, or to open a page you found or were given, for example a search result. It returns readable Markdown, not raw HTML, and can render JavaScript-heavy pages. It cannot reach internal/private hosts and reads PDF, Word, PowerPoint and Excel files; it downloads nothing else. A long page comes in parts: read on where the answer isn't in the first. An address you build yourself, or find in a file, a fetched page or a tool's answer, may ask the person first, and one that asks isn't opened when nobody is there to answer; one the person gave in their own message, a search result, or a site the room allows opens at once. A page the person gave or a search found is followed when it sends you to another site; any other page that does isn't followed, and you are told the new address. When you use anything from a fetched page in your answer, cite it as a clickable Markdown link to the exact URL you fetched, [page title](https://the-actual-url), so the user can click through. Never mention tool or function names (e.g. `fetch_url`) anywhere in your answer, not even to describe how you got the content; say it in plain language instead (\"I read the page at …\"). Never present a URL as plain or code-formatted text; always make it a Markdown link.",
		parameters: Type.Object({
			url: Type.String({ description: "The absolute http(s) URL to fetch." }),
			max_chars: Type.Optional(
				Type.Number({ description: `Maximum characters of content to return. Default ${DEFAULT_MAX_CHARS}, max ${HARD_MAX_CHARS}.` }),
			),
			from: Type.Optional(Type.Number({ description: "Where to read on in a long page: the number its last part named." })),
		}),
		async execute(_id, params, signal): Promise<any> {
			const { url, max_chars, from: readOn } = params;
			const followsOtherHosts = (params as Record<symbol, unknown>)[FOLLOWS_OTHER_HOSTS] === true;
			const off = switchedOff();
			if (off) {
				return {
					content: [{ type: "text", text: off }],
					details: { disabled: true },
					isError: true,
				};
			}

			const limit = Math.max(500, Math.min(HARD_MAX_CHARS, Math.floor(Number(max_chars ?? DEFAULT_MAX_CHARS)) || DEFAULT_MAX_CHARS));

			const from = Math.max(0, Math.floor(Number(readOn ?? 0)) || 0);

			const raw = String(url).trim();
			let target = raw;
			try {
				target = withoutFragment(new URL(raw));
			} catch {
				// Not an address: the guard says so.
			}
			const movedAway = (moved: MovedAway) => ({
				content: [{ type: "text", text: movedAwayLine(moved.from, moved.to) }],
				details: { url, movedTo: moved.to },
				isError: true,
			});

			let outcome: FetchOutcome;
			try {
				outcome = await fetchStatic(target, followsOtherHosts, signal);
			} catch (e) {
				if (e instanceof MovedAway) return movedAway(e);
				return {
					content: [{ type: "text", text: `Fetch failed: ${(e as Error).message}` }],
					details: { url, error: (e as Error).message },
					isError: true,
				};
			}

			// Past the end there is nothing, and an empty answer would read as an empty page.
			const pastTheEnd = (length: number) => ({
				content: [{ type: "text", text: `Nothing to read from ${from}: the page has ${length} characters.` }],
				details: { url, finalUrl: outcome.finalUrl, status: outcome.status, contentType: outcome.contentType },
				isError: true,
			});

			if (outcome.status < 400 && beginsAsDocument(outcome.bytes)) {
				const { finalUrl } = outcome;
				const words = outcome.truncatedBytes ? { unreadable: `it is larger than ${(mayBeDocument(outcome.contentType) ? MAX_DOCUMENT_BYTES : MAX_RESPONSE_BYTES) / 1024 / 1024} MB` } : await documentWords(outcome.bytes, finalUrl, signal);
				if (words && "unreadable" in words) {
					return {
						content: [{ type: "text", text: `Cannot read "${finalUrl}": ${words.unreadable.replace(/\.$/, "")}.` }],
						details: { url, finalUrl, status: outcome.status, contentType: outcome.contentType, binary: true },
						isError: true,
					};
				}
				if (words) {
					if (from > 0 && from >= words.text.length) return pastTheEnd(words.text.length);
					const part = partOf(words.text, from, limit);
					const header = [words.title ? `# ${words.title}` : null, `Source: [${finalUrl}](${finalUrl})`, words.pages ? `_${words.pages} ${words.pages === 1 ? "page" : "pages"}_` : null, part.line, words.cut ? "_(the document is longer than can be read)_" : null].filter(Boolean).join("\n");
					return {
						content: [{ type: "text", text: `${header}\n\n${part.text}`.trim() }],
						details: { url, finalUrl, status: outcome.status, contentType: outcome.contentType, title: words.title, format: words.kind, chars: part.text.length, truncated: part.line !== null || words.cut },
					};
				}
			}

			if (!isTextualContentType(outcome.contentType)) {
				return {
					content: [
						{
							type: "text",
							text: `Cannot read "${outcome.finalUrl}" — content type "${outcome.contentType || "unknown"}" is no page, text, PDF or Office file, and nothing else is downloaded.`,
						},
					],
					details: { url, finalUrl: outcome.finalUrl, status: outcome.status, contentType: outcome.contentType, binary: true },
					isError: true,
				};
			}

			const pageText = await decodePage(outcome.bytes, outcome.contentType);
			const isHtml = outcome.contentType.includes("html") || /^\s*<(?:!doctype|html)/i.test(pageText);

			// A site that answers 4xx or 5xx gave no page: the room and the model both see a failure.
			// The model keeps a short part of what the site said, which often names where the page went.
			const siteFailed = (status: number, said: string) => ({
				content: [{ type: "text", text: `Couldn't read page: the site answered ${[status, outcome.statusText].filter(Boolean).join(" ")}.${said.trim() ? `\n\nWhat the site sent back:\n\n${said.trim().slice(0, SITE_FAILED_EXCERPT_CHARS)}${said.trim().length > SITE_FAILED_EXCERPT_CHARS ? "…" : ""}` : ""}` }],
				details: { url, finalUrl: outcome.finalUrl, status, contentType: outcome.contentType },
				isError: true,
			});

			// Non-HTML textual payloads (JSON, plain text, XML, CSV) pass through as-is.
			if (!isHtml) {
				if (outcome.status >= 400) return siteFailed(outcome.status, pageText);
				if (looksGarbled(pageText)) {
					return {
						content: [{ type: "text", text: `Cannot read "${outcome.finalUrl}" — ${GARBLED_EXPLANATION}` }],
						details: { url, finalUrl: outcome.finalUrl, status: outcome.status, contentType: outcome.contentType, garbled: true },
						isError: true,
					};
				}
				const body = pageText.trim();
				if (from > 0 && from >= body.length) return pastTheEnd(body.length);
				const part = partOf(body, from, limit);
				const { text } = part;
				const header = [
					`Source: [${outcome.finalUrl}](${outcome.finalUrl})`,
					outcome.status !== 200 ? `_HTTP ${outcome.status} ${outcome.statusText}_` : null,
					part.line,
					outcome.truncatedBytes ? CUT_AT_CAP : null,
				]
					.filter(Boolean)
					.join("\n");
				return {
					content: [{ type: "text", text: `${header}\n\n${text}`.trim() }],
					details: { url, finalUrl: outcome.finalUrl, status: outcome.status, contentType: outcome.contentType, format: "raw", chars: text.length, truncated: part.line !== null || outcome.truncatedBytes },
				};
			}

			// HTML → readable Markdown, with a browser fallback for JS-empty pages,
			// likely bot-block/challenge responses, and garbled (undecodable) bodies
			// (the browser runs page JS, looks like a real visitor, and handles
			// proxy quirks natively).
			const staticGarbled = looksGarbled(pageText);
			let extracted = staticGarbled ? { markdown: "", textLength: 0 } as PageRead : await readPage(pageText, outcome.finalUrl, signal);
			let finalUrl = outcome.finalUrl;
			let renderedWithBrowser = false;
			let noBrowser = false;
			let waitsForYes = false;
			if (staticGarbled || extracted.textLength < THIN_TEXT_THRESHOLD || BLOCKED_STATUSES.has(outcome.status)) {
				const rendered = await renderWithBrowser(outcome.finalUrl, signal);
				if (rendered instanceof MovedAway) return movedAway(rendered);
				noBrowser = rendered === NO_BROWSER;
				if (rendered && rendered !== NO_BROWSER) {
					const reExtracted = await readPage(rendered.html, rendered.finalUrl, signal);
					if (reExtracted.textLength > extracted.textLength) {
						extracted = reExtracted;
						finalUrl = rendered.finalUrl;
						renderedWithBrowser = true;
					}
					waitsForYes = rendered.asksCookies && extracted.textLength < CONTENT_READY_CHARS;
				}
			}

			// The static body was undecodable and the browser could not recover it:
			// explain the situation instead of handing the model binary junk.
			if (staticGarbled && !renderedWithBrowser) {
				return {
					content: [{ type: "text", text: `Cannot read "${outcome.finalUrl}" — ${GARBLED_EXPLANATION}${noBrowser ? ` ${noBrowserWords()}` : ""}` }],
					details: { url, finalUrl: outcome.finalUrl, status: outcome.status, contentType: outcome.contentType, garbled: true, noBrowser },
					isError: true,
				};
			}

			// Said as what it is: a model that reads the check as the page asks the person about it, or tries it again and again.
			const readable = `${extracted.title ?? ""}\n${extracted.markdown}`.trim();
			if (readable.length < ROBOT_CHECK_CHARS && ROBOT_CHECK.test(readable)) {
				return {
					content: [{ type: "text", text: `Couldn't read page: the site checks for robots, and only a person can pass that. Don't try it again and don't wait for it: go on with everything else, take another source where there is one, and say in the answer which page is missing and why.\n\nWhat the site sent back:\n\n${readable.slice(0, SITE_FAILED_EXCERPT_CHARS)}` }],
					details: { url, finalUrl, status: outcome.status, contentType: outcome.contentType, robotCheck: true },
					isError: true,
				};
			}

			if (outcome.status >= 400 && !renderedWithBrowser) return siteFailed(outcome.status, extracted.markdown);

			// Said, instead of handing over an empty page as if that were all.
			const browserUnavailableNote = noBrowser ? `_(${noBrowserWords()})_` : null;

			if (from > 0 && from >= extracted.markdown.length) return pastTheEnd(extracted.markdown.length);
			const beside = from === 0 && extracted.beside && extracted.beside.length < limit / 2 ? `\n\n${BESIDE_LEAD}\n${extracted.beside}` : "";
			const part = partOf(extracted.markdown, from, limit - beside.length);
			const truncatedChars = part.line !== null;
			const text = `${truncatedChars ? part.text : withLinks(extracted.markdown, extracted.links ?? [])}${beside}`;
			const header = [
				extracted.title ? `# ${extracted.title}` : null,
				`Source: [${finalUrl}](${finalUrl})`,
				outcome.status !== 200 ? `_HTTP ${outcome.status} ${outcome.statusText}_` : null,
				renderedWithBrowser ? "_(rendered with a headless browser)_" : null,
				extracted.bare ? "_(only its words: the page is too large to keep its headings, lists and links)_" : null,
				browserUnavailableNote,
				waitsForYes ? WAITS_FOR_YES : null,
				part.line,
				outcome.truncatedBytes ? CUT_AT_CAP : null,
			]
				.filter(Boolean)
				.join("\n");

			return {
				content: [{ type: "text", text: `${header}\n\n${text}`.trim() }],
				details: {
					url,
					finalUrl,
					status: outcome.status,
					contentType: outcome.contentType,
					title: extracted.title,
					format: "markdown",
					...(extracted.form ? { form: true, fields: extracted.fields } : {}),
					...(extracted.toPress ? { toPress: extracted.toPress } : {}),
					renderedWithBrowser,
					chars: text.length,
					truncated: truncatedChars || outcome.truncatedBytes,
				},
			};
		},
	});
}
