import { MAX_LINE_ENTRIES_EACH, MAX_QUEUED_MESSAGE_CHARS } from "../../web-server/src/held-message-limits";
import { bubbleIdOf } from "../../web-server/src/steer-route";
import { type MessageSender, readMessageSender, readShownPrompt } from "../../web-server/src/thread-items-by-id";
import type { BoxAnswer } from "./job-answer-box";
import type { ReplyQuote } from "./reply-quote";
import type { ChatItem } from "./types";
import { ANOTHER_ROOM, startsWithPick, type MentionPick } from "./mention-popover";

/**
 * Messages the person sent while the room answers, until the room has them.
 * Enter queues: the page sends the message as a steer and the server decides
 * where it goes (steer-route.ts), in after the running step or after the
 * answer it thinks or writes. Cmd/Ctrl+Enter or Send now stops the answer at
 * the words on screen and that message goes as the next one, alone; the
 * others queued with it wait for the new answer as queued messages do. A
 * question to the room on the box's label, sent while the room answers, waits
 * here, and goes to that room as a consult once the answer ends.
 *
 * On a shared server a message sent while the room answers someone else, or
 * while others wait, goes to the room's waiting line instead (`line`): the
 * server keeps it there, every page shows it, and it gets its own answer at
 * its turn. Until the server says it holds it, it stays here.
 *
 * A message no answer will take stays as a held message (the server keeps it
 * on disk, held-messages-store.ts): nothing sends it by itself; the person
 * sends, edits or removes it. The server keeps the ones only the page has
 * too (`keptChanges`), so a reload or a closed window loses none. A message
 * that failed or that the room refused is one too, marked not sent
 * (`notSent`), with Try again. Words that left the box never go back into it
 * by themselves: the person's own Edit puts them there, or their Stop of the
 * answer they waited for, when the box is empty.
 *
 * Each message shows as its own "Queued" bubble under the answer until the
 * room takes it; the bubble is drawn from this list and never saved. A
 * message the room took becomes the conversation's own bubble, `bubbleIdOf`
 * its id, where the room took it.
 */

export type OutgoingState =
	/** Sent to the server, which has not said yet where it goes. */
	| "routing"
	/** Sent to the room's waiting line (a shared server), which has not said yet that it holds it. */
	| "line"
	/** The running answer holds it for its next step or its end. */
	| "waiting"
	/** A question to another room: the page holds it until the answer ends, then asks that room. */
	| "consult"
	/** The answer stopped for it, or no answer ran to take it: it goes as the next message once the turn has ended. */
	| "next"
	/** Queued when the answer stopped for another message, or while the room takes none: it waits for the new answer, as a queued message, or for the room. */
	| "later"
	/** No answer will take it: it waits for the person, on disk. */
	| "held";

/** A question to another room, which it goes to by its id. */
export interface Consult {
	roomId: string;
	question: string;
}

export interface OutgoingMessage {
	id: string;
	/** What the server keeps; a consult's is `consultText`. */
	text: string;
	state: OutgoingState;
	/** A "consult" message's room and question; null for one the page sent to this room; absent for one the server listed. */
	consult?: Consult | null;
	/** A consult Send now chose: it goes before the messages left waiting behind it. */
	first?: true;
	/** Held by this page itself, no server held list naming it yet (the room could not keep it, or has not said so): no held list removes it until one names it. */
	unlisted?: true;
	/** Its answer failed or the room refused it: shown not sent, with Try again. */
	notSent?: true;
	/** The message whose words it holds, as the server listed it: the line of that message's failure names it so. */
	from?: string;
	/** The files it named, by their names in the room's Attachments. */
	files?: readonly string[];
	/**
	 * The page showed Memory off as it was sent: it says so when it leaves the queue. The room keeps the mark with its
	 * held copy, so it outlives a reload; sent on, it goes with Memory off whatever the switch shows then.
	 */
	memoryOff: boolean;
}

/** A message as a server frame lists it. */
export interface ListedMessage {
	id: string;
	text: string;
	notSent?: true;
	/** The message whose words it holds: only the server says it, so a page never sends it back. */
	from?: string;
	files?: readonly string[];
	memoryOff: boolean;
}

