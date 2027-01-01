// The person edits their last message: the conversation steps back to before
// it with the runtime's own tree move (as failed-prompt-step-back.ts does), so
// the model no longer reads the message or its answer, and the edited text is
// sent in its place. Steps of the removed answer that changed something are
// not undone: the model is told which in a note in front of the edited
// message, so it still knows those files exist, and the step back writes them
// down, so a second edit of the same message tells the model about both.

import { APP_PROMPT_MARK } from "@exxeta/exxperts-runtime";
import { withoutReplyQuotes } from "./reply-quotes.js";
import { defangNoteMarkers, withoutAnswerNote, withoutMemoryChanged, withoutMessageFrom, withoutMessageFromMarkers, withoutRoomNotes } from "./cut-answer-note.js";
import { commandRan } from "./persistent-room-bash-approval.js";
import { answerGoesOn } from "./answer-goes-on.js";
import { connectorCallEnd } from "./connector-call-ends.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { forgottenRowKey, PERSISTENT_ROOM_FORGET_TOOL_NAME } from "./persistent-room-tool-policy.js";
import type { SessionPathSource } from "./session-path-reader.js";
import { withoutSkillNote } from "./skill-pick.js";
import { type MessageAuthor, readMessageAuthor } from "./thread-items-by-id.js";

/** What the edit needs of a room's session. */
interface EditingSession {
	sessionManager: {
		getLeafEntry(): EditEntry | undefined;
		getEntry(id: string): EditEntry | undefined;
		appendCustomEntry(customType: string, data?: unknown): string;
	};
	navigateTree(targetId: string): Promise<{ cancelled: boolean }>;
}

interface EditEntry {
	id: string;
	parentId: string | null;
	type: string;
	customType?: string;
	data?: unknown;
	message?: { role?: string; content?: unknown; toolCallId?: string; isError?: boolean; details?: unknown; stopReason?: string };
}

/** Why an edit was refused: the page puts everything back and says so; `shared`, in its own words (SHARED_ROOM_EDIT_WORDS). */
/** `in-answer`: the message went into a running answer at a step, and that answer goes on after it (takenIntoAnswer). */
export type EditRefusal = "running" | "held" | "no-message" | "not-typed" | "not-shown" | "shortened" | "cancelled" | "not-yours" | "shared" | "in-answer";

/** `ran`: what the replaced answer changed, for the line; `kept`: that and what earlier edits of this message had already left, for the model's note. */
/** `entryId`: the session entry of the message stepped back from, which a learn may have read (memory-learn.ts). */
export type EditStepBack = { ok: true; ran: string[]; kept: string[]; entryId: string } | { ok: false; refused: EditRefusal };

// A summary of the conversation: stepping back past it would leave the paid summary on an abandoned branch.
export const SUMMARY_ENTRY_TYPES: ReadonlySet<string> = new Set(["compaction", "branch_summary"]);

// Written right after every edit's step back, so it sits just before the edited message: what had changed and stays (maybe nothing). Written down, the step back also outlasts a reload: the session file reopens on its last entry.
const EDIT_KEPT = "edit-kept-steps";
// Written right after a person's message on a shared server, naming it by id: who sent it, where no page's save reaches, so an edit goes only to its sender.
// After it, never before: the runtime's cut for a shortening takes in the marks before a message, and one there would split the turn before it in two.
const MESSAGE_AUTHOR = "message-author";
// Written right after a person's message, naming the screen item it shows as: a delete of that item takes exactly this entry.
// After it, as the sender mark, for the same reason.
const SCREEN_ITEM = "screen-item";

export const EDITED_MESSAGE_OPEN = "[EDITED MESSAGE]";
export const EDITED_MESSAGE_CLOSE = "[/EDITED MESSAGE]";

function textOnly(content: unknown): string | undefined {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return undefined;
	if (content.some((part) => (part as { type?: unknown })?.type !== "text")) return undefined;
	return content.map((part) => String((part as { text?: unknown }).text ?? "")).join("");
}

