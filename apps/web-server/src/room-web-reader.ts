/**
 * The room's web reader asks before it opens an address the person didn't
 * give. One function decides, before any name lookup: what no yes could open
 * is refused; an address in one of the person's own messages or a search
 * result the conversation holds opens freely; so does one free by its site:
 * on the room's list, or named in the message she started this answer with.
 * The hook adds this answer's yeses for its site, and keeps an address she
 * declined in this answer declined; anything else gets a card. With nobody
 * there to answer, it is refused and nothing is saved for later: a saved
 * request would replay an address the model built. A shared server keeps the
 * reader's earlier rules (see the hook).
 *
 * A redirect to another host or port is followed only for an address free by
 * itself (her message, a search result), never for one free by its site: the
 * model may have built that path, and an open redirect on the site could
 * carry the conversation's words out.
 *
 * The conversation is read at each call from the saved entries on its active
 * branch, never from the shortened context, so a reloaded, resumed or
 * shortened conversation decides the same way.
 */

import { ATTACHED_WORDS_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { effectivePort, FOLLOWS_OTHER_HOSTS, LINKS_LEAD, refusedWithoutLookup, withoutFragment } from "../../../pi-package/extensions/fetch_url/index.js";
import { asksForATime } from "./asks-for-a-time.js";
import { otherDayThanSaid } from "./day-meant.js";
import { connectorCalled, connectorNames, namesOnePerson, peopleAsList, putCallRight, timeAsSaid, writesATime } from "./connector-call-shape.js";
import { asksPerson, CARRIED_FOR_MODEL, carriedTogether, MADE_UP_ADDRESS } from "./carried-question.js";
import type { CarriedWords } from "./carried-words.js";
import { withoutAnswerNote, withoutMemoryChanged, withoutRoomNotes } from "./cut-answer-note.js";
import { isAppPromptMark, withoutEditNote } from "./edit-last-message.js";
import { withoutLongBlanks } from "./long-blanks.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { RESTORED_CONTEXT_CLOSE, RESTORED_CONTEXT_OPEN } from "./persistent-room-resume-context.js";
import { asksToRename, renameMeant } from "./rename-meant.js";
import { roomBrowserRunsHere } from "./room-browser/engine.js";
import { givesDetails } from "./room-browser/send-judge.js";
import { WATCH_PROMPT_MARK } from "./room-browser/watch-prompt.js";
import { addAlsoAllowedSite, type AlsoAllowedSite, AnswerSites, coversSite, readAlsoAllowed } from "./room-box/also-allowed.js";
import { SITE_REQUESTS_PER_TURN, type BoxWatcher, type SiteChoice } from "./room-box/box-session.js";
import { ASK_FOR_COMMANDS_TOOL_NAME, NOBODY_TO_OPEN_PAGE, PAGE_DECLINED } from "./room-box/card-text.js";
import { asWritten, addressesIn, addressesNamed, addressesWithoutScheme, ASKS_TO_FILL, namedSites, NOTHING_SEARCHED, NOTHING_SEARCHED_BEFORE_USE, NOTHING_SEARCHED_YET, NOTHING_SET_UP, searchGaveWay, wholeAddresses, wroteAnother } from "./web-names.js";
import { NOT_THE_SUMS, tableSums, unlikeTheSums } from "./table-sums.js";
import { commandsCameOn, emptyWriteQuestion, keptAsText, keptAsTextLine, notATextFile, partOfATable, NOTHING_WRITTEN_YET, STILL_MADE_UP } from "./files-asked.js";
import { TASK_OFFER_TOOL } from "./room-jobs/task-offer.js";
import { SAY_PAGE_CLOSED } from "./scheduled-closed-pages.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { wasSpoken } from "./spoken-message.js";
import { QuestionDeclined, type SiteApply } from "./web-ui-context.js";

export type WebAddressVerdict =
	| { kind: "refused"; reason: string }
	// In her own message or a search result.
	| { kind: "free"; by: "address" }
	// Its site is on the room's list or one she named; the hook still checks her declines first.
	| { kind: "free"; by: "site"; address: string; host: string; port: number }
	| { kind: "card"; address: string; host: string; port: number };

/** The saved entries of a conversation's active branch, as the session manager gives them. */
export type BranchEntry = { id?: string; type?: string; customType?: string; /** A hidden message of the app's (custom_message) has these itself. */ content?: unknown; details?: unknown; message?: { role?: string; content?: unknown; /** When it was sent, in milliseconds. */ timestamp?: number; toolName?: string; isError?: boolean; /** Set by the runtime, never by a tool: the call did nothing, and its words are the app's. */ refused?: boolean; details?: unknown; sources?: unknown; rawContent?: unknown } };

/** An address as the comparison sees it: parsed, normalised and with no fragment. Null for what isn't one. */
export function addressKey(raw: string): string | null {
	try {
		return withoutFragment(new URL(raw));
	} catch {
		return null;
	}
}

/** What is wrong with a table that was just written out of one whose sums the room had, in a note under the step. Twice for a message at most: what it then still writes stands. */
function unlikeItsSums(branch: readonly BranchEntry[], input: { path?: unknown; content?: unknown } | undefined): string | undefined {
	if (typeof input?.content !== "string") return undefined;
	const words = branch.map((entry) => ({ asks: entry.type === "message" && entry.message?.role === "user", text: textParts(entry.message?.role === "assistant" ? "" : entry.message?.content ?? (entry as { content?: unknown }).content) }));
	if (words.slice(words.map(({ asks }) => asks).lastIndexOf(true) + 1).filter(({ text }) => text.includes(NOT_THE_SUMS)).length >= 2) return undefined;
	return unlikeTheSums(String(input.path ?? ""), input.content, words.map(({ text }) => text).join("\n"));
}

/** What a table in the room's folder comes to, where all of it was read. One of the room's own files brings its sums with it (persistent-room-shelf-tools.ts). */
function sumsOfWhole({ toolName, input, content }: { toolName?: string; input?: { path?: unknown; offset?: unknown; limit?: unknown }; content: unknown }): string | undefined {
	const text = textParts(content);
	if (toolName !== "read" || (typeof input?.offset === "number" && input.offset > 1) || input?.limit !== undefined || /\n\[[^\]\n]*Use offset=\d+ to continue\.\]\s*$/.test(text)) return undefined;
	const sums = tableSums(String(input?.path ?? ""), text);
	return sums && `[${sums}]`;
}