/** A message by its id, with whether a copy of it was sent with Memory off. */
export interface MemoryMark {
	id: string;
	memoryOff: boolean;
}

/**
 * Copies of one message meet (the page's and the room's listing, a returned one and the queued one, a join): sent with
 * Memory off in any of them, it stays off. Only the person's own new send decides afresh, with the switch as it shows.
 */
export const offWins = (...copies: ReadonlyArray<{ memoryOff: boolean } | undefined>): boolean => copies.some((copy) => copy?.memoryOff === true);

export type OutgoingAction =
	/** `replaces`: the held message an Edit put in the box, which leaves the list as this one joins it. */
	| { type: "add"; id: string; text: string; state: "routing" | "line" | "next" | "later" | "consult"; consult?: Consult; memoryOff: boolean; replaces?: string }
	/** The server's steer_waiting. */
	| { type: "waiting"; id: string }
	/** The answer stops for them, or no answer ran to take them: they go next, each with its Memory off as the copy that moved it says too. */
	| { type: "next"; messages: readonly MemoryMark[] }
	/**
	 * The answer stops for this one: it goes next, alone (a consult, first),
	 * and the others queued for the answer wait for the new one, also those the
	 * server handed back for the cut before it said so.
	 */
	| { type: "now"; id: string }
	/** The new answer runs: these go to it as queued messages. */
	| { type: "steer"; ids: readonly string[] }
	/** No new answer ran: these go as the next message. */
	| { type: "promote"; ids: readonly string[] }
	/** The room took them in, they went as the next message, the box took them back, or the person removed them. */
	| { type: "gone"; ids: readonly string[] }
	/** These are held now; one not in the list yet joins it held. `unlisted`: held by this page, the room not saying it keeps them. */
	| { type: "held"; messages: readonly ListedMessage[]; unlisted?: true }
	/** The room's held messages are these (another page held, sent, edited or dropped one): a held one not listed is gone. */
	| { type: "heldAre"; messages: readonly ListedMessage[] }
	/**
	 * A new connection, once its ready said what the server has: the running
	 * answer's waiting messages, the conversation's held ones, and the ones the
	 * last turn took. What only this page had (sent but never answered, going
	 * next, or a consult) is held from here; `heldFromPage` names those, for
	 * the server to keep.
	 */
	| { type: "reconcile"; waiting: readonly ListedMessage[]; held: readonly ListedMessage[]; taken: readonly string[] }
	/** Another conversation opened. */
	| { type: "clear" };

