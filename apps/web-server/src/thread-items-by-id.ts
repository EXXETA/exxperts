/**
 * The rules for conversation items the page and the server name alike.
 *
 * A turn the page sends with an id (its question's id, or a Try again's) is a
 * keyed turn. The server names every item that turn makes from that key:
 * `<key>-a<n>` for a stretch of answer text, `<key>-t<n>` for a step,
 * `<key>-p<n>` for a provider's own search, and `<key>-partial`,
 * `<key>-failure`, `<key>-declined-<n>` for its own lines. Both sides then
 * hold one item under one id, so a late save is merged by id, never by its
 * words. An item the server wrote or confirmed carries `landed: true`; a
 * stopped answer part carries `stoppedAt`, the count of characters kept, and
 * whatever follows them in its text is the Stop note.
 *
 * A turn without a key, and every item without a shared id, keep the old
 * rules (room-thread-routes.ts, persistent-agent-threads.ts); the limits here
 * keep those rules off the shared items.
 *
 * Pure: no file and no clock is read here.
 */
import { normaliseAssistantText } from "../../web-ui/src/assistant-stream.js";
import { LEARNED_NOTHING_LINE, upgradeLineWords } from "../../web-ui/src/memory-surface-copy.js";
import type { ChatItem } from "../../web-ui/src/types.js";
import { type NotesMark, readNotesMark } from "./call-notes/shapes.js";
import { MEMORY_NOTE_MAX_CHARS } from "./memory-typed-text.js";
import { CONNECTOR_CHOICE_WORDS, PERSISTENT_ROOM_COMMAND_APPROVAL_TITLE, connectorApprovalSubject, handOffApprovalSubject } from "./room-approval-titles.js";
import { QUESTION_LEFT_NOTE, STOP_CUT_ANSWER_FIRST, STOP_CUT_ANSWER_SENTENCE } from "./turn-ended-by.js";

export type ThreadItem = Record<string, unknown>;

/** A key has no hyphen, so the server's `<key>-<kind>` form has one reading; the page's own ids fit (room-thread-items.ts nid()). */
const TURN_KEY = /^[A-Za-z0-9_]{1,80}$/;
const SERVER_NAMED = /^([A-Za-z0-9_]{1,80})-(a\d+|t\d+|p\d+|partial|failure|declined-\d+)$/;
const ANSWER_PART = /^[A-Za-z0-9_]{1,80}-a\d+$/;
const CONNECTOR_LINE = /^connector-\d+-./;
/**
 * Every form the server gives its own items' ids, with the kind a page draws there while its answer runs, so that a
 * page's copy can be saved before the server's own is stored, or "waits": no page draws one, and a save's copy waits for
 * the server's. An id has the first form it fits. A keyed turn's parts, steps and lines, and the line an edit leaves;
 * then a turn's connector lines, a message taken into a running answer (steer-route.ts bubbleIdOf), what a detached or a
 * scheduled answer lands, a scheduled run's question through the room's live session, a room change line, a model switch
 * line, a continued conversation's first line, and the note about earlier items. The page's own ids have none of these
 * (room-thread-items.ts nid()); thread-items-by-id-smoke has an id of every form.
 */
export const SERVER_ID_FORMS: ReadonlyArray<readonly [form: RegExp, drawn: "assistant" | "tool" | "system" | "waits"]> = [
	[ANSWER_PART, "assistant"],
	[/^[A-Za-z0-9_]{1,80}-[tp]\d+$/, "tool"],
	[SERVER_NAMED, "system"],
	[/^edit-ran-/, "system"],
	...[CONNECTOR_LINE, /^out-/, /^detached-/, /^scheduled-/, /^sched_/, /^edit-/, /^room_change_/, /^model_switch_/, /^continue_on_/, /^thread-earlier-items-omitted/].map((form) => [form, "waits"] as const),
];
const serverFormOf = (id: string) => SERVER_ID_FORMS.find(([form]) => form.test(id));

/** Whether an id is of a form the server gives its own items, a turn's (`<key>-<kind>`, its connector lines) included: a page never puts forward one for something new, so none names an item the server will make later. */
export const isServerItemId = (id: string): boolean => serverFormOf(id) !== undefined;

/** The id of an answer's line about the room's connector it can't use, the `index`th of the answer to message `key`. */
export const connectorLineId = (index: number, key: string): string => `connector-${index}-${key}`;
const DECLINED_NOTICE = /^[A-Za-z0-9_]{1,80}-declined-\d+$/;

/** Whether a conversation holds a message of the person's with words in it: Remember's own rule, so a conversation of only a file sent or only a consult added has none. */
export function hasUserMessage(items: readonly unknown[]): boolean {
	return items.some((item) => {
		const { kind, text } = (item ?? {}) as ThreadItem;
		return kind === "user" && typeof text === "string" && text.trim().length > 0;
	});
}

/** The id of a keyed turn as the page sends it, or undefined: a missing or malformed id makes an old-style turn. */
export function readTurnKey(raw: unknown): string | undefined {
	return typeof raw === "string" && TURN_KEY.test(raw) ? raw : undefined;
}

export const answerPartId = (key: string, n: number): string => `${key}-a${n}`;
export const stepId = (key: string, n: number): string => `${key}-t${n}`;
export const searchStepId = (key: string, n: number): string => `${key}-p${n}`;
export const partialLineId = (key: string): string => `${key}-partial`;
export const failureLineId = (key: string): string => `${key}-failure`;
export const declinedNoticeIdPrefix = (key: string): string => `${key}-declined`;

/** A limit that stopped a turn nobody watched (room-live-sessions.ts): no progress for too long, or too long in total. */
export type AwayLimit = "no-progress" | "time-limit";

/** The cause a stop's line keeps (`failure`), so the page offers Try again from the field, never from the words. */
export type AwayLimitFailure = `away-${AwayLimit}`;

const AWAY_LIMIT_SENTENCE: Record<AwayLimit, string> = {
	"no-progress": "Stopped while you were away: it made no progress for 10 minutes.",
	"time-limit": "Stopped while you were away: it reached the 60-minute limit for working on its own.",
};

/**
 * The line under a turn an away limit stopped; `id` is the turn's partial or failure line id. `finished`: the turn left a step or
 * some of its answer above, which the line points to; with nothing, it says only why it stopped.
 */
export function awayLimitLine(id: string, limit: AwayLimit, finished: boolean): ThreadItem & { failure: AwayLimitFailure } {
	return { kind: "system", id, text: finished ? `${AWAY_LIMIT_SENTENCE[limit]} The steps it finished are above.` : AWAY_LIMIT_SENTENCE[limit], level: "error", failure: `away-${limit}` };
}

/** Whether the conversation's last message is under an away limit's line: its message stays above for Try again. */
export function endsOnAwayLimitStop(items: readonly unknown[] | undefined): boolean {
	const list = (items ?? []) as readonly (ThreadItem | null)[];
	let at = list.length - 1;
	while (at >= 0 && list[at]?.kind !== "user") at--;
	return list.slice(at + 1).some((item) => item?.kind === "system" && String(item.failure ?? "").startsWith("away-"));
}

const idOf = (item: unknown): string => String((item as ThreadItem | null)?.id ?? "");

const THREAD_KINDS: Readonly<Record<ChatItem["kind"], true>> = { user: true, assistant: true, thinking: true, tool: true, approval: true, system: true, consult: true, task: true };
/** Whether it is an item of a conversation as a page makes one: an id in words and one of a conversation's kinds. */
function isPageItem(item: unknown): item is ThreadItem & { id: string; kind: ChatItem["kind"] } {
	if (!item || typeof item !== "object") return false;
	const { id, kind } = item as ThreadItem;
	return typeof id === "string" && id !== "" && typeof kind === "string" && Object.hasOwn(THREAD_KINDS, kind);
}

// The kinds of item a page makes in a shared room's conversation, and all someone who can only chat adds; answers and
// lines are the server's to write.
const PAGE_MADE: ReadonlySet<string> = new Set(["user", "consult", "approval"]);

/** The words for a save the conversation can't take: a body too large, or, from someone who can only chat, more items than it keeps. */
export const CONVERSATION_TOO_LARGE = "This conversation is too large to save. What was saved before is kept.";

/**
 * Whether a save's item the file lacks is one someone who can only chat may add: a kind their own page makes, never
 * one the server names. One under an id of the server's own form is judged before, for every saver (mergeSaveById).
 */
function memberMayAdd(item: ThreadItem): boolean {
	return isPageItem(item) && !CONNECTOR_LINE.test(item.id) && !isShared(item) && PAGE_MADE.has(item.kind);
}

/** The ids an add-only save adds: each new item it may add, once, in the save's order. */
export function memberAdditions(file: readonly unknown[], save: readonly unknown[], removed: ReadonlySet<string>): string[] {
	const stored = new Set(file.map(idOf));
	const added = new Set<string>();
	for (const item of save) {
		if (!item || typeof item !== "object") continue;
		const id = idOf(item);
		if (!stored.has(id) && !removed.has(id) && memberMayAdd(item as ThreadItem)) added.add(id);
	}
	return [...added];
}

/**
 * An add-only save merged with the file: the file's items stay as stored, in the file's order and once each, but for
 * the saver's own removals; each new item the saver may add goes in once, after the item the save named before it, or
 * last when the save names no stored item after it (a page behind the file puts nothing before what it hadn't seen).
 */