function textParts(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => (part?.type === "text" && typeof part.text === "string" ? part.text : "")).join("\n");
}

/**
 * The person's own words in a user message: the restored excerpt of an
 * earlier conversation, the notes after a cut, a Stop or an edit, and what the
 * page put in front of the typed text (a consult's handed-over answer, a file
 * note) are cut. The excerpt is cut to its last close line, so a close line
 * quoted inside it can't end it early; cutting more can only ask more.
 */
export function personsOwnText(wire: string): string {
	let text = withoutLongBlanks(wire.replace(/\r\n/g, "\n"));
	if (text.startsWith(WATCH_PROMPT_MARK)) return "";
	if (text.startsWith(`${RESTORED_CONTEXT_OPEN}\n`)) {
		const close = text.lastIndexOf(`\n${RESTORED_CONTEXT_CLOSE}`);
		text = close < 0 ? "" : text.slice(close + RESTORED_CONTEXT_CLOSE.length + 1);
	}
	return userAuthoredPromptText(withoutEditNote(withoutAnswerNote(withoutRoomNotes(withoutMemoryChanged(text.trimStart())))));
}

const TRAILING_PUNCTUATION = /[.,;:!?)\]}*_'"]$/;

/** Whether this address, by its key, is written in the text: each candidate is tried with the punctuation a sentence puts after it cut, one character at a time. */
function textHolds(text: string, key: string): boolean {
	for (const candidate of [...addressesIn(text), ...addressesWithoutScheme(text)]) {
		let tried = candidate;
		for (;;) {
			if (addressKey(tried) === key) return true;
			if (!TRAILING_PUNCTUATION.test(tried)) break;
			tried = tried.slice(0, -1);
		}
	}
	return false;
}

/** Whose messages name sites that free their pages: none, the last user message, or every message after this entry (null: all of them). */
export type NamesFrom = "none" | "last" | { after: string | null };

function urlsOf(list: unknown): string[] {
	return Array.isArray(list) ? list.flatMap((item) => (item && typeof item === "object" && typeof (item as { url?: unknown }).url === "string" ? [(item as { url: string }).url] : [])) : [];
}

/**
 * The addresses a web search returned in this conversation, as far as its
 * messages hold them: the room's own search tool's results, the citations and
 * sources a provider's search tied to an answer, and the results Anthropic's
 * search keeps in the raw blocks. A provider that keeps only what it cited
 * holds no uncited result, which then asks.
 */
function searchResultUrls(message: NonNullable<BranchEntry["message"]>): string[] {
	if (message.role === "toolResult") {
		if (message.toolName !== "web_search" || message.isError === true) return [];
		return urlsOf((message.details as { results?: unknown } | undefined)?.results);
	}
	if (message.role !== "assistant") return [];
	const content = Array.isArray(message.content) ? message.content : [];
	const raw = Array.isArray(message.rawContent) ? message.rawContent : [];
	return [
		...content.flatMap((part) => (part?.type === "text" ? urlsOf(part.citations) : [])),
		...urlsOf(message.sources),
		...raw.flatMap((block) => (block?.type === "web_search_tool_result" ? urlsOf(block.content) : [])),
	];
}

/**
 * Free, a card, or refused, for one address in this conversation and room. Runs no name lookup.
 * `names`: which of her messages name sites whose pages are free, never one the app sent.
 */
export function judgeWebAddress(raw: string, branch: readonly BranchEntry[], roomSites: readonly AlsoAllowedSite[], names: NamesFrom = "none"): WebAddressVerdict {
	const refused = refusedWithoutLookup(raw);
	if (refused) return { kind: "refused", reason: refused };
	const url = new URL(raw);
	const key = withoutFragment(url);
	const host = url.hostname;
	const port = effectivePort(url);
	// A prompt the server sent by itself, as the request for a missing answer, holds tool output: it is never hers.
	let appPrompt = false;
	// Her own text of the last user message, or of each one in this answer; empty where the app sent it.
	let lastOwnText = "";
	const answerTexts: string[] = [];
	// This answer's first entry; past the end where the entry it follows is not on this branch.
	const answerFrom = typeof names !== "object" ? branch.length : names.after === null ? 0 : (() => {
		const at = branch.findIndex((entry) => entry.id === names.after);
		return at < 0 ? branch.length : at + 1;
	})();
	for (const [index, entry] of branch.entries()) {
		if (isAppPromptMark(entry)) appPrompt = true;
		const message = entry.type === "message" ? entry.message : undefined;
		if (!message) continue;
		const fromApp = appPrompt;
		appPrompt = false;
		if (message.role === "user") {
			const wire = textParts(message.content);
			// A microphone hears anyone in the room, and the recogniser guesses at names: a spoken address asks like any other.
			lastOwnText = fromApp || wasSpoken(wire) ? "" : personsOwnText(wire);
			if (index >= answerFrom) answerTexts.push(lastOwnText);
			if (textHolds(lastOwnText, key)) return { kind: "free", by: "address" };
		}
		if (searchResultUrls(message).some((found) => addressKey(found) === key)) return { kind: "free", by: "address" };
	}
	const site = { host, port };
	const namedTexts = names === "none" ? [] : names === "last" ? [lastOwnText] : answerTexts;
	if (coversSite(roomSites, site) || namedTexts.some((text) => coversSite(namedSites(text), site))) return { kind: "free", by: "site", address: key, host, port };
	return { kind: "card", address: key, host, port };
}