function clip(text: string, max = 60): string {
	const line = text.split("\n")[0]!.trim();
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * How a step ended: with a result, with an error after it ran (a command that
 * failed may have changed things first), cut off while it ran (a connector
 * call the answer's stop or a time limit ended, which may have done part of
 * its work), with an error and nothing run (a refused, missing or failed
 * step), or with no result at all (stopped while it ran). The runtime gives a result to every call it starts, a stopped one
 * included, so a call with no result began only when its message asked for
 * the tools to run; one cut while the model was still writing it never ran.
 */
export type StepEnd = "done" | "ran-and-failed" | "cut-off" | "failed" | "unanswered";

/** What one step changed, in the words of the not-undone line, or nothing for a step that only read or changed nothing. */
export function changedThingOf(name: string, args: unknown, end: StepEnd): string | undefined {
	if (end === "failed") return undefined;
	const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
	const named = (key: string) => (typeof a[key] === "string" && a[key] ? clip(String(a[key])) : "");
	if (name === "write") return `wrote ${named("path") || "a file"}`;
	if (name === "edit") return `edited ${named("path") || "a file"}`;
	if (name === "artifact_write" || name === "artifact_write_html_deck") return `wrote ${named("name") || named("path") || named("title") || "an artifact"}`;
	if (name === "bash" || name === "run_outside_box") return `ran ${named("command") || "a command"}`;
	// Only a connector's own tool acts; listing, searching and describing its tools read.
	if (name === "mcp" && named("tool")) return `used ${named("tool")}${named("server") ? ` (${named("server")})` : ""}${end === "cut-off" ? ", maybe only in part" : ""}`;
	if (name === "delegate_task") return "started a helper";
	return undefined;
}

function stepEndOf(result: EditEntry["message"] | undefined, askedToRun: boolean): StepEnd {
	if (!result) return askedToRun ? "unanswered" : "failed";
	if (!result.isError) return "done";
	if (connectorCallEnd(result.details)) return "cut-off";
	return commandRan(result.details) ? "ran-and-failed" : "failed";
}

/** The notes a forget step deleted, from its result: whole, and kept shortened; none when it took nothing out. */
function notesDeleted(result: EditEntry["message"] | undefined): { whole: number; shortened: number } | undefined {
	const { outcome, deleted } = (result?.isError ? {} : result?.details ?? {}) as { outcome?: unknown; deleted?: unknown };
	if (outcome !== "deleted" || !Array.isArray(deleted) || deleted.length === 0) return undefined;
	const shortened = deleted.filter((note) => typeof (note as { kept?: unknown } | null)?.kept === "string").length;
	return { whole: deleted.length - shortened, shortened };
}

/** What steps changed: the other steps' words, without repeats, and the notes forget steps deleted, counted, since the same words can stand for two deletions. */
interface Changes { things: string[]; forgot: { whole: number; shortened: number } }

function wordsOf({ things, forgot: { whole, shortened } }: Changes): string[] {
	return [
		...things,
		...(whole > 0 ? [`deleted ${whole} ${whole === 1 ? "note" : "notes"} from memory`] : []),
		...(shortened > 0 ? [`deleted words from ${shortened === 1 ? "a note" : `${shortened} notes`} in memory`] : []),
	];
}

function joined(earlier: Changes, later: Changes): Changes {
	return { things: [...new Set([...earlier.things, ...later.things])], forgot: { whole: earlier.forgot.whole + later.forgot.whole, shortened: earlier.forgot.shortened + later.forgot.shortened } };
}

function turnChanges(messages: ReadonlyArray<NonNullable<EditEntry["message"]>>, changed: typeof changedThingOf, undone: (callId: string) => boolean): Changes {
	const results = new Map(messages.filter((message) => message.role === "toolResult" && message.toolCallId).map((message) => [message.toolCallId!, message]));
	const forgot = { whole: 0, shortened: 0 };
	const things = messages.flatMap((message) => {
		if (message.role !== "assistant" || !Array.isArray(message.content)) return [];
		return message.content
			.filter((part: any) => part?.type === "toolCall" && typeof part.name === "string")
			.map((part: any) => {
				const callId = String(part.id ?? "");
				if (part.name !== PERSISTENT_ROOM_FORGET_TOOL_NAME) return changed(String(part.name), part.arguments, stepEndOf(results.get(callId), message.stopReason === "toolUse"));
				const took = undone(callId) ? undefined : notesDeleted(results.get(callId));
				forgot.whole += took?.whole ?? 0;
				forgot.shortened += took?.shortened ?? 0;
				return undefined;
			});
	});
	return { things: [...new Set(things.filter((thing): thing is string => !!thing))], forgot };
}

/**
 * What a turn's steps changed, in order and without repeats, from its messages as the session keeps them; then what its
 * forget steps deleted from memory, counted together, leaving out a step `undone` names by its call (its notes are back).
 */
export function changedThings(messages: ReadonlyArray<NonNullable<EditEntry["message"]>>, changed = changedThingOf, undone: (callId: string) => boolean = () => false): string[] {
	return wordsOf(turnChanges(messages, changed, undone));
}

/** The entry before this one, passing over what carries no words (a model or thinking change, the room's marks), up to a message or a summary. */
function wordsBefore(manager: EditingSession["sessionManager"], entry: EditEntry): { at?: EditEntry; marks: EditEntry[] } {
	const marks: EditEntry[] = [];
	let at = entry.parentId ? manager.getEntry(entry.parentId) : undefined;
	while (at && at.type !== "message" && !SUMMARY_ENTRY_TYPES.has(at.type)) {
		if (at.type === "custom") marks.push(at);
		at = at.parentId ? manager.getEntry(at.parentId) : undefined;
	}
	return { at, marks };
}

function readKept(data: unknown): Changes {
	const { kept, forgot } = (data ?? {}) as { kept?: unknown; forgot?: { whole?: unknown; shortened?: unknown } };
	const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0);
	return {
		things: Array.isArray(kept) ? kept.filter((thing): thing is string => typeof thing === "string" && thing.trim() !== "") : [],
		forgot: { whole: count(forgot?.whole), shortened: count(forgot?.shortened) },
	};
}

