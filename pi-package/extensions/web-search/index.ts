import * as fs from "node:fs";
import { Type } from "typebox";
import type { ExtensionAPI } from "@exxeta/exxperts-runtime";
import { isSharedServer, serverHooks } from "../../../apps/web-server/src/server-hooks.js";
import { productAppStatePath } from "../../product-state-paths.js";
import { SEARCH_NAMES, type SearchCompany } from "./search-names.js";

// Search backends: DuckDuckGo's HTML endpoint is the zero-setup default
// (works out of the box, no Docker); a local SearXNG instance is the
// preferred/power path whenever one is configured, with DuckDuckGo as the
// fallback when SearXNG is configured but not answering. An explicit
// EXXETA_SEARCH_PROVIDER=disabled turns web search off entirely.
type SearchProvider = "duckduckgo" | "searxng" | "disabled";

// Setup command shown in user-facing messages, shell-appropriate per platform
// (the bash entry point does not run from PowerShell/cmd).
const SEARXNG_START = process.platform === "win32" ? "node scripts\\searxng.mjs start" : "./scripts/searxng start";

const DDG_ENDPOINT = "https://html.duckduckgo.com/html/";

export interface SearchResult {
	title: string;
	url: string;
	snippet: string;
}

/** The web search of the AI's own company, asked with the search words alone (apps/web-server/src/company-search.ts). */
export interface CompanySearch {
	sentTo: SearchCompany;
	/** Why it may not be asked now, as at a monthly limit that is reached: nothing is sent to it then. */
	refuses?(): Promise<string | null>;
	/** Throws where it didn't search; the person's own search is asked then. */
	search(query: string, signal: AbortSignal | undefined): Promise<{ said: string; pages: SearchResult[] }>;
}

interface SearxngResult {
	title?: string;
	url?: string;
	content?: string;
}

// Shared web-search config in the user data dir. Written by `./scripts/searxng
// start` and read here, so search works the same whether the app is launched
// via the global `exxperts` command or the repo `./scripts/exxeta` — and it
// survives reinstalls. Environment variables still override it.
interface SharedSearchConfig {
	provider?: string;
	baseUrl?: string;
	providerSearch?: boolean;
	webPages?: boolean;
}

// A file nobody wrote and a file nobody can read are different answers, and
// collapsing them is how a corrupted config turns into a setting somebody
// never chose. Absent means "no opinion, use the defaults". Unreadable means
// "there is an opinion here and we cannot see it", which is not the same thing
// at all.
type SharedConfigRead =
	| { state: "absent" }
	| { state: "ok"; config: SharedSearchConfig }
	| { state: "unreadable"; message: string };

// Read fresh every time, deliberately. This used to be cached for the life of
// the process, which was invisible while the only writer was a terminal command
// you ran before starting the app. Now the settings screen writes this file
// while rooms are running, and a choice that only takes effect after a restart
// is a choice the app quietly ignored. One small JSON read per search costs
// nothing next to the search itself, and it means every writer is heard: the
// settings screen, the setup command, or a hand edit.
export function readSharedSearchConfig(): SharedConfigRead {
	const file = productAppStatePath("web-search.json");
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf-8");
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return { state: "absent" };
		return { state: "unreadable", message: `could not be read (${(e as Error).message})` };
	}
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return { state: "unreadable", message: "does not contain a JSON object" };
		}
		return { state: "ok", config: parsed as SharedSearchConfig };
	} catch (e) {
		return { state: "unreadable", message: `is not valid JSON (${(e as Error).message})` };
	}
}

function normalizeProvider(raw: string): SearchProvider {
	const value = raw.trim().toLowerCase();
	if (value === "searxng") return "searxng";
	if (value === "disabled") return "disabled";
	return "duckduckgo";
}

/**
 * Which search is actually going to run, and who decided it. The settings
 * screen shows this rather than only the saved file, because an environment
 * variable set for the process silently outranks anything saved and a screen
 * that hid that would be lying about what the next search does.
 */
