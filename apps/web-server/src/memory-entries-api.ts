// The entries API (memory v2, stream D2): the room's memory, entry by entry,
// over HTTP. Every route here is the Memory pane's one request for one action
// — list, add, edit, pin, move, close, delete, restore, delete for good — and every write goes
// through the store, so it carries the same snapshot, event record and
// active-turn rule a Memorize carries. No model is ever involved.
//
// WHILE THE ROOM ANSWERS. On the desktop a note change (add, edit, tick, pin,
// move, archive, restore) is saved at once, as a Remember save is: the answer
// keeps the memory it started with. Delete for good and Forget wait for the
// answer to end, and a shared server refuses every change then, as before. The
// three GETs answer either way and say `readOnly` with the reason instead of
// handing a pane an error where its memory should be. On a room whose file has
// no entry ids yet, a busy read migrates in memory only: cards with ids, a file
// nobody touched.
//
// The routes live under /api/persistent-agents/:id/ beside the room's other
// per-room routes, share their auth, their `{ error, code? }` envelope and
// their remote-route classification, and are registered from room-settings-routes.ts with one
// line next to the maintenance-settings pair.

import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { noteMemoryBack, noteMemoryByHand, noteMemoryChangedByHand } from "./persistent-agent-conversation-model.js";
import { openConversation } from "./room-change-line.js";
import type { MemoryChangesQuery } from "./memory-api.js";
import {
	localDay,
	applyUserEdit,
	archiveIndex,
	entryTokens,
	ENTRY_KINDS,
	findEntryLocation,
	entryBaseId,
	findEntryVersion,
	formatEntryId,
	MEMORY_ACTIVE_ITEMS_TOPIC,
	restoreEntry,
	ISO_DAY,
	NOTE_PARTS,
	sameNoteWords,
	withoutMustKeepMarkers,
	type ArchivedEntry,
	type ArchiveTopicIndexRow,
	type EntryKind,
	type ItemStatus,
	type MemoryDocument,
	type MemoryEntry,
	type MemorySection,
	type MemoryTopic,
	type NoteOrigin,
	isNoteOrigin,
} from "./memory-entries.js";
import { isWay, isWaysTopic, wayMark } from "./ways-of-working.js";
import { linesInAllRooms } from "./all-rooms-notes.js";
import { recentContextSessions } from "./absorb-consolidation.js";
import { summaryPageWords } from "./absorb-summary.js";
import { isSharedServer } from "./server-hooks.js";
import { youOf } from "./your-name.js";
import { requestIdOf } from "./page-request-id.js";
import { forgottenRowKeyOfSave, isForgottenRowKey } from "./persistent-room-tool-policy.js";
import { withRoomSaveLock } from "./memory-commit.js";
import { roomLinesReaderFor } from "./room-from-room.js";
import type { RoomLinesReader, ShownRoom } from "./thread-items-by-id.js";
import { refusedOnceWaited, throwIfRefusedOnceWaited } from "./room-thread-routes.js";
import { messageOfNote } from "./note-message.js";
import { CHAT_DELETE_MOST, CHAT_DELETE_MOST_BYTES, chatDeleteBytes, deleteForGoodLocked, forgetNoteListing, forgetNotes, refuseDeleteAskedOtherwise, refuseDeleteOfOtherWords } from "./forget-note.js";
import { keepAnswersSoFarOutOfLearningLocked } from "./memory-learn.js";
import { comparableNoteText, noteNow, readChangeSaves, type NoteChangeRow } from "./memory-changes.js";
import { moveProgressOf, type MoveProgress } from "./memory-summaries-to-notes.js";
import { FORGET_TOO_MANY_SENTENCE } from "./forget-note-words.js";
import { tellMemoryChanged } from "./memory-changed-frame.js";
import { codeSorter, titleFromNoteWords, withoutTopicNamedBy } from "./memory-placement.js";
import { isScaffoldText } from "./memory-shown-words.js";
import { createPersistentAgentInstance, saveWithOpenConversationCheck } from "./persistent-agents.js";
import { MEMORY_NOTE_MAX_CHARS, MEMORY_TOPIC_NAME_MAX_CHARS, memoryTextHasWords, memoryTopicName, memoryTopicNameProblem, memoryTypedText, topicNameSentence } from "./memory-typed-text.js";
import {
	deleteArchivedEntry,
	findMemoryEditRecord,
	loadMemoryDocument,
	memoryEntryAlreadyInCoreError,
	memoryEntryHistoryError,
	memoryEntryUnknownError,
	memoryRoomBusy,
	MEMORY_ROOM_BUSY_SENTENCE,
	readArchive,
	readArchiveToRewrite,
	writeMemoryDocument,
	type MemoryDocumentLoad,
	type MemoryEditOperation,
	type MemoryWriteOptions,
} from "./memory-entries-store.js";

/** One entry as the pane shows it. The text never carries the metadata line. */
export interface EntryCard {
	id: string;
	section: MemorySection;
	topic: string;
	kind: EntryKind;
	saved: string;
	from?: string;
	pinned: boolean;
	status?: ItemStatus;
	updated?: string;
	refs?: number;
	/** A note copied from another room: that room as this reader is shown it, and the day (room-from-room.ts). */
	copied?: { room: ShownRoom; day: string };
	/** The day the text was learned, which the note's line dates "from the chat" and "per ‹source›" by. */
	learned?: string;
	/** Where the text came from (note-provenance.ts); absent on a note from before. */
	origin?: NoteOrigin;
	/** Her words came from her hand edit: only beside origin "you". */
	edited?: true;
	source?: string;
	/** The day she pinned it. */
	pinnedOn?: string;
	/** The notes it disagrees with: a kept pair's other note, or the pinned note a learn set it beside. */
	disagrees?: string[];
	/** The room follows it, as a way of working (ways-of-working.ts). */
	way?: true;
	/** It says which part of the chat it came from, so the page can ask for that message (note-message.ts). */
	said?: true;
	tokens: number;
	text: string;
}

export interface ArchivedEntryCard extends EntryCard {
	archived: string;
	why: ArchivedEntry["why"];
	/** The day the text was learned and the day it stopped holding, when known: the Archive dates an older value by them. */
	learned?: string;
	until?: string;
	/** The conversation and step that took it out at the person's ask, "<conversation>/<call>". */
	askedIn?: string;
	/** An Undo took it out, not a Forget (ArchivedEntry.undone). */
	undone?: true;
	/** A note in use has this row's id (noteInUseHas): its Delete takes the row alone, and its earlier versions stay. */
	idInUse?: true;
}