/**
 * The newest message the person sent and what came after it, on the
 * session's current path: the entry, the steps that changed things in
 * between, in order and without repeats, and what earlier edits of this
 * message had already left. A prompt the server sent by itself belongs to
 * the answer, not the person. `shortened` when a summary lies between, since
 * stepping back past it would throw the summary away.
 */
function lastMessageOf(manager: EditingSession["sessionManager"], at?: string, undone?: (callId: string) => boolean): { entry?: EditEntry; author?: MessageAuthor; ran: Changes; earlier: Changes; shortened: boolean } {
	const turn: NonNullable<EditEntry["message"]>[] = [];
	let entry = at === undefined ? manager.getLeafEntry() : manager.getEntry(at);
	let earlier = readKept(undefined);
	let author: MessageAuthor | undefined;
	// The room's marks passed on the way back: a message's author mark comes after it.
	const passed: EditEntry[] = entry?.type === "custom" ? [entry] : [];
	while (entry) {
		if (SUMMARY_ENTRY_TYPES.has(entry.type)) return { ran: earlier, earlier, shortened: true };
		const message = entry.type === "message" ? entry.message : undefined;
		const before = wordsBefore(manager, entry);
		if (message?.role === "user" && !before.marks.some((mark) => mark.customType === APP_PROMPT_MARK)) {
			earlier = readKept(before.marks.find((mark) => mark.customType === EDIT_KEPT)?.data);
			const id = entry.id;
			author = readMessageAuthor(passed.find((mark) => mark.customType === MESSAGE_AUTHOR && (mark.data as { for?: unknown } | undefined)?.for === id)?.data);
			break;
		}
		passed.push(...before.marks);
		if (message) turn.unshift(message);
		entry = before.at;
	}
	return { entry, ...(author ? { author } : {}), ran: turnChanges(turn, changedThingOf, undone ?? (() => false)), earlier, shortened: false };
}

/** Who wrote the conversation's newest message, or the newest up to the entry `at`, by its mark: none for a message from before marks, or one past a shortening. */
export function lastMessageAuthor(session: Pick<EditingSession, "sessionManager">, at?: string): MessageAuthor | undefined {
	return lastMessageOf(session.sessionManager, at).author;
}

/**
 * The typed text of a user message as the room shows it, without the notes
 * the room puts in front of it (after a cut, a Stop or an edit, for a
 * skill the person picked, and who sent it), or nothing
 * for one carrying more than the person typed (a file note, a transfer, an
 * image), since only typed text can go back into a box.
 */
export function typedMessageText(content: unknown): string | undefined {
	const sent = sentMessageText(content);
	if (sent === undefined || !sent.trim() || userAuthoredPromptText(sent).trim() !== sent.trim()) return undefined;
	return sent.trim();
}