export type WebSearchSettings = {
	provider: SearchProvider;
	baseUrl?: string;
	/** "environment" when a variable decided it, "settings" when the saved file did, "default" when nobody did. */
	source: "environment" | "settings" | "default";
	/**
	 * Whether a room's AI may search with its own company's search. Default on:
	 * it is the better search, and the words go to who reads the chat anyway.
	 * Beside DuckDuckGo it holds for every AI that has one, and DuckDuckGo steps
	 * in for the rest. Beside "searxng" or "disabled" it is a file from before
	 * that was one choice, or a search named by EXXETA_SEARCH_PROVIDER: there it
	 * still means ChatGPT alone, so nobody who chose their own search or none
	 * finds another AI searching (everyAiSearches).
	 */
	providerSearch: boolean;
	/**
	 * Whether rooms open web pages (fetch_url). On a shared server it is the
	 * organisation admin's switch, off until they turn it on: a missing field
	 * is off there, so a server whose file predates the field stays off, and a
	 * server whose setup says it can't reach public pages (the publicPages
	 * hook) is off whatever is stored. The desktop has no such switch and
	 * always opens pages, whatever the file says. EXXETA_FETCH_URL_DISABLED
	 * still refuses every page on its own.
	 */
	webPages: boolean;
	/** What the saved file says, whether or not it is what wins. Empty when the file cannot be read; never webPages on the desktop. */
	saved: { provider?: SearchProvider; baseUrl?: string; providerSearch?: boolean; webPages?: boolean };
	/** Set when the config file exists but cannot be understood, so callers can say so instead of acting on a guess. */
	unreadable?: string;
};

export function resolveWebSearchSettings(): WebSearchSettings {
	const read = readSharedSearchConfig();
	if (read.state === "unreadable") {
		// Fail closed on the one setting where guessing wrong sends data
		// somewhere nobody agreed to. A machine with a config file has an
		// opinion; until we can read it, the safe reading of that opinion is
		// that provider search was not wanted. The local backend falls back to
		// the zero-setup default, which is a taste question, not a governance
		// one, and the caller is told the file is broken either way.
		// Web pages fail closed the same way on a shared server; the desktop
		// opened pages whatever this file said, and still does.
		return { provider: "duckduckgo", source: "default", providerSearch: false, webPages: !isSharedServer(), saved: {}, unreadable: read.message };
	}
	const config = read.state === "ok" ? read.config : {};
	const savedProvider = config.provider ? normalizeProvider(String(config.provider)) : undefined;
	const savedBaseUrl = typeof config.baseUrl === "string" && config.baseUrl.trim() ? config.baseUrl.trim() : undefined;
	// Absent means on. Files written before provider search existed say nothing
	// about it, and the honest reading of silence is the default, not "off".
	const savedProviderSearch = typeof config.providerSearch === "boolean" ? config.providerSearch : undefined;
	const providerSearch = savedProviderSearch ?? true;
	// Read only on a shared server, so a desktop write never carries it over.
	const savedWebPages = isSharedServer() && typeof config.webPages === "boolean" ? config.webPages : undefined;
	// A server marked as unable to reach public pages keeps them off whatever is stored; marked reachable again, the stored value counts again.
	const webPages = isSharedServer() ? savedWebPages === true && serverHooks().publicPages?.() !== "unreachable" : true;
	const saved = {
		...(savedProvider ? { provider: savedProvider } : {}),
		...(savedBaseUrl ? { baseUrl: savedBaseUrl } : {}),
		...(savedProviderSearch !== undefined ? { providerSearch: savedProviderSearch } : {}),
		...(savedWebPages !== undefined ? { webPages: savedWebPages } : {}),
	};

	const envProvider = String(process.env.EXXETA_SEARCH_PROVIDER || "").trim();
	const envBaseUrl = String(process.env.EXXETA_SEARCH_BASE_URL || "").trim();
	if (envProvider) {
		return { provider: normalizeProvider(envProvider), baseUrl: envBaseUrl || savedBaseUrl, source: "environment", providerSearch, webPages, saved };
	}
	if (savedProvider) {
		return { provider: savedProvider, baseUrl: envBaseUrl || savedBaseUrl, source: "settings", providerSearch, webPages, saved };
	}
	return { provider: "duckduckgo", baseUrl: envBaseUrl || savedBaseUrl, source: "default", providerSearch, webPages, saved };
}

