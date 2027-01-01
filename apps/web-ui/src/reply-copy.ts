import type { ChatItem } from "./types";
import { withoutPlaces } from "../../web-server/src/file-place";
import { isStopLine } from "./turn-failure-line";

/** A settled reply under the id of its last segment: all of its text and its start. */
export interface ReplyCopyTarget {
	text: string;
	/** When the reply began: the earliest `ts` among its assistant segments; absent when none carries one. */
	ts?: number;
}

/**
 * The settled replies: the id of the last segment → the whole reply's text
 * plus the time the reply began. `replyPartTargets` has every segment, each
 * with its own text, for the buttons beside it. Pure over the raw items
 * array, so the transcript can group tool chips however it likes.
 *
 * A reply is the run of items after a user item up to the next user item;
 * items before the first user item (a greeting) form a reply of their own.
 * The transcript keeps one assistant item per text segment, so a reply that
 * calls tools between its paragraphs is several items. The whole reply is
 * every non-empty segment, joined by a blank line. Tool calls, approvals,
 * consult and task items and system lines are not part of the answer and are
 * left out.
 *
 * A reply gets its buttons only once it has settled: no segment still
 * streaming, no tool still running, and — for the last reply — no turn in
 * flight.
 *
 * What a call left stands without the words it was asked with
 * (voice/call-fold.ts): the call's line begins a reply of its own, each
 * question said in it another, and what comes after its last line one more.
 */
// A picture in a reply is written as `![alt](url)` with a link that only
// resolves inside the app, so the copied text leaves pictures out the way it
// leaves tool cards out, and the blank lines the picture stood between
// collapse. Code is copied exactly as shown: fenced blocks and inline code
// spans are left untouched, so a block's deliberate blank lines and an
// example of the image syntax itself survive.
const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const CODE_SEGMENT = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g;
export function copyableReplyText(text: string): string {
	return withoutPlaces(text)
		.split(CODE_SEGMENT)
		.map((segment, index) => (index % 2 === 1 ? segment : segment.replace(MARKDOWN_IMAGE, "").replace(/\n{3,}/g, "\n\n")))
		.join("")
		.trim();
}

/** Each answer's text as it is copied, made once for as long as the chat holds that answer: the chat asks for them all each time it is drawn. */
const madeBefore = new WeakMap<ChatItem, { from: string; text: string }>();
function copyTextOf(item: ChatItem, from: string): string {
	const known = madeBefore.get(item);
	if (known?.from === from) return known.text;
	const text = copyableReplyText(from);
	madeBefore.set(item, { from, text });
	return text;
}

export interface ReplyPartTarget extends ReplyCopyTarget {
	whole?: { readonly id: string; readonly text: string };
}

export function replyCopyTargets(items: ChatItem[], busy = false): Map<string, ReplyCopyTarget> {
	return new Map(settledReplies(items, busy).map(({ parts, ts }) => [parts.at(-1)!.id, { text: textOf(parts), ...ts }]));
}

export function replyPartTargets(items: ChatItem[], busy = false): Map<string, ReplyPartTarget> {
	return new Map(settledReplies(items, busy).flatMap(({ parts, ts }) => {
		const said = parts.filter(({ text }) => !isStopLine(text));
		const whole = said.length > 1 ? { whole: { id: parts.at(-1)!.id, text: textOf(said) } } : {};
		return said.map(({ id, text }): [string, ReplyPartTarget] => [id, { text, ...ts, ...whole }]);
	}));
}

type Part = { readonly id: string; readonly text: string };
const textOf = (parts: readonly Part[]): string => parts.map(({ text }) => text).join("\n\n");

function settledReplies(items: ChatItem[], busy: boolean): { parts: Part[]; ts: { ts?: number } }[] {
	const replies: { parts: Part[]; ts: { ts?: number } }[] = [];
	let parts: Part[] = [];
	let settled = true;
	let startedAt: number | undefined;
	const closeReply = (last: boolean) => {
		if (parts.length > 0 && settled && !(last && busy)) replies.push({ parts, ts: startedAt === undefined ? {} : { ts: startedAt } });
		parts = [];
		settled = true;
		startedAt = undefined;
	};
	const askedInCall = new Map<string, string>();
	let asked: string | undefined, callOver = false;
	for (const item of items) {
		if (item.kind === "user") {
			closeReply(false);
		} else if (item.kind === "system" && item.call?.said) {
			closeReply(false);
			let question = "";
			for (const one of item.call.said) {
				if (one.kind === "user") question = one.id;
				else askedInCall.set(one.id, question);
			}
		} else if (item.kind === "system" && item.call?.words) {
			// The answer over it may still be written.
			callOver = true;
		} else if (item.kind === "assistant") {
			if (callOver || askedInCall.get(item.id) !== asked) closeReply(false);
			callOver = false;
			asked = askedInCall.get(item.id);
			if (item.streaming) settled = false;
			if (typeof item.ts === "number" && (startedAt === undefined || item.ts < startedAt)) startedAt = item.ts;
			const text = copyTextOf(item, String(item.text ?? ""));
			if (text) parts.push({ id: item.id, text });
		} else if (item.kind === "tool" && (item.status === "writing" || item.status === "running")) {
			settled = false;
		}
	}
	closeReply(true);
	return replies;
}
