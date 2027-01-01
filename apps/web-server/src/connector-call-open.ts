// A connector's call that may have gone through though nobody knows: the mail server stopped answering, or the connection
// broke off halfway. A strong AI looked in Sent, found nothing, and sent the same mail a second time in the same answer.
// So the same again in this session needs the person's own yes, whatever they allowed before, on a card that says so.
//
// Our own mail and calendar programs and the calls the app ends itself say plainly that it is open; any other connector
// says it in words of its own, so those are read here. A plain refusal, such as a missing field, leaves nothing open: the
// call put right goes as ever.

import { connectorCallEnd } from "./connector-call-ends.js";
import { UNSURE } from "./everyday-apps/call-shown.js";
import { readsByName } from "./said-done.js";

interface Result { content?: ReadonlyArray<{ type?: string; text?: unknown }>; details?: Record<string, unknown>; isError?: boolean }
interface Call { server: string; toolName: string; args: unknown }

/** An end nobody knows, as connectors word it. */
const NOT_KNOWN = /(?:n['’]t|not|un)[ -]?(?:yet )?(?:known|clear|sure|certain|confirmed) (?:whether|if|that)|(?:un)?known whether|(?:may|might|could) (?:or may not )?(?:already )?have (?:already )?(?:been|gone|sent|reached|worked|done|succeeded)|could(?:n['’]t| not) (?:confirm|verify|tell) (?:whether|if|that)/i;
/** The same where a call failed: nothing came back, so what was handed over may have been done. */
const BROKE_OFF = /tim(?:ed|e)[ -]?out|deadline exceeded|stopped answering|no (?:answer|response|reply)|(?:did(?:n['’]t| not)) (?:answer|respond)|connection (?:was )?(?:closed|reset|lost|aborted|terminated|dropped)|before it answered|socket hang up|ECONNRESET|EPIPE|ETIMEDOUT|terminated|(?:bad gateway|gateway time|service unavailable|internal (?:server )?error)|\b50[0234]\b|HTTP (?:5\d\d|408)\b/i;
/** Something came back, and it isn't an answer: a web page, half of one, nothing. */
const NO_REAL_ANSWER = /unexpected content type|JSON input|in JSON at|not valid JSON|"code": "invalid_/i;
/** The connection refused it before the connector had it, or the connector turned it down plainly. */
const NEVER_THERE = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|-3260[0-2]|invalid (?:param|arg|request)|(?:http|status|code|error)[^\n]{0,12}\b4(?:0[0-7]|22|29)\b/i;

/** The adapter puts what the tool takes under a failure's own words. */
const wordsOf = (result: Result): string => (result.content ?? []).map((part) => (part.type === "text" ? String(part.text ?? "") : "")).join("\n").split("\n\nExpected parameters:")[0]!;

/** Whether this call may have been done though its result doesn't say so. */
export function mayBeDone(result: Result): boolean {
	const said = wordsOf(result), error = result.details?.error;
	if (connectorCallEnd(result.details) || UNSURE.test(said)) return true;
	// A long result is what the connector gave, and may quote anything.
	if (error === undefined && result.isError !== true) return said.length <= 400 && NOT_KNOWN.test(said);
	if (error === "call_failed") return NOT_KNOWN.test(said) || (BROKE_OFF.test(said) || NO_REAL_ANSWER.test(said) || /fetch failed|network/i.test(said)) && !NEVER_THERE.test(said);
	return error === "tool_error" && (NOT_KNOWN.test(said) || BROKE_OFF.test(said) && !NEVER_THERE.test(said));
}

const WHO = /^(?:to|cc|bcc|recipients?|e-?mails?|address(?:es)?|phone|number|channels?|chats?|users?|guests|attendees|members|assignees?)(?:_?(?:ids?|names?|emails?|address(?:es)?))?$/i;

/** What a call says and whom it is for: every value of three letters or more, and those under a name that says who. */
function saysOf(args: unknown): { who: Set<string>; all: Set<string> } {
	const who = new Set<string>(), all = new Set<string>();
	const read = (value: unknown, forWhom: boolean): void => {
		if (typeof value === "string" || typeof value === "number") {
			const words = String(value).trim().toLowerCase().replace(/\s+/g, " ");
			for (const each of forWhom ? words.split(/[,;]/).map((one) => /<([^<>]+)>/.exec(one)?.[1] ?? one.trim()).filter(Boolean) : []) who.add(each);
			if (words.length >= 3) all.add(words);
		} else if (Array.isArray(value)) for (const each of value) read(each, forWhom);
		else if (value && typeof value === "object") for (const [name, each] of Object.entries(value)) read(each, forWhom || WHO.test(name));
	};
	read(args, false);
	return { who, all };
}

/** Whether these are the same thing once more: to one of the same people, or, where neither names anybody, with something of the same in it. */
export function sameAgain(before: unknown, now: unknown): boolean {
	const [a, b] = [saysOf(before), saysOf(now)];
	if (a.who.size > 0 && b.who.size > 0) return [...b.who].some((each) => a.who.has(each));
	return (a.all.size === 0 && b.all.size === 0) || [...b.all].some((each) => a.all.has(each));
}

/** One session's calls whose end nobody knows. */
export interface OpenConnectorCalls {
	/** The call was handed to its connector. */
	handed(toolCallId: string, call: Call): void;
	/** The call, where it may have been done though its result doesn't say so. */
	ended(toolCallId: string, result: Result | undefined): Call | null;
	/** Whether the same was handed over before and may have been done. `chat`: read once, for what was open when the app was closed or the room put away. */
	mayHaveGone(call: Call, chat?: () => readonly ChatEntry[] | undefined): boolean;
}

/** What the chat keeps with such a result: which tool it was. What it was asked stands in the call. */
export const OPEN_CALL = "openCall";
export interface ChatEntry { type?: string; message?: { role?: string; content?: unknown; toolCallId?: unknown; isError?: boolean; details?: unknown } }

/** A call's own arguments, also where it went through the one tool for all connectors. */
function argsOf(args: unknown): unknown {
	const inner = (args as { args?: unknown } | null | undefined)?.args;
	if (typeof inner !== "string") return inner ?? args;
	try { return JSON.parse(inner); } catch { return inner; }
}

/** What a chat's calls left open, oldest first. */
function openIn(chat: readonly ChatEntry[]): Call[] {
	const calls = new Map<string, { name: string; args: unknown }>();
	let open: Call[] = [];
	for (const { type, message } of chat) {
		if (type !== "message" || !message) continue;
		if (message.role === "assistant" && Array.isArray(message.content)) for (const part of message.content) if (part?.type === "toolCall") calls.set(String(part.id), { name: part.name === "mcp" ? String(part.arguments?.tool ?? "") : String(part.name), args: argsOf(part.arguments) });
		const call = message.role === "toolResult" ? calls.get(String(message.toolCallId)) : undefined;
		if (!call) continue;
		const details = message.details as { error?: unknown; [OPEN_CALL]?: { server?: unknown; toolName?: unknown } } | undefined, left = details?.[OPEN_CALL];
		if (left && typeof left.server === "string" && typeof left.toolName === "string") open.push({ server: left.server, toolName: left.toolName, args: call.args });
		else if (message.isError !== true && details?.error === undefined) open = open.filter((each) => !(call.name.endsWith(each.toolName) && sameAgain(each.args, call.args)));
	}
	return open;
}

/** Said to the room under such a result, which may only say "timed out". */
export const MAY_BE_DONE = "From the app: nobody knows whether this went through. It may be done. Look whether it is if you can, tell the person that it isn't certain, and don't do it again unless they ask.";

/** Further back than any answer goes on with. */
const KEPT = 50;

export function openConnectorCalls(): OpenConnectorCalls {
	const running = new Map<string, Call>();
	const open: Call[] = [];
	let looked = false;
	return {
		handed(toolCallId, { server, toolName, args }) {
			if (!readsByName(toolName)) running.set(toolCallId, { server, toolName, args: structuredClone(args) });
		},
		ended(toolCallId, result) {
			const call = running.get(toolCallId);
			running.delete(toolCallId);
			if (!call) return null;
			// Done since, on the person's yes: nothing of it is open any more.
			if (result && !mayBeDone(result) && result.isError !== true && result.details?.error === undefined) open.splice(0, open.length, ...open.filter((each) => !isAgain(each, call)));
			const may = !result || mayBeDone(result);
			if (may) open.push(call);
			if (open.length > KEPT) open.shift();
			return may ? call : null;
		},
		mayHaveGone(call, chat) {
			if (!looked && chat) {
				looked = true;
				open.unshift(...openIn(chat() ?? []).slice(-KEPT));
			}
			return open.some((each) => isAgain(each, call));
		},
	};
}

const isAgain = (before: Call, now: Call): boolean => before.server === now.server && before.toolName === now.toolName && sameAgain(before.args, now.args);