export function reduceOutgoing(list: readonly OutgoingMessage[], action: OutgoingAction): OutgoingMessage[] {
	// A message only moves forward: once the answer stops for it, it never waits again.
	const move = (ids: readonly string[], to: OutgoingState, from: readonly OutgoingState[], base = list) => base.map((message) => (ids.includes(message.id) && from.includes(message.state) ? { ...message, state: to } : message));
	// The page's copy of each message a listing names: Memory off from either stays off.
	const marked = (listed: readonly MemoryMark[]) => {
		const byId = new Map(listed.map((message) => [message.id, message]));
		return list.map((message) => (byId.has(message.id) ? { ...message, memoryOff: offWins(message, byId.get(message.id)) } : message));
	};
	switch (action.type) {
		case "add":
			if (!action.text.trim() || list.some((message) => message.id === action.id)) return [...list];
			return [...list.filter((message) => message.id !== action.replaces), { id: action.id, text: action.text.trim(), state: action.state, consult: action.consult ?? null, memoryOff: action.memoryOff }];
		case "waiting":
			return move([action.id], "waiting", ["routing"]);
		case "next":
			return move(action.messages.map((message) => message.id), "next", ["routing", "waiting", "next"], marked(action.messages));
		case "now":
			return list.map((message): OutgoingMessage => {
				if (message.id === action.id) return message.state === "consult" ? { ...message, first: true } : message.state === "held" ? message : { ...message, state: "next" };
				return message.state === "routing" || message.state === "waiting" || message.state === "next" ? { ...message, state: "later" } : message;
			});
		case "steer":
			return move(action.ids, "routing", ["later"]);
		case "promote":
			return move(action.ids, "next", ["later"]);
		case "gone":
			return list.filter((message) => !action.ids.includes(message.id));
		case "held": {
			const byId = new Map(action.messages.map((message) => [message.id, message]));
			const known = new Set(list.map((message) => message.id));
			const mark = action.unlisted ? { unlisted: true as const } : {};
			const kept = list.map((message) => {
				const now = byId.get(message.id);
				return now ? { ...message, state: "held" as const, ...listedMarks(now), memoryOff: offWins(message, now), ...mark } : message;
			});
			return [...kept, ...action.messages.filter((message) => !known.has(message.id) && hasContent(message)).map((message) => ({ id: message.id, text: message.text.trim(), state: "held" as const, ...listedMarks(message), ...mark }))];
		}
		case "heldAre": {
			const listed = new Map(action.messages.map((message) => [message.id, message]));
			const known = new Set(list.map((message) => message.id));
			const kept = list.filter((message) => message.state !== "held" || listed.has(message.id) || message.unlisted).map((message) => {
				const there = message.state === "held" ? listed.get(message.id) : undefined;
				return there ? listedNow({ ...message, text: there.text.trim() || message.text, ...listedMarks(there), memoryOff: offWins(message, there) }) : message;
			});
			return heldInListedOrder([...kept, ...action.messages.filter((message) => !known.has(message.id) && hasContent(message)).map((message) => ({ id: message.id, text: message.text.trim(), state: "held" as const, ...listedMarks(message) }))], action.messages);
		}
		case "reconcile": {
			const waiting = new Set(action.waiting.map((message) => message.id));
			const held = new Set(action.held.map((message) => message.id));
			const kept = marked([...action.waiting, ...action.held])
				// A held message the server no longer has was sent or removed in another window.
				.filter((message) => !action.taken.includes(message.id) && (message.state !== "held" || held.has(message.id) || waiting.has(message.id) || message.unlisted))
				.map((message): OutgoingMessage => (held.has(message.id) || waiting.has(message.id) ? listedNow({ ...message, state: waiting.has(message.id) ? "waiting" : "held" }) : { ...message, state: waiting.has(message.id) ? "waiting" : "held" }));
			const known = new Set(kept.map((message) => message.id));
			const added = [...action.waiting.map((message) => ({ ...message, state: "waiting" as const })), ...action.held.map((message) => ({ ...message, state: "held" as const }))]
				.filter((message) => !known.has(message.id) && !action.taken.includes(message.id) && hasContent(message) && known.add(message.id))
				.map((message) => ({ ...message, text: message.text.trim() }));
			return heldInListedOrder([...kept, ...added], action.held);
		}
		case "clear":
			return [];
	}
}

/**
 * The held messages the server listed, in the server's order (the order they were sent), each in a place one of them
 * held: a message the page alone keeps stays where it is, and none is added or dropped.
 */
function heldInListedOrder(list: OutgoingMessage[], listed: readonly ListedMessage[]): OutgoingMessage[] {
	const rank = new Map(listed.map((message, index) => [message.id, index]));
	const isListed = (message: OutgoingMessage) => message.state === "held" && rank.has(message.id);
	const inOrder = list.filter(isListed).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
	let next = 0;
	return list.map((message) => (isListed(message) ? inOrder[next++]! : message));
}

/** Words or files: a message of files alone has no words. */
const hasContent = (message: ListedMessage): boolean => !!message.text.trim() || !!message.files?.length;

/** What a list says of a held message besides its words. */
const listedMarks = (message: ListedMessage): { notSent?: true; from?: string; files?: readonly string[]; memoryOff: boolean } => ({ ...(message.notSent ? { notSent: true as const } : {}), ...(message.from ? { from: message.from } : {}), ...(message.files?.length ? { files: message.files } : {}), memoryOff: message.memoryOff });

/** A held message a server list named: its later lists say whether it stays. */
function listedNow(message: OutgoingMessage): OutgoingMessage {
	const { unlisted: _unlisted, ...listed } = message;
	return listed;
}

/** States the server keeps on disk for the conversation: the ones only this page has, and the held ones. */
const KEPT_STATES: readonly OutgoingState[] = ["consult", "next", "later", "held"];

