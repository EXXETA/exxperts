// A message Claude's safety check declined is left out of what Claude reads
// next: Anthropic keeps declining a conversation that goes on with it. It
// changes only the copy each request is made from, as tool-result-aging does,
// so the session file and the conversation on screen keep the message and its
// steps, and Try again, which asks while that turn is still the last one,
// sends them as they were. Every other provider is sent what it always was.
// Which turns were declined, and which turn is the current one, is read from
// the conversation as saved: Try again and its waits take failed answers out of
// the messages a request is made from, and a shortening can cut a turn in two.
// A new message the session has not saved yet is taken from the request.
// Each message of a declined turn is then known on its own, by when the person
// wrote it and its words, or by its step's call.

import type { ContextEvent, ExtensionAPI, SessionBeforeCompactEvent, SessionEntry } from "@exxeta/exxperts-runtime";
import { defangNoteMarkers, withoutAnswerNote, withoutMemoryChanged, withoutRoomNotes } from "./cut-answer-note.js";
import { changedThingOf, changedThings, withoutEditNote } from "./edit-last-message.js";
import { contentRefused } from "./model-call-causes.js";
import { RESTORED_CONTEXT_CLOSE, RESTORED_CONTEXT_OPEN } from "./persistent-room-resume-context.js";
import { emptyAnswer } from "./usage-log.js";

type Message = ContextEvent["messages"][number];

const CLAUDE_API = "anthropic-messages";
const SPOKEN: ReadonlySet<string> = new Set(["user", "assistant", "toolResult"]);

function isDeclined(message: Message): boolean {
	return message.role === "assistant" && message.stopReason === "error" && message.api === CLAUDE_API && contentRefused(message.errorMessage ?? "");
}

/** Where each turn starts: at a person's message that comes first or after an answer, so a message sent while the answer ran is part of its turn. */
function turnStarts(messages: readonly Message[]): number[] {
	const starts: number[] = [];
	let previous: Message | undefined;
	messages.forEach((message, at) => {
		if (!SPOKEN.has(message.role)) return;
		if (message.role === "user" && (previous === undefined || previous.role === "assistant")) starts.push(at);
		previous = message;
	});
	return starts;
}

/** The turns of a conversation; what comes before the first, after a shortening cut a turn, is in none. */
function turnsOf(messages: readonly Message[]): Message[][] {
	const starts = turnStarts(messages);
	return starts.map((start, at) => messages.slice(start, starts[at + 1]).filter((message) => SPOKEN.has(message.role)));
}