function mergeAddOnly(fileItems: readonly ThreadItem[], save: readonly unknown[], removed: ReadonlySet<string>, shared: SharedSave): ThreadItem[] {
	const result = fileItems.filter((item) => !removed.has(idOf(item)));
	const stored = new Set(fileItems.map(idOf));
	const added = new Set(memberAdditions(fileItems, save, removed));
	const namesStored = save.map((raw) => stored.has(idOf(raw)) && !removed.has(idOf(raw)));
	let after: string | undefined;
	save.forEach((raw, index) => {
		if (!raw || typeof raw !== "object") return;
		const id = idOf(raw);
		if (namesStored[index]) { after = id; return; }
		if (!added.delete(id)) return;
		const { landed: _landed, ...item } = reservedOrStamped(withoutSenderFields(raw as ThreadItem), shared) as ThreadItem & { landed?: unknown };
		const last = after === undefined || !namesStored.slice(index + 1).some(Boolean);
		result.splice(last ? result.length : result.findIndex((kept) => idOf(kept) === after) + 1, 0, item as ThreadItem);
		after = id;
	});
	return result;
}

/**
 * How a question was answered, kept through the save of a page that only watched it: that page holds it as still asking,
 * or not at all. A missing one goes back after the item it followed. `removed`: what a save took out stays out.
 */
export function withAnswersKept(file: readonly unknown[], merged: readonly unknown[], removed: ReadonlySet<string>): unknown[] {
	const answered = (item: unknown): item is ThreadItem => (item as ThreadItem | null)?.kind === "approval" && !!(item as ThreadItem).done;
	const out = [...merged];
	file.forEach((item, index) => {
		if (!answered(item) || removed.has(idOf(item))) return;
		const at = out.findIndex((each) => (each as ThreadItem | null)?.kind === "approval" && (each as ThreadItem).requestId === item.requestId);
		if (at >= 0) {
			if (!answered(out[at])) out[at] = item;
			return;
		}
		const before = index > 0 ? out.findIndex((each) => idOf(each) === idOf(file[index - 1])) : -1;
		// What it followed is gone from the conversation, so it goes with it.
		if (before >= 0) out.splice(before + 1, 0, item);
	});
	return out;
}

/** The turn key an id belongs to: the key itself or a server-named id of it. */
export function keyOfId(id: string): string | undefined {
	const named = SERVER_NAMED.exec(id);
	return named ? named[1] : undefined;
}

/** One item both sides name alike: the server's mark, or an id of the server's form (also before any landing, as the page saved it live). */
export function isShared(item: unknown): boolean {
	if (!item || typeof item !== "object") return false;
	if ((item as ThreadItem).landed === true) return true;
	const id = idOf(item);
	return !id.startsWith("detached-") && SERVER_NAMED.test(id);
}

export const isLanded = (item: unknown): boolean => !!item && typeof item === "object" && (item as ThreadItem).landed === true;

export const isAnswerPartId = (id: string): boolean => ANSWER_PART.test(id);

/** Whether an item belongs to the keyed turn `key`: its question or anything the server named for it. */
export function ofTurn(item: unknown, key: string): boolean {
	const id = idOf(item);
	return id === key || keyOfId(id) === key;
}

/**
 * The items with the line that exxperts stopped mid-answer said once. The server lands it under its turn's id; a page
 * that was open meanwhile drew the same line under an id of its own, and saves it once it is back. Among lines with
 * nothing of the chat between them, each of the server's takes the place of one of the page's. A page's line with none of the
 * server's beside it stays: it is the only one.
 */
export function withStopLineOnce(items: unknown[]): unknown[] {
	const doubled = new Set<number>();
	let server = 0;
	let page: number[] = [];
	for (let index = 0; index <= items.length; index += 1) {
		const item = items[index] as ThreadItem | undefined;
		if (item?.kind === "system") {
			if (item.text !== STOP_CUT_ANSWER_SENTENCE) continue;
			const id = idOf(item);
			const key = keyOfId(id);
			if (key !== undefined && (id === partialLineId(key) || id === failureLineId(key))) server += 1;
			else page.push(index);
			continue;
		}
		for (const at of page.slice(0, server)) doubled.add(at);
		server = 0;
		page = [];
	}
	return doubled.size > 0 ? items.filter((_, index) => !doubled.has(index)) : items;
}

/** The bubble's words and file chips, as the page shows the question, and when the call it was said in began (web-ui/src/voice/call-line.ts). */
export type ShownPrompt = { text: string; files: Array<{ name: string; bytes: number; extension: string }>; call?: number };

/** `prompt.shown`, checked for shape only: a malformed file entry is dropped alone; a `shown` that is no object is none. */
export function readShownPrompt(raw: unknown): ShownPrompt | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const value = raw as { text?: unknown; files?: unknown; call?: unknown };
	const text = typeof value.text === "string" ? value.text : "";
	const files = (Array.isArray(value.files) ? value.files : []).flatMap((file: any) => (
		file && typeof file === "object" && typeof file.name === "string" && file.name && Number.isSafeInteger(file.bytes) && file.bytes >= 0 && typeof file.extension === "string"
			? [{ name: file.name, bytes: file.bytes, extension: file.extension }]
			: []
	));
	return { text, files, ...(Number.isSafeInteger(value.call) && (value.call as number) > 0 ? { call: value.call as number } : {}) };
}

/**
 * Who sent a person's message on a shared server, as the server stamps it on
 * the message when it lands: our person and space ids, never a name, so a
 * rename shows everywhere. Only the server writes it; a page's save never does.
 */
export type MessageAuthor = { readonly person: string; readonly space: string };

/**
 * Who sent it, as one page is shown it in place of the stored author: the
 * reader, a person by the name they have now, a person whose sign-in gives no
 * name, or one the server no longer knows.
 */
/** `unknown`: a message with no stamp in a conversation that holds stamped ones, or in a room with someone besides its owner, so nobody's: no name, and nobody edits it. */
export type MessageSender = { readonly is: "you" } | { readonly is: "named"; readonly name: string } | { readonly is: "unnamed" } | { readonly is: "left" } | { readonly is: "unknown" };

/** A stored author, read leniently: anything that is not two ids is none. */
export function readMessageAuthor(raw: unknown): MessageAuthor | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { person, space } = raw as { person?: unknown; space?: unknown };
	return typeof person === "string" && person && typeof space === "string" && space ? { person, space } : undefined;
}

/** One sender as a frame shows it, read leniently: anything else is none. */
export function readMessageSender(raw: unknown): MessageSender | undefined {
	const sender = raw as { is?: unknown; name?: unknown } | null;
	if (sender?.is === "you" || sender?.is === "unnamed" || sender?.is === "left" || sender?.is === "unknown") return { is: sender.is };
	return sender?.is === "named" && typeof sender.name === "string" && sender.name ? { is: "named", name: sender.name } : undefined;
}

/**
 * A change to who is in a room or how it answers, as its line in the
 * conversation keeps it: who did it and to whom, by ids, never a name, and the
 * model's name for a switch; who stopped an answer; or a connector the room has on that an answer
 * didn't use, as the person it was for may not (room-answer-asker.ts), by the
 * connector's shown name, for that person or for a schedule's run; or a note a
 * person sent from their private conversation, or a proposal for the room's
 * memory, with who decided it. Two have no one who did them: the room's new
 * owner, and the scheduled tasks someone set up that were switched off, by whose
 * they were. Only the server writes it; the line's words are made for each
 * reader when it is shown.
 */
export type RoomChange =
	| { readonly kind: "added" | "removed"; readonly by: MessageAuthor; readonly whom: MessageAuthor }
	| { readonly kind: "left"; readonly by: MessageAuthor }
	| { readonly kind: "model"; readonly by: MessageAuthor; readonly model: string }
	| { readonly kind: "stopped"; readonly by: MessageAuthor }
	| { readonly kind: "connector"; readonly connector: string; readonly for: MessageAuthor | "schedule" }
	| { readonly kind: "owner"; readonly whom: MessageAuthor }
	| { readonly kind: "schedules_off"; readonly whom: MessageAuthor }
	// A linked room's conversation (room-content-source.ts) took the memory of the room it reads afresh before a message.
	| { readonly kind: "memory" }
	// This room started from another, or another from this one (room-from-room.ts): that room by its id, its name looked
	// up when shown, and what was copied, by counts. The quote of what was said there.
	| { readonly kind: "started_from"; readonly room: string; readonly carried: RoomCarried }
	| { readonly kind: "started_here"; readonly room: string }
	| { readonly kind: "quote"; readonly room: string; readonly day: string; readonly messages: readonly QuotedLine[] }
	// Notes of a call the person saved in this room (call-notes/save.ts).
	| { readonly kind: "call_notes"; readonly notes: NotesMark }
	// A note (noteKind "note"): `read` once the AI was given it with a message that stayed. A proposal: the topic it
	// proposes, and `decided` once added or declined.
	// A note written in the team room itself (`here`) may name people in it (`named`), each where its words are in the text,
	// and everyone in the room (`everyone`): those on its record when it was sent were told.
	| { readonly kind: "note"; readonly by: MessageAuthor; readonly noteKind: NoteKind; readonly text: string; readonly topic?: string; readonly read?: true; readonly decided?: NoteDecision; readonly here?: true; readonly named?: readonly NamedPick[]; readonly everyone?: true }
	// A learn's save (memory-learn.ts), right after the last message it read (`upTo`, a screen item's id; "" when it sits
	// at the end): what changed, `readKind` when every note from read text came from one kind of thing, a part it
	// couldn't learn, and `undone` once Undo took the save back. `saveId` null: the learn kept nothing; `nothing`: she
	// had asked for it, so its line says so.
	// `summaries`: how many of the room's old summaries the save turned into notes (memory-summaries-to-notes.ts).
	// `upgrade`: the line of the room's memory update for the new version, while it runs and once done; `leftOut` when
	// some of what it read went to Archived notes. A line with `summaries` or `rewritten` and no `upgrade` is an older one.
	// `note`: the one note a learn added or changed, by id, where it concerned one alone.
	// `kept`: after an ask to forget everything about something, the notes told in the same message that may be on it too
	// and stayed, by id, never their words.
	| { readonly kind: "learned"; readonly saveId: string | null; readonly upTo: string; readonly counts: LearnedCounts; readonly note?: string; readonly kept?: readonly string[]; readonly readKind?: LearnedReadKind; readonly skipped?: true; readonly nothing?: true; readonly undone?: true; readonly summaries?: number; readonly rewritten?: true; readonly upgrade?: "running" | "done"; readonly leftOut?: true };