export interface MemoryEntryRouteDeps {
	/** The room's own usable-status check, so these routes refuse exactly like their neighbours. */
	usableRoom(idRaw: string): { id: string };
	/** The room routes' error envelope: `{ error, code? }` at the error's own status. */
	errorReply(reply: any, error: unknown): unknown;
	/** One page of the room's memory history, newest first, from the cursor a page before ended on; `changes` reads it as the Memory tab's Changes. */
	history(idRaw: string, before?: string, changes?: MemoryChangesQuery, save?: string): { history: unknown[]; next?: string };
}

const ARCHIVE_PAGE_DEFAULT = 50;
/** The longest search Changes sends: words past it are not read. */
const HISTORY_SEARCH_MAX_CHARS = 200;
const ARCHIVE_PAGE_MAX = 2000;

function entryCard(entry: MemoryEntry, topic: MemoryTopic, rooms?: RoomLinesReader): EntryCard {
	return {
		id: entry.id,
		section: topic.section,
		topic: topic.title,
		kind: entry.kind,
		saved: entry.saved,
		...(entry.from ? { from: entry.from } : {}),
		pinned: entry.pinned,
		...(entry.status ? { status: entry.status } : {}),
		...(entry.updated ? { updated: entry.updated } : {}),
		...(entry.refs !== undefined ? { refs: entry.refs } : {}),
		// With no reader to ask, the room reads as another room: never a name a phone may not see.
		...(entry.copiedFrom && entry.copied ? { copied: { room: rooms?.room(entry.copiedFrom) ?? { is: "another" as const }, day: entry.copied } } : {}),
		...(entry.learned ? { learned: entry.learned } : {}),
		...provenanceFields(entry),
		...(entry.disagrees ? { disagrees: entry.disagrees.split(",") } : {}),
		...(isWay(topic.title, entry) ? { way: true as const } : {}),
		...(entry.parts && entry.origin !== "you" ? { said: true as const } : {}),
		tokens: entryTokens(entry),
		text: entry.text,
	};
}

/**
 * Where a note came from, as its card says it. On a shared server "yours" and
 * "kept by you" would name whoever reads the card, so they stay off it there:
 * whose words a shared room's note came from is for a later step. The marks
 * stay in the file, where they guard her notes all the same.
 */
function provenanceFields(entry: MemoryEntry): Pick<EntryCard, "origin" | "edited" | "source" | "pinnedOn"> {
	const shared = isSharedServer();
	return {
		...(entry.origin && !(shared && entry.origin === "you") ? { origin: entry.origin } : {}),
		...(entry.edited && entry.origin === "you" && !shared ? { edited: true as const } : {}),
		...(entry.source && entry.origin && entry.origin !== "you" && entry.origin !== "chat" ? { source: entry.source } : {}),
		...(entry.pinnedOn && !shared ? { pinnedOn: entry.pinnedOn } : {}),
	};
}

// `standing`: the note is still in memory under this id or another version of it, so the restore route refuses it.
/** Which ids the notes hold, once for a whole archive: it may have thousands of rows. `inUse`: not ticked off (noteInUseHas). */
function notesStanding(doc: MemoryDocument): { versions: Set<string>; inUse: Set<string> } {
	const entries = doc.topics.flatMap((topic) => topic.entries).filter((entry) => entry.id);
	return { versions: new Set(entries.map((entry) => entryBaseId(entry.id))), inUse: new Set(entries.filter((entry) => entry.status !== "done").map((entry) => entry.id)) };
}

function archivedCard(entry: ArchivedEntry, standing: ReturnType<typeof notesStanding>): ArchivedEntryCard {
	return {
		id: entry.id,
		section: entry.section,
		topic: entry.topic,
		kind: entry.kind,
		saved: entry.saved,
		...(entry.from ? { from: entry.from } : {}),
		pinned: entry.pinned,
		...(entry.status ? { status: entry.status } : {}),
		...(entry.updated ? { updated: entry.updated } : {}),
		...(entry.refs !== undefined ? { refs: entry.refs } : {}),
		...provenanceFields(entry),
		tokens: entryTokens(entry),
		text: entry.text,
		archived: entry.archived,
		why: entry.why,
		...(entry.learned ? { learned: entry.learned } : {}),
		...(entry.until ? { until: entry.until } : {}),
		...(entry.askedIn ? { askedIn: entry.askedIn } : {}),
		...(entry.undone ? { undone: true as const } : {}),
		...(entry.why !== "history" && standing.versions.has(entryBaseId(entry.id)) ? { standing: true } : {}),
		...(standing.inUse.has(entry.id) ? { idInUse: true as const } : {}),
	};
}

function cardOf(doc: MemoryDocument, id: string, rooms?: RoomLinesReader): EntryCard {
	const found = findEntryLocation(doc, id);
	if (!found) throw memoryEntryUnknownError();
	return entryCard(found.entry, found.topic, rooms);
}

function topicsPayload(doc: MemoryDocument, rooms?: RoomLinesReader): Array<{ section: MemorySection; title: string; entries: EntryCard[] }> {
	return doc.topics.map((topic) => ({
		section: topic.section,
		title: topic.title,
		// The paragraph a new room starts with is the room's own, wherever a save or a hand has put it.
		entries: topic.entries.filter((entry) => !isScaffoldText(entry.text)).map((entry) => entryCard(entry, topic, rooms)),
	}));
}

/** The summaries Remember saved that are not notes yet, newest first, read-only; none on a shared server, whose Maintain shows them. */
function summariesPayload(doc: MemoryDocument): { summaries?: Array<{ id: string; saved: string; text: string }> } {
	const waiting = isSharedServer() ? [] : recentContextSessions(doc.recentContext);
	return waiting.length > 0 ? { summaries: waiting.map((page) => ({ id: page.checkpointId ?? page.id, saved: page.date, text: summaryPageWords(page) })).reverse() } : {};
}

/** Where the room's move of its older memory stands, while one is owed or unfinished, Memory on or off; never on a shared server. */
function movePayload(id: string): { move?: MoveProgress } {
	const move = moveProgressOf(id);
	return move ? { move } : {};
}

// The same per-topic counts the context render's pointer lines are built from,
// so the pane and the room are looking at one archive, not two summaries of it.
function archivePayload(archive: ArchivedEntry[], doc: MemoryDocument): { count: number; history: number; byTopic: ArchiveTopicIndexRow[] } {
	// `history`: of the rows, the older values kept as history and the replaced texts whose note still stands, none of which can come back.
	const { versions } = notesStanding(doc);
	return { count: archive.length, history: archive.filter((entry) => entry.why === "history" || versions.has(entryBaseId(entry.id))).length, byTopic: Object.values(archiveIndex(archive)) };
}