/** What the person wrote in this conversation, a message each; empty where the app sent it. */
export function ownWordsOf(branch: readonly BranchEntry[]): string[] {
	const words: string[] = [];
	let appPrompt = false;
	for (const entry of branch) {
		if (isAppPromptMark(entry)) appPrompt = true;
		if (entry.type !== "message" || !entry.message) continue;
		if (entry.message.role === "user") words.push(appPrompt ? "" : personsOwnText(textParts(entry.message.content)));
		appPrompt = false;
	}
	return words;
}

/** The last of them, to show beside what came of it. */
export const lastOwnWords = (branch: readonly BranchEntry[]): string => ownWordsOf(branch).at(-1) ?? "";

/**
 * What a search is answered with while the person's message writes out an address and nothing was opened for it yet. A
 * small AI searches all the same, whatever it was told before; answered so, it opens the page. The next search runs.
 */
export function openInstead(branch: readonly BranchEntry[], callId: string | undefined, browser = false): string | undefined {
	let since: BranchEntry[] = [];
	for (const entry of branch) {
		if (entry.type === "message" && entry.message?.role === "user") since = [];
		else since.push(entry);
	}
	const called = since.flatMap((entry) => (entry.message?.role === "assistant" && Array.isArray(entry.message.content) ? entry.message.content.filter((part: any) => part?.type === "toolCall") : []));
	if (called.some((call: any) => call.id !== callId && ["web_search", "fetch_url", "browser"].includes(call.name))) return listedInstead(branch, since, called.filter((call: any) => call.id !== callId), browser);
	const words = lastOwnWords(branch);
	const [address] = wholeAddresses(words);
	if (address && browser && (ASKS_TO_FILL.test(words) || givesDetails(words))) return `${NOTHING_SEARCHED} Call browser with ${JSON.stringify({ action: "open", url: address })} now: it can choose, fill in and press what the person asked for. Search only if the page doesn't have it.`;
	return address && `${NOTHING_SEARCHED} Call fetch_url with ${JSON.stringify({ url: address })} now, then answer from that page. If the task is to click, choose or fill in something there, open it with browser instead. Search only if the page doesn't have the answer.`;
}

/**
 * What a one-time task is answered with, once, while the person's message names a page and gives what its form asks for,
 * asks for no reminder, and no page was opened: "Bring it in on Tuesday 5 January at …/repair" is a booking to make now,
 * and a small AI answered it with a reminder for that day.
 */
export function pageInsteadOfTask(branch: readonly BranchEntry[], callId: string | undefined, args: unknown): string | undefined {
	if ((args as { repeat?: unknown } | undefined)?.repeat !== "once") return undefined;
	const words = lastOwnWords(branch);
	const [address] = wholeAddresses(words);
	if (!address || asksForATime(words) || !(ASKS_TO_FILL.test(words) || givesDetails(words))) return undefined;
	const since = branch.slice(branch.map((entry) => entry.message?.role).lastIndexOf("user") + 1);
	const called = since.flatMap(({ message }) => (message?.role === "assistant" && Array.isArray(message.content) ? message.content.filter((part: any) => part?.type === "toolCall" && part.id !== callId) : []));
	if (called.some((call: any) => [TASK_OFFER_TOOL, "fetch_url", "browser"].includes(call.name))) return undefined;
	return `${NOTHING_SET_UP} A day in it may be one to fill in there. Call browser with ${JSON.stringify({ action: "open", url: address })} now, fill in what they wrote and press what sends it. If they do want to be reminded later, suggest the task again.`;
}

/** Said after a read that failed of an address the person wrote: a browser often gets further, and a small AI gave up on "fetch failed". Nothing after a no, once the browser was tried, or for a site no name is known for: the browser asks the same way. */
export function browserInstead(branch: readonly BranchEntry[], url: string, said: string): string | undefined {
	const words = lastOwnWords(branch);
	const written = wholeAddresses(words).find((address) => address === asWritten(words, url.trim()));
	if (!written || said.includes(PAGE_DECLINED) || said.includes(NOBODY_TO_OPEN_PAGE) || /\bENOTFOUND\b/.test(said)) return undefined;
	const since = branch.slice(branch.map((entry) => entry.message?.role).lastIndexOf("user") + 1);
	if (since.some(({ message }) => message?.role === "assistant" && Array.isArray(message.content) && message.content.some((part: any) => part?.type === "toolCall" && part.name === "browser"))) return undefined;
	return `Before you say that it can't be reached, call browser with ${JSON.stringify({ action: "open", url: written })} now: it often opens what this can't read.`;
}

/** What was done in the room's browser that a page of the same site can show something else for. */
const CHOOSES = new Set(["click", "type", "choose", "press_key", "upload", "hand_over"]);
/**
 * Said under a page that was only read, on a site where the browser holds what was chosen, typed or signed in to: the bags
 * page of an airline gives its general prices there, not those of the flight that stands chosen, and nothing in it says so.
 */
export const READ_BESIDE_THE_BROWSER = "This was read without what is chosen, typed in or signed in to on this site in the browser. If what the user wants to know hangs on that, as a price for what is chosen does, get it in the browser; otherwise answer from this.";
/** Whether that holds for this address, by what the browser did and which page it gave back, in the order of the conversation. */
export function readBesideTheBrowser(done: ReadonlyArray<{ args: any; gave: string }>, url: string): boolean {
	const site = hostOf(url).replace(/^www\./, "");
	return site !== "" && done.some(({ args, gave }) => [args?.action, ...(Array.isArray(args?.steps) ? args.steps.map((step: any) => step?.action) : [])].some((action) => CHOOSES.has(action))
		&& [...gave.matchAll(/^\[PAGE (\S+)\]$/gm)].some(([, address]) => hostOf(address).replace(/^www\./, "") === site));
}
function browserDid(branch: readonly BranchEntry[]): Array<{ args: any; gave: string }> {
	const calls = new Map(branch.flatMap(({ message }) => (message?.role === "assistant" && Array.isArray(message.content) ? message.content.filter((part: any) => part?.type === "toolCall" && part.name === "browser").map((part: any): [string, any] => [part.id, part.arguments]) : [])));
	return branch.flatMap(({ message }) => {
		const id = message?.role === "toolResult" && message.isError !== true ? (message as { toolCallId?: string }).toolCallId : undefined;
		return id !== undefined && calls.has(id) ? [{ args: calls.get(id), gave: textParts(message!.content) }] : [];
	});
}