/** A line names at most this many notes as kept. */
export const LEARNED_KEPT_MOST = 100;

/** What one learn changed, as its line counts it. */
export interface LearnedCounts {
	readonly added: number;
	readonly changed: number;
	readonly movedOut: number;
	readonly fromRead: number;
	readonly personal: number;
}
export type LearnedReadKind = "file" | "web" | "email" | "tool";
const LEARNED_READ_KINDS: readonly LearnedReadKind[] = ["file", "web", "email", "tool"];
const LEARNED_COUNT_MAX = 100_000;

/** What a room started with, by counts. */
export type RoomCarried = { readonly files: number; readonly notes: number; readonly instructions: boolean; readonly skills: number; readonly connectors: number };
/** A quoted message as the old room's chat showed it: hers or the room's, its words, and the names of the files that came with hers. */
export type QuotedLine = { readonly who: "you" | "room"; readonly text: string; readonly files?: readonly string[] };
/** A room a line names, as one reader is shown it: by its name now, or "another room", unlinked, where it is hidden from them or gone. */
export type ShownRoom = { readonly is: "room"; readonly id: string; readonly name: string } | { readonly is: "another" };
/** How one reader is shown the rooms these lines name, and whether the room's Undo still holds. */
export interface RoomLinesReader {
	room(roomId: string): ShownRoom;
	undoable(): boolean;
	/** Which making of this room the line is about, sent back with its Undo: a room made again under its name is another. */
	made(): string | undefined;
	/** What waits in this room's message box until something is said there, whatever becomes of Undo. */
	firstJob(): string | undefined;
}
const ANOTHER_ROOM: ShownRoom = { is: "another" };
const ROOM_ID_FORM = /^[a-zA-Z0-9_-]{1,160}$/;
const count = (value: unknown): number | undefined => (Number.isInteger(value) && (value as number) >= 0 ? (value as number) : undefined);

function readCarried(raw: unknown): RoomCarried | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { files, notes, instructions, skills, connectors } = raw as Record<string, unknown>;
	const read = [count(files), count(notes), count(skills), count(connectors)];
	if (read.some((value) => value === undefined) || typeof instructions !== "boolean") return undefined;
	const [f, n, s, c] = read as number[];
	return { files: f, notes: n, instructions, skills: s, connectors: c };
}

function readQuotedLines(raw: unknown): QuotedLine[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const lines = raw.filter((line) => line && typeof line === "object" && ((line as QuotedLine).who === "you" || (line as QuotedLine).who === "room") && typeof (line as QuotedLine).text === "string").map((line) => {
		const files = Array.isArray((line as QuotedLine).files) ? (line as QuotedLine).files!.filter((name) => typeof name === "string" && name) : [];
		return { who: (line as QuotedLine).who, text: (line as QuotedLine).text, ...(files.length ? { files } : {}) };
	});
	return lines.length === raw.length && lines.length > 0 ? lines : undefined;
}

/** A person a note names, picked from the room's people: who, and where the words that name them are in the note's text. */
export type NamedPick = MessageAuthor & { readonly at: number; readonly length: number };
/** The most people one note names. */
export const NOTE_NAMED_MAX = 20;

/** A note sent to the team conversation: a plain one, or a proposal for the room's memory. */
export type NoteKind = "note" | "proposal";
/** A note as a page is shown it: no stored id, each person in that page's words; whom it names, and where, whether it names everyone in the room, and whether it was written in the room itself. */
export type ShownNote = { readonly kind: NoteKind; readonly sender: MessageSender; readonly topic?: string; readonly decided?: { readonly is: "added" | "declined"; readonly by: MessageSender; readonly at: number }; readonly here?: true; readonly to?: readonly ShownPick[]; readonly everyone?: true };
/** A named person as a page is shown them, with the place of their name in the text. */
export type ShownPick = { readonly who: MessageSender; readonly at: number; readonly length: number };
/** How a proposal was decided, by whom and when. */
export type NoteDecision = { readonly is: "added" | "declined"; readonly by: MessageAuthor; readonly at: number };

const ROOM_CHANGE_MODEL_MAX = 200;

function readNoteDecision(raw: unknown): NoteDecision | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { is, by: rawBy, at } = raw as Record<string, unknown>;
	const by = readMessageAuthor(rawBy);
	return (is === "added" || is === "declined") && by && typeof at === "number" && Number.isFinite(at) ? { is, by, at } : undefined;
}

const placeIn = (at: unknown, length: unknown, text: string): boolean => Number.isInteger(at) && Number.isInteger(length) && (at as number) >= 0 && (length as number) > 0 && (at as number) + (length as number) <= text.length;

/** A note's named people, read leniently: a pick that is not an author with a place inside the text is dropped alone. */
function readNamedPicks(raw: unknown, text: string): NamedPick[] {
	if (!Array.isArray(raw)) return [];
	return raw.slice(0, NOTE_NAMED_MAX).flatMap((pick) => {
		const author = readMessageAuthor(pick);
		const { at, length } = (pick ?? {}) as { at?: unknown; length?: unknown };
		return author && placeIn(at, length, text) ? [{ ...author, at: at as number, length: length as number }] : [];
	});
}

/** A stored room change, read leniently: anything else is none. */
export function readRoomChange(raw: unknown): RoomChange | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { kind, by: rawBy, whom: rawWhom, model, connector, for: rawFor, noteKind, text, topic, read, decided: rawDecided, here, named: rawNamed, everyone, room, carried: rawCarried, day, messages: rawMessages } = raw as Record<string, unknown>;
	if (kind === "memory") return { kind };
	if (kind === "started_from" || kind === "started_here" || kind === "quote") {
		if (typeof room !== "string" || !ROOM_ID_FORM.test(room)) return undefined;
		if (kind === "started_from") {
			const carried = readCarried(rawCarried);
			return carried ? { kind, room, carried } : undefined;
		}
		if (kind === "started_here") return { kind, room };
		const messages = readQuotedLines(rawMessages);
		return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && messages ? { kind, room, day, messages } : undefined;
	}
	if (kind === "call_notes") {
		const notes = readNotesMark((raw as { notes?: unknown }).notes);
		return notes ? { kind, notes } : undefined;
	}
	if (kind === "learned") return readLearnedChange(raw as Record<string, unknown>);
	if (kind === "note") {
		const by = readMessageAuthor(rawBy);
		if (!by || (noteKind !== "note" && noteKind !== "proposal") || typeof text !== "string" || !text || text.length > MEMORY_NOTE_MAX_CHARS) return undefined;
		if (noteKind === "note") {
			const picks = readNamedPicks(rawNamed, text);
			return { kind, by, noteKind, text, ...(read === true ? { read } : {}), ...(here === true ? { here } : {}), ...(picks.length ? { named: picks } : {}), ...(everyone === true ? { everyone } : {}) };
		}
		const decided = readNoteDecision(rawDecided);
		const named = typeof topic === "string" && topic.trim() && topic.length <= ROOM_CHANGE_MODEL_MAX ? { topic } : {};
		return { kind, by, noteKind, text, ...named, ...(decided ? { decided } : {}) };
	}
	if (kind === "connector") {
		const shownFor = rawFor === "schedule" ? rawFor : readMessageAuthor(rawFor);
		return typeof connector === "string" && connector && connector.length <= ROOM_CHANGE_MODEL_MAX && shownFor ? { kind, connector, for: shownFor } : undefined;
	}
	if (kind === "owner" || kind === "schedules_off") {
		const whom = readMessageAuthor(rawWhom);
		return whom ? { kind, whom } : undefined;
	}
	const by = readMessageAuthor(rawBy);
	if (!by) return undefined;
	if (kind === "left" || kind === "stopped") return { kind, by };
	if (kind === "model") return typeof model === "string" && model && model.length <= ROOM_CHANGE_MODEL_MAX ? { kind, by, model } : undefined;
	const whom = readMessageAuthor(rawWhom);
	return (kind === "added" || kind === "removed") && whom ? { kind, by, whom } : undefined;
}

/** How many old summaries a save turned into notes, as a stored line or a frame says it. */
const isSummariesCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= LEARNED_COUNT_MAX;

function readLearnedCounts(raw: unknown): LearnedCounts | undefined {
	const count = (key: keyof LearnedCounts) => {
		const value = (raw as Record<string, unknown> | null | undefined)?.[key];
		return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= LEARNED_COUNT_MAX ? (value as number) : undefined;
	};
	const read = { added: count("added"), changed: count("changed"), movedOut: count("movedOut"), fromRead: count("fromRead"), personal: count("personal") };
	return Object.values(read).some((value) => value === undefined) ? undefined : (read as LearnedCounts);
}