function badRequest(message: string, code = "memory_bad_request"): Error {
	const error = new Error(message);
	(error as any).statusCode = 400;
	(error as any).code = code;
	return error;
}

export const NOTE_CHANGED_MEANWHILE_CODE = "memory_note_changed_meanwhile";

/**
 * Words typed over a note that says something else by now, from another window or the room itself, are not saved: the
 * later save would win without a word. `over`: the note's words as the person had them before them; a caller that
 * doesn't send it is not checked. Words the note says already are no clash.
 */
function refuseChangedMeanwhile(now: string, over: unknown, text: string): void {
	if (typeof over !== "string" || sameNoteWords(now, over) || sameNoteWords(now, text)) return;
	throw Object.assign(new Error("This note changed meanwhile, so your words weren't saved."), { statusCode: 409, code: NOTE_CHANGED_MEANWHILE_CODE, details: { now } });
}

function itemStatusOf(raw: unknown): ItemStatus {
	const status = String(raw ?? "").trim();
	if (status !== "open" && status !== "done") throw badRequest("An open loop is either open or done.");
	return status;
}

/**
 * The person's words under the one rule (memory-typed-text.ts): every word is
 * kept, and a heading line or a comment becomes plain words instead of the
 * file's structure. Only a note with no words, or one past the limit, is refused.
 */
function requireText(raw: unknown): string {
	const text = typeof raw === "string" ? memoryTypedText(raw).replace(/\s+$/, "").replace(/^(?:[ \t]*\n)+/, "") : "";
	if (!memoryTextHasWords(text)) throw badRequest("An entry needs some text.");
	if (text.length > MEMORY_NOTE_MAX_CHARS) throw badRequest("That entry is too long to keep in memory. Shorten it and try again.");
	return text;
}

/**
 * A topic name: one line, its comment marks gone. A name the person typed as a
 * new topic is refused when it starts with # or is the open-items list's own
 * name; one chosen from the pane's list (the open-items list included) is taken.
 * Only a name the page says was chosen (newTopic false) is taken as chosen.
 */
function requireTopic(raw: unknown, typedNew: boolean): string {
	const topic = memoryTopicName(String(raw ?? ""));
	const problem = memoryTopicNameProblem(topic);
	if (problem && (typedNew || problem !== "reserved")) throw badRequest(topicNameSentence(problem, topic, MEMORY_TOPIC_NAME_MAX_CHARS), "memory_topic_name");
	return topic;
}

export { requestIdOf };

function requireKind(raw: unknown): EntryKind {
	const kind = String(raw ?? "").trim() as EntryKind;
	if (!ENTRY_KINDS.includes(kind)) throw badRequest(`An entry is one of: ${ENTRY_KINDS.join(", ")}.`);
	return kind;
}

/** Her own day, as the page reads it: by the world's clock a note added after midnight in Zurich was from "yesterday". */
const today = localDay;

/**
 * A person's note change while the room answers: saved at once on the desktop, as a Remember save is (memory-apply.ts),
 * since the answer keeps the memory it started with. A shared server refuses it then, as before.
 */
function whileAnswering(): Pick<MemoryWriteOptions, "duringTurn"> {
	return isSharedServer() ? {} : { duringTurn: true };
}

/**
 * What the read-only fields say when the room is mid-turn, and nothing at all
 * when it is not. Reading a memory is never a change to it, so the pane opens
 * either way; what waits while a turn is in flight is delete for good and
 * Forget, and on a shared server every change, and that is what these two
 * fields tell it.
 */
function readOnlyFields(readOnly: boolean): { readOnly: true; reason: string } | Record<string, never> {
	return readOnly ? { readOnly: true, reason: MEMORY_ROOM_BUSY_SENTENCE } : {};
}

/** The entries load for a READ: never a write, read-only while the room is busy. */
function loadForRead(id: string): { load: MemoryDocumentLoad; readOnly: boolean } {
	// Reading never writes: a file without entry ids is migrated in memory for
	// the pane, and the first edit (or the first approved memory update) is what
	// performs the real migration, with its snapshot and its history row.
	return { load: loadMemoryDocument(id, { migrate: "in-memory" }), readOnly: memoryRoomBusy(id) };
}

/**
 * Runs one pane write and, when it changed what a conversation reads while a
 * started conversation is open, says so on its answer, as Memorize and Review
 * do. A refusal is the route's own reply, never an answer to add to.
 */
async function withOpenConversationLine<T>(idRaw: string, save: () => Promise<T>): Promise<T> {
	try {
		createPersistentAgentInstance(idRaw);
	} catch {
		return save();
	}
	let answer: T | undefined;
	const checked = await saveWithOpenConversationCheck(idRaw, async () => {
		answer = await save();
		return {};
	});
	const plain = answer !== null && typeof answer === "object" && Object.getPrototypeOf(answer) === Object.prototype;
	return checked.openConversationKeepsMemory && plain ? ({ ...answer, openConversationKeepsMemory: true } as T) : (answer as T);
}

/** An add as a request sends it, read here; `by`, who adds, is the caller's, never the request's. */
export type MemoryAddInput = { readonly kind?: unknown; readonly topic?: unknown; readonly newTopic?: unknown; readonly text?: unknown; readonly requestId?: unknown };

/**
 * A note the person's own hand just wrote or put under Ways of working is one the room follows. Words that something the
 * room read gave are not made one by a move alone: they are followed once the person has put them in their own.
 */
function byHandAWay(doc: MemoryDocument, id: string): MemoryDocument {
	const found = findEntryLocation(doc, id);
	if (found && isWaysTopic(found.topic.title) && found.entry.kind !== "item" && (found.entry.origin === "you" || found.entry.origin === "chat")) found.entry.way = wayMark(found.entry.text);
	return doc;
}

function toDoWhereItStands(doc: MemoryDocument, id: string): MemoryDocument {
	const found = findEntryLocation(doc, id);
	if (!found) return doc;
	const { entry, topic } = found, toDo = topic.title === MEMORY_ACTIVE_ITEMS_TOPIC;
	if (toDo && entry.kind !== "item") Object.assign(entry, { kind: "item", status: "open" });
	else if (!toDo && entry.kind === "item") {
		entry.kind = "fact";
		delete entry.status;
	}
	return doc;
}

/**
 * A topic the filing by code named by this note's first words goes on being named by them once the note has others:
 * else a cut-off piece of the old words stands over the notes as their heading. `before` is the note as it was.
 */
