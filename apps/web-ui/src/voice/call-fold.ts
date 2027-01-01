import { answersWithNothingOpened } from "../nothing-opened";
import { inAskPanel } from "../components/ask-panel";
import { filesNotSaved, filesUnderAnswers } from "../components/made-files";
import { replyCopyTargets } from "../reply-copy";
import type { ChatItem } from "../types";
import { partHeard, partToRead } from "./answer-aloud";
import { callId } from "./call-line";

/**
 * What the chat shows of a call. What is spoken stays out of it: once the call
 * is over, one quiet line under everything that came of it
 * (components/call-entry.tsx) opens to the words, and until then the call's
 * strip does (components/call-words.tsx). What is written to be read stands in
 * the chat as it comes, and stays there: a table, a list or a long text an
 * answer holds, an address it gives, a file it made, what was typed meanwhile,
 * a failure, and a question that waits for the person.
 *
 * Only a way of drawing. The conversation keeps every message where it was, so
 * the room's AI, what it learns, the search and a delete all work as before.
 */

type Line = Extract<ChatItem, { kind: "system" }>;
type Part = { items: ChatItem[] };
/** A call on its way into the chat: where its line stands, and what was said in it. `all`: from before messages said that they were spoken. */
type Call = { from: number; since: number; all: boolean; said: ChatItem[]; end?: Line };

/** An answer this short that was cut off by hanging up is a goodbye. */
const GOODBYE_WORDS = 12;

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;

export type Now = {
	/** When the call that is on began (`call` of its messages), or 0. */
	live?: number;
	/** The room answers now. */
	busy?: boolean;
};

export function foldCalls(items: ChatItem[], { live = 0, busy = false }: Now = {}): ChatItem[] {
	if (!items.some((item) => (item.kind === "user" && item.call) || (item.kind === "system" && item.call && !item.call.said && !item.call.words))) return items;
	const spoken = new Set(items.flatMap((item) => (item.kind === "user" && item.call ? [item.call] : [])));
	// The files under an answer, and the note on one that says more than was done, have to be seen.
	const ends = replyCopyTargets(items, busy), { cards, changes } = filesUnderAnswers(items, ends);
	const marks = [cards, changes, filesNotSaved(items, ends), answersWithNothingOpened(items, ends)], marked = (id: string) => marks.some((under) => under.has(id));
	const out: ChatItem[] = [];
	const at: { call: Call | null; part: Part | null } = { call: null, part: null };

	const closePart = (last: boolean) => {
		const { call, part } = at;
		at.part = null;
		if (!part || !call) return;
		out.push(...stays(part, { unheard: last && ((!live && busy) || !!call.end?.call?.unheard), running: last && busy, on: live === call.since && !call.end, marked }));
	};
	const closeCall = () => {
		// Hung up while the room answered: its line comes with the end of that answer.
		const answering = !!at.part && busy && !live;
		closePart(true);
		const { call } = at;
		at.call = null;
		if (!call) return;
		const { from, since, said, end } = call;
		// While it is on its line draws nothing, and holds the place for what the call set up, such as a reminder to confirm.
		const on = live === since && !end;
		if (said.length === 0) { out.splice(from, 1); return; }
		const began = out[from] as Line, line: Line = { ...began, call: { ...began.call!, ...(end?.call ?? {}), said, on } };
		// What came of it stands between the two: where it began nothing shows, and still all of it is found there (`behind`).
		const under = !on && (!!end || answering) && out.length > from + 1;
		out[from] = under ? { ...line, call: { ...line.call!, on: true } } : line;
		if (under) out.push({ ...line, id: `${line.id}_line`, call: { ...line.call!, said: undefined, words: said } });
	};
	const open = (since: number, id: string, room: string, all: boolean) => {
		closeCall();
		at.call = { from: out.length, since, all, said: [] };
		out.push({ kind: "system", id, text: "Call", level: "info", ts: since, call: { room } }); // not shown
	};
	/** It stands in the chat as it is. */
	const pass = (item: ChatItem) => {
		closePart(false);
		out.push(item);
	};

	for (const item of items) {
		if (item.kind === "system" && item.call) {
			const since = item.ts ?? 0;
			if (item.call.seconds === undefined) open(since, item.id, item.call.room, !spoken.has(since));
			else if (at.call) { at.call.end = item; closeCall(); }
		} else if (item.kind === "user") {
			if (!item.call && !at.call?.all) { pass(item); continue; }
			if (item.call && at.call?.since !== item.call) open(item.call, callId(item.call), "", false);
			else closePart(false);
			at.call!.said.push(item);
			at.part = { items: [] };
		} else if (at.call && at.part && isSaid(item)) {
			at.call.said.push(item);
			at.part.items.push(item);
		} else pass(item);
	}
	closeCall();
	return out;
}