/** The notes a line names as kept, by id; none where the list is damaged. */
const readKept = (kept: unknown): { kept?: string[] } => (Array.isArray(kept) && kept.length > 0 && kept.length <= LEARNED_KEPT_MOST && kept.every((id) => typeof id === "string" && ITEM_ID.test(id)) ? { kept: [...kept] } : {});

function readLearnedChange(raw: Record<string, unknown>): RoomChange | undefined {
	const { saveId, upTo, note, kept, readKind, skipped, nothing, undone, summaries, rewritten, upgrade, leftOut } = raw;
	if ((saveId !== null && (typeof saveId !== "string" || !ITEM_ID.test(saveId))) || typeof upTo !== "string" || (upTo !== "" && !ITEM_ID.test(upTo))) return undefined;
	const counts = readLearnedCounts(raw.counts);
	if (!counts) return undefined;
	return {
		kind: "learned",
		saveId,
		upTo,
		counts,
		...(typeof note === "string" && ITEM_ID.test(note) ? { note } : {}),
		...readKept(kept),
		...(LEARNED_READ_KINDS.includes(readKind as LearnedReadKind) ? { readKind: readKind as LearnedReadKind } : {}),
		...(skipped === true ? { skipped } : {}),
		...(undone === true ? { undone } : {}),
		...(isSummariesCount(summaries) ? { summaries } : {}),
		...(rewritten === true ? { rewritten } : {}),
		...(upgrade === "running" || upgrade === "done" ? { upgrade } : {}),
		...(leftOut === true ? { leftOut } : {}),
		...(nothing === true ? { nothing } : {}),
	};
}

const READ_KIND_WORDS: Readonly<Record<LearnedReadKind, [one: string, many: string]>> = {
	file: ["from a file", "from files"],
	web: ["from a web page", "from web pages"],
	email: ["from an email", "from emails"],
	tool: ["from a tool's result", "from tools' results"],
};

/** The line the Memory switch puts in the chat (room-settings-routes.ts), by its id. */
export const isMemorySwitchLine = (item: unknown): boolean =>
	(item as { kind?: unknown } | null)?.kind === "system" && /^memory_switch_/.test(String((item as { id?: unknown }).id ?? ""));

/** The id of the line that says a model reads fewer notes, one per model (room-change-line.ts appendFewerNotesLine). */
export const fewerNotesLineId = (hash: string): string => `fewer_notes_${hash}`;
/** The id of the line that says the room reads the older part of a long chat summed up, one per chat (room-change-line.ts appendOlderPartLine). */
export const OLDER_PART_LINE_ID = "older_part_summed_up";
const isOnceLine = (item: unknown): boolean =>
	(item as { kind?: unknown } | null)?.kind === "system" && /^(?:fewer_notes_|older_part_summed_up$)/.test(String((item as { id?: unknown }).id ?? ""));

/**
 * A learn's lines, the Memory switch's and those said once (fewer notes, the older part summed up), as the conversation
 * stores them, kept through a page's save: a page never changes one, and a page that missed it (a save already on its way, a second
 * open window) would drop it. One under the same id gives way to the stored line; a missing one goes back after the item
 * it followed. A line the page removed on purpose stays out.
 */
export function withStoredRoomLines(file: readonly unknown[], merged: readonly unknown[], removed: ReadonlySet<string>): unknown[] {
	const idOf = (item: unknown) => String((item as { id?: unknown } | null)?.id ?? "");
	const out = [...merged];
	file.forEach((item, index) => {
		const kept = isMemorySwitchLine(item) || isOnceLine(item) || readRoomChange((item as { roomChange?: unknown } | null)?.roomChange)?.kind === "learned";
		if (!kept || removed.has(idOf(item))) return;
		const at = out.findIndex((each) => idOf(each) === idOf(item));
		if (at >= 0) {
			out[at] = item;
			return;
		}
		const before = index > 0 ? out.findIndex((each) => idOf(each) === idOf(file[index - 1])) : -1;
		out.splice(index === 0 ? 0 : before >= 0 ? before + 1 : out.length, 0, item);
	});
	return out;
}

type LearnedChange = Extract<RoomChange, { kind: "learned" }>;

/** What a learn changed, as the chat's page words its line. */
export type LearnedSave = Pick<LearnedChange, "saveId" | "counts" | "note" | "kept" | "skipped" | "nothing" | "undone" | "summaries" | "rewritten" | "upgrade" | "leftOut"> & { readonly aside?: string };

/** Where what a learn took in came from, when it wasn't plain chat: "1 from a web page, 2 personal". */
function learnedAside({ counts: { fromRead, personal }, readKind }: LearnedChange): string {
	const [one, many] = readKind ? READ_KIND_WORDS[readKind] : ["from what the room read", "from what the room read"];
	return [...(fromRead > 0 ? [`${fromRead} ${fromRead === 1 ? one : many}`] : []), ...(personal > 0 ? [`${personal} personal`] : [])].join(", ");
}

function learnedSave(change: LearnedChange): LearnedSave {
	const aside = learnedAside(change);
	return { saveId: change.saveId, counts: change.counts, ...(change.note ? { note: change.note } : {}), ...(change.kept ? { kept: change.kept } : {}), ...(change.skipped ? { skipped: true } : {}), ...(change.nothing ? { nothing: true } : {}), ...(change.undone ? { undone: true } : {}), ...(change.summaries ? { summaries: change.summaries } : {}), ...(change.rewritten ? { rewritten: true } : {}), ...(change.upgrade ? { upgrade: change.upgrade } : {}), ...(change.leftOut ? { leftOut: true } : {}), ...(aside ? { aside } : {}) };
}

/** A learn's line as a frame brings it to the page; anything else is none. */
export function readLearnedSave(raw: unknown): LearnedSave | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { saveId, note, kept, skipped, nothing, undone, summaries, rewritten, upgrade, leftOut, aside } = raw as Record<string, unknown>;
	const counts = readLearnedCounts((raw as { counts?: unknown }).counts);
	if (!counts || (saveId !== null && (typeof saveId !== "string" || !saveId))) return undefined;
	return { saveId, counts, ...(typeof note === "string" && ITEM_ID.test(note) ? { note } : {}), ...readKept(kept), ...(skipped === true ? { skipped } : {}), ...(nothing === true ? { nothing } : {}), ...(undone === true ? { undone } : {}), ...(isSummariesCount(summaries) ? { summaries } : {}), ...(rewritten === true ? { rewritten } : {}), ...(upgrade === "running" || upgrade === "done" ? { upgrade } : {}), ...(leftOut === true ? { leftOut } : {}), ...(typeof aside === "string" && aside ? { aside } : {}) };
}

export const LEARN_SKIPPED_PART = "Part of this chat couldn't be learned. It stays here.";

/** A learn's line in words alone, where no page draws it: "Learned up to here · 3 new (1 from a web page), 1 changed, 2 moved out". */
export function learnedLineText(change: LearnedChange): string {
	if (change.upgrade || change.summaries || change.rewritten) return upgradeLineWords({ running: change.upgrade === "running", leftOut: change.leftOut === true, undone: change.undone === true });
	if (change.undone) return "Learned up to here · Undone";
	const { added, changed, movedOut } = change.counts;
	const from = learnedAside(change);
	const aside = from ? ` (${from})` : "";
	const beside = change.kept?.length ?? 0;
	const said = [
		...(added > 0 ? [`${added} new${aside}`] : []),
		...(changed > 0 ? [`${changed} changed${added > 0 ? "" : aside}`] : []),
		...(movedOut > 0 ? [`${movedOut} moved out`] : []),
		...(beside > 0 ? [`${beside} kept, told in the same message`] : []),
	];
	if (said.length === 0) return change.skipped ? LEARN_SKIPPED_PART : change.nothing ? LEARNED_NOTHING_LINE : "Learned up to here";
	return `Learned up to here · ${said.join(", ")}${change.skipped ? ` · ${LEARN_SKIPPED_PART}` : ""}`;
}

export const ROOM_MEMORY_UPDATED = "Room memory updated";

/** A room change's line as one reader reads it: "You" for the reader, others by the name they have now. */
export function roomChangeText(change: RoomChange, senderOf: (author: MessageAuthor) => MessageSender): string {
	const who = (author: MessageAuthor, start: boolean): string => {
		const sender = senderOf(author);
		if (sender.is === "you") return start ? "You" : "you";
		if (sender.is === "named") return sender.name;
		if (sender.is === "left") return start ? "Someone who has left" : "someone who has left";
		return start ? "Someone" : "someone";
	};
	if (change.kind === "connector") {
		if (change.for === "schedule") return `${change.connector} wasn't used for this run: the person who set up this schedule doesn't have access to it.`;
		const sender = senderOf(change.for);
		return sender.is === "you" ? `${change.connector} wasn't used for this answer: you don't have access to it.` : `${change.connector} wasn't used for this answer: ${who(change.for, false)} doesn't have access to it.`;
	}
	if (change.kind === "owner") return senderOf(change.whom).is === "you" ? "You are now this room's owner." : `${who(change.whom, true)} is now this room's owner.`;
	if (change.kind === "schedules_off") return `Scheduled tasks ${who(change.whom, false)} set up here are switched off. An owner or editor can switch one on to run it as theirs.`;
	if (change.kind === "memory") return ROOM_MEMORY_UPDATED;
	// Their words are the page's (new-room-from-room-copy.ts), from the fields each reader is shown (itemsAsShown).
	if (change.kind === "started_from" || change.kind === "started_here" || change.kind === "quote" || change.kind === "call_notes") return "";
	if (change.kind === "learned") return learnedLineText(change);
	if (change.kind === "note") return change.text;
	if (change.kind === "left") return `${who(change.by, true)} left.`;
	if (change.kind === "stopped") return `${who(change.by, true)} stopped the answer.`;
	if (change.kind === "model") return `${who(change.by, true)} switched the model to ${change.model}.`;
	return `${who(change.by, true)} ${change.kind} ${who(change.whom, false)}.`;
}