/**
 * What the server must keep or let go after a change: a message entering a
 * kept state goes to it (`hold`), one leaving them (taken in, sent, edited,
 * removed, or steered to the answer, which holds it itself) comes off (`drop`).
 */
export function keptChanges(before: readonly OutgoingMessage[], after: readonly OutgoingMessage[]): { hold: ListedMessage[]; drop: string[] } {
	const kept = (list: readonly OutgoingMessage[]) => new Map(list.filter((message) => KEPT_STATES.includes(message.state)).map((message) => [message.id, message]));
	const was = kept(before);
	const now = kept(after);
	return {
		hold: [...now.values()].filter((message) => !was.has(message.id)).map(asListed),
		drop: [...was.keys()].filter((id) => !now.has(id)),
	};
}

/** Of these messages, the ones the server keeps on disk: a message sent in their place names them, and they go as the room takes it. */
export function keptIds(list: readonly OutgoingMessage[], ids: readonly string[]): string[] {
	return list.filter((message) => ids.includes(message.id) && KEPT_STATES.includes(message.state)).map((message) => message.id);
}

/** A message as the page lists it to the server (`hold`). */
export const asListed = (message: ListedMessage): ListedMessage => {
	const { from: _from, ...marks } = listedMarks(message);
	return { id: message.id, text: message.text, ...marks };
};

/**
 * What a reconcile turns into held messages that only this page had, and the held ones no server list named yet
 * (`unlisted`): the page asks the server to keep them, each under its own id, so asking again holds it once.
 */
export function heldFromPage(list: readonly OutgoingMessage[], ready: { waiting: readonly ListedMessage[]; held: readonly ListedMessage[]; taken: readonly string[] }): ListedMessage[] {
	const known = new Set([...ready.waiting, ...ready.held].map((message) => message.id));
	return list.filter((message) => (message.state !== "held" || message.unlisted) && !known.has(message.id) && !ready.taken.includes(message.id)).map(asListed);
}

export { bubbleIdOf };

/**
 * A consult's text as the server keeps it, which holds only words: the room's
 * id, then the question. The page reads it back with `consultOf`, only for a
 * held message the server lists after a reload.
 */
export function consultText(consult: Consult): string {
	return `@${consult.roomId} ${consult.question}`;
}

/** A message's consult: what the page sent it as, or for one the server listed, read from its text when that names one of the person's other `rooms`. */
export function consultOf(message: { text: string; consult?: Consult | null }, rooms: { has(roomId: string): boolean }): Consult | null {
	if (message.consult !== undefined) return message.consult;
	const stored = /^@(\S+)\s+(\S[\s\S]*)$/.exec(message.text);
	return stored && rooms.has(stored[1]) ? { roomId: stored[1], question: stored[2].trim() } : null;
}

/** What the message box holds: its text, and the room on its label by id, or null for this room; in a shared room, the people picked in it. */
export interface BoxDraft {
	text: string;
	asking: string | null;
	note?: BoxNote;
	/** The long job's question the text answers (job-answer-box.ts); none for the room. */
	answers?: BoxAnswer | null;
	/** When the text was begun: brought back later, it still goes where it was meant to go (question-keys.ts). */
	begun?: number;
	/** What the message replies to (reply-box.ts). */
	quotes?: readonly ReplyQuote[];
}

/**
 * A shared room's box for notes: the people picked in it, and the key of the last note sent, kept while the words and
 * picks it sent stay. The box writes a note while it starts with a pick (boxIsNote).
 */
export interface BoxNote {
	picks: readonly MentionPick[];
	tried: { key: string; sent: string } | null;
}

export const NO_NOTE: BoxNote = Object.freeze({ picks: Object.freeze([]), tried: null });

/** Whether the box writes a note to the people in the room: no room on its label, and its words start with a pick. */
export function boxIsNote(box: BoxDraft): boolean {
	return !!box.note && box.asking === null && startsWithPick(box.text, box.note.picks);
}

/** Whether the box holds an answer to a long job's question. */
const boxIsAnswer = (box: BoxDraft): boolean => !!box.answers && !!box.text.trim();

/** Whether a box holds words and nothing they would lose if they went without it. What a later version adds to a box counts as such by itself. */
export function boxIsWordsAlone({ text: _words, begun: _when, note, quotes, ...more }: BoxDraft): boolean {
	return !note?.picks.length && !quotes?.length && Object.values(more).every((each) => each === null || each === undefined);
}