/** Part of what was said and done in answer to it; a failure, a note or another room's answer stands in the chat as ever. */
const isSaid = (item: ChatItem): boolean => item.kind === "assistant" || item.kind === "tool" || item.kind === "thinking" || item.kind === "approval";

/** What of an answer in a call stands in the chat. `unheard`: they hung up while it was written. */
function stays({ items }: Part, { unheard, running, on, marked }: { unheard: boolean; running: boolean; on: boolean; marked(id: string): boolean }): ChatItem[] {
	const out: ChatItem[] = [];
	const opened = new Set(items.flatMap((item) => (item.kind === "tool" && item.name === "browser" ? addressesIn(`${item.args?.url ?? ""} ${item.details?.url ?? ""}`) : [])));
	for (const item of items) {
		if (item.kind !== "assistant") continue;
		if (marked(item.id) || (unheard && wordsIn(item.text) > GOODBYE_WORDS)) { out.push(item); continue; }
		const text = partToRead(item.text);
		if (text) out.push({ ...item, text });
		// The voice leaves addresses out. The page that is open in the browser needs none, and where something was read is no answer.
		else if (!item.streaming && addressesIn(item.text.replace(SOURCES, "")).some((address) => !opened.has(address))) out.push(item);
	}
	const answered = items.map((item) => item.kind === "assistant" && item.text.trim() !== "").lastIndexOf(true);
	// While the call is on, its strip says what the room is at, so only what waits for the person comes here. A question that
	// stands over the message box draws nothing in the chat, and is handed on for the keys that answer it.
	const now = items.slice(answered + 1).filter((item, _, all) => !on || waits(item) || (item.kind === "tool" && item.status === "running" && all.some((one) => one.kind === "approval" && waits(one) && !inAskPanel(one))));
	if (running && now.some((item) => item.kind === "tool" || item.kind === "approval")) out.push(...now);
	return out;
}

/** Links in brackets behind a sentence: where the room has it from. */
const SOURCES = /\((?:[^()\[\]]*\[[^\]]*\]\([^()\s]*\))+[^()]*\)/g;

/** A question without its answer, or a page the room gave the person to go on with. */
const waits = (item: ChatItem): boolean => (item.kind === "approval" ? !item.done && !item.unanswered && !item.stopped : item.kind === "tool" && item.status === "running" && (item.args?.action === "hand_over" || (!!item.yours?.length && item.yours.at(-1)!.to === undefined)));

const addressesIn = (text: string): string[] => (text.match(/https?:\/\/[^\s<>()[\]"'`]+/g) ?? []).map((address) => address.replace(/[.,;:!?*_]+$/, "").replace(/\/$/, ""));

/** What an item of the drawn chat stands for: a call's line for everything said and done in the call. */
export const behind = (item: ChatItem): readonly ChatItem[] => (item.kind === "system" && item.call?.said) || [item];

/** The drawn chat with everything its calls hold, each message once. */
export function unfolded(items: ChatItem[]): ChatItem[] {
	const said = new Set(items.flatMap((item) => (item.kind === "system" ? item.call?.said ?? [] : [])).map((item) => item.id));
	return said.size === 0 ? items : items.flatMap((item) => ((item.kind === "system" && item.call?.words) || (behind(item).length === 1 && said.has(item.id)) ? [] : [...behind(item)]));
}

/** What was said in the call that is on, for whoever reads along. */
export function saidInCall(items: readonly ChatItem[], since: number): ChatItem[] {
	const from = items.findIndex((item) => item.kind === "user" && item.call === since);
	return from < 0 ? [] : items.slice(from).filter((item) => item.kind === "user" || item.kind === "assistant");
}

/** What was spoken: each answer without the part that stands in the chat. */
export const spoken = (said: readonly ChatItem[]): ChatItem[] => said.flatMap((item): ChatItem[] => {
	if (item.kind !== "assistant") return [item];
	const heard = partHeard(item.text);
	return heard === item.text ? [item] : heard ? [{ ...item, text: heard }] : [];
});

/** What the line says the call was about, until a better title is there: the first thing that was more than a greeting. */
export function calledAbout(said: readonly ChatItem[]): string {
	const words = said.flatMap((item) => (item.kind === "user" && item.text.trim() ? [item.text.trim()] : []));
	return (words.find((text) => wordsIn(text) >= 4) ?? words[0] ?? "").replace(/[.…]+$/, "");
}