/** Whether each AI searches with its own company's search, and not ChatGPT alone. */
export const everyAiSearches = (settings: Pick<WebSearchSettings, "provider" | "providerSearch" | "source">): boolean => settings.providerSearch && settings.provider === "duckduckgo" && settings.source !== "environment";

function clampLimit(limit: unknown): number {
	const n = Number(limit ?? 5);
	if (!Number.isFinite(n)) return 5;
	return Math.max(1, Math.min(10, Math.floor(n)));
}

function formatResults(query: string, results: SearchResult[]): string {
	if (results.length === 0) return `No web results for "${query}".`;
	return results
		.map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}\n   Snippet: ${r.snippet}`)
		.join("\n\n");
}

/**
 * Under every list of results, where the choice is made: an AI took a day from the first site that named one, though the
 * page of whoever sets it stood in the same list, or was missing and never looked for. Tests with real AIs showed it.
 */
export const AFTER_RESULTS = "A day, a deadline, a price, a version or a rule from this holds only if the page of whoever sets it says so. Where the words above don't come from that page, open it with fetch_url, or search once more for it. What you couldn't confirm there, call unconfirmed.";

const forTheRoom = (results: string): string => (isSharedServer() ? results : `${results}\n\n${AFTER_RESULTS}`);
const listed = (query: string, results: SearchResult[]): string => (results.length === 0 ? formatResults(query, results) : forTheRoom(formatResults(query, results)));

/** What the company's AI read on the web, for the room's own: the web's words, as a list of results is. */
function companyResults(company: SearchCompany, said: string, pages: SearchResult[]): string {
	const list = pages.map(({ title, url }, i) => `${i + 1}. ${title}\n   URL: ${url}`).join("\n");
	const name = SEARCH_NAMES[company];
	return `What ${name}'s search found, in its own words, from the pages it read:\n\n${said}${list ? `\n\nPages:\n${list}` : ""}`;
}

// A SearXNG outage should cost ONE probe, not one per search: the failure is
// negative-cached and searches go straight to DuckDuckGo until the window
// expires (so an OrbStack restart recovers on the next probe). Exported as a
// factory so the fixture smoke can unit-test the window logic offline.
export function createOutageCache(windowMs: number) {
	let downUntil = 0;
	return {
		isDown: (now: number) => now < downUntil,
		markDown: (now: number) => { downUntil = now + windowMs; },
		markUp: () => { downUntil = 0; },
	};
}

// DDG's HTML endpoint rate-limits rapid bursts (seen live: a 6-query burst
// all rejected). Pure helper: how long to wait before the next request.
export function ddgDelayMs(lastRequestAt: number, now: number, minGapMs: number): number {
	return Math.max(0, lastRequestAt + minGapMs - now);
}

// DDG answers bot-flagged clients with HTTP 200 and a challenge page instead
// of results. That block is per-network and tends to persist, so the error
// must not promise that waiting helps; it names what the person can do
// instead, for the model to pass on. What that is depends on the choice in
// Settings, and on whether the room's AI has a search of its own.
const DDG_BLOCKED = "DuckDuckGo refuses searches from this network at the moment. Trying again soon rarely helps.";

export function ddgBlockedMessage(settings: Pick<WebSearchSettings, "provider" | "providerSearch">, company: boolean): string {
	if (isSharedServer()) return `${DDG_BLOCKED} Tell the user so; the server's admin can set up another search.`;
	const own = "\"Your own\", a free search program that runs on this computer (needs Docker or a similar program)";
	const instead = !settings.providerSearch
		? `choose "The AI's own", which ChatGPT, Claude, OpenAI and OpenRouter have, or ${own}`
		: company
			? `choose ${own}. The AI's own search didn't answer either this time and may work again on the next try`
			: `choose ${own}. Rooms on ChatGPT, Claude, OpenAI or OpenRouter search by themselves and don't need DuckDuckGo`;
	return `${DDG_BLOCKED} Say in your answer that it couldn't be looked up and what the user can do: in Settings, AI models, Web search, ${instead}.`;
}

class DdgBlocked extends Error {}