/** The same, once, where the last page read on the site the person wrote lists others and none was opened: the answer to what someone asks about a library stands behind its "Borrowing", and a small AI searched the web for it. */
function listedInstead(branch: readonly BranchEntry[], since: readonly BranchEntry[], called: ReadonlyArray<{ id: string; name: string }>, browser: boolean): string | undefined {
	const last = called.at(-1);
	const answers = since.flatMap(({ message }) => (message?.role === "toolResult" ? [message as { toolCallId?: string; content?: unknown; details?: unknown }] : []));
	if (last?.name !== "fetch_url" || answers.some((answer) => [NOTHING_SEARCHED_YET, NOTHING_SEARCHED_BEFORE_USE].some((begins) => textParts(answer.content).startsWith(begins)))) return undefined;
	const read = answers.find((answer) => answer.toolCallId === last.id);
	const use = browser && !called.some((call) => call.name === "browser") ? toUse(read?.details, lastOwnWords(branch)) : undefined;
	if (use) return `${NOTHING_SEARCHED_BEFORE_USE} ${use} Search only if the answer can't be there.`;
	const links = textParts(read?.content).split(LINKS_LEAD)[1]?.trim().split("\n") ?? [];
	const host = hostOf(String((read?.details as { finalUrl?: unknown } | undefined)?.finalUrl ?? ""));
	const pages = links.filter((line) => line.startsWith("- ") && hostOf(line.slice(line.lastIndexOf(": ") + 2)) === host).slice(0, 12);
	if (pages.length === 0 || host === "" || !wholeAddresses(lastOwnWords(branch)).some((address) => hostOf(address) === host)) return undefined;
	return `${NOTHING_SEARCHED_YET} Open the one that fits with fetch_url first, and search only if none does:\n${pages.join("\n")}`;
}

const NO_BROWSER_HERE = "There is no browser on this computer, so this page can only be read, not filled in or pressed. If that is what the user wants, tell them that they can download a browser with one press in this room's Browser tab, and that you can then do it.";

/**
 * What a page that was only read has to fill in or to press, with the browser's call written out; undefined for a page
 * without, and for one on a site the person didn't write out: its form is none of theirs. The names are the page's own,
 * so they stand in quotation marks and are short.
 */
export function toUse(details: unknown, words: string, now = false): string | undefined {
	const { form, fields, toPress, finalUrl } = (details ?? {}) as { form?: unknown; fields?: unknown; toPress?: unknown; finalUrl?: unknown };
	const host = hostOf(String(finalUrl ?? ""));
	if (host === "" || !wholeAddresses(words).some((address) => hostOf(address) === host)) return undefined;
	const named = (names: unknown): string => (Array.isArray(names) ? names.map((name) => JSON.stringify(String(name))).join(", ") : "");
	const open = `browser ${JSON.stringify({ action: "open", url: String(finalUrl) })}`;
	// To an answer that left it at reading: the step comes first, or a small AI writes out for the person how to do it.
	if (form === true && now) return `Call ${open.replace(" ", " with ")} now, then fill in${named(fields) ? ` ${named(fields)}` : " its form"} with what the user wrote and press what sends it.`;
	if (form === true) return `This page has a form${named(fields) ? ` that asks for ${named(fields)}` : ""}. If the task is to fill it in, do that yourself with ${open}: this only reads.`;
	return named(toPress) ? `This page has ${named(toPress)} to press or choose from, and may show more after that. If what you need isn't above, open it with ${open}: this only reads.` : undefined;
}

const hostOf = (address: string): string => {
	try {
		return new URL(address).host;
	} catch {
		return "";
	}
};