export const EMPTY_BOX: BoxDraft = { text: "", asking: null };

/** A bubble under the answer: its words and what the person can do with it. */
export interface QueuedBubble {
	id: string;
	/** The words; a consult's question alone. */
	text: string;
	/** A consult's room, by its name. */
	asking?: string;
	held: boolean;
	/** It can go back into the box or be removed: nothing is sending it right now. */
	takeBack: boolean;
	/** Cmd/Ctrl+Enter in an empty box sends this one now: the first queued for the answer. */
	chord: boolean;
	/** Send now can send it now: no answer runs, or the person may stop the one that does. Else it waits for the answer's end. */
	sendsNow: boolean;
	/** The quiet words under it (waitingCaption, HELD_CAPTION, NOT_SENT_CAPTION, BEING_EDITED_CAPTION). */
	caption: string;
	/** Its answer failed or the room refused it. */
	notSent: boolean;
	/** Why it wasn't sent, drawn under it with the ways on: the newest failure's line alone. */
	failed?: Extract<ChatItem, { kind: "system" }>;
	/** The words of its send button. */
	sendWords: string;
	/** The files it names, by their names in the room's Attachments. */
	files: readonly string[];
}

/**
 * Taken back on the page alone (held, a consult, one waiting for the new
 * answer), or by the server out of the running answer's queue (waiting).
 * One on its way to the server or going next is already being sent.
 */
const TAKE_BACK_STATES: readonly OutgoingState[] = ["held", "waiting", "later", "consult"];

/**
 * The bubbles under the answer: every message the room has not taken, oldest first. `sendsNow`: the person may cut the
 * running answer, if any. `lineTakes`: a message sent now waits in the room's line, so a held one's Send goes there.
 * `answerOf`: the name of the person whose answer runs, when it is someone else's. `editing`: the held message the box
 * holds the words of (the person's Edit), which the box's Send replaces: it is not sent on its own meanwhile.
 */
export function queuedBubbles(list: readonly OutgoingMessage[], rooms: ReadonlyMap<string, string>, sendsNow = true, lineTakes = false, answerOf: string | null = null, editing: string | null = null): QueuedBubble[] {
	const first = queuedForAnswer(list)[0]?.id;
	return list.map((message) => {
		const consult = consultOf(message, rooms);
		const held = message.state === "held";
		const toLine = lineTakes && held && !consult;
		const notSent = held && message.notSent === true;
		const edited = held && message.id === editing;
		const caption = edited ? BEING_EDITED_CAPTION : notSent ? NOT_SENT_CAPTION : held ? HELD_CAPTION : waitingCaption(answerOf);
		// A held message goes when its writer sends it on, not after the answer.
		return { id: message.id, text: consult ? consult.question : message.text, ...(consult ? { asking: rooms.get(consult.roomId) ?? ANOTHER_ROOM } : {}), held, takeBack: TAKE_BACK_STATES.includes(message.state), chord: sendsNow && !toLine && message.id === first, sendsNow: !edited && (toLine || (sendsNow && message.state !== "line")), caption, notSent, sendWords: notSent ? TRY_AGAIN_WORDS : toLine ? "Send" : "Send now", files: message.files ?? [] };
	});
}

/** Waiting for a new answer, oldest first. */
export function laterIds(list: readonly OutgoingMessage[]): string[] {
	return list.filter((message) => message.state === "later").map((message) => message.id);
}

/** What goes as the next message, in the order it was sent; one message, joined by blank lines. One longer than a queued message may be goes in parts: the rest follows its answer. `alone`: a message that replies to another goes on its own, as nothing in joined words says which of them does. */
export function nextBatch(list: readonly OutgoingMessage[], alone: (id: string) => boolean = () => false): { ids: string[]; text: string; memoryOff: boolean } | null {
	const batch: { ids: string[]; text: string; memoryOff: boolean } = { ids: [], text: "", memoryOff: false };
	for (const message of list) {
		if (message.state !== "next") continue;
		const text = batch.ids.length ? `${batch.text}\n\n${message.text}` : message.text;
		if (batch.ids.length && (text.length > MAX_QUEUED_MESSAGE_CHARS || alone(message.id) || alone(batch.ids[0]!))) break;
		batch.ids.push(message.id);
		batch.text = text;
		batch.memoryOff = offWins(batch, message);
	}
	return batch.ids.length ? batch : null;
}