function topicFollowsItsNote(doc: MemoryDocument, id: string, before: string): MemoryDocument {
	const found = findEntryLocation(doc, id);
	if (!found || found.topic.section !== "Deep Memory" || found.topic.title !== titleFromNoteWords(before)) return doc;
	const title = titleFromNoteWords(found.entry.text);
	const taken = doc.topics.some((topic) => topic !== found.topic && topic.title.toLowerCase() === title.toLowerCase());
	if (/[\p{L}\p{N}]{2}/u.test(title) && !taken && !isWaysTopic(title)) Object.assign(found.topic, { title, heading: `### ${title}` });
	return doc;
}

/**
 * Adds one note to the room's memory, inside the room's save lock (the caller's). The same add sent again, by its
 * request id, after its answer was lost: it landed once, and the answer names that note and who added it. A note sent
 * with no topic field at all (the Memory tab's Add a note) is filed by code: under the topic whose notes share the
 * most words with it, else a topic named by its own first words (memory-placement.ts, codeSorter). An empty topic
 * stays what it was: an open item among the open items, a refusal for any other note.
 * `fromFile`: the file in Files whose words it are, where they aren't the person's own.
 */
export function addMemoryEntry(id: string, body: MemoryAddInput, by?: { readonly person: string; readonly space: string }, fromFile?: string) {
	const kind = requireKind(body.kind);
	const byCode = body.topic === undefined && kind !== "item";
	const typedTopic = byCode ? null : kind === "item" && !String(body.topic ?? "").trim() ? MEMORY_ACTIVE_ITEMS_TOPIC : requireTopic(body.topic, body.newTopic !== false);
	const text = requireText(body.text);
	const requestId = requestIdOf(body.requestId);
	const load = loadMemoryDocument(id, whileAnswering());
	const sent = requestId ? findMemoryEditRecord(id, (record) => record.requestId === requestId && record.entryOperation === "add") : null;
	if (sent?.entryId) {
		const card = findEntryLocation(load.doc, sent.entryId) ? cardOf(load.doc, sent.entryId) : null;
		return { agentId: id, entry: card, budget: load.budget, alreadySaved: true as const, ...(sent.by ? { by: sent.by } : {}) };
	}
	// The id the add is about to take: the document's own counter, which
	// applyUserEdit consumes. Reading it here beats hunting for "the new
	// one" in the result.
	const addedId = formatEntryId(load.doc.nextEntryNumber);
	const topic = typedTopic ?? requireTopic(codeSorter()(load.doc, text), false);
	const next = byHandAWay(applyUserEdit(load.doc, { op: "add", topic, kind, text, saved: today() }).doc, addedId);
	if (fromFile) Object.assign(findEntryLocation(next, addedId)!.entry, { origin: "file" as const, source: fromFile });
	const write = writeMemoryDocument(id, next, { why: "user_edit", snapshotLabel: "edit", operation: "add", entryId: addedId, ...(requestId ? { requestId } : {}), ...(by ? { by } : {}), ...whileAnswering() });
	return { agentId: id, entry: cardOf(next, addedId), budget: write.budget };
}


/** How many undone chat deletes the room keeps the keys of; an older line offers Undo again, and a press adds nothing. */
const UNDONE_IN_CHAT_KEPT = 200;

// The keys of the lines of deletes asked in the chat whose Undo was pressed, oldest first, so a line reads back after a
// reload (forgotten-notes-row.tsx). A file of its own, written under the room's save lock once the notes are back.
function undoneInChatFile(id: string): string {
	return path.join(createPersistentAgentInstance(id).runtimeDir(), "chat-deletes-undone.json");
}

/** The undone lines' keys; none where the file is missing or can't be read, so those lines offer Undo again. */
export function undoneInChat(id: string): string[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(undoneInChatFile(id), "utf-8"));
		return parsed?.schemaVersion === 1 && Array.isArray(parsed.keys) ? parsed.keys.filter((key: unknown): key is string => typeof key === "string") : [];
	} catch {
		return [];
	}
}

function noteUndoneInChat(id: string, key: string): void {
	const keys = [...undoneInChat(id).filter((kept) => kept !== key), key].slice(-UNDONE_IN_CHAT_KEPT);
	fs.mkdirSync(path.dirname(undoneInChatFile(id)), { recursive: true });
	writeFileAtomic(undoneInChatFile(id), JSON.stringify({ schemaVersion: 1, keys }) + "\n");
}

/**
 * Undo under an answer whose step deleted notes at the person's ask (forget-note.ts deleteNotesAskedInChat): the notes
 * the step's result holds, each with its words, topic, kind and pin, go back into memory as new notes, as one save.
 * The erase kept nothing of them, so the words come from the step's result in the chat. `undoOf` is the step's row key
 * and the save's request id: a second press finds the first and adds nothing. A note whose words are in memory again
 * by then is not added a second time; older wordings of a note never come back. A note the step kept shortened
 * (`kept`) comes back whole, with the topic, pin and tick given to the shortened one since, which leaves memory in the
 * same save, with no copy in the archive. The
 * conversation the answer is in tells its model, with the next message there, which notes are back: its chat says deleted.
 */