/** The note the page puts in front of the person's words for each file they attached (withAttachmentNotes in apps/web-ui/src/App.tsx, which must change with it): the file's name. What it says of the file may have parts of its own: "image · 920×1280". */
export const ATTACHED_NOTE = /^\[FILE ATTACHED: (.+?\.[\p{L}\d]{1,12}|.+?) · .+ · now in this room's Files; /u;

/** The files a message brought, by the notes the page put in front of its words. */
export const filesNamedAsAttached = (wire: string): string[] => wire.split("\n").flatMap((line) => ATTACHED_NOTE.exec(line.trim())?.[1] ?? []);

/** The files whose words the app gave with a message (attached-words.ts), and those words; none for any other entry. */
const wordsGiven = (entry: BranchEntry): { files: string[]; text: string } => {
	if (entry.type !== "custom_message" || entry.customType !== ATTACHED_WORDS_CUSTOM_TYPE) return { files: [], text: "" };
	const { files } = (entry.details ?? {}) as { files?: unknown };
	return { files: Array.isArray(files) ? files.map(String) : [], text: textParts(entry.content) };
};

/**
 * What a write is answered with, once for each message, while a file that came with the person's message, or an attached
 * one that it names, was never read in this conversation. A small AI asked to shorten a notice wrote one of its own.
 */
export function readInstead(branch: readonly BranchEntry[], callId: string | undefined, writes: string): string | undefined {
	const attached = new Set<string>();
	let came: string[] = [];
	let used = "";
	let told = false;
	for (const entry of branch) {
		const { type, message } = entry;
		for (const name of wordsGiven(entry).files) used += ` ${JSON.stringify(name)}`.toLowerCase();
		if (type !== "message" || !message) continue;
		if (message.role === "user") {
			came = filesNamedAsAttached(textParts(message.content));
			for (const name of came) attached.add(name);
			told = false;
		} else if (message.role === "assistant" && Array.isArray(message.content)) {
			for (const part of message.content as any[]) if (part?.type === "toolCall" && part.id !== callId) used += ` ${JSON.stringify(part.arguments ?? "")}`.toLowerCase();
		} else if (message.role === "toolResult" && textParts(message.content).startsWith(NOTHING_WRITTEN_YET)) told = true;
	}
	if (told) return undefined;
	const words = lastOwnWords(branch).toLowerCase();
	const target = writes.split(/[\\/]/).at(-1)!.toLowerCase();
	const unread = [...attached].filter((name) => (came.includes(name) || words.includes(name.toLowerCase())) && name.toLowerCase() !== target && !used.includes(JSON.stringify(name).slice(1, -1).toLowerCase()));
	if (unread.length === 0) return undefined;
	return `${NOTHING_WRITTEN_YET} Read ${unread.slice(0, 3).map((name) => `"${name}"`).join(", ")} with read_file now, then write from what stands in it. What you wrote was made up without it, so don't correct that text: begin anew from the file, with what it is about and its own dates, times and numbers. If this file has nothing to do with that, write it again as it is.`;
}

/** Dates, times, phone numbers and sums, as they are written; a lone digit says too little. */
const FIGURES = /\d[\d.:/–-]*\d/g;
const figuresIn = (text: string): Set<string> => new Set((text.replace(/[\u2010-\u2015]/g, "-").match(FIGURES) ?? []));

/**
 * What the write after that is answered with, once, where it still holds a figure from the text made up before the file was
 * read, and neither the file nor the person has it. A small AI read "Thursday 14 January" and saved the date it had invented.
 */
export function stillMadeUp(branch: readonly BranchEntry[], content: string): string | undefined {
	const writes = new Map<string, string>();
	let invented: Set<string> | null = null, read = "", theirs = "";
	for (const entry of branch) {
		const { type, message } = entry;
		read += `\n${wordsGiven(entry).text}`;
		if (type !== "message" || !message) continue;
		if (message.role === "user") [invented, theirs] = [null, `${theirs}\n${textParts(message.content)}`];
		else if (message.role === "assistant" && Array.isArray(message.content)) {
			for (const part of message.content as any[]) if (part?.type === "toolCall" && part.name === "write") writes.set(part.id, String(part.arguments?.content ?? ""));
		} else if (message.role === "toolResult") {
			const said = textParts(message.content);
			if (said.startsWith(STILL_MADE_UP)) return undefined;
			if (said.startsWith(NOTHING_WRITTEN_YET)) invented = figuresIn(writes.get(String((message as { toolCallId?: unknown }).toolCallId)) ?? "");
			else read += `\n${said}`;
		}
	}
	if (!invented?.size) return undefined;
	const known = figuresIn(`${read}\n${theirs}`);
	const kept = [...figuresIn(content)].filter((figure) => invented.has(figure) && !known.has(figure)).slice(0, 5);
	return kept.length === 0 ? undefined : `${STILL_MADE_UP}${kept.map((figure) => `"${figure}"`).join(", ")} ${kept.length > 1 ? "stand" : "stands"} only in what you wrote before you read the file, not in the file. Don't correct that text: write it anew from the file, with what it is about and its own dates, times and numbers.`;
}

/** How the app's word to a room begins whose answer about a website opened nothing (nothing-opened.ts). */
export const NOTHING_OPENED_HEAD = "## Nothing was opened or done";

/** What the steps since the person's message gave, as text. */
function resultsSince(branch: readonly BranchEntry[]): string[] {
	const from = branch.map(({ type, message }) => type === "message" && message?.role === "user").lastIndexOf(true);
	return branch.slice(from + 1).flatMap(({ message }) => message?.role === "toolResult" ? [JSON.stringify(message.content ?? "")] : []);
}

/** Whether the step that ends now is the first since the room was told that. */
export function saidBeforeOpening(branch: readonly BranchEntry[]): boolean {
	for (const entry of [...branch].reverse()) {
		if (entry.type === "message" && (entry.message?.role === "toolResult" || entry.message?.role === "user")) return false;
		if (entry.type === "custom_message" && String((entry as { content?: unknown }).content ?? "").startsWith(NOTHING_OPENED_HEAD)) return true;
	}
	return false;
}

/** The slice of the room's question bridge the web reader asks with. */
export interface WebReaderQuestions {
	/** Whether a question gets a card: while someone watches, and while the person is away, when it waits for them. Left out, it always does. */
	canAsk?(): boolean;
	/** `apply` stores a yes before the card says so; the answer still decides on its own whether the page opens. */
	askSite(card: { host: string; port: number; lasting: boolean; address: string; others?: string[]; from?: string; carried?: CarriedWords; freeNow?: () => boolean }, apply: SiteApply): Promise<{ choice: SiteChoice; answeredBy: BoxWatcher }>;
}

/** As many whole addresses as a person can still read on one card. */
export const PAGES_ON_A_CARD = 12;

/** The site whose page answered with this address on another one, from what the reader itself noted (fetch_url's `movedTo`), never from a page's words. */
export function sentOnFrom(branch: readonly BranchEntry[], address: string): { from?: string } {
	for (const { message } of [...branch].reverse()) {
		if (message?.role !== "toolResult" || message.toolName !== "fetch_url") continue;
		const { url, movedTo } = (message.details ?? {}) as { url?: unknown; movedTo?: unknown };
		if (typeof url !== "string" || typeof movedTo !== "string" || addressKey(movedTo) !== address) continue;
		try {
			return { from: new URL(url).hostname };
		} catch {}
	}
	return {};
}

/** The addresses of the pages the model opens in the message this call came in. */
function pagesOfTheMessage(branch: readonly BranchEntry[], callId: unknown): string[] {
	const message = [...branch].reverse().find((entry) => entry.type === "message" && entry.message?.role === "assistant")?.message;
	const calls = (Array.isArray(message?.content) ? message.content : []).filter((part) => part?.type === "toolCall");
	if (!calls.some((part) => part.id === callId)) return [];
	return calls.flatMap((part) => (part.name === "fetch_url" && typeof part.arguments?.url === "string" ? [part.arguments.url.trim()] : []));
}

interface WebReaderExtensionApi {
	getActiveTools?(): string[];
	getAllTools?(): ReadonlyArray<{ name: string; description?: string }>;
	on(event: "agent_start", handler: () => void): void;
	on(event: "tool_call", handler: (event: any, ctx: any) => Promise<{ block: boolean; reason: string } | undefined>): void;
	on(event: "tool_result", handler: (event: any, ctx: any) => Promise<{ content?: unknown[]; details?: unknown } | undefined>): void;
}

/** Whether a connector is our own program for this. Any other gets what the AI wrote. Loaded only here, as few calls need it. */
async function isOurs(name: string | undefined, kind: "mail" | "calendar"): Promise<boolean> {
	if (name === undefined) return false;
	const app = await (await import("./everyday-apps/everyday-connect.js")).everydayAppNamed(name).catch(() => null);
	return app === kind || app === "microsoft";
}

/**
 * The hook on `fetch_url` calls, as the command card hooks `bash`: it runs
 * before the tool's own code, so the judgement comes before any name lookup.
 * `questions` is null where nobody can be asked.
 * `answer` is the running answer's sites, which its commands' yeses fill too;
 * without it, each run of the model keeps its own. `free`: the room is on Auto
 * (`roomReachesFreely`, or `unprotectedRoomOnAuto` without protection), read at
 * each call, so what would ask opens, as an address free by itself does; the
 * tool's own refusals still hold. Never on a shared server.
 * `carries`: what an address would tell its site that the person didn't (room-carries.ts), which asks also on Auto.
 * `notOpened`: told of each page nobody was there to allow, so a scheduled task can say it afterwards (scheduled-closed-pages.ts).
 * `given`: what the person gave the chat that started this long job (room-jobs/job-words.ts), free here as it was there.
 * `refused`: sites this job or answer got a no for, whose other pages are declined without a card. `askFirst`: what the model
 * reads instead of a card, while it should ask for all its pages together (ask-for-pages.ts). Both only ever open less.
 * `mayOpen`: asks once whether a long job may open every public page, at the first that needs a yes (room-jobs/job-pages.ts).
 * `together`: pages the model opens in one message share one card, and this is told of a no to it. A long job has its own way (room-jobs/job-sites.ts).
 */
export function createRoomWebReaderExtension(options: { roomId: string; questions: WebReaderQuestions | null; answer?: () => AnswerSites; free?: () => boolean; carries?: (address: string, branch: readonly BranchEntry[]) => CarriedWords | null; given?: () => { addresses: readonly string[]; sites: readonly AlsoAllowedSite[] } | undefined; refused?: () => readonly AlsoAllowedSite[]; askFirst?: (branch: readonly BranchEntry[]) => string | undefined; mayOpen?: () => Promise<boolean>; together?: (refused: readonly AlsoAllowedSite[]) => void; notOpened?: (site: AlsoAllowedSite) => void }) {
	return function roomWebReader(pi: WebReaderExtensionApi) {
		// The addresses this turn has put on a card, so a loop can't fill the room with them.
		let cardsThisTurn = new Set<string>();
		let ownSites = new AnswerSites();
		const emptyWrite = emptyWriteQuestion();
		/** Writes whose words are kept under another name (keptAsText), by their call. */
		const keptWrites = new Map<string, { file: string; kept: string; asksForThem: boolean }>();
		pi.on("tool_result", async (event: any) => {
			const write = keptWrites.get(String(event?.toolCallId));
			if (!write) return undefined;
			keptWrites.delete(String(event.toolCallId));
			return event.isError === true || !Array.isArray(event.content) ? undefined : { content: [...event.content, { type: "text", text: keptAsTextLine(write.file, write.asksForThem, isSharedServer()) }], details: { ...event.details, keptAs: write.kept } };
		});
		pi.on("agent_start", () => {
			cardsThisTurn = new Set();
			ownSites.end();
			ownSites = new AnswerSites();
		});
		// The first step after an answer that was sent back says so, for the page: what was said before it isn't from any website.
		pi.on("tool_result", async (event: any, ctx: any) => (saidBeforeOpening(ctx?.sessionManager?.getBranch?.() ?? []) ? { details: { ...(event?.details && typeof event.details === "object" ? event.details : {}), saidBefore: true } } : undefined));
		pi.on("tool_result", async (event: any, ctx: any) => {
			if (event?.toolName !== "fetch_url" || !Array.isArray(event.content)) return undefined;
			const words = lastOwnWords(ctx?.sessionManager?.getBranch?.() ?? []);
			const url = String(event.input?.url ?? "");
			if (event.isError === true) {
				// A call the person refused is a no to that page, not a page that wasn't there.
				const meant = /^Couldn't read page: the site answered 4(?:04|10)\b/.test(textParts(event.content)) ? wroteAnother(words, url) : null;
				return meant ? { content: [...event.content, { type: "text", text: meant }] } : undefined;
			}
			if (pi.getActiveTools?.().includes("browser") === true && readBesideTheBrowser(browserDid(ctx?.sessionManager?.getBranch?.() ?? []), String(event.details?.finalUrl ?? url))) return { content: [...event.content, { type: "text", text: READ_BESIDE_THE_BROWSER }] };
			// Asked to order a cake, a small AI read the page with the order form twice and gave up. Only on a site the person wrote out: any other page's form is none of theirs.
			const read = { finalUrl: url, ...event.details }, withBrowser = pi.getActiveTools?.().includes("browser") === true;
			const use = withBrowser ? toUse(read, words) : toUse(read, words) !== undefined && !await roomBrowserRunsHere() && !isSharedServer() ? NO_BROWSER_HERE : undefined;
			return use ? { content: [...event.content, { type: "text", text: use }] } : undefined;
		});
		pi.on("tool_result", async (event: any) => {
			if ((event?.toolName !== "read" && event?.toolName !== "read_file") || event.isError === true || !Array.isArray(event.content)) return undefined;
			const more = partOfATable(String(event.input?.path ?? event.input?.name ?? event.input?.file ?? ""), textParts(event.content), pi.getActiveTools?.().includes("bash") === true) ?? sumsOfWhole(event);
			return more ? { content: [...event.content, { type: "text", text: more }] } : undefined;
		});
		pi.on("tool_result", async (event: any, ctx: any) => {
			if (event?.toolName !== "write" || event.isError === true || !Array.isArray(event.content)) return undefined;
			const unlike = unlikeItsSums(ctx?.sessionManager?.getBranch?.() ?? [], event.input);
			return unlike ? { content: [...event.content, { type: "text", text: unlike }] } : undefined;
		});
		// A small AI searched for a page whose address stood in the message, and answered from the results. Said again here,
		// beside them, it goes on to the page itself.
		pi.on("tool_result", async (event: any, ctx: any) => {
			if (event?.toolName === "fetch_url" && event.isError === true && Array.isArray(event.content) && pi.getActiveTools?.().includes("browser") === true) {
				const more = browserInstead(ctx?.sessionManager?.getBranch?.() ?? [], String(event.input?.url ?? ""), textParts(event.content));
				return more ? { content: [...event.content, { type: "text", text: more }] } : undefined;
			}
			if (event?.toolName !== "web_search" || !Array.isArray(event.content)) return undefined;
			if (event.isError === true) {
				// A small AI whose search had failed made up a library's rules and said it had them from there.
				return searchGaveWay(textParts(event.content)) ? undefined : { content: [...event.content, { type: "text", text: "Nothing was found or read. Don't answer as if it had been: open a page you know the address of, or tell the user that the search failed and mark what you only know from memory." }] };
			}
			// What a long job is told is an assignment, mostly in the chat AI's words, with the addresses of many pages in it.
			if (options.given) return undefined;
			const branch: BranchEntry[] = ctx?.sessionManager?.getBranch?.() ?? [];
			const last = branch.filter((entry) => entry.type === "message" && entry.message?.role === "user").at(-1)?.message;
			const addresses = addressesNamed(last ? personsOwnText(textParts(last.content)) : "");
			if (addresses.length === 0) return undefined;
			return { content: [...event.content, { type: "text", text: `The user's message names ${addresses.join(" ")}. Open it: fetch_url reads it, browser uses it.` }] };
		});
		pi.on("tool_call", async (event: any, ctx: any) => {
			if (event?.toolName === "write") {
				const tools = pi.getActiveTools?.() ?? [], file = String(event.input?.path ?? ""), commands = tools.includes("bash");
				const branch: BranchEntry[] = ctx?.sessionManager?.getBranch?.() ?? [], asksForThem = tools.includes(ASK_FOR_COMMANDS_TOOL_NAME) && !commandsCameOn(branch);
				// The tool renames the file itself then (renamed-instead.ts).
				if (renameMeant(branch, file)) return undefined;
				const content = event.input?.content, kept = commands && !asksForThem ? undefined : keptAsText(file, content);
				const reason = (kept ? undefined : notATextFile(file, String(content ?? ""), commands, asksForThem)) ?? emptyWrite(file, event.input?.content, commands, asksForThem, asksToRename(branch)) ?? readInstead(ctx?.sessionManager?.getBranch?.() ?? [], event.toolCallId, String(event.input?.path ?? "")) ?? stillMadeUp(ctx?.sessionManager?.getBranch?.() ?? [], String(event.input?.content ?? ""));
				if (!reason && kept) {
					keptWrites.set(String(event.toolCallId), { file, kept: kept.split(/[\\/]/).at(-1)!, asksForThem });
					// The runtime hands this same input to the tool. A text that has the name already is never written over.
					Object.assign(event.input, { path: kept, overwrite: false });
				}
				return reason ? { block: true, reason } : undefined;
			}
			if (event?.toolName === "mcp" && event.input && typeof event.input === "object") {
				const connectors = connectorNames(pi);
				putCallRight(event.input, connectors);
				if (namesOnePerson(event.input) && await isOurs(connectorCalled(event.input, connectors), "mail")) peopleAsList(event.input);
				const branch: BranchEntry[] = ctx?.sessionManager?.getBranch?.() ?? [], words = lastOwnWords(branch);
				if (writesATime(event.input) && await isOurs(connectorCalled(event.input, connectors), "calendar")) timeAsSaid(event.input, words);
				const day = otherDayThanSaid(event.input, words, resultsSince(branch));
				return day ? { block: true, reason: day } : undefined;
			}
			if (event?.toolName === "web_search") {
				const reason = openInstead(ctx?.sessionManager?.getBranch?.() ?? [], event.toolCallId, pi.getActiveTools?.().includes("browser") === true);
				return reason ? { block: true, reason } : undefined;
			}
			if (event?.toolName === TASK_OFFER_TOOL) {
				const reason = pi.getActiveTools?.().includes("browser") === true ? pageInsteadOfTask(ctx?.sessionManager?.getBranch?.() ?? [], event.toolCallId, event.input) : undefined;
				return reason ? { block: true, reason } : undefined;
			}
			if (event?.toolName !== "fetch_url") return undefined;
			const branch: BranchEntry[] = ctx?.sessionManager?.getBranch?.() ?? [];
			const asked = typeof event?.input?.url === "string" ? event.input.url.trim() : "";
			const raw = asWritten(lastOwnWords(branch), asked);
			// The runtime hands this same input to the tool.
			if (raw !== asked) event.input.url = raw;
			// A shared server can't show the room's site list or take a site off it yet, so it borrows the
			// stored-workspace-settings answer: no stored site counts there, and no yes adds one. The file stays as it is.
			const noStoredSites = serverHooks().ignoresStoredWorkspaceSettings?.() === true;
			// A shared server keeps the reader's earlier rules: a page's yes opens that call alone, no command's yes reaches a page, and a named site frees nothing.
			const shared = isSharedServer();
			const answer = (!shared && options.answer?.()) || ownSites;
			// The sites she names count from this answer's first message where the answer says where that is, else from her last.
			const startsAfter = answer.messagesAfter();
			const names: NamesFrom = shared ? "none" : startsAfter === undefined ? "last" : { after: startsAfter };
			const given = options.given?.();
			const judge = (address: string) => judgeWebAddress(address, branch, [...(noStoredSites ? [] : readAlsoAllowed(options.roomId).sites), ...(given?.sites ?? [])], names);
			const judged = judge(raw);
			const verdict: WebAddressVerdict = judged.kind !== "refused" && given?.addresses.some((address) => addressKey(address) === addressKey(raw)) ? { kind: "free", by: "address" } : judged;
			if (verdict.kind === "refused") return { block: true, reason: verdict.reason };
			// A site this answer or job got a no for stays shut whatever opens the others.
			const no = verdict.kind === "card" && coversSite(options.refused?.() ?? [], verdict);
			const free = !shared && (options.free?.() === true || (verdict.kind === "card" && !no && (await options.mayOpen?.()) === true));
			const tells = (address: string) => options.carries?.(address, branch) ?? null;
			const carries = (address: string) => (free ? tells(address) : null);
			const carried = verdict.kind === "card" ? carries(raw) : null;
			if ((verdict.kind === "free" && verdict.by === "address") || (free && !carried && !no)) {
				// The runtime hands this same input to the tool.
				event.input[FOLLOWS_OTHER_HOSTS] = true;
				return undefined;
			}
			if (verdict.kind === "card" && carried && !asksPerson(carried) && !no && !answer.pagesReach(verdict)) return { block: true, reason: MADE_UP_ADDRESS };
			const declined = { block: true, reason: `${PAGE_DECLINED} Don't open it or a variant of it unless the person asks.${carried ? ` ${CARRIED_FOR_MODEL}` : ""}` };
			// Free by its site, and never followed to another site; an address she declined in this answer stays declined, whatever its site was given since.
			if (verdict.kind === "free" || (!shared && answer.pagesReach(verdict))) return answer.pageDeclined(verdict.address) ? declined : undefined;
			const { questions } = options;
			if (!questions || questions.canAsk?.() === false) {
				options.notOpened?.({ host: verdict.host, port: verdict.port });
				return { block: true, reason: [NOBODY_TO_OPEN_PAGE, ...(carried ? [CARRIED_FOR_MODEL] : []), ...(options.notOpened ? [SAY_PAGE_CLOSED] : [])].join(" ") };
			}
			if (answer.pageDeclined(verdict.address) || no) return declined;
			// Where an allowed page sent it is no further page to plan for: it asks right away.
			const sentOn = sentOnFrom(branch, verdict.address);
			// On Auto a page that asks is the exception, so there are no others to plan for either.
			const first = sentOn.from || free ? undefined : options.askFirst?.(branch);
			if (first) return { block: true, reason: first };
			if (!cardsThisTurn.has(verdict.address) && cardsThisTurn.size >= SITE_REQUESTS_PER_TURN) {
				return { block: true, reason: "Too many addresses were asked for in this turn, so this one was not opened. The person can send it in a message." };
			}
			cardsThisTurn.add(verdict.address);
			// Pages the model opens in the same message need the same yes: one card shows them all, in place of one after another.
			const pages = [{ host: verdict.host, port: verdict.port, address: verdict.address }];
			const told = carried ? [carried] : [];
			for (const address of options.together && !shared ? pagesOfTheMessage(branch, event.toolCallId) : []) {
				if (pages.length >= PAGES_ON_A_CARD) break;
				const other = given?.addresses.some((each) => addressKey(each) === addressKey(address)) ? undefined : judge(address);
				if (other?.kind !== "card" || pages.some((page) => page.address === other.address)) continue;
				if (answer.pagesReach(other) || answer.pageDeclined(other.address) || coversSite(options.refused?.() ?? [], other)) continue;
				const itsWords = carries(address);
				if (free && !asksPerson(itsWords)) continue;
				if (itsWords) told.push(itsWords);
				pages.push({ host: other.host, port: other.port, address: other.address });
			}
			const [, ...others] = pages;
			// A Stop, the turn's end, or nobody left who can answer rejects the card; a person who left finds it waiting. the runtime gives that sentence as the call's error.
			// Only the computer changes the room's list; a phone's yes covers the site's pages for this answer. The device that
			// shows the card decides whether it offers a room yes. On a shared server it offers none, and any yes that
			// arrives opens this call alone and stores nothing.
			const apply: SiteApply = (choice, answeredBy) => {
				if (choice !== "room" || answeredBy !== "computer" || noStoredSites) {
					if (!shared) for (const page of pages) answer.give(page, "pages");
					return "once";
				}
				for (const page of pages) addAlsoAllowedSite(options.roomId, page.host, page.port);
				return "room";
			};
			const decline = () => {
				for (const { address } of pages) answer.declinePage(address);
				if (others.length > 0) options.together?.(pages);
			};
			const { choice } = await questions.askSite({ host: verdict.host, port: verdict.port, lasting: !noStoredSites, address: verdict.address, ...(others.length > 0 ? { others: others.map(({ address }) => address) } : sentOn), ...(told.length > 0 ? { carried: carriedTogether(told) } : {}), ...(!shared && options.free ? { freeNow: () => options.free!() && pages.every(({ address }) => !tells(address)) } : {}) }, apply).catch((error: unknown) => {
				// A message sent instead of an answer is her no to this address; a Stop or nobody left who can answer is not.
				if (error instanceof QuestionDeclined) decline();
				throw error;
			});
			if (choice === "decline") {
				decline();
				return declined;
			}
			return undefined;
		});
	};
}