export function isDdgChallenge(html: string, resultCount: number): boolean {
	return resultCount === 0 && /anomaly|captcha|challenge/i.test(html);
}

const SEARXNG_TIMEOUT_MS = 3_000;
const SEARXNG_OUTAGE_WINDOW_MS = 5 * 60_000;
const DDG_MIN_GAP_MS = 2_500;
const searxngOutage = createOutageCache(SEARXNG_OUTAGE_WINDOW_MS);
/**
 * One thing after another, each begun `gapMs` after the one before it was over. The agent loop can fire several searches at
 * once: spaced by their starts alone, three of them still ran beside each other, and the third got the challenge page.
 */
export function createOneAfterAnother(gapMs: number) {
	let overAt = 0;
	let queue: Promise<unknown> = Promise.resolve();
	return <T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
		const turn = queue.then(async () => {
			const wait = ddgDelayMs(overAt, Date.now(), gapMs);
			// A stopped turn's searches give up their place at once.
			if (wait > 0 && !signal?.aborted) await new Promise<void>((resolve) => {
				const timer = setTimeout(done, wait);
				function done() { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); }
				signal?.addEventListener("abort", done);
			});
			signal?.throwIfAborted();
			try {
				return await run();
			} finally {
				overAt = Date.now();
			}
		});
		queue = turn.catch(() => undefined);
		return turn;
	};
}
const searchDdgInTurn = createOneAfterAnother(DDG_MIN_GAP_MS);