/** The first consult waiting for the answer's end. */
export function nextConsult(list: readonly OutgoingMessage[]): OutgoingMessage | null {
	return list.find((message) => message.state === "consult") ?? null;
}

/** A consult Send now chose: it goes before anything else queued. */
export function firstConsult(list: readonly OutgoingMessage[]): OutgoingMessage | null {
	return list.find((message) => message.state === "consult" && message.first) ?? null;
}

/** A cut is settling: a message typed now waits for the new answer instead of going to the server. */
export function cutSettling(list: readonly OutgoingMessage[]): boolean {
	return list.some((message) => message.state === "next");
}

/** A message is on its way to being answered: from one answer to the next the room is at work all the while. */
export function answerFollows(list: readonly OutgoingMessage[]): boolean {
	return list.some((message) => message.state === "routing" || message.state === "waiting" || message.state === "next");
}

/** Queued for the running answer (Send now and Cmd/Ctrl+Enter send them now); held messages and the line's are not. */
export function queuedForAnswer(list: readonly OutgoingMessage[]): OutgoingMessage[] {
	return list.filter((message) => message.state !== "held" && message.state !== "line");
}

/**
 * Messages going back into the box, oldest first, above what is typed there,
 * joined by blank lines; the cursor goes at the end. One goes in only where
 * the box's message goes: an ordinary one into a box with no room on its
 * label, a consult into a box asking its room, and either into an empty box,
 * which then goes where the first one went. The others (`held`) stay out, so
 * no message goes to another room than the one it was sent to.
 */
export function boxWithHandBack(handed: ReadonlyArray<{ id: string; text: string; consult: Consult | null }>, box: BoxDraft): { box: BoxDraft; taken: string[]; held: string[] } {
	// A note goes to the people in the room and an answer to a job, never as a message: one handed back stays out of its words.
	if (boxIsNote(box) || boxIsAnswer(box)) return { box, taken: [], held: handed.map((message) => message.id) };
	let goes = boxGoes(box);
	const taken: string[] = [];
	const held: string[] = [];
	const texts: string[] = [];
	for (const message of handed) {
		const to = message.consult?.roomId ?? null;
		if (goes === undefined) goes = to;
		if (to !== goes) {
			held.push(message.id);
			continue;
		}
		taken.push(message.id);
		texts.push((message.consult?.question ?? message.text).trim());
	}
	return { box: { text: [...texts, box.text.trim()].filter(Boolean).join("\n\n"), asking: goes ?? null }, taken, held };
}

/** Where the box's message goes: the room on its label, null for this room, or undefined for an empty box, which goes where what comes into it goes. */
function boxGoes(box: BoxDraft): string | null | undefined {
	return box.text.trim() || box.asking ? box.asking : undefined;
}

/** Whether Edit can put the message in the box, as `boxWithHandBack` would: an empty box, or one whose message goes where it goes. */
export function boxTakes(message: { consult: Consult | null }, box: BoxDraft): boolean {
	if (boxIsNote(box) || boxIsAnswer(box)) return false;
	const goes = boxGoes(box);
	return goes === undefined || (message.consult?.roomId ?? null) === goes;
}

/** The line above the box when Edit finds it holding a message that goes elsewhere. */
export const EDIT_NEEDS_BOX = "To edit it, send or clear what's in the box first.";