/** A user message's text as its page sent it, file notes included, without the notes the room puts in front of it; nothing for one with an image. */
export function sentMessageText(content: unknown): string | undefined {
	const wire = textOnly(content);
	return wire === undefined ? undefined : withoutReplyQuotes(withoutMessageFrom(withoutSkillNote(withoutEditNote(withoutAnswerNote(withoutRoomNotes(withoutMemoryChanged(wire)))))));
}

function typedText(entry: EditEntry): string | undefined {
	return typedMessageText(entry.message?.content);
}

/** Whether the conversation's newest message can still be edited: typed text, with no shortening since, that no running answer took in. */
export function lastMessageEditable(session: Pick<EditingSession, "sessionManager"> | null | undefined): boolean {
	const manager = session?.sessionManager;
	if (!manager) return false;
	const { entry, shortened } = lastMessageOf(manager);
	return !shortened && !!entry && !takenIntoAnswer(manager, entry) && typedText(entry) !== undefined;
}

/**
 * Whether her message went into a running answer at a step (steer-route.ts): it stands right after that step, or after
 * other messages taken in at the same step, and the answer goes on after it. Stepping back to before it would cut that
 * answer in two.
 */
function takenIntoAnswer(manager: EditingSession["sessionManager"], entry: EditEntry): boolean {
	let before = wordsBefore(manager, entry).at;
	while (before?.type === "message" && before.message?.role === "user") before = wordsBefore(manager, before).at;
	return before?.type === "message" && answerGoesOn(before.message);
}

/**
 * The saved bubble of the newest message when it cannot be edited (a
 * shortening since; `notThePersons`: a message handed back, or a scheduled
 * run's prompt, which the person never sent), named by its id so that the
 * page holds back only that one, never a message sent after it.
 */
export function notEditableMessageId(session: Pick<EditingSession, "sessionManager"> | null | undefined, items: ReadonlyArray<unknown> | undefined, notThePersons: boolean): string | undefined {
	const bubble = [...(items ?? [])].reverse().find((item) => (item as { kind?: unknown } | null)?.kind === "user") as { id?: unknown } | undefined;
	if (typeof bubble?.id !== "string" || !bubble.id) return undefined;
	return notThePersons || !lastMessageEditable(session) ? bubble.id : undefined;
}

/**
 * Steps the session back to before its newest message, when that message is
 * typed text, reads as `shown` (the bubble the person edited), and no
 * shortening came after it; answers the steps that had changed something,
 * and writes them down with the earlier edits' ones for the next edit.
 * `keptOut`: learning keeps out the answer it replaces, so the note on what
 * that answer did takes the message that carries it out too (editNoteKeptOut). `undone`: the conversation, and the keys
 * of the forget lines whose Undo was pressed (memory-entries-api.ts undoneInChat): those notes are back, so not named.
 */
export async function stepBackForEdit(session: EditingSession, shown: string, who?: MessageAuthor, keptOut = false, undone?: { conversationId: string; keys: readonly string[] }): Promise<EditStepBack> {
	const manager = session.sessionManager;
	const back = undone ? new Set(undone.keys) : undefined;
	const { entry, author, ran, earlier, shortened } = lastMessageOf(manager, undefined, back && ((callId) => back.has(forgottenRowKey(undone!.conversationId, callId))));
	if (shortened) return { ok: false, refused: "shortened" };
	if (!entry) return { ok: false, refused: "no-message" };
	if (takenIntoAnswer(manager, entry)) return { ok: false, refused: "in-answer" };
	// A message that names who sent it is theirs to edit; one from before names nobody and stays open to an edit.
	if (author && (author.person !== who?.person || author.space !== who?.space)) return { ok: false, refused: "not-yours" };
	const typed = typedText(entry);
	if (typed === undefined) return { ok: false, refused: "not-typed" };
	// A message sent with who sent it lost the brackets of any such line of its own (withMessageFrom); the bubble kept them.
	if (withoutMessageFromMarkers(typed) !== withoutMessageFromMarkers(shown.trim())) return { ok: false, refused: "not-shown" };
	const moved = await session.navigateTree(entry.id);
	if (moved.cancelled) return { ok: false, refused: "cancelled" };
	const kept = joined(earlier, ran);
	const forgot = kept.forgot.whole + kept.forgot.shortened > 0 ? { forgot: kept.forgot } : {};
	// A custom entry never reaches the model; the next message's note and the next edit read it back.
	manager.appendCustomEntry(EDIT_KEPT, { kept: kept.things, ...forgot, ...(keptOut ? { out: true } : {}) });
	return { ok: true, ran: wordsOf(ran), kept: wordsOf(kept), entryId: entry.id };
}