export function restoreDeletedNotes(id: string, body: { undoOf?: unknown; notes?: unknown }) {
	// A shared server deletes nothing at an ask in the chat, so there is no such step to undo there.
	if (isSharedServer()) throw Object.assign(new Error("Not found."), { statusCode: 404, code: "memory_not_found" });
	// The step's row key (forgottenRowKey).
	const key = typeof body.undoOf === "string" && isForgottenRowKey(body.undoOf) ? body.undoOf : "";
	if (!key) throw badRequest("Name the answer whose notes come back.");
	if (!Array.isArray(body.notes) || body.notes.length === 0 || body.notes.length > CHAT_DELETE_MOST || chatDeleteBytes(body.notes) > CHAT_DELETE_MOST_BYTES) throw badRequest("Name the notes that come back.");
	const asked = body.notes.map((raw) => {
		const note = (raw ?? {}) as { text?: unknown; topic?: unknown; kind?: unknown; pinned?: unknown; kept?: unknown; origin?: unknown; source?: unknown; way?: unknown; saved?: unknown; status?: unknown; updated?: unknown; learned?: unknown; edited?: unknown; parts?: unknown };
		const day = (key: "saved" | "updated" | "learned") => (typeof note[key] === "string" && ISO_DAY.test(note[key]) && note[key] <= today() ? { [key]: note[key] } : {});
		return { text: requireText(note.text), topic: requireTopic(note.topic, false), kind: requireKind(note.kind), pinned: note.pinned === true, ...(isNoteOrigin(note.origin) ? { origin: note.origin } : {}), ...(typeof note.source === "string" ? { source: note.source.replace(/\s+/g, " ").trim().slice(0, 80) } : {}), ...(typeof note.way === "string" ? { way: note.way } : {}), marks: { ...day("saved"), ...day("updated"), ...day("learned"), ...(note.edited === true && note.origin === "you" ? { edited: true as const } : {}), ...(typeof note.parts === "string" && NOTE_PARTS.test(note.parts) ? { parts: note.parts } : {}), ...(note.kind === "item" && note.status === "done" ? { status: "done" as const } : {}) }, ...(note.kept === undefined ? {} : { kept: requireText(note.kept) }) };
	});
	const load = loadMemoryDocument(id, whileAnswering());
	if (findMemoryEditRecord(id, (record) => record.requestId === key && record.entryOperation === "restore")) {
		// A cut after the save may have left the line's key out: the repeat writes it.
		try { noteUndoneInChat(id, key); } catch {}
		return { agentId: id, restored: 0, budget: load.budget, alreadySaved: true as const };
	}
	const inMemory = new Set(load.doc.topics.flatMap((topic) => topic.entries.map((entry) => comparableNoteText(entry.text))));
	let doc = load.doc;
	const back: string[] = [];
	let shortenedOut = 0;
	// Only a note the step's shortening made goes, by its id: where a note with the kept words was there already, the
	// shortening made none, and that older note stays as it is.
	const shortening = findMemoryEditRecord(id, (record) => record.entryOperation === "shorten" && forgottenRowKeyOfSave(record.requestId) === key);
	const made = new Set(shortening?.made ?? []);
	const asMade = made.size === 0 ? [] : readChangeSaves(createPersistentAgentInstance(id)).find((save) => save.saveId === shortening!.memoryEditId)?.changes ?? [];
	for (const note of asked) {
		const { kept } = note;
		if (kept === undefined) continue;
		const shortened = doc.topics.flatMap((topic) => topic.entries).find((entry) => made.has(entry.id) && comparableNoteText(entry.text) === comparableNoteText(kept));
		if (!shortened) continue;
		// Pinned, moved or ticked off since: that was decided about what stays, so the whole note comes back with it.
		const now = noteNow(doc, shortened.id), was = asMade.find((row): row is NoteChangeRow => row.what === "note" && row.id === shortened.id)?.after;
		if (now && was) {
			if (now.topic !== was.topic) note.topic = now.topic;
			if (now.entry.pinned !== was.entry.pinned) note.pinned = now.entry.pinned;
			if ((now.entry.status === "done") !== (was.entry.status === "done")) note.marks.status = now.entry.status === "done" ? "done" : undefined;
		}
		doc = applyUserEdit(doc, { op: "delete", id: shortened.id }).doc;
		inMemory.delete(comparableNoteText(kept));
		shortenedOut += 1;
	}
	for (const note of asked) {
		if (inMemory.has(comparableNoteText(note.text))) continue;
		inMemory.add(comparableNoteText(note.text));
		const addedId = formatEntryId(doc.nextEntryNumber);
		doc = applyUserEdit(doc, { op: "add", topic: note.topic, kind: note.kind, text: note.text, saved: today() }).doc;
		// Back as what it was: a page's words don't return as the person's own, nor a way of working as a plain note.
		const entry = findEntryLocation(doc, addedId)!.entry;
		if (note.origin) entry.origin = note.origin;
		if (note.source) entry.source = note.source;
		if (note.way) entry.way = note.way;
		Object.assign(entry, note.marks);
		if (note.pinned) doc = applyUserEdit(doc, { op: "pin", id: addedId, today: today() }).doc;
		back.push(addedId);
	}
	if (back.length === 0 && shortenedOut === 0) return { agentId: id, restored: 0, budget: load.budget };
	const write = writeMemoryDocument(id, doc, { why: "user_edit", snapshotLabel: "edit", operation: "restore", requestId: key, made: back, ...whileAnswering() });
	// Best effort once the notes are back: without the first, the line offers Undo again after a reload, and a press adds
	// nothing; without the second, the room's rule to look in memory first still holds.
	try { noteUndoneInChat(id, key); } catch {}
	try { noteMemoryBack(id, key.slice(0, key.indexOf("/")), key, back); } catch {}
	return { agentId: id, restored: back.length, budget: write.budget };
}

/** The most places one Forget takes with the note; a longer list is refused whole, never cut. */
const FORGET_ALSO_MAX = 10_000;

/**
 * A note she added, reworded or brought back from Archived notes by hand, told to the room's open conversation with her
 * next message there (cut-answer-note.ts memoryChangedText). Saved already: a failure here tells nothing. A shared server
 * tells nothing, as before.
 */
export function toldByHand(agentId: string, noteId: string): void {
	if (isSharedServer()) return;
	try {
		const open = openConversation(agentId)?.threadId;
		if (open) noteMemoryByHand(agentId, open, noteId);
	} catch {}
}

/**
 * A change by hand that names no note's words to tell (an Undo in the Memory tab's history, the Undo of that Undo, a
 * delete, a move, a tick) that left the room's started open conversation on the memory it began with: on the desktop that conversation's start text is rebuilt before her next message there, which
 * tells the model she changed memory by hand, so the answer no longer says the change waits for a next conversation. Where
 * that can't be noted, and on a shared server, the answer stays as it was.
 */
export function toldChangedByHand<T extends { openConversationKeepsMemory?: true }>(agentId: string, answer: T): T {
	// A refusal sent by the route itself comes back as nothing.
	if (isSharedServer() || !answer?.openConversationKeepsMemory) return answer;
	try {
		const open = openConversation(agentId)?.threadId;
		if (!open) return answer;
		noteMemoryChangedByHand(agentId, open);
	} catch {
		return answer;
	}
	const { openConversationKeepsMemory: _told, ...rest } = answer;
	return rest as T;
}