// The turn's stop ends a search as its timeout does.
function withTurnSignal(timeout: AbortSignal, signal: AbortSignal | undefined): AbortSignal {
	return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

async function searchSearxng(query: string, limit: number, signal?: AbortSignal): Promise<SearchResult[]> {
	const baseUrl = resolveWebSearchSettings().baseUrl;
	if (!baseUrl) {
		throw new Error(`SearXNG is selected but has no base URL. Set one in Settings, AI models, Web search, or run ${SEARXNG_START} to start one and write the config.`);
	}

	const url = new URL(baseUrl.replace(/\/+$/, "") + "/search");
	url.searchParams.set("q", query);
	url.searchParams.set("format", "json");

	let res: Response;
	try {
		// Bounded so a wedged-but-port-open SearXNG falls back to DuckDuckGo
		// instead of hanging the tool call forever.
		res = await fetch(url, { headers: { accept: "application/json" }, signal: withTurnSignal(AbortSignal.timeout(SEARXNG_TIMEOUT_MS), signal) });
	} catch (e) {
		throw new Error(`SearXNG is not reachable at ${baseUrl}. Start it with ${SEARXNG_START} (and make sure the container engine is running). ${(e as Error).message}`);
	}
	if (!res.ok) {
		const body = await res.text().catch(() => "");
		throw new Error(`SearXNG search failed (${res.status} ${res.statusText}). ${body}`.trim());
	}

	const data = await res.json() as { results?: SearxngResult[] };
	return (data.results ?? []).slice(0, limit).map((r) => ({
		title: r.title || "Untitled",
		url: r.url || "",
		snippet: r.content || "",
	}));
}

// --- DuckDuckGo HTML endpoint ------------------------------------------------

function decodeEntities(s: string): string {
	// &amp; decodes LAST: doing it first turns "&amp;lt;" into "&lt;" which the
	// next pass would double-decode into a real "<".
	return s
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#x27;|&#39;/g, "'")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&");
}

function stripTags(s: string): string {
	return decodeEntities(s.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

// DDG result links are redirect URLs (//duckduckgo.com/l/?uddg=<encoded>);
// the real target is the uddg parameter. Links without it (ads, internal
// y.js click-tracking) are dropped.
function resolveDdgHref(href: string): string | null {
	const raw = decodeEntities(href);
	if (/duckduckgo\.com\/y\.js/i.test(raw)) return null;
	try {
		const abs = raw.startsWith("//") ? `https:${raw}` : raw;
		const parsed = new URL(abs, "https://duckduckgo.com/");
		const uddg = parsed.searchParams.get("uddg");
		if (uddg) {
			// The decoded redirect target is feed-controlled: parse it and
			// require http(s), or a hostile feed hands javascript:/file:/data:
			// URLs to whatever renders the results.
			try {
				const target = new URL(uddg);
				return /^https?:$/.test(target.protocol) ? target.href : null;
			} catch {
				return null;
			}
		}
		if (/^https?:$/.test(parsed.protocol) && !/duckduckgo\.com$/i.test(parsed.hostname)) return parsed.href;
		return null;
	} catch {
		return null;
	}
}

// Exported for the fixture-based smoke: the endpoint's markup is the one
// contract we do not control, so the parser is testable offline.
export function parseDuckDuckGoHtml(html: string, limit: number): SearchResult[] {
	const results: SearchResult[] = [];
	// Each organic result lives in a block whose class list starts with
	// "result"; ads carry result--ad and are dropped via their y.js hrefs.
	const blocks = html.split(/<div[^>]*class="[^"]*\bresult\b[^"]*"/).slice(1);
	for (const block of blocks) {
		if (results.length >= limit) break;
		const anchor = /<a[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
		if (!anchor) continue;
		const url = resolveDdgHref(anchor[1] ?? "");
		if (!url) continue;
		const title = stripTags(anchor[2] ?? "");
		if (!title) continue;
		const snippetMatch = /<a[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(block)
			?? /<td[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/td>/.exec(block)
			?? /<div[^>]*class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(block);
		// Length caps: feed-controlled text never balloons a tool result.
		results.push({
			title: title.slice(0, 300),
			url: url.slice(0, 2000),
			snippet: snippetMatch ? stripTags(snippetMatch[1] ?? "").slice(0, 500) : "",
		});
	}
	return results;
}

const searchDuckDuckGo = (query: string, limit: number, signal?: AbortSignal): Promise<SearchResult[]> => searchDdgInTurn(() => askDuckDuckGo(query, limit, signal), signal);

async function askDuckDuckGo(query: string, limit: number, signal?: AbortSignal): Promise<SearchResult[]> {
	const url = new URL(DDG_ENDPOINT);
	url.searchParams.set("q", query);
	let res: Response;
	try {
		res = await fetch(url, {
			headers: {
				accept: "text/html",
				// The HTML endpoint serves plain browsers; an empty UA gets blocked.
				"user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
			},
			signal: withTurnSignal(AbortSignal.timeout(15_000), signal),
		});
	} catch (e) {
		throw new Error(`DuckDuckGo is not reachable. ${(e as Error).message}`);
	}
	if (!res.ok) {
		if (res.status === 403 || res.status === 429) throw new DdgBlocked(DDG_BLOCKED);
		throw new Error(`DuckDuckGo search failed (${res.status} ${res.statusText}).`);
	}
	const html = await res.text();
	const results = parseDuckDuckGoHtml(html, limit);
	if (isDdgChallenge(html, results.length)) {
		throw new DdgBlocked(DDG_BLOCKED);
	}
	return results;
}

/** What the model reads where the admin has web search off on a shared server, the same form as the web reader's (WEB_PAGES_OFF, fetch_url). */
export const WEB_SEARCH_OFF_SHARED = "Web search is off on this server. Your admin can turn it on under Web search.";

/** The tool's description, read as a room's session starts. `company`: whether one is asked first, which searches also where the app's own search is off. */
export function webSearchDescription(company: boolean): string {
	if (isSharedServer() || (!company && resolveWebSearchSettings().provider === "disabled")) return "Search the public web.";
	// The room's rules on private words had an AI ask in the chat for a yes that only the app's own question can take.
	return "Search the public web. Asked to look something up, also a private name, call it, with only the words the search needs: where a yes is needed, the app shows the user the search and asks. Never ask for that in the chat.";
}

/** `company`: asked first where there is one, also where the app's own search is switched off, which is a choice about that one. */
export function createWebSearchExtension(company?: CompanySearch) {
	return (pi: ExtensionAPI): void => registerWebSearch(pi, company);
}

export default createWebSearchExtension();

function registerWebSearch(pi: ExtensionAPI, company: CompanySearch | undefined): void {
	pi.registerTool({
		name: "web_search",
		label: "Web search",
		description: webSearchDescription(company !== undefined),
		promptSnippet:
			"Use `web_search` when the user asks for latest/current web information, market/client research, trends, or sourced briefings. Cite URLs in the final answer.",
		parameters: Type.Object({
			query: Type.String({ description: "Search query." }),
			limit: Type.Optional(Type.Number({ description: "5, at most 10" })),
		}),
		async execute(_id, { query, limit = 5 }, signal): Promise<any> {
			const settings = resolveWebSearchSettings();
			const provider = settings.provider;
			const maxResults = clampLimit(limit);

			// Who was sent the words, for what is told to the person: one may have read them before it failed.
			const sentTo: string[] = [];
			let companyError: string | null = null;
			if (company) companyError = await company.refuses?.() ?? null;
			if (company && !companyError) {
				sentTo.push(company.sentTo);
				try {
					const { said, pages } = await company.search(query, signal);
					return {
						content: [{ type: "text", text: forTheRoom(companyResults(company.sentTo, said, pages)) }],
						details: { configured: true, provider: company.sentTo, sentTo, query, count: pages.length, results: pages },
					};
				} catch (e) {
					if (signal?.aborted) throw e;
					companyError = (e as Error).message;
				}
			}

			if (provider === "disabled" && companyError) {
				return {
					content: [{ type: "text", text: `Web search failed: ${companyError} The app's own search is switched off in Settings, so nothing else was asked.` }],
					details: { configured: false, provider, sentTo, error: companyError },
					isError: true,
				};
			}
			if (provider === "disabled") {
				return {
					content: [
						{
							type: "text",
							// Two ways to turn it off, and the message names the one that
							// actually did: telling somebody to edit a setting that is not
							// the one in force sends them looking in the wrong place.
							text: settings.source === "environment"
								? "Web search is disabled by EXXETA_SEARCH_PROVIDER=disabled. Remove that setting to re-enable it."
								: isSharedServer() ? WEB_SEARCH_OFF_SHARED : "Web search is switched off in Settings. Turn it back on there to use it.",
						},
					],
					details: { configured: false, provider },
					isError: true,
				};
			}

			// SearXNG when configured, DuckDuckGo as the fallback when it is not
			// answering; plain DuckDuckGo otherwise.
			let searxngError: string | null = null;
			if (provider === "searxng" && searxngOutage.isDown(Date.now())) {
				searxngError = "SearXNG is marked unreachable; retrying it automatically in a few minutes.";
			} else if (provider === "searxng") {
				sentTo.push("searxng");
				try {
					const results = await searchSearxng(query, maxResults, signal);
					searxngOutage.markUp();
					return {
						content: [{ type: "text", text: listed(query, results) }],
						details: { configured: true, provider, sentTo, query, count: results.length, results },
					};
				} catch (e) {
					// A stopped turn is not an outage: SearXNG stays up and no fallback runs.
					if (signal?.aborted) throw e;
					searxngError = (e as Error).message;
					searxngOutage.markDown(Date.now());
				}
			}
			sentTo.push("duckduckgo");
			try {
				const results = await searchDuckDuckGo(query, maxResults, signal);
				return {
					content: [{ type: "text", text: listed(query, results) }],
					details: {
						configured: true,
						provider: "duckduckgo",
						sentTo,
						query,
						count: results.length,
						results,
						...(searxngError ? { fallbackFrom: "searxng", searxngError } : companyError ? { fallbackFrom: company!.sentTo } : {}),
					},
				};
			} catch (e) {
				const parts = [
					`Web search failed: ${e instanceof DdgBlocked ? ddgBlockedMessage(settings, companyError !== null) : (e as Error).message}`,
					...(searxngError ? [`(SearXNG was tried first: ${searxngError})`] : []),
					...(companyError ? [`(Tried before: ${companyError})`] : []),
				];
				// A failed search says nothing about a site the person named: a model that has a browser is told so, or it gives up here.
				if (pi.getActiveTools().includes("browser")) parts.push("If the person named a site, open it with browser instead.");
				return {
					content: [{ type: "text", text: parts.join(" ") }],
					details: { configured: true, provider, sentTo, error: (e as Error).message, ...(searxngError ? { searxngError } : {}) },
					isError: true,
				};
			}
		},
	});
}