/** A shown note as a page reads it from the server; anything else is none. */
export function readShownNote(raw: unknown): ShownNote | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { kind, sender: rawSender, topic: rawTopic, decided, here, to: rawTo, everyone } = raw as Record<string, unknown>;
	const sender = readMessageSender(rawSender);
	if ((kind !== "note" && kind !== "proposal") || !sender) return undefined;
	const picks = Array.isArray(rawTo)
		? rawTo.slice(0, NOTE_NAMED_MAX).flatMap((pick) => {
				const { who: rawWho, at, length } = (pick ?? {}) as { who?: unknown; at?: unknown; length?: unknown };
				const who = readMessageSender(rawWho);
				return who && Number.isInteger(at) && Number.isInteger(length) && (at as number) >= 0 && (length as number) > 0 ? [{ who, at: at as number, length: length as number }] : [];
			})
		: [];
	const extra = { ...(typeof rawTopic === "string" && rawTopic ? { topic: rawTopic } : {}), ...(here === true ? { here: true as const } : {}), ...(picks.length ? { to: picks } : {}), ...(everyone === true ? { everyone: true as const } : {}) };
	if (!decided || typeof decided !== "object") return { kind, sender, ...extra };
	const { is, by: rawBy, at } = decided as Record<string, unknown>;
	const by = readMessageSender(rawBy);
	return (is === "added" || is === "declined") && by && typeof at === "number" ? { kind, sender, ...extra, decided: { is, by, at } } : { kind, sender, ...extra };
}

/** A frame's senders by message id; a malformed entry is dropped alone. */
export function readMessageSenders(raw: unknown): Map<string, MessageSender> {
	const senders = new Map<string, MessageSender>();
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return senders;
	for (const [id, value] of Object.entries(raw)) {
		const sender = readMessageSender(value);
		if (sender && ITEM_ID.test(id)) senders.set(id, sender);
	}
	return senders;
}

/**
 * The item without the fields only the server writes about who sent it or who changed the room, and without a note,
 * which is drawn from the server's own change line when shown, and without what a message replies to (reply-quotes-store.ts): what a page's save may hold of it, and what is shown of
 * a stored item before the server adds its own.
 */
function withoutSenderFields(item: ThreadItem): ThreadItem {
	if (!("author" in item) && !("sender" in item) && !("roomChange" in item) && !("note" in item) && !("quotes" in item)) return item;
	const { author: _author, sender: _sender, roomChange: _change, note: _note, quotes: _quotes, ...rest } = item as ThreadItem & { note?: unknown; quotes?: unknown };
	return rest;
}

/** A line the server wrote about a change to the room: no save changes or removes it. */
export const isRoomChangeLine = (item: unknown): boolean => readRoomChange((item as ThreadItem | null)?.roomChange) !== undefined;

/**
 * Whether a line goes on into the next conversation when its own closes with Remember: a note the AI was not given
 * yet, or a proposal not decided. The closed conversation keeps its copy, which is no longer decided.
 */
export function lineCarriesOn(item: unknown): boolean {
	const change = readRoomChange((item as ThreadItem | null)?.roomChange);
	return change?.kind === "note" && (change.noteKind === "note" ? change.read !== true : change.decided === undefined);
}

/** The stored author's field, to spread onto a user item, or nothing. */
const authorField = (item: ThreadItem | undefined): { author?: MessageAuthor } => {
	const author = item?.kind === "user" ? readMessageAuthor(item.author) : undefined;
	return author ? { author } : {};
};

/**
 * A landed person's message under a copy a page saved: the page's copy with
 * the landed mark. Where the server knows who sent it, its words and files
 * are the server's too, so no save puts other words under someone's name.
 */
function keptMessage(saved: ThreadItem, server: ThreadItem): ThreadItem {
	return { ...(authorField(server).author ? inServerWords(saved, server) : saved), landed: true };
}

/** A copy of a person's message with the words, files and author the server holds for it. */
function inServerWords(saved: ThreadItem, server: ThreadItem): ThreadItem {
	const { attachments: _attachments, ...rest } = saved;
	return { ...rest, kind: "user", text: server.text, ...(server.attachments !== undefined ? { attachments: server.attachments } : {}), ...authorField(server) };
}

/**
 * The conversation with a running answer's question and the messages it took
 * as the server holds them (`running`, each with who sent it), over the copies
 * pages saved under their ids before they land: a page that joins mid-answer
 * is never handed other words under someone's name. Messages without an
 * author (the desktop's) leave the items as they are.
 */
export function withRunningMessages(items: readonly unknown[], running: readonly ThreadItem[]): unknown[] {
	const byId = new Map(running.filter((item) => item.kind === "user" && authorField(item).author).map((item) => [idOf(item), item]));
	if (!byId.size) return [...items];
	return items.map((item) => {
		const own = byId.get(idOf(item));
		return own && item && typeof item === "object" ? inServerWords(item as ThreadItem, own) : item;
	});
}

/**
 * The conversation as one page is shown it: each person's message names its sender for that page, one with no stamp
 * is nobody's once the conversation holds stamped ones or the room has someone besides its owner (`withOthers`: a
 * schedule's run writes none, and may be someone else's), a line about a change to the room reads as that page's person
 * reads it, and no stored author, change or whose failure line it is leaves the server. A stop is told once a page: the
 * person who stopped the answer reads the line marked `stopMine`, drawn as the mark under the answer where the answer
 * keeps none of its own (a member's page saves none), and every other page reads it marked `stopTold`, so the answer
 * draws no mark.
 */
export function itemsAsShown(items: readonly unknown[], senderOf: (author: MessageAuthor) => MessageSender, withOthers = false, rooms?: RoomLinesReader): unknown[] {
	const stamped = withOthers || holdsStampedMessages(items);
	return items.flatMap((item) => {
		if (!item || typeof item !== "object") return [item];
		const author = readMessageAuthor((item as ThreadItem).author);
		const change = readRoomChange((item as ThreadItem).roomChange);
		const shown = withoutSenderFields(item as ThreadItem);
		if (change?.kind === "note") return [{ ...shown, text: change.text, note: noteAsShown(change, senderOf) }];
		const room = (id: string) => rooms?.room(id) ?? ANOTHER_ROOM;
		if (change?.kind === "started_from") {
			const firstJob = rooms?.firstJob();
			return [{ ...shown, startedFrom: { room: room(change.room), carried: change.carried, undo: rooms?.undoable() === true, made: rooms?.made(), ...(firstJob ? { firstJob } : {}) } }];
		}
		if (change?.kind === "started_here") return [{ ...shown, startedHere: { room: room(change.room) } }];
		if (change?.kind === "quote") return [{ ...shown, quote: { room: room(change.room), day: change.day, messages: change.messages } }];
		if (change?.kind === "call_notes") return [{ ...shown, callNotes: change.notes }];
		// A learn's line goes to the page as what it changed: the page words it, and reads its notes by the save.
		if (change?.kind === "learned") return [{ ...shown, text: roomChangeText(change, senderOf), learned: learnedSave(change) }];
		if (change?.kind === "stopped") return [{ ...shown, text: roomChangeText(change, senderOf), ...(senderOf(change.by).is === "you" ? { stopMine: true } : { stopTold: true }) }];
		if (change) return [{ ...shown, text: roomChangeText(change, senderOf) }];
		if (shown.kind === "system" && "askedBy" in shown) {
			// The server stop's line asks only the person whose message the answer was for to send it again; everyone else reads that it stopped.
			const { askedBy, ...line } = shown as ThreadItem & { askedBy?: unknown };
			const whose = readMessageAuthor(askedBy);
			return [whose && senderOf(whose).is === "you" ? line : { ...line, text: STOP_CUT_ANSWER_FIRST }];
		}
		if (shown.kind === "system" && "concerns" in shown) {
			// A failure line is told whole only to the person it concerns; every other page draws the plain mark it was sent live.
			// One of nobody's turn is told whole to everyone, and one whose person is not known (null) to nobody.
			const { concerns, ...line } = shown as ThreadItem & { concerns?: unknown };
			if (concerns === NOBODYS_LINE) return [line];
			const whose = readMessageAuthor(concerns);
			return [!whose || senderOf(whose).is !== "you" ? { ...line, forOthers: true } : line];
		}
		if (shown.kind !== "user") return [shown];
		return [author ? { ...shown, sender: senderOf(author) } : stamped ? { ...shown, sender: { is: "unknown" } } : shown];
	});
}

/** A note as one page is shown it: its kind, its sender and its decision in that page's words, no stored id. */
function noteAsShown(note: Extract<RoomChange, { kind: "note" }>, senderOf: (author: MessageAuthor) => MessageSender): ShownNote {
	const sender = senderOf(note.by);
	const extra = { ...(note.topic !== undefined ? { topic: note.topic } : {}), ...(note.here ? { here: true as const } : {}), ...(note.named?.length ? { to: note.named.map((pick) => ({ who: senderOf(pick), at: pick.at, length: pick.length })) } : {}), ...(note.everyone ? { everyone: true as const } : {}) };
	return note.decided ? { kind: note.noteKind, sender, ...extra, decided: { is: note.decided.is, by: senderOf(note.decided.by), at: note.decided.at } } : { kind: note.noteKind, sender, ...extra };
}