export function registerMemoryEntryRoutes(app: FastifyInstance, deps: MemoryEntryRouteDeps): void {
	const roomId = (req: any): string => deps.usableRoom(String((req.params as any).id ?? "").trim()).id;
	/** How this request's reader is shown the rooms copied notes came from: a paired phone never sees a room hidden from it. */
	const roomsShownTo = (req: any, id: string): RoomLinesReader => roomLinesReaderFor(id, Boolean(req.exxRemoteDevice));
	// Each write takes the room's save lock (memory-commit.ts), keyed by the id
	// the request names, so it never interleaves with another save of the room.
	// Another window or device, and anything showing these notes, reads them again once the lock is let go; a refused write changed nothing.
	// `changedByHand`: a change that names no note's words to tell (a delete, a move, a tick) reaches the open
	// conversation as an Undo in History does (toldChangedByHand). A pin and a delete for good change nothing it reads.
	const saveLocked = async <T>(req: any, reply: any, save: () => Promise<T>, changedByHand = false): Promise<T> => {
		const idRaw = String((req.params as any).id ?? "");
		const answer = await withRoomSaveLock(idRaw, async () => {
			// Every change here is the room's owner's and editors' to make: a role on a shared server, or a paired device's
			// pairing, can go while the change waits for the lock, so it is read again now, and a change from someone no
			// longer allowed writes nothing.
			const refused = refusedOnceWaited(req, idRaw.trim());
			if (refused) {
				reply.code(refused.status);
				return refused.body as T;
			}
			const saved = await withOpenConversationLine(idRaw, save);
			return changedByHand ? toldChangedByHand(idRaw.trim(), saved as T & { openConversationKeepsMemory?: true }) : saved;
		});
		if (reply.statusCode < 400) tellMemoryChanged(idRaw.trim());
		return answer;
	};
	const entryIdOf = (req: any): string => {
		const id = String((req.params as any).entryId ?? "").trim();
		if (!id) throw memoryEntryUnknownError();
		return id;
	};
	// `askedIn` names the archive row an answer's row took out; a row of that id taken out again since is another, and
	// the press refuses it as gone. A row moved before long call ids were digested holds the whole id, and its line now
	// names it by the digest's key (forgottenRowKeyOfSave).
	const refuseAnotherAsked = (req: any, archive: readonly ArchivedEntry[], entryId: string): void => {
		const askedIn = (req.query as { askedIn?: unknown } | undefined)?.askedIn;
		if (typeof askedIn === "string" && archive.some((entry) => entry.id === entryId && entry.askedIn !== askedIn && forgottenRowKeyOfSave(entry.askedIn) !== askedIn)) throw memoryEntryUnknownError(true);
	};

	app.get("/api/persistent-agents/:id/memory/entries", async (req, reply) => {
		try {
			const id = roomId(req);
			const { load, readOnly } = loadForRead(id);
			return {
				agentId: id,
				budget: load.budget,
				topics: topicsPayload(load.doc, roomsShownTo(req, id)),
				...youOf(id),
				...summariesPayload(load.doc),
				...movePayload(id),
				archive: archivePayload(load.archive, load.doc),
				undoneInChat: undoneInChat(id),
				inAllRooms: linesInAllRooms(id),
				...(load.migrated ? { migrated: true } : {}),
				...readOnlyFields(readOnly),
			};
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	});

	// Newest first, paged by the archived stamp the previous page ended on.
	// Entries sharing a stamp are kept together by paging on id within a day.
	app.get("/api/persistent-agents/:id/memory/archive", async (req, reply) => {
		try {
			const id = roomId(req);
			const query = (req.query ?? {}) as any;
			const limitRaw = Number.parseInt(String(query.limit ?? ""), 10);
			const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(ARCHIVE_PAGE_MAX, limitRaw) : ARCHIVE_PAGE_DEFAULT;
			const before = String(query.before ?? "").trim();
			const standing = notesStanding(loadForRead(id).load.doc);
			const sorted = readArchive(id).sort((a, b) => (b.archived.localeCompare(a.archived) || b.id.localeCompare(a.id)));
			const from = before ? sorted.filter((entry) => `${entry.archived} ${entry.id}` < before) : sorted;
			const page = from.slice(0, limit);
			const next = from.length > page.length && page.length > 0 ? `${page[page.length - 1].archived} ${page[page.length - 1].id}` : undefined;
			return { agentId: id, entries: page.map((entry) => archivedCard(entry, standing)), ...(next ? { next } : {}), ...readOnlyFields(memoryRoomBusy(id)) };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	});

	app.post("/api/persistent-agents/:id/memory/entries", async (req, reply) => saveLocked(req, reply, async () => {
		try {
			const body = (req.body ?? {}) as MemoryAddInput & { undoOf?: unknown; notes?: unknown };
			// Undo under an answer that deleted notes at her ask: they come back as they were in the step's result.
			if (body.undoOf !== undefined) return restoreDeletedNotes(roomId(req), body);
			const added = addMemoryEntry(roomId(req), body);
			if (!("alreadySaved" in added) && added.entry) toldByHand(roomId(req), added.entry.id);
			return added;
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	}));

	// One field per request, exactly as the pane's controls are one action each; but an open item ticked off with its
	// words changed sends both, as one change. Both are checked before either is written.
	app.put("/api/persistent-agents/:id/memory/entries/:entryId", async (req, reply) => saveLocked(req, reply, async () => {
		try {
			const id = roomId(req);
			const entryId = entryIdOf(req);
			const body = (req.body ?? {}) as any;
			const load = loadMemoryDocument(id, whileAnswering());
			const stands = findEntryLocation(load.doc, entryId);
			if (!stands) throw memoryEntryUnknownError();
			const before = stands.entry.text;
			let operation: MemoryEditOperation;
			let next: MemoryDocument;
			if (body.text !== undefined) {
				const text = requireText(body.text);
				refuseChangedMeanwhile(before, body.over, text);
				const status = body.status === undefined ? undefined : itemStatusOf(body.status);
				operation = "edit";
				next = topicFollowsItsNote(byHandAWay(applyUserEdit(load.doc, { op: "edit", id: entryId, text, today: today() }).doc, entryId), entryId, before);
				if (status !== undefined) {
					// Both worked out before the words are written, each then kept as its own change in the history.
					const ticked = applyUserEdit(next, { op: "status", id: entryId, status, today: today() }).doc;
					writeMemoryDocument(id, next, { why: "user_edit", snapshotLabel: "edit", operation, entryId, ...whileAnswering() });
					operation = "status";
					next = ticked;
				}
			} else if (body.pinned !== undefined) {
				if (typeof body.pinned !== "boolean") throw badRequest("Pinned is on or off.");
				operation = body.pinned ? "pin" : "unpin";
				next = applyUserEdit(load.doc, body.pinned ? { op: "pin", id: entryId, today: today() } : { op: "unpin", id: entryId }).doc;
			} else if (body.topic !== undefined) {
				operation = "move";
				next = byHandAWay(toDoWhereItStands(applyUserEdit(load.doc, { op: "move", id: entryId, topic: requireTopic(body.topic, body.newTopic !== false) }).doc, entryId), entryId);
			} else if (body.status !== undefined) {
				const status = itemStatusOf(body.status);
				operation = "status";
				next = applyUserEdit(load.doc, { op: "status", id: entryId, status, today: today() }).doc;
			} else {
				throw badRequest("Nothing to change: send the entry's text, pinned, topic or status.");
			}
			const write = writeMemoryDocument(id, next, { why: "user_edit", snapshotLabel: "edit", operation, entryId, ...whileAnswering() });
			if (body.text !== undefined) toldByHand(id, entryId);
			return { agentId: id, entry: cardOf(next, entryId, roomsShownTo(req, id)), budget: write.budget };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	}, (req.body as { text?: unknown } | null)?.text === undefined));

	// A delete is a demotion to the archive with why=user: nothing a person
	// removes from the core is destroyed, and the archive list can restore it.
	// It may carry the words an open note was changed to (`text`): they are saved
	// first, in the same change, and words that can't be saved archive nothing.
	app.delete("/api/persistent-agents/:id/memory/entries/:entryId", async (req, reply) => saveLocked(req, reply, async () => {
		try {
			const id = roomId(req);
			const entryId = entryIdOf(req);
			const { text: words, over } = (req.body ?? {}) as { text?: unknown; over?: unknown };
			const load = loadMemoryDocument(id, whileAnswering());
			const found = findEntryLocation(load.doc, entryId);
			// A delete sent again after its answer was lost: the note is in the archive already, and the answer says so. One
			// whose words aren't the ones archived is another change, which comes too late: refused, so her words come back.
			const gone = found ? undefined : load.archive.find((entry) => entry.id === entryId && entry.why === "user");
			if (gone && (words === undefined || sameNoteWords(withoutMustKeepMarkers(requireText(words)), gone.text))) return { agentId: id, archived: archivedCard(gone, notesStanding(load.doc)), budget: load.budget, alreadySaved: true };
			if (!found) throw memoryEntryUnknownError();
			const section = found.topic.section;
			const topicTitle = found.topic.title;
			if (words !== undefined) refuseChangedMeanwhile(found.entry.text, over, requireText(words));
			let doc = load.doc;
			if (words !== undefined) {
				// The words are saved before the archive is written: an archive that can't be read refuses here, before
				// they are, so the refusal's "nothing was changed" stays true.
				readArchiveToRewrite(id);
				doc = applyUserEdit(doc, { op: "edit", id: entryId, text: requireText(words), today: today() }).doc;
				writeMemoryDocument(id, doc, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId, ...whileAnswering() });
			}
			const applied = applyUserEdit(doc, { op: "delete", id: entryId });
			if (!applied.archived) throw memoryEntryUnknownError();
			if (section === "Deep Memory") withoutTopicNamedBy(applied.doc, topicTitle, found.entry.text);
			// Before the archive is saved, so the note is never learned back from what the chat said before.
			keepAnswersSoFarOutOfLearningLocked(id, []);
			const write = writeMemoryDocument(id, applied.doc, {
				why: "user_edit",
				snapshotLabel: "edit",
				operation: "delete",
				entryId,
				archiveAppend: [{ entry: applied.archived, why: "user", topic: topicTitle, section }],
				...whileAnswering(),
			});
			return { agentId: id, archived: archivedCard(write.archived[0], notesStanding(applied.doc)), budget: write.budget };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	}, true));

	// A restore may take the room over budget. That is allowed and disclosed:
	// the person asked for this entry back, and the budget line says where the
	// room now stands. A note the core already holds — in this version or
	// another — is not put in beside itself: that is a conflict, with its own
	// sentence, and the archive row stays where it is.
	app.post("/api/persistent-agents/:id/memory/archive/:entryId/restore", async (req, reply) => saveLocked(req, reply, async () => {
		try {
			const id = roomId(req);
			const entryId = entryIdOf(req);
			const load = loadMemoryDocument(id, whileAnswering());
			refuseAnotherAsked(req, load.archive, entryId);
			const archived = load.archive.find((entry) => entry.id === entryId);
			// A restore sent again after its answer was lost: the note is back in memory, and the answer says so.
			const restored = archived ? null : findMemoryEditRecord(id, (record) => record.entryOperation === "restore" && record.entryId === entryId);
			if (restored && findEntryLocation(load.doc, entryId)) return { agentId: id, entry: cardOf(load.doc, entryId, roomsShownTo(req, id)), budget: load.budget, alreadySaved: true };
			if (!archived) throw memoryEntryUnknownError(true);
			if (archived.why === "history") throw memoryEntryHistoryError();
			if (findEntryVersion(load.doc, entryId)) throw memoryEntryAlreadyInCoreError();
			const next = restoreEntry(load.doc, archived);
			const write = writeMemoryDocument(id, next, {
				why: "user_edit",
				snapshotLabel: "edit",
				operation: "restore",
				entryId,
				archiveRemoveIds: [entryId],
				...whileAnswering(),
			});
			toldByHand(id, entryId);
			return { agentId: id, entry: cardOf(next, entryId, roomsShownTo(req, id)), budget: write.budget };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	}));

	// The one way out of the archive: the row is gone, nothing can bring it back
	// and no undo serves it. On the desktop a note goes as Forget erases it, every
	// wording it had, and the history keeps only that it was deleted
	// (deleteForGoodLocked). On a shared server the row leaves the archive alone,
	// and so does a row under the id of a note in use (noteInUseHas), and the
	// history records the delete with the note's first lines. The store
	// refuses a busy room and an unknown row with the sentences every other write uses.
	app.delete("/api/persistent-agents/:id/memory/archive/:entryId", async (req, reply) => saveLocked(req, reply, async () => {
		try {
			const id = roomId(req);
			const entryId = entryIdOf(req);
			refuseAnotherAsked(req, readArchive(id), entryId);
			refuseDeleteOfOtherWords(id, [{ id: entryId, text: (req.body as { over?: unknown } | null)?.over }]);
			// A delete for good sent again after its answer was lost: the row is gone already, and the answer says so.
			const done = findMemoryEditRecord(id, (record) => record.entryOperation === "archive_delete" && record.entryId === entryId);
			if (done && !readArchive(id).some((entry) => entry.id === entryId)) {
				const doc = loadForRead(id).load.doc;
				return { agentId: id, deleted: null, archive: archivePayload(readArchive(id), doc), alreadySaved: true };
			}
			// `inUse=1`: its question said the row goes from the archive alone (the card's idInUse).
			if (!isSharedServer()) refuseDeleteAskedOtherwise(id, [entryId], new Set((req.query as { inUse?: unknown } | undefined)?.inUse === "1" ? [entryId] : []));
			const row = isSharedServer() ? undefined : readArchive(id).find((entry) => entry.id === entryId);
			if (row && deleteForGoodLocked(id, [entryId]).length > 0) {
				const doc = loadForRead(id).load.doc;
				return { agentId: id, deleted: archivedCard(row, notesStanding(doc)), archive: archivePayload(readArchive(id), doc) };
			}
			const result = deleteArchivedEntry(id, entryId);
			const doc = loadForRead(id).load.doc;
			return { agentId: id, deleted: archivedCard(result.deleted, notesStanding(doc)), archive: archivePayload(result.archive, doc) };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	}));

	// Several notes deleted for good in one call, as the panel's Archived notes shows them: rows of the archive, and
	// ticked items. On the desktop each note goes as Forget erases it (deleteForGoodLocked). What is left, every note on
	// a shared server and a row under the id of a note in use, is one save, and a ticked item never passes through the archive on its way, so no Undo of a step
	// between brings it back. A note still in memory and not ticked is never deleted here, and an id no longer found is
	// skipped, so the same call sent again after a lost answer deletes nothing more. Every archive row under a named id
	// goes, since an older archive can hold two rows under one id. An archive that can't be read refuses the call whole,
	// so no note is said to be gone while it stays.
	app.post("/api/persistent-agents/:id/memory/archive/delete", async (req, reply) => saveLocked(req, reply, async () => {
		try {
			const id = roomId(req);
			const asked = (req.body as { ids?: unknown } | null)?.ids;
			if (!Array.isArray(asked) || asked.length === 0 || !asked.every((each): each is string => typeof each === "string")) return reply.code(400).send({ error: "Name the notes to delete.", code: "ids_required" });
			// `inUse`: the ids its question said go from the archive alone (the cards' idInUse). `over`: each note as it showed it.
			const { inUse, over } = req.body as { inUse?: unknown; over?: unknown };
			refuseDeleteOfOtherWords(id, Array.isArray(over) ? over : []);
			if (!isSharedServer()) refuseDeleteAskedOtherwise(id, asked, new Set(Array.isArray(inUse) ? inUse.filter((each): each is string => typeof each === "string") : []));
			const erased = isSharedServer() ? [] : deleteForGoodLocked(id, asked);
			const ids = [...new Set(asked)].filter((each) => !erased.includes(each));
			const archivedRows = readArchiveToRewrite(id).map((entry) => entry.id);
			let { doc } = loadMemoryDocument(id);
			const notesDeletedForGood: NonNullable<MemoryWriteOptions["notesDeletedForGood"]> = [];
			for (const entryId of ids) {
				const found = findEntryLocation(doc, entryId);
				if (found?.entry.status !== "done") continue;
				const { section, title: topic } = found.topic;
				const applied = applyUserEdit(doc, { op: "delete", id: entryId });
				if (!applied.archived) continue;
				doc = applied.doc;
				notesDeletedForGood.push({ entry: applied.archived, topic, section });
			}
			// One id per row, so the save takes each row of it out of the archive and records each.
			const archiveDeleteIds = archivedRows.filter((each) => ids.includes(each));
			const deleted = notesDeletedForGood.length + archiveDeleteIds.length;
			if (deleted > 0) writeMemoryDocument(id, doc, { why: "user_edit", snapshotLabel: "edit", operation: "archive_delete", archiveDeleteIds, notesDeletedForGood });
			return { agentId: id, deleted: erased.length + deleted, archive: archivePayload(readArchive(id), loadForRead(id).load.doc) };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	}));

	// The message a note came from; null where the chat doesn't show it any more.
	app.get("/api/persistent-agents/:id/memory/entries/:entryId/message", async (req, reply) => {
		try {
			const id = roomId(req);
			const found = findEntryLocation(loadForRead(id).load.doc, entryIdOf(req));
			if (!found) throw memoryEntryUnknownError();
			return { message: messageOfNote(id, found.entry) };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	});

	// Forget on a note: what its sheet lists, the note and where its values come up again, unticked. While an answer
	// runs the sheet's Forget waits for it (`readOnly`), as a delete for good does.
	app.get("/api/persistent-agents/:id/memory/entries/:entryId/forget", async (req, reply) => {
		try {
			const id = roomId(req);
			const listing = forgetNoteListing(id, entryIdOf(req));
			if (!listing) throw memoryEntryUnknownError();
			return { ...listing, ...readOnlyFields(memoryRoomBusy(id)) };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	});

	// Forget: the note's words leave everything the room keeps for memory, with the ticked repeats, and no Undo brings
	// them back. forgetNotes takes the save lock itself, so this route never takes it first.
	app.post("/api/persistent-agents/:id/memory/entries/:entryId/forget", async (req, reply) => {
		try {
			const id = roomId(req);
			const entryId = entryIdOf(req);
			const body = (req.body ?? {}) as { alsoIds?: unknown; requestId?: unknown };
			const alsoIds = Array.isArray(body.alsoIds) ? body.alsoIds.filter((value): value is string => typeof value === "string") : [];
			// Never cut: a Forget that took fewer places than were ticked would close the sheet as if all went.
			if (alsoIds.length > FORGET_ALSO_MAX) throw Object.assign(new Error(FORGET_TOO_MANY_SENTENCE), { statusCode: 400, code: "forget_too_many" });
			const requestId = requestIdOf(body.requestId);
			const result = await forgetNotes(id, { noteIds: [entryId], alsoIds, ...(requestId ? { requestId } : {}), stillAllowed: () => throwIfRefusedOnceWaited(req, id) });
			if (!result.erased.includes(entryId)) throw memoryEntryUnknownError();
			return { agentId: id, forgotten: result.erased };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	});

	// The room's history, every save with the rows of the notes it changed, a
	// page at a time: `before` is the `next` the page before answered with.
	// `filter` (all or removed) and `q` read it as the Memory tab's Changes,
	// filtered and searched here, so a match many pages down is found. `save`
	// reads that one save alone, for the line a learn leaves in the chat.
	app.get("/api/persistent-agents/:id/memory/history", async (req, reply) => {
		try {
			const id = roomId(req);
			const query = (req.query ?? {}) as any;
			const before = String(query.before ?? "").trim().slice(0, 200);
			const filter = query.filter === undefined ? undefined : String(query.filter);
			if (filter !== undefined && filter !== "all" && filter !== "removed") throw badRequest("Show all changes or the removed ones.");
			const changes: MemoryChangesQuery | undefined = filter === undefined ? undefined : { filter, q: String(query.q ?? "").slice(0, HISTORY_SEARCH_MAX_CHARS) };
			return { agentId: id, ...deps.history(id, before || undefined, changes, String(query.save ?? "").slice(0, 200) || undefined), ...readOnlyFields(memoryRoomBusy(id)) };
		} catch (e) {
			return deps.errorReply(reply, e);
		}
	});
}