/**
 * What the next message's note names: the steps an edit's step back wrote
 * down, while no message has come after it. So the edited message carries
 * them, and so does the same text sent again after a failed attempt handed
 * it back.
 */
export function keptBeforeNextMessage(session: Pick<EditingSession, "sessionManager"> | null | undefined): string[] {
	return wordsOf(readKept(keptMarkBeforeNextMessage(session)));
}

/** Whether the next message's note tells of what an answer learning keeps out did (stepBackForEdit's `keptOut`). */
export function editNoteKeptOut(session: Pick<EditingSession, "sessionManager"> | null | undefined): boolean {
	const mark = keptMarkBeforeNextMessage(session);
	return wordsOf(readKept(mark)).length > 0 && (mark as { out?: unknown } | undefined)?.out === true;
}

function keptMarkBeforeNextMessage(session: Pick<EditingSession, "sessionManager"> | null | undefined): unknown {
	const manager = session?.sessionManager;
	let at = manager?.getLeafEntry();
	while (manager && at && at.type !== "message" && !SUMMARY_ENTRY_TYPES.has(at.type)) {
		if (at.type === "custom" && at.customType === EDIT_KEPT) return at.data;
		at = at.parentId ? manager.getEntry(at.parentId) : undefined;
	}
	return undefined;
}

/** Whether a saved entry is the mark that the prompt after it is the server's own, not the person's. */
export function isAppPromptMark(entry: { type?: string; customType?: string }): boolean {
	return entry.type === "custom" && entry.customType === APP_PROMPT_MARK;
}

/** Marks a person's message as `author`'s once the session has written it, as its newest entry; false when the newest entry is not `message`. */
export function markMessageAuthor(session: Pick<EditingSession, "sessionManager">, message: unknown, author: MessageAuthor, resent?: string): boolean {
	const saved = session.sessionManager.getLeafEntry();
	if (!saved || saved.type !== "message" || saved.message !== message) return false;
	// A held message sent again names its held copy (`resent`): the proof it landed (room-held-words.ts settleResending).
	session.sessionManager.appendCustomEntry(MESSAGE_AUTHOR, { person: author.person, space: author.space, for: saved.id, ...(resent ? { resent } : {}) });
	return true;
}

/** The id of the person's message once the session has written it as its newest entry; none when the newest entry is another. */
export function savedMessageEntryId(session: Pick<EditingSession, "sessionManager">, message: unknown): string | undefined {
	const saved = session.sessionManager.getLeafEntry();
	return saved?.type === "message" && saved.message === message ? saved.id : undefined;
}

/** Marks the message entry `entryId` as the one the screen shows as `itemId`, so a delete of that item finds it (forget-messages.ts). */
export function markScreenItem(session: Pick<EditingSession, "sessionManager">, entryId: string, itemId: string): void {
	session.sessionManager.appendCustomEntry(SCREEN_ITEM, { item: itemId, for: entryId });
}

/** The screen item a mark names, with the entry it is for; none for any other entry. */
export function readScreenItemMark(entry: { type?: string; customType?: string; data?: unknown }): { item: string; for: string } | undefined {
	if (entry.type !== "custom" || entry.customType !== SCREEN_ITEM) return undefined;
	const { item, for: entryId } = (entry.data ?? {}) as { item?: unknown; for?: unknown };
	return typeof item === "string" && item && typeof entryId === "string" && entryId ? { item, for: entryId } : undefined;
}

/** The held copies the messages on the conversation's path were sent again from, as their sender marks name them. */
export function resentOnPath(manager: { getBranch(): Array<{ type: string; customType?: string; data?: unknown }> }): Set<string> {
	const ids = new Set<string>();
	for (const entry of manager.getBranch()) {
		const resent = entry.type === "custom" && entry.customType === MESSAGE_AUTHOR ? (entry.data as { resent?: unknown } | undefined)?.resent : undefined;
		if (typeof resent === "string" && resent) ids.add(resent);
	}
	return ids;
}