/** Under each bubble the room has not taken. */
export const WAITING_CAPTION = "Queued";
/** Under a held message: Stop or a lost connection took it out of the queue, and it goes only when the person sends it, so it must not read as one that will go. */
export const HELD_CAPTION = "Not sent yet";
/** Under a message whose answer failed or that the room refused: it waits for the person's Try again, Edit or Remove. */
export const NOT_SENT_CAPTION = "Not sent";
/** Under a held message whose words the person took into the box to edit. */
export const BEING_EDITED_CAPTION = "Being edited";
/** A not-sent message's send button. */
export const TRY_AGAIN_WORDS = "Try again";
/** The caption under a bubble the room has not taken: with whose answer it waits for, when that is another person's and they have a name. */
/** A message written on a phone without a connection. */
export const WAITS_FOR_CONNECTION_CAPTION = "Waits for the connection";
export const waitingCaption = (answerOf: string | null): string => (answerOf ? `${WAITING_CAPTION}, goes after ${answerOf}'s answer` : WAITING_CAPTION);
/** Send's hover while the room answers and files are staged: a queued message carries words only. */
export const QUEUE_REFUSED_FILES = "Send files once the answer ends";
/** The same while the chat is being shortened and no answer runs. */
export const SHORTENING_REFUSED_FILES = "Send files once the chat is shortened";
/** Send's hover while the room answers and the message is past the held limits. */
export const QUEUE_REFUSED_TOO_LONG = "Too long to queue";

/** The messages a server frame lists, read leniently: an id, and words or files. */
export function readMessageList(raw: unknown): ListedMessage[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((entry: any) => {
		if (typeof entry?.id !== "string" || !entry.id || typeof entry?.text !== "string") return [];
		const files: string[] = Array.isArray(entry.files) ? entry.files.filter((name: unknown): name is string => typeof name === "string" && name.length > 0) : [];
		const message: ListedMessage = { id: entry.id, text: entry.text, ...(entry.notSent === true ? { notSent: true as const } : {}), ...(typeof entry.from === "string" && entry.from ? { from: entry.from } : {}), ...(files.length ? { files } : {}), memoryOff: entry.memoryOff === true };
		return hasContent(message) ? [message] : [];
	});
}

/**
 * A message waiting in the room's line on a shared server, as the server shows
 * it to this page: anyone's, with its words and file chips, who sent it in this
 * reader's words, and whether its answer has begun. Only its sender changes it.
 */
export interface LineMessage {
	id: string;
	text: string;
	files: ReadonlyArray<{ name: string; bytes: number; extension: string }>;
	sender: MessageSender;
	started: boolean;
}

/** The line a server frame lists, oldest first, read leniently: an entry with no id or sender is dropped alone. */
export function readLineMessages(raw: unknown): LineMessage[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((entry: any) => {
		const sender = readMessageSender(entry?.sender);
		const shown = readShownPrompt({ text: entry?.text, files: entry?.files });
		return typeof entry?.id === "string" && entry.id && sender && shown ? [{ id: entry.id, text: shown.text, files: shown.files, sender, started: entry.started === true }] : [];
	});
}

/**
 * Whether a message sent now goes to the room's waiting line, on a shared server: while the room answers someone else (a
 * colleague, or a schedule's run), or with no answer running while messages wait already (first come, first served).
 * One's own running answer comes first, whatever waits, as the server decides it too (room-socket.ts, meetsLine).
 */
export function goesToLine(answering: boolean, answeringOther: boolean, waiting: number): boolean {
	return answering ? answeringOther : waiting > 0;
}

/** Under each message waiting in the room's line. */
export const LINE_CAPTION = "Waiting";

/** The jump button's words: a question that waits for a press, else a reminder that is due, else other people's new messages when any came, else new text of the answer, else the latest. */
export function jumpWords(newMessages: number, answering: boolean, asks: boolean, reminder?: string): string {
	if (asks) return "Show the question";
	if (reminder !== undefined) return reminder;
	if (newMessages > 0) return `${newMessages} new message${newMessages === 1 ? "" : "s"}`;
	return answering ? "New text" : "Latest";
}

/** Why the room's line did not take a message or a change, in the sender's words. */
export function lineRefusalWords(reason: unknown): string {
	switch (reason) {
		case "full": return "Too many messages are waiting in this room. Send yours once one has had its answer.";
		case "yours-full": return `You have ${MAX_LINE_ENTRIES_EACH} messages waiting. Send more once one has had its answer.`;
		case "started": return "Its answer has started, so it can't be changed now.";
		case "too-long": return "That message is too long to wait in this room.";
		default: return "That message is no longer waiting.";
	}
}

/** Message ids a server frame lists, read leniently. */
export function readMessageIds(raw: unknown): string[] {
	return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
}