export const sameAuthor = (a: MessageAuthor | undefined, b: MessageAuthor | undefined): boolean => !!a && !!b && a.person === b.person && a.space === b.space;

/** A failure line a page built for a turn (its cause kept with it), not one the server landed. */
const isPageFailureLine = (item: unknown): boolean => {
	const line = item as (ThreadItem & { failure?: unknown }) | null;
	return line?.kind === "system" && line.level === "error" && typeof line.failure === "string" && line.landed !== true;
};

/** The mark of a failure line of nobody's turn (a schedule's), told whole to everyone; `concerns: null` is one whose person is not known. */
export const NOBODYS_LINE = "nobody";

/** The `concerns` mark for a failure line's owner: the person, NOBODYS_LINE for nobody (null), null when not known (undefined). */
export const concernsFor = (owner: MessageAuthor | null | undefined): MessageAuthor | typeof NOBODYS_LINE | null => (owner === null ? NOBODYS_LINE : owner ?? null);

/**
 * Who a failure line's stored copy says it concerns: the person it names; nobody (null) for one marked NOBODYS_LINE,
 * or kept without a mark (a line saved before lines were marked, which stays as everyone saw it); undefined, to be
 * looked up, for no stored copy or one whose person was not known (`concerns: null`).
 */
export function storedFailureOwner(stored: unknown): MessageAuthor | null | undefined {
	if (!stored || typeof stored !== "object") return undefined;
	if (!("concerns" in stored)) return null;
	const concerns = (stored as { concerns?: unknown }).concerns;
	return concerns === NOBODYS_LINE ? null : readMessageAuthor(concerns);
}

/**
 * A shared room's save with each failure line marked as the person it concerns (`concerns`), as `ownerOf` names them:
 * the person who started its turn, never whoever saved it. A line `ownerOf` names nobody's (null: a schedule's turn)
 * is marked NOBODYS_LINE, told whole to everyone; one whose person is not known (undefined) is kept marked
 * `concerns: null`, told whole to nobody. A copy another person was shown (`forOthers`) goes in only while the record lacks the line, under its owner:
 * a member who can only chat saves no line of their own, so their failure is kept from the copy another page saved.
 */
export function withFailureLinesOf(items: unknown, ownerOf: (lineId: string) => MessageAuthor | null | undefined, recorded: ReadonlySet<string>): unknown {
	if (!Array.isArray(items)) return items;
	return items.flatMap((item) => {
		if (!item || typeof item !== "object" || (item as ThreadItem).kind !== "system") return [item];
		// Whose a line is comes from the server's landed copy (withServerFields), never from a page's save.
		const { concerns: _concerns, askedBy: _askedBy, forOthers, ...line } = item as ThreadItem & { concerns?: unknown; askedBy?: unknown; forOthers?: unknown };
		if (!isPageFailureLine(line)) return [line];
		const owner = ownerOf(idOf(line));
		if (forOthers === true) return recorded.has(idOf(line)) || !owner ? [] : [{ ...line, concerns: owner }];
		return [{ ...line, concerns: concernsFor(owner) }];
	});
}

/**
 * A shared room's items with no failure line's Details: the provider's own words, which the asker's page keeps beside
 * its line, are that person's alone, so the shared record keeps none and none is served. Anything else stays as it is.
 */
export function withoutFailureDetails(items: unknown): unknown {
	if (!Array.isArray(items)) return items;
	return items.map((item) => {
		if (!item || typeof item !== "object" || (item as ThreadItem).kind !== "system" || !("details" in item || "detailsFrom" in item)) return item;
		const { details: _details, detailsFrom: _from, ...kept } = item as ThreadItem & { details?: unknown; detailsFrom?: unknown };
		return kept;
	});
}

/**
 * How a card closed as answered or chosen, as the server's closing frame says
 * it: what was taken (a site, connector or commands card), how long a chosen
 * folder lasts, or the value a confirm, select or input card was answered
 * with: a yes or no, the option, or for typed words only whether there were
 * any. The page builds the card's words from it.
 */
export type CardClosing = { readonly reason: "answered" | "chosen"; readonly taken?: string | boolean; readonly lasts?: string; readonly value?: string | boolean };

const CARD_CLOSING_TEXT_MAX = 200;

/** A card's closing as kept, read where it enters: nothing when it is no answer or holds anything else. */
export function readCardClosing(raw: unknown): CardClosing | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { reason, taken, lasts, value } = raw as Record<string, unknown>;
	if (reason !== "answered" && reason !== "chosen") return undefined;
	const word = (field: unknown) => (typeof field === "string" && field.length <= CARD_CLOSING_TEXT_MAX ? field : undefined);
	const answer = (field: unknown) => (typeof field === "boolean" ? field : word(field));
	return {
		reason,
		...(answer(taken) !== undefined ? { taken: answer(taken) } : {}),
		...(word(lasts) !== undefined ? { lasts: word(lasts) } : {}),
		...(answer(value) !== undefined ? { value: answer(value) } : {}),
	};
}

/**
 * The cards the server saw answered, by request id: each card carries its
 * closing as `closed`, a field only the server writes, so a card a save brings
 * back still open, or with other words, reads as answered.
 */
export function withAnsweredCards(items: unknown[], answered: Readonly<Record<string, CardClosing>> | undefined): unknown[] {
	if (!Array.isArray(items)) return items;
	return items.map((item) => {
		const card = item as { kind?: unknown; requestId?: unknown; closed?: unknown } | null;
		if (card?.kind !== "approval") return item;
		const closed = typeof card.requestId === "string" && answered && Object.hasOwn(answered, card.requestId) ? answered[card.requestId] : undefined;
		if (closed === undefined && card.closed === undefined) return item;
		const { closed: _saved, ...rest } = card as Record<string, unknown>;
		return closed === undefined ? rest : { ...rest, closed };
	});
}

/** Whether the conversation holds a person's message the server stamped: from then on a message without a stamp is nobody's. */
export function holdsStampedMessages(items: readonly unknown[]): boolean {
	return items.some((item) => (item as ThreadItem | null)?.kind === "user" && readMessageAuthor((item as ThreadItem).author) !== undefined);
}

/**
 * Whose a stored person's message is, for a removal or a change: its stamp's
 * author; nobody's when it has no stamp in a conversation that holds stamped
 * ones; "unstamped" in a conversation that holds none (the desktop's, or one
 * from before stamps), which keeps today's rules.
 */
function ownerOfMessage(item: ThreadItem, stamped: boolean): MessageAuthor | "nobody" | "unstamped" {
	return readMessageAuthor(item.author) ?? (stamped ? "nobody" : "unstamped");
}

/**
 * The ids a save names as removed that are another person's message (by the
 * stored string form of each item's id, as the removal compares them), or a
 * message nobody's once the conversation holds stamped ones, or, for someone
 * who can only chat (`member`), any message without their stamp, a
 * conversation's from before stamps included: a shared server refuses such a
 * save whole. A person's own message, and every other item (an answer's parts,
 * a line), pass.
 */
export function removalsOfOthers(file: readonly unknown[], removed: readonly string[], saver: MessageAuthor | undefined, member = false): string[] {
	const stamped = member || holdsStampedMessages(file);
	const wanted = new Set(removed);
	return file.flatMap((item) => {
		const stored = item as ThreadItem | null;
		if (!stored || stored.kind !== "user" || !wanted.has(idOf(stored))) return [];
		const owner = ownerOfMessage(stored, stamped);
		return owner === "unstamped" || sameAuthor(owner === "nobody" ? undefined : owner, saver) ? [] : [idOf(stored)];
	});
}

/**
 * Who saves, on a shared server, for the merge: `saver`, the person the server
 * stamps on a person's message the save adds; `running`, the running answer's
 * own items by id (its question, the messages it took, its lines): a save
 * naming one keeps the turn's copy, whatever it says of the item's kind, words,
 * files or author, until the answer lands them; `othersHeld`, the ids the
 * server holds for someone other than the saver (a failed question offered
 * back, a held message), under which a save adds nothing; `addOnly` for someone
 * who may only chat in the room: every item the file holds stays as stored,
 * and a new item the server names (an answer's part, a step, its lines) is
 * dropped, since the server lands those itself.
 */
export type SharedSave = { readonly saver: MessageAuthor; readonly addOnly: boolean; readonly running: ReadonlyMap<string, ThreadItem>; readonly othersHeld: ReadonlySet<string>; readonly held: ReadonlySet<string> };

/** The most ids one save may name as removed on purpose. */
export const REMOVED_IDS_CAP = 200;
const ITEM_ID = /^[\x21-\x7e]{1,200}$/;

/** A save's `removed`: the ids the page took out on purpose. Each is checked like an item id and a bad one is dropped alone; past the cap the rest are ignored. */
export function readRemovedIds(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return [...new Set(raw.filter((id): id is string => typeof id === "string" && ITEM_ID.test(id)))].slice(0, REMOVED_IDS_CAP);
}

/** An answer part's words and its Stop note, read from its `stoppedAt`; a count that is no whole number within the text is none. */
function wordsOf(item: ThreadItem | undefined): { words: string; note: string; stopped: boolean } {
	const text = String(item?.text ?? "");
	const at = item?.stoppedAt;
	if (typeof at === "number" && Number.isSafeInteger(at) && at >= 0 && at <= text.length) return { words: text.slice(0, at), note: text.slice(at), stopped: true };
	return { words: text, note: "", stopped: false };
}

/**
 * One answer part from the server's copy and the page's: a stopped part only
 * ever gets shorter, and a Stop note already saved is never lost to a stale
 * copy. `pageStopCounts`: the page's stop count may shorten the words only
 * while the part's turn is the conversation's newest (the latest-turn marker).
 */