const textOf = (message: Message): string => (message.role !== "user" ? "" : typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
/** A message known apart from the rest, also in a copy: a step and its result by the step's call. */
function keyOf(message: Message): string {
	if (message.role === "toolResult") return `result ${message.toolCallId}`;
	if (message.role === "assistant") return `answer ${message.timestamp} ${message.stopReason} ${message.content.map((part) => (part.type === "toolCall" ? part.id : "")).join(" ")}`;
	return `${message.role} ${message.timestamp}\n${textOf(message)}`;
}

/** An attempt that failed, came back empty, or was stopped before it said or did anything. */
function noAnswer(message: Message | undefined): boolean {
	if (message?.role !== "assistant") return false;
	const saidNothing = !message.content.some((part) => part.type === "toolCall" || (part.type === "text" && part.text.trim() !== ""));
	return message.stopReason === "error" || emptyAnswer(message) || (message.stopReason === "aborted" && saidNothing);
}

/**
 * Each message of the conversation's turns Claude declined and nothing
 * answered since, with its turn. `keepLast`: the last turn is left out of
 * them, since Try again asks it again.
 */
function declinedIn(saved: readonly Message[], keepLast: boolean): Map<string, Message[]> {
	const unanswered = (turn: Message[]) => turn.some(isDeclined) && noAnswer(turn.filter((message) => message.role === "assistant").at(-1));
	const turns = turnsOf(saved);
	return new Map((keepLast ? turns.slice(0, -1) : turns).filter(unanswered).flatMap((turn) => turn.map((message) => [keyOf(message), turn] as const)));
}

/** What the room put in front of a message, about the conversation and not the message: what an older room restored of it, then its notes. */
function notesBefore(message: Message): string {
	let text = textOf(message);
	let restored = "";
	const close = text.startsWith(`${RESTORED_CONTEXT_OPEN}\n`) ? text.lastIndexOf(`\n${RESTORED_CONTEXT_CLOSE}`) : -1;
	if (close >= 0) {
		const after = text.slice(close + RESTORED_CONTEXT_CLOSE.length + 1);
		restored = text.slice(0, text.length - after.trimStart().length);
		text = after.trimStart();
	}
	return restored + text.slice(0, text.length - withoutEditNote(withoutAnswerNote(withoutRoomNotes(withoutMemoryChanged(text)))).length);
}

// A command's own text can be what was declined, so only that it ran is said.
const changedWithoutCommand: typeof changedThingOf = (name, args, end) => changedThingOf(name, name === "bash" || name === "run_outside_box" ? {} : args, end);

/** What the model reads in a declined turn's place: never the message, its answer or a step's result. `withNotes`: where the turn's first message was. */
function inItsPlace(turn: readonly Message[], withNotes: boolean): Message {
	// A forget's notes go unnamed: whether the person's Undo has brought them back is not known here, and the line says what remains.
	const ran = changedThings(turn as Parameters<typeof changedThings>[0], changedWithoutCommand, () => true);
	const left = "The person's message here was left out and needs no answer.";
	const steps = ran.length ? ` These steps had already run and their effects remain: ${defangNoteMarkers(ran.join(", "))}.` : "";
	return { role: "user", content: [{ type: "text", text: `${withNotes ? notesBefore(turn[0]!) : ""}${left}${steps}` }], timestamp: turn[0]!.timestamp };
}

/**
 * The conversation as saved, then what the messages hold after the last one
 * saved: the session saves a message a moment after it joins them, so a new
 * message can be missing from the saved conversation when its request is made.
 */
function conversationOf(saved: readonly SessionEntry[], messages: readonly Message[]): Message[] {
	const kept = saved.flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
	const known = new Set(kept.map(keyOf));
	const spoken = messages.filter((message) => SPOKEN.has(message.role));
	let unsaved = spoken.length;
	while (unsaved > 0 && !known.has(keyOf(spoken[unsaved - 1]!))) unsaved--;
	return unsaved === spoken.length ? kept : [...kept, ...spoken.slice(unsaved)];
}

/** The messages with what they hold of each declined turn in one line's place; the same list when there is none. `keepLast`: as declinedIn. */
function withoutDeclinedTurns(messages: Message[], saved: readonly SessionEntry[], keepLast: boolean): Message[] {
	const declined = declinedIn(conversationOf(saved, messages), keepLast);
	if (declined.size === 0) return messages;
	const placed = new Set<Message[]>();
	const left = messages.flatMap((message) => {
		const turn = SPOKEN.has(message.role) ? declined.get(keyOf(message)) : undefined;
		if (!turn) return [message];
		if (placed.has(turn)) return [];
		placed.add(turn);
		return [inItsPlace(turn, keyOf(message) === keyOf(turn[0]!))];
	});
	return placed.size === 0 ? messages : left;
}

/** The same for what a shortening is about to summarize, in place: whichever part of the room writes the summary first asks for it. */
export function withoutDeclinedTurnsToSummarize(event: Pick<SessionBeforeCompactEvent, "preparation" | "branchEntries">, model: { api?: string } | undefined): void {
	if (model?.api !== CLAUDE_API) return;
	event.preparation.messagesToSummarize = withoutDeclinedTurns(event.preparation.messagesToSummarize, event.branchEntries, false);
	event.preparation.turnPrefixMessages = withoutDeclinedTurns(event.preparation.turnPrefixMessages, event.branchEntries, false);
}

export default function declinedTurnsExt(pi: ExtensionAPI) {
	pi.on("context", (event, ctx) => (ctx.model?.api === CLAUDE_API ? { messages: withoutDeclinedTurns(event.messages, ctx.sessionManager.getBranch(), true) } : undefined));
	// The summary of a shortening is asked of the same model, which would decline it too, also a turn declined just now.
	pi.on("session_before_compact", (event, ctx) => {
		withoutDeclinedTurnsToSummarize(event, ctx.model);
		return undefined;
	});
}