/** Marks the next prompt as the server's own, so an edit after it goes to the person's message before it. */
export function markAppPrompt(session: Pick<EditingSession, "sessionManager">): void {
	session.sessionManager.appendCustomEntry(APP_PROMPT_MARK, {});
}

/** The line the room shows where the replaced answer was, when steps of it had changed something: the page shows it live and the new turn's landing saves it, under one id. */
export interface NotUndoneLine { id: string; text: string }

export function notUndoneLine(turnKey: string, ran: readonly string[]): NotUndoneLine | undefined {
	if (ran.length === 0) return undefined;
	return { id: `edit-ran-${turnKey}`, text: `Done before your edit and not undone: ${ran.join(", ")}.` };
}

/** The note in front of the edited message, or nothing when no step of a removed answer changed anything. */
export function editNoteText(kept: readonly string[]): string {
	if (kept.length === 0) return "";
	const list = defangNoteMarkers(kept.join(", "));
	return [EDITED_MESSAGE_OPEN, `The person edited their last message. The earlier answer was removed, but these steps had already run and their effects remain: ${list}.`, EDITED_MESSAGE_CLOSE].join("\n");
}

/** The edited message as the model gets it. */
export function withEditNote(kept: readonly string[], message: string): string {
	const note = editNoteText(kept);
	return note ? `${note}\n\n${message}` : message;
}

/** The message without the note `withEditNote` put in front of it; any other text comes back as it is. */
export function withoutEditNote(text: string): string {
	if (!text.startsWith(`${EDITED_MESSAGE_OPEN}\n`)) return text;
	const close = `\n${EDITED_MESSAGE_CLOSE}\n\n`;
	const end = text.indexOf(close);
	return end < 0 ? text : text.slice(end + close.length);
}

/**
 * The saved messages on the session path that the server sent with the line
 * naming who sent them (withMessageFrom): a message with its sender's mark,
 * once the path up to it holds the marks of more than one person, as
 * room-socket.ts decides when it sends one (severalWrote). Only a shared
 * server marks who sent a message, so on the desktop there are none.
 */
export function messagesWithSenderLine(session: SessionPathSource): ReadonlySet<unknown> {
	const branch = session.getBranch() as unknown as EditEntry[];
	const senderOf = new Map<string, string>();
	for (const entry of branch) {
		const author = entry.customType === MESSAGE_AUTHOR ? readMessageAuthor(entry.data) : undefined;
		const id = (entry.data as { for?: unknown } | undefined)?.for;
		if (author && typeof id === "string") senderOf.set(id, JSON.stringify([author.space, author.person]));
	}
	const people = new Set<string>();
	const lined = new Set<unknown>();
	for (const entry of branch) {
		const sender = entry.type === "message" ? senderOf.get(entry.id) : undefined;
		if (!sender) continue;
		people.add(sender);
		if (people.size > 1) lined.add(entry.message);
	}
	return lined;
}

/** An edit as the prompt frame names it: the bubble's id and the text it showed. */
export interface EditFrame { replaces: string; text: string }

export function readEditFrame(raw: unknown): EditFrame | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { replaces, text } = raw as { replaces?: unknown; text?: unknown };
	if (typeof replaces !== "string" || !replaces || replaces.length > 200 || typeof text !== "string" || !text.trim()) return undefined;
	return { replaces, text };
}

/**
 * The thread items the edit replaces: the edited bubble and its answer, up to
 * the next message, or none when the file lacks it. The next message is the
 * edited text itself once the page has saved it, and it stays.
 */
export function replacedItemIds(items: ReadonlyArray<unknown>, bubbleId: string): string[] {
	const isUser = (item: unknown) => (item as { kind?: unknown } | null)?.kind === "user";
	const idOf = (item: unknown) => String((item as { id?: unknown } | null)?.id ?? "");
	const at = items.findIndex((item) => isUser(item) && idOf(item) === bubbleId);
	if (at < 0) return [];
	const next = items.findIndex((item, index) => index > at && isUser(item));
	return items.slice(at, next < 0 ? undefined : next).map(idOf).filter(Boolean);
}