export function pickAnswerPart(landed: ThreadItem, page: ThreadItem, pageStopCounts: boolean): { text: string; stoppedAt?: number } {
	const server = wordsOf(landed);
	const pageRead = wordsOf(page);
	// A refused count shortens nothing, but the note it carries still belongs beside a cut the server made.
	const pageCopy = pageStopCounts ? pageRead : { words: String(page.text ?? ""), note: "", stopped: false };
	const stopped = [server, pageCopy].filter((copy) => copy.stopped);
	if (stopped.length === 0) return { text: server.words };
	// The shorter boundary wins; on a tie the page's copy.
	const words = (pageCopy.stopped && (!server.stopped || pageCopy.words.length <= server.words.length) ? pageCopy : server).words;
	const note = pageRead.stopped && pageRead.note ? pageRead.note : server.note;
	return { text: `${words}${note}`, stoppedAt: words.length };
}

/** A cut the server made: the part keeps at most its first `kept` words, and its note. */
export function cutAnswerPart(item: ThreadItem, kept: number): ThreadItem {
	const { words, note } = wordsOf(item);
	const cut = words.slice(0, Math.max(0, Math.min(kept, words.length)));
	return { ...item, text: `${cut}${note}`, stoppedAt: cut.length };
}

/** A part cut to nothing, with no note, shows nothing: it goes from the conversation. */
export const isEmptyCut = (item: ThreadItem): boolean => item.stoppedAt === 0 && !String(item.text ?? "");

/** Cuts the server accepted (part id to words kept), applied to a list about to be written: `applied` names the cuts that found their part, `gone` the parts cut to nothing. */
export function applyCuts(items: readonly unknown[], cuts: ReadonlyMap<string, number>): { items: unknown[]; applied: string[]; gone: string[] } {
	const applied: string[] = [];
	const gone: string[] = [];
	const next = items.flatMap((item) => {
		const id = idOf(item);
		const kept = cuts.get(id);
		if (kept === undefined || (item as ThreadItem)?.kind !== "assistant") return [item];
		applied.push(id);
		const cut = cutAnswerPart(item as ThreadItem, kept);
		if (isEmptyCut(cut)) { gone.push(id); return []; }
		return [cut];
	});
	return { items: applied.length ? next : [...items], applied, gone };
}

/** The fields the server owns on an item it landed; every other field stays the page's. */
function withServerFields(landed: ThreadItem, page: ThreadItem, pageStopCounts: boolean): ThreadItem {
	const merged: ThreadItem = { ...page, landed: true };
	if (landed.kind === "assistant" && page.kind === "assistant") {
		const picked = pickAnswerPart(landed, page, pageStopCounts);
		merged.text = picked.text;
		if (picked.stoppedAt === undefined) delete merged.stoppedAt;
		else merged.stoppedAt = picked.stoppedAt;
		merged.streaming = false;
	} else if (landed.kind === "tool") {
		for (const field of ["kind", "name", "args", "status", "result", "details"]) {
			if (field in landed) merged[field] = landed[field];
			else delete merged[field];
		}
	} else if (landed.kind === "system") {
		merged.kind = "system";
		merged.text = landed.text;
		merged.level = landed.level;
		// Whose a failure line or a stop line the server landed is stays the server's, whatever page saves it.
		if ("concerns" in landed) merged.concerns = landed.concerns;
		else delete merged.concerns;
		if ("askedBy" in landed) merged.askedBy = landed.askedBy;
		else delete merged.askedBy;
	}
	return merged;
}

/** Inserts `item` after the item with id `afterId`, or before `beforeId`, or at the end. */
function insertNear(items: ThreadItem[], item: ThreadItem, afterId: string | undefined, beforeId: string | undefined): void {
	const after = afterId === undefined ? -1 : items.findIndex((candidate) => idOf(candidate) === afterId);
	if (after >= 0) { items.splice(after + 1, 0, item); return; }
	const before = beforeId === undefined ? -1 : items.findIndex((candidate) => idOf(candidate) === beforeId);
	if (before >= 0) { items.splice(before, 0, item); return; }
	items.push(item);
}

/**
 * The note a connector call nobody could approve leaves, by what its card
 * asked to use ("Delete project in Asana"). `wayOn`: the question offered
 * Always allow, so the note names where to set it; the page's row for that
 * step says the first sentence alone.
 */
export function connectorAwayNote(use: string, wayOn = false): string {
	const note = `${use} wasn't used because nobody was there to allow it.`;
	return wayOn ? `${note} To let it run when you're away, set it to ${CONNECTOR_CHOICE_WORDS.allow} on its connector's page in Settings, Connectors.` : note;
}

/** The note a declined question leaves in the conversation; one note per wording. `wayOn`: a connector question that offered Always allow. */
export function declinedQuestionNoteText(question: string, wayOn = false): string {
	const title = String(question ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
	if (title === PERSISTENT_ROOM_COMMAND_APPROVAL_TITLE) return "While you were away, the room asked to run a command. It did not run, because nobody was there to approve it.";
	if (handOffApprovalSubject(title) !== null) return "While you were away, the room asked to hand work to a specialist. It did not, because nobody was there to approve it.";
	const connectorUse = connectorApprovalSubject(title);
	if (connectorUse !== null) return connectorAwayNote(connectorUse, wayOn);
	if (!title) return `${QUESTION_LEFT_NOTE}.`;
	return `${QUESTION_LEFT_NOTE}: ${title}`;
}

/**
 * The notes the cards in `items` stand for: a question whose card was kept
 * already says on that card that it ended (Approval.tsx). A connector's card
 * stands for none: it says only that nobody answered, and the note says that
 * nothing was done.
 */
export function notesOfKeptCards(items: readonly unknown[]): Set<string> {
	return new Set(items.filter((item: any) => item?.kind === "approval" && !item.done && connectorApprovalSubject(String(item.title ?? "")) === null).map((item: any) => declinedQuestionNoteText(String(item.title ?? ""))));
}

/**
 * The card rule over keyed turns: a landed declined notice goes when its
 * turn's stretch (from the turn's first item to the next question) holds a
 * kept card for the same question, even when that card was saved after the
 * landing.
 */
export function dropNoticesBesideKeptCards(items: ThreadItem[]): ThreadItem[] {
	const drop = new Set<number>();
	items.forEach((notice, index) => {
		const id = idOf(notice);
		if (!DECLINED_NOTICE.test(id) || !isLanded(notice)) return;
		const key = keyOfId(id)!;
		const start = items.findIndex((item) => ofTurn(item, key));
		let end = items.findIndex((item, at) => at > start && item?.kind === "user" && item.steered !== true && idOf(item) !== key);
		if (end < 0) end = items.length;
		if (notesOfKeptCards(items.slice(start, end)).has(String(notice.text ?? ""))) drop.add(index);
	});
	return drop.size ? items.filter((_, index) => !drop.has(index)) : items;
}

/** Where a keyed turn's first item goes when the file lacks everything of it before. */
export interface TurnPlace {
	key: string;
	/** A Try again makes no question: its first item goes right after its start anchor. */
	continued: boolean;
	/** The file's last item when the turn's message arrived (null: the file was empty). */
	startAnchorId: string | null | undefined;
	/** The conversation's recent turn keys in start order, this one among them. */
	recentKeys: readonly string[];
}

function firstItemPlace(items: ThreadItem[], place: TurnPlace): { afterId?: string; beforeId?: string } {
	const at = place.recentKeys.indexOf(place.key);
	const earlier = at < 0 ? [] : place.recentKeys.slice(0, at).reverse();
	const later = at < 0 ? [] : place.recentKeys.slice(at + 1);
	const lastOfEarlier = (): string | undefined => {
		for (const key of earlier) {
			for (let i = items.length - 1; i >= 0; i--) if (ofTurn(items[i], key)) return idOf(items[i]);
		}
		return undefined;
	};
	const firstOfLater = (): string | undefined => {
		for (const key of later) {
			const found = items.find((item) => ofTurn(item, key));
			if (found) return idOf(found);
		}
		return undefined;
	};
	const anchor = place.startAnchorId && items.some((item) => idOf(item) === place.startAnchorId) ? place.startAnchorId : undefined;
	const earlierEnd = lastOfEarlier();
	if (place.continued) return { afterId: anchor ?? earlierEnd, beforeId: firstOfLater() };
	// The later of the two: the turns before may have landed more after the message came, and items
	// without a key (a line the page added) may sit after their last one.
	const indexOf = (id: string | undefined) => (id === undefined ? -1 : items.findIndex((item) => idOf(item) === id));
	return { afterId: indexOf(anchor) > indexOf(earlierEnd) ? anchor : earlierEnd ?? anchor, beforeId: firstOfLater() };
}

/**
 * A keyed turn's landing, by id: each of the turn's items, in its order,
 * replaces the file's copy (the server's fields by the pick rule) or is
 * inserted after the turn's item before it; the first one, when the file
 * holds nothing of the turn before it, goes where `place` says. A person's
 * message the page saved is only stamped, as keptMessage keeps it. An id the conversation removed on purpose,
 * and a part cut to nothing, go from the file. Nothing else is removed.
 */
export function landTurnItems(file: readonly unknown[], turn: readonly ThreadItem[], place: TurnPlace, removed: ReadonlySet<string>): ThreadItem[] {
	const items = file.filter((item): item is ThreadItem => !!item && typeof item === "object") as ThreadItem[];
	let previous: string | undefined;
	for (const own of turn) {
		const id = idOf(own);
		if (!id) continue;
		const at = items.findIndex((item) => idOf(item) === id);
		if (removed.has(id) || (own.kind === "assistant" && isEmptyCut(own))) {
			if (at >= 0) items.splice(at, 1);
			continue;
		}
		const landed = { ...own, landed: true };
		if (at >= 0) {
			// A person's message the page saved first takes the server's author, the only one there is (keptMessage).
			items[at] = own.kind === "user" ? keptMessage(items[at]!, own) : withServerFields(landed, items[at], true);
		} else if (previous !== undefined) {
			insertNear(items, landed, previous, undefined);
		} else {
			const spot = firstItemPlace(items, place);
			insertNear(items, landed, spot.afterId, spot.beforeId);
		}
		previous = id;
	}
	return dropNoticesBesideKeptCards(items);
}

/**
 * The messages a killed turn had taken, from its running-turn record (each
 * `steered`): a copy a page saved is stamped where it stands (keptMessage);
 * one no page saved goes after the turn's last item so far, where it came,
 * since the record holds no answer parts to place it among. An id the
 * conversation removed on purpose stays out.
 */
export function landTakenMessages(file: readonly ThreadItem[], taken: readonly ThreadItem[], key: string, removed: ReadonlySet<string>): ThreadItem[] {
	const items = [...file];
	const takenIds = new Set(taken.map(idOf));
	for (const own of taken) {
		const id = idOf(own);
		if (!id || removed.has(id)) continue;
		const at = items.findIndex((item) => idOf(item) === id);
		if (at >= 0) {
			items[at] = keptMessage(items[at]!, own);
			continue;
		}
		let last = -1;
		items.forEach((item, index) => { if (ofTurn(item, key) || takenIds.has(idOf(item))) last = index; });
		items.splice(last < 0 ? items.length : last + 1, 0, { ...own, landed: true });
	}
	return items;
}

/** A room line as the conversation stores it: the new room's first line, the old room's, or the quote. */
export function isStoredRoomLine(item: unknown): boolean {
	const kind = readRoomChange((item as { roomChange?: unknown } | null)?.roomChange)?.kind;
	return kind === "started_from" || kind === "started_here" || kind === "quote" || kind === "call_notes";
}

/** A room line as a page was shown it (itemsAsShown): the new room's first line, the old room's, or the quote. */
export function isShownRoomLine(item: unknown): boolean {
	return !!item && typeof item === "object" && (item as ThreadItem).kind === "system" && ["startedFrom", "startedHere", "quote", "callNotes"].some((field) => field in (item as object));
}

/** A line of a scheduled run that had the room to itself: its message, its steps, its answer or why it has none. Only the server writes one, while no page has the room. */
export function isScheduledRunItem(item: unknown): boolean {
	return !!item && typeof item === "object" && idOf(item).startsWith("scheduled-");
}

/**
 * A page save merged with the file by id. Every id the save names as
 * removed, or the conversation removed on purpose lately, goes first. The
 * page's list and order stand; an item the file holds landed takes the
 * server's fields; a landed item the save lacks comes back after the file's
 * item before it. `pageStopCounts(key)`: whether a stop count from the page
 * may shorten that turn's parts. `keepEveryItem`: every item the save lacks
 * comes back, landed or not, as on a shared server, where another page's save
 * is as much the record as this one's. Who sent a message is the file's
 * alone: what a save says of it is dropped, and the file's author stays,
 * with the words and files it was sent with.
 */
export function mergeSaveById(file: readonly unknown[], saved: readonly unknown[], removed: ReadonlySet<string>, pageStopCounts: (key: string) => boolean, keepEveryItem = false, shared?: SharedSave): ThreadItem[] {
	const save = shared ? itemsThatCount(file, saved, shared) : saved;
	const fileItems = file.filter((item): item is ThreadItem => !!item && typeof item === "object") as ThreadItem[];
	// Someone who may only chat changes nothing stored, never writes an item the server names, and adds only the kinds
	// their own page makes: their message, a consult and a question card.
	if (shared?.addOnly) return dropNoticesBesideKeptCards(mergeAddOnly(fileItems, save, removed, shared));
	const landedById = new Map(fileItems.filter(isLanded).map((item) => [idOf(item), item]));
	const storedById = new Map(fileItems.map((item) => [idOf(item), item]));
	const result: ThreadItem[] = save
		.filter((item): item is ThreadItem => !!item && typeof item === "object" && !removed.has(idOf(item)))
		.map(withoutSenderFields)
		.flatMap((item): ThreadItem[] => {
			const stored = storedById.get(idOf(item));
			// A line about a change to the room stays as the server wrote it, whoever saves: the page's copy is it as
			// shown, without the change (a learn's line on the desktop, a note on a shared server).
			if (stored && isRoomChangeLine(stored)) return [stored];
			// A line only the server writes, as a page was shown it, that the file no longer holds was removed there: never back.
			if (!stored && isShownRoomLine(item)) return [];
			if (!shared) return [item];
			const running = shared.running.get(idOf(item));
			if (running) return [running];
			// A stamped message keeps its author, words and files, landed or not.
			if (stored?.kind === "user" && authorField(stored).author) return [inServerWords(item, stored)];
			return stored ? [item] : [reservedOrStamped(item, shared)];
		})
		.map((item) => {
			const landed = landedById.get(idOf(item));
			if (landed) {
				if (landed.kind === "user") return keptMessage(item, landed);
				const key = keyOfId(idOf(item));
				return withServerFields(landed, item, key !== undefined && pageStopCounts(key));
			}
			if (!("landed" in item)) return item;
			const { landed: _ignored, ...rest } = item;
			return rest;
		});
	// Each item of the result stands for one stored item under its id, so a file that holds an id twice, or items with no
	// id, keeps the ones the result doesn't stand for.
	const present = new Set(result.map(idOf));
	const unmatched = new Map<string, ThreadItem[]>();
	for (const item of result) unmatched.set(idOf(item), [...(unmatched.get(idOf(item)) ?? []), item]);
	let lastPlaced: ThreadItem | undefined;
	fileItems.forEach((item, index) => {
		const id = idOf(item);
		const match = unmatched.get(id)?.shift();
		if (match) { lastPlaced = match; return; }
		// A line about a change to the room comes back to a save that lacks it, as a landed item does: another window's save never drops it.
		// So does what a scheduled run said: a page that read the conversation just before the run ended doesn't know it.
		if ((!keepEveryItem && !isLanded(item) && !isRoomChangeLine(item) && !isScheduledRunItem(item)) || removed.has(id)) return;
		const after = lastPlaced === undefined ? -1 : result.indexOf(lastPlaced);
		if (after >= 0) result.splice(after + 1, 0, item);
		else insertNear(result, item, undefined, fileItems.slice(index + 1).map(idOf).find((later) => present.has(later)));
		present.add(id);
		lastPlaced = item;
	});
	return dropNoticesBesideKeptCards(result);
}

/**
 * The items of a save to a shared server that count, whoever saves; the others are left out, and what the file holds
 * under their ids stays. One that isn't an item of a conversation, or whose stored copy isn't (an old file's), counts for
 * nothing. An id the server holds for someone else is theirs: a save adds nothing under it. An item under an id of the
 * server's own form is a copy of the server's: it has the kind the file holds there, else a message's where the server
 * holds one, else the kind a page draws there (SERVER_ID_FORMS), so no item of another kind stands in for one the server
 * made or will make, such as a running answer's next part; the running answer's own ids take the turn's copy. An id counts
 * once.
 */
function itemsThatCount(file: readonly unknown[], saved: readonly unknown[], shared: SharedSave): ThreadItem[] {
	const storedById = new Map(file.map((item) => [idOf(item), item]));
	const taken = new Set<string>();
	return saved.filter((item): item is ThreadItem => {
		if (!isPageItem(item) || taken.has(item.id) || shared.othersHeld.has(item.id)) return false;
		const stored = storedById.get(item.id);
		if (stored !== undefined && !isPageItem(stored)) return false;
		const form = serverFormOf(item.id);
		if (form && !shared.running.has(item.id) && item.kind !== (stored?.kind ?? (shared.held.has(item.id) ? "user" : form[1]))) return false;
		taken.add(item.id);
		return true;
	});
}

/** An item a save adds: the running answer's own as the turn has it, whatever the save says of it; else the save's, a person's message stamped with the saver. */
function reservedOrStamped(item: ThreadItem, shared: SharedSave): ThreadItem {
	const running = shared.running.get(idOf(item));
	if (running) return running;
	return item.kind === "user" ? { ...item, author: shared.saver } : item;
}

/**
 * The old merge's limit in a thread that also holds shared items: an item it
 * brings back goes no later than the first shared item the file holds after
 * that old item, when the merged list has it. `todayIndex` is where the old
 * rule puts it.
 */
export function legacyInsertIndex(merged: readonly unknown[], file: readonly unknown[], legacyId: string, todayIndex: number): number {
	const from = file.findIndex((item) => idOf(item) === legacyId);
	if (from < 0) return todayIndex;
	for (const later of file.slice(from + 1)) {
		if (!isShared(later)) continue;
		const at = merged.findIndex((item) => idOf(item) === idOf(later));
		if (at >= 0) return Math.min(todayIndex, at);
	}
	return todayIndex;
}

/** The text form both sides compare an echo in. */
export const evenedText = (text: string): string => normaliseAssistantText(text);

/** How long after a part ends an equal message that streamed nothing counts as its echo, as on the page (assistant-stream.ts). */
export const ECHO_WINDOW_MS = 30_000;
