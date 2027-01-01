// Forget on a note: the note's words leave everything the room keeps for memory, every wording it ever had, by id
// and, for rows from before ids, by exact wording. The places are one list (room-word-places.ts); this module
// gathers the wordings, runs the erase over that list, and keeps one history row with who and when, never the words.
// Words already in a conversation stay there: forgetting that conversation is what removes them.
//
// It runs as one save (memory-commit.ts): an intent of kind "forget-note" holding the ids and the erase's scope, gathered
// once before anything is erased, then the erase, then the history row, then the intent cleared. A kill anywhere is
// finished by the next settle, which runs the whole erase again with that stored scope, never with what the cut left;
// an erase is never undone. While one waits, every memory save is refused, another Forget included (memory-commit.ts
// refuseWhileForgetWaits), so the note's words never change under the stored scope and it is never replaced. The
// erase raises the room's change count first, so a Memorize, Review or Remember that read the note is discarded whole
// and never saves.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

import { DELETE_CHANGED_SENTENCE, DELETE_EARLIER_CONVERSATION_SENTENCE, DELETE_NOT_FINISHED_SENTENCE, FORGET_EARLIER_CONVERSATION_SENTENCE, FORGET_NOT_FINISHED_SENTENCE } from "./forget-note-words.js";
import { comparableNoteText, pagesOf } from "./memory-changes.js";
import { forgottenInArchive, keepPlacesForgotten } from "./forgotten-by-hand.js";
import { clearCommitIntent, refuseWhileForgetWaits, registerCommitSettler, withRoomSaveLock, writeCommitIntent } from "./memory-commit.js";
import { tellMemoryChanged } from "./memory-changed-frame.js";
import { applyUserEdit, entryBaseId, findEntryLocation, formatEntryId, localDay, type MemoryDocument, type MemoryEntry, withoutMustKeepMarkers } from "./memory-entries.js";
import { assertMemoryWriteAllowed, findMemoryEditRecord, loadMemoryDocument, memoryBudgetState, readMemoryDocument, recordForgottenNotesLocked, shortRandomId, slugTimestamp, writeMemoryDocumentInSave, type MemoryEditEventRecord } from "./memory-entries-store.js";
import { keepAnswersSoFarOutOfLearningLocked } from "./memory-learn.js";
import { codeSorter, namedByWhatWent } from "./memory-placement.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { raiseRoomChangeCountLocked } from "./room-change-count.js";
import { settleRoom } from "./room-settle.js";
import { wordsTakenOut } from "./words-taken-out.js";
import { holdsValue, isNoteId, noteValuesLocked, notesOfStoredScope, ROOM_WORD_PLACES, startTextsForgetCantChange, storedEraseScopeLocked, type StoredEraseScope, wordingsOfNoteLocked, wordingsOfNotesLocked, wordingsOfPagesLocked } from "./room-word-places.js";

/** Every wording the note ever had: by id first, by exact wording for rows from before ids. */
export interface NoteToErase {
	id: string;
	wordings: readonly string[];
	/**
	 * A base id taken alone, never with the older texts it would take (room-word-places.ts noteIdIn): one of them is in
	 * use. Like an older text's own id, its wordings also go from the rows of the same note that hold them.
	 */
	exact?: true;
}

export interface NoteEraseResult {
	erased: string[];
	missing: string[];
}

/** Who forgot, on a shared server: kept on the history row with when. */
export interface ForgetBy {
	person: string;
	space: string;
}

// --- gathering ----------------------------------------------------------------------------

/** Locked. Every wording each note ever had, gathered from the notes, the archive, the whole-file copies and the change rows, for eraseNotesLocked; missing ids are left out. A page's id gathers every text that page has had. */
export function noteWordingsLocked(agentId: string, noteIds: readonly string[]): NoteToErase[] {
	const out: NoteToErase[] = [];
	const ids = [...new Set(noteIds.map((raw) => String(raw ?? "").trim()).filter(Boolean))];
	const noteWordings = wordingsOfNotesLocked(agentId, ids.filter(isNoteId));
	const pageWordings = wordingsOfPagesLocked(agentId, ids.filter((id) => !isNoteId(id)));
	for (const id of ids) {
		const wordings = (isNoteId(id) ? noteWordings.get(id) : pageWordings.get(id)) ?? [];
		if (wordings.length > 0) out.push({ id, wordings });
	}
	return out;
}

// --- the erase ----------------------------------------------------------------------------

/** Locked. The erase itself, for a caller already inside its own save: raises the change count, and takes every wording out of every place in ROOM_WORD_PLACES that has eraseNotes. Synchronous from start to end. */
export function eraseNotesLocked(agentId: string, notes: readonly NoteToErase[]): NoteEraseResult {
	const room = createPersistentAgentInstance(agentId).agentId;
	raiseRoomChangeCountLocked(room);
	recordForgottenNotesLocked(room, notes.filter((note) => isNoteId(note.id)).map((note) => note.id), new Date().toISOString());
	for (const place of ROOM_WORD_PLACES) place.eraseNotes?.(room, notes);
	return { erased: notes.map((note) => note.id), missing: [] };
}

// --- later repeats --------------------------------------------------------------------------

export interface ForgetRepeatNote {
	id: string;
	text: string;
	topic: string;
}

/** One value of the note found again elsewhere, with every place it comes up. */
export interface ForgetRepeatGroup {
	value: string;
	notes: ForgetRepeatNote[];
	archived: ForgetRepeatNote[];
	pages: Array<{ id: string; title: string }>;
}

export interface ForgetNoteListing {
	agentId: string;
	note: { id: string; text: string };
	groups: ForgetRepeatGroup[];
	/** A Memorize folded the note from a waiting conversation: that page's other sentences may still say what it said. */
	memorizedFromPage: boolean;
	/** The note came from a chat, so the sheet says that chat stays; a note typed in by hand has none. */
	fromChat: boolean;
}

/**
 * The note and where its values come up again: other notes, archived notes and waiting conversations' pages, found by
 * exact text, grouped by value. Its own older wordings are not repeats: they go with it. Null when the note is gone.
 */
export function forgetNoteListing(agentId: string, noteId: string): ForgetNoteListing | null {
	const load = loadMemoryDocument(agentId, { migrate: "in-memory" });
	const entry = load.doc.topics.flatMap((topic) => topic.entries).find((candidate) => candidate.id === noteId);
	if (!entry) return null;
	const text = entry.text;
	const own = (id: string) => entryBaseId(id) === noteId;
	const notes = load.doc.topics.flatMap((topic) => topic.entries.filter((entry) => entry.id && !own(entry.id)).map((entry) => ({ id: entry.id, text: entry.text, topic: topic.title })));
	const archived = load.archive.filter((entry) => !own(entry.id)).map((entry) => ({ id: entry.id, text: entry.text, topic: entry.topic }));
	const pages = [...pagesOf(load.doc.recentContext)].map(([id, page]) => ({ id, title: page.title, text: page.text }));
	const { values, sourcePageIds } = noteValuesLocked(agentId, [{ id: noteId, wordings: [text, ...wordingsOfNoteLocked(agentId, noteId)] }]);
	const groups: ForgetRepeatGroup[] = [];
	for (const value of values) {
		const group: ForgetRepeatGroup = {
			value,
			notes: notes.filter((note) => holdsValue(note.text, [value])),
			archived: archived.filter((note) => holdsValue(note.text, [value])),
			pages: pages.filter((page) => holdsValue(page.text, [value])).map(({ id, title }) => ({ id, title })),
		};
		if (group.notes.length + group.archived.length + group.pages.length > 0) groups.push(group);
	}
	// A value inside a longer one that comes up in the very same places ("4471" in "NW-4471") is not listed again.
	const places = (group: ForgetRepeatGroup) => [...group.notes, ...group.archived, ...group.pages].map((hit) => hit.id).sort().join(" ");
	const listed = groups.filter((group) => !groups.some((other) => other.value.length > group.value.length && holdsValue(other.value, [group.value]) && places(other) === places(group)));
	return { agentId, note: { id: noteId, text }, groups: listed, memorizedFromPage: sourcePageIds.size > 0, fromChat: Boolean(entry.parts) || entry.origin === "chat" || sourcePageIds.size > 0 };
}

// --- the save -------------------------------------------------------------------------------

/** A note erase in flight: ids, times, and the scope it erases, which holds the notes' words until it is cleared. */
interface ForgetNoteIntent {
	writeId: string;
	ids: string[];
	at: string;
	eventRecordRelPath: string;
	requestId?: string;
	by?: ForgetBy;
	/**
	 * True for the archive's Delete, which erases as Forget does: its history row says a note was deleted. It names no
	 * topic, since a topic can be named after the note's own words. Absent for Forget.
	 */
	archiveDelete?: true;
	/**
	 * True for a delete the person asked for in the chat (deleteNotesAskedInChat): its history row says notes were
	 * deleted there, and its request id is the step's row key. Absent otherwise.
	 */
	askedInChat?: true;
	/**
	 * The notes a delete asked for in the chat keeps shortened (deleteNotesAskedInChat): each old note's topic and marks
	 * with the words that stay, saved as new notes once the erase is done, so a cut between the two ends with both at the
	 * settle. Absent otherwise.
	 */
	shortened?: ShortenedNote[];
	/** The room's budget as the Forget began, read before the intent: the save itself reads no settings. */
	budget?: { budgetTokens: number; reviewTargetTokens: number; overBudget: boolean };
	/**
	 * What the erase takes, gathered once before anything was erased: a run a cut stopped is finished with these words,
	 * since the places that taught some of them may be gone. It holds the notes' words, so the file is written as the
	 * notes file is, read by nothing but this module, and cleared last.
	 */
	scope: StoredEraseScope;
}

/** The history row: who and when, the ids, no words. */
function writeForgetRecord(agentId: string, intent: ForgetNoteIntent): void {
	const instance = createPersistentAgentInstance(agentId);
	const file = path.join(instance.rootDir, intent.eventRecordRelPath);
	if (fs.existsSync(file)) return;
	const budget = intent.budget ?? { budgetTokens: 0, reviewTargetTokens: 0, overBudget: false };
	const notes = intent.ids.filter(isNoteId);
	const record: MemoryEditEventRecord = {
		schemaVersion: 1,
		operation: "memory_edit",
		kind: "forget",
		agentId: instance.agentId,
		memoryEditId: intent.writeId,
		approvedAt: intent.at,
		...(notes[0] ? { entryId: notes[0] } : {}),
		entryOperation: intent.archiveDelete ? "archive_delete" : intent.askedInChat ? "delete" : "forget",
		...(intent.requestId ? { requestId: intent.requestId } : {}),
		...(intent.by ? { by: { person: intent.by.person, space: intent.by.space } } : {}),
		forgotten: { notes, pages: intent.ids.filter((id) => !isNoteId(id)) },
		paths: {
			updatedL1bRelPath: instance.rootRelativePath(instance.l1bCurrentPath(instance.readAgentJson())),
			eventRelPath: intent.eventRecordRelPath,
		},
		budget: {
			budgetTokens: budget.budgetTokens,
			reviewTargetTokensBefore: budget.reviewTargetTokens,
			reviewTargetTokensAfter: budget.reviewTargetTokens,
			overBudgetBefore: budget.overBudget,
			overBudgetAfter: budget.overBudget,
		},
	};
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, JSON.stringify(record, null, 2) + "\n");
}

/** Runs the erase an intent names with the scope it stored, and writes its row; safe to run again, since each place counts what is already gone as done. */
function finishForget(agentId: string, intent: ForgetNoteIntent): NoteEraseResult {
	const result = eraseNotesLocked(agentId, notesOfStoredScope(intent.scope));
	writeForgetRecord(agentId, intent);
	saveShortenedLocked(agentId, intent);
	return result;
}

/** A note kept shortened: the topic it was in, and the old note with the words that stay (its id is the save's to give). */
interface ShortenedNote {
	topic: string;
	entry: MemoryEntry;
}

/**
 * The notes kept shortened, added to a copy of `doc` as new notes, each in its old topic with its old kind, pin and where
 * it came from. Answers the copy and the ids added. Run on the memory before the erase too, so a note its save would
 * refuse is refused before anything is erased (deleteNotesAskedInChat). `taken`: the wordings the erase took.
 */
function withShortenedNotes(doc: MemoryDocument, shortened: readonly ShortenedNote[], taken: readonly string[] = []): { doc: MemoryDocument; ids: string[] } {
	const today = localDay();
	const ids: string[] = [];
	// Words already in memory are not added twice: a cut inside this save may have left it landed but not yet recorded.
	const inMemory = new Set(doc.topics.flatMap((topic) => topic.entries.map((entry) => comparableNoteText(entry.text))));
	// The erase takes a topic it empties. One whose name tells what was taken out doesn't come back for the kept words:
	// they are filed as a new note is. Any other is theirs again.
	const place = codeSorter();
	for (const { topic, entry } of shortened) {
		if (inMemory.has(comparableNoteText(entry.text))) continue;
		const id = formatEntryId(doc.nextEntryNumber);
		const home = doc.topics.some((each) => each.title === topic) || !namedByWhatWent(topic, taken, entry.text) ? topic : place(doc, entry.text);
		doc = applyUserEdit(doc, { op: "add", topic: home, kind: entry.kind, text: entry.text, saved: entry.saved }).doc;
		const added = findEntryLocation(doc, id)?.entry;
		if (!added) continue;
		const { id: _id, text: _text, refs: _refs, disagrees: _disagrees, tried: _tried, summary: _summary, ...marks } = entry;
		Object.assign(added, marks, { updated: today });
		ids.push(id);
	}
	return { doc, ids };
}

/**
 * After the erase, in the same save's span: the notes an intent keeps shortened go back as new notes
 * (withShortenedNotes), as one save named by the intent's request id. Safe to run again: a save of that name already
 * there adds nothing.
 */
function saveShortenedLocked(agentId: string, intent: ForgetNoteIntent): void {
	const key = intent.requestId;
	if (!intent.shortened?.length || !key) return;
	if (findMemoryEditRecord(agentId, (record) => record.requestId === key && record.entryOperation === "shorten")) return;
	const { doc, ids } = withShortenedNotes(readMemoryDocument(agentId), intent.shortened, intent.scope.notes.flatMap((note) => note.wordings));
	if (ids.length === 0) return;
	writeMemoryDocumentInSave(agentId, doc, { why: "user_edit", snapshotLabel: "edit", operation: "shorten", requestId: key, made: ids, ...(ids.length === 1 ? { entryId: ids[0] } : {}), ...(intent.by ? { by: intent.by } : {}) }, { withinForget: true });
}

registerCommitSettler("forget-note", (agentId, roomDir, intent: ForgetNoteIntent) => {
	if (Array.isArray(intent?.ids) && typeof intent.writeId === "string" && typeof intent.eventRecordRelPath === "string" && Array.isArray(intent.scope?.notes)) finishForget(agentId, intent);
	clearCommitIntent(roomDir, "forget-note");
});

/** A Forget or an archive Delete that did not finish, as the person reads it; the cause goes to the log by its kind alone. */
function notFinished(room: string, error: unknown, deleting = false): Error {
	console.error(`[forget-note] the erase in ${room} did not finish: ${(error as NodeJS.ErrnoException)?.code ?? (error as Error)?.name ?? "Error"}`);
	return Object.assign(new Error(deleting ? DELETE_NOT_FINISHED_SENTENCE : FORGET_NOT_FINISHED_SENTENCE), { statusCode: 500, code: "forget_not_finished" });
}

/**
 * Locked and synchronous, after the room was settled and the notes gathered: the erase as one save. The scope is
 * gathered once and checked in the same synchronous stretch as the erase, so no write lands between; then the
 * "forget-note" intent holding it, the erase, the history row and the intent cleared. Answers the ids erased and the
 * save's id.
 */
function eraseAsOneSave(room: string, found: readonly NoteToErase[], request: { requestId?: string; by?: ForgetBy; archiveDelete?: ForgetNoteIntent["archiveDelete"]; askedInChat?: ForgetNoteIntent["askedInChat"]; shortened?: ShortenedNote[]; beforeIntent?: () => void; afterErase?: () => void; conversationIds?: readonly string[] }): { ids: string[]; writeId: string } {
	const deleting = request.archiveDelete === true;
	let scope: StoredEraseScope;
	let unreachable: number;
	try {
		scope = storedEraseScopeLocked(room, found, request.askedInChat === true);
		unreachable = startTextsForgetCantChange(room, notesOfStoredScope(scope));
	} catch (error) {
		throw notFinished(room, error, deleting);
	}
	if (unreachable > 0) throw Object.assign(new Error(deleting ? DELETE_EARLIER_CONVERSATION_SENTENCE : FORGET_EARLIER_CONVERSATION_SENTENCE), { statusCode: 409, code: "forget_earlier_conversation" });
	const now = new Date();
	const writeId = `forget_${slugTimestamp(now)}_${shortRandomId()}`;
	const instance = createPersistentAgentInstance(room);
	const budget = memoryBudgetState(room, loadMemoryDocument(room, { migrate: false }).doc);
	const intent: ForgetNoteIntent = {
		writeId,
		ids: found.map((note) => note.id),
		at: now.toISOString(),
		eventRecordRelPath: instance.rootRelativePath(instance.memoryEditEventRecordPath(writeId)),
		...(request.requestId ? { requestId: request.requestId } : {}),
		...(request.by ? { by: { person: request.by.person, space: request.by.space } } : {}),
		...(request.archiveDelete ? { archiveDelete: request.archiveDelete } : {}),
		...(request.askedInChat ? { askedInChat: request.askedInChat } : {}),
		...(request.shortened?.length ? { shortened: request.shortened } : {}),
		budget: { budgetTokens: budget.budgetTokens, reviewTargetTokens: budget.reviewTargetTokens, overBudget: budget.overBudget },
		scope,
	};
	// Before the erase, so the notes are never learned back from what the chat said before.
	try {
		keepAnswersSoFarOutOfLearningLocked(room, request.conversationIds ?? []);
		request.beforeIntent?.();
	} catch (error) {
		throw notFinished(room, error, deleting);
	}
	// Synchronous from the intent to its clear: the settle runs outside the lock (memory-commit.ts).
	writeCommitIntent(instance.rootDir, "forget-note", intent);
	try {
		eraseNotesLocked(room, notesOfStoredScope(scope));
	} catch (error) {
		// A file that could not be read or written: the intent stays, so the room's settle tries the erase again.
		throw notFinished(room, error, deleting);
	}
	writeForgetRecord(room, intent);
	try {
		request.afterErase?.();
		saveShortenedLocked(room, intent);
	} catch (error) {
		// The intent stays, so the room's settle saves the shortened notes.
		throw notFinished(room, error, deleting);
	}
	clearCommitIntent(instance.rootDir, "forget-note");
	return { ids: intent.ids, writeId };
}

/**
 * What Forget on a note's route calls, and the only function its hosted race rows call: takes withRoomSaveLock,
 * writes the "forget-note" intent (ids and the erase's scope), raises the change count, cancels a working Memorize, Review, Remember or
 * learn whose count moved and discards one waiting on its card, erases through eraseNotesLocked, finishes, clears the
 * intent. Never refused over a run.
 *
 * `alsoIds` are the repeats the person ticked: listed again here under the lock, so only those that still repeat one
 * of the note's values go. A request sent again with the same `requestId` answers as the first and erases nothing more.
 * `stillAllowed` throws where the asker lost the right to change the room while this waited for the lock.
 */
export async function forgetNotes(agentId: string, request: { noteIds: readonly string[]; alsoIds?: readonly string[]; requestId?: string; by?: { person: string; space: string }; stillAllowed?: () => void }): Promise<NoteEraseResult> {
	const room = createPersistentAgentInstance(agentId).agentId;
	const result = await withRoomSaveLock(room, () => {
		request.stillAllowed?.();
		settleRoom(room);
		// A Forget the settle could not finish keeps the scope it gathered: one gathered now, from what it already erased,
		// would be smaller, so this one waits until that one is done.
		refuseWhileForgetWaits(createPersistentAgentInstance(room).rootDir);
		if (request.requestId) {
			const sent = findMemoryEditRecord(room, (record) => record.kind === "forget" && record.requestId === request.requestId);
			if (sent) return { erased: [...(sent.forgotten?.notes ?? []), ...(sent.forgotten?.pages ?? [])], missing: [] };
		}
		// An answer is reading this memory: Forget waits for it, as every memory write does.
		assertMemoryWriteAllowed(room);
		// A file without ids gets them first, as every pane write does, so the ids the page showed are the file's.
		loadMemoryDocument(room);
		const noteIds = [...new Set(request.noteIds.map((id) => String(id ?? "").trim()).filter(Boolean))];
		const repeats = new Set<string>();
		let found: NoteToErase[];
		let ids: string[];
		try {
			// A note the notes list holds, as the sheet's listing does: a waiting page's or an archive row's id is no note
			// to Forget, only a repeat a note's listing named.
			const listed: string[] = [];
			for (const id of noteIds) {
				const listing = forgetNoteListing(room, id);
				if (!listing) continue;
				listed.push(id);
				for (const group of listing.groups) for (const hit of [...group.notes, ...group.archived, ...group.pages]) repeats.add(hit.id);
			}
			ids = [...new Set([...listed, ...(request.alsoIds ?? []).map((id) => String(id ?? "").trim()).filter((id) => repeats.has(id))])];
			found = noteWordingsLocked(room, ids);
		} catch (error) {
			// A place that could not be read: nothing was erased yet, and the person is told the note is not forgotten.
			throw notFinished(room, error);
		}
		const missing = ids.filter((id) => !found.some((note) => note.id === id));
		if (found.length === 0) return { erased: [], missing };
		keepPlacesForgotten(room, [{ texts: found.flatMap((note) => note.wordings), at: Date.now() }]);
		return { erased: eraseAsOneSave(room, found, request).ids, missing };
	});
	if (result.erased.length > 0) tellMemoryChanged(room);
	return result;
}

/**
 * Whether a note in memory, not ticked off, has this id. An archive from before ids were minted against it can hold a
 * row under that id too: the archive's Delete takes such a row from the archive alone, as before, and its earlier
 * versions stay in the history (memory-entries-api.ts), as its question says.
 */
export function noteInUseHas(doc: MemoryDocument, id: string): boolean {
	return doc.topics.some((topic) => topic.entries.some((entry) => entry.id === id && entry.status !== "done"));
}

/**
 * The archive's Delete on the desktop, inside the caller's save lock, before anything is deleted: its question said
 * which rows go from the archive alone (`askedInUse`, the cards' idInUse sent back). A note archived or brought back
 * since changes what the Delete takes, an erase where she was told earlier versions stay or the other way round, so it
 * is refused and nothing is deleted; the page reads the archive again and asks anew.
 */
export function refuseDeleteAskedOtherwise(agentId: string, noteIds: readonly string[], askedInUse: ReadonlySet<string>): void {
	const load = loadMemoryDocument(createPersistentAgentInstance(agentId).agentId);
	const archived = new Set(load.archive.map((entry) => entry.id));
	if (noteIds.some((id) => archived.has(id) && noteInUseHas(load.doc, id) !== askedInUse.has(id))) {
		throw Object.assign(new Error(DELETE_CHANGED_SENTENCE), { statusCode: 409, code: "memory_delete_changed" });
	}
}

/**
 * Inside the caller's save lock, before a Delete for good: `shown` is each note with the words its question stood under.
 * One brought back since, changed and archived again keeps its id, and the yes was never to its new words: nothing is
 * deleted then. An id that is gone is no reason to refuse, nor a page that sends no words.
 */
export function refuseDeleteOfOtherWords(agentId: string, shown: readonly unknown[]): void {
	const asked = shown.filter((note): note is { id: string; text: string } => typeof (note as any)?.id === "string" && typeof (note as any).text === "string");
	if (asked.length === 0) return;
	const load = loadMemoryDocument(createPersistentAgentInstance(agentId).agentId);
	const words = (note: string) => comparableNoteText(withoutMustKeepMarkers(note));
	const now = [...load.archive, ...load.doc.topics.flatMap((topic) => topic.entries)];
	for (const { id, text } of asked) {
		const under = now.filter((entry) => entry.id === id);
		if (under.length > 0 && !under.some((entry) => words(entry.text) === words(text))) throw Object.assign(new Error(DELETE_CHANGED_SENTENCE), { statusCode: 409, code: "memory_delete_changed" });
	}
}

/**
 * The archive's Delete on the desktop, inside the caller's save lock: archived notes and ticked items, by id, go as
 * Forget erases a note, every wording they ever had, and the history keeps only that they were deleted. A note is
 * taken with every older text of it; an older text's row, or a note one of whose texts is in use, is taken alone, its
 * words with it from the note's rows, and the text in use stays. An id a note in use has is never taken here
 * (noteInUseHas), and an id no longer found is skipped, so the same call sent again erases nothing more. Answers the
 * ids erased. A shared server deletes from the archive as before (memory-entries-api.ts).
 */
export function deleteForGoodLocked(agentId: string, noteIds: readonly string[]): string[] {
	const room = createPersistentAgentInstance(agentId).agentId;
	settleRoom(room);
	refuseWhileForgetWaits(createPersistentAgentInstance(room).rootDir);
	assertMemoryWriteAllowed(room);
	// A file without ids gets them first, as every pane write does, so the ids the page showed are the file's.
	const load = loadMemoryDocument(room);
	const archived = new Set(load.archive.map((entry) => entry.id));
	const entries = load.doc.topics.flatMap((topic) => topic.entries);
	const ticked = new Set(entries.filter((entry) => entry.status === "done").map((entry) => entry.id));
	const inUse = entries.filter((entry) => entry.status !== "done");
	const ids = [...new Set(noteIds.map((id) => String(id ?? "").trim()))].filter((id) => isNoteId(id) && !noteInUseHas(load.doc, id) && (archived.has(id) || ticked.has(id)));
	if (ids.length === 0) return [];
	let gathered: NoteToErase[];
	try {
		gathered = noteWordingsLocked(room, ids);
	} catch (error) {
		throw notFinished(room, error, true);
	}
	const found = gathered.map((note): NoteToErase => {
		const base = entryBaseId(note.id);
		const used = new Set(inUse.filter((entry) => entryBaseId(entry.id) === base).map((entry) => comparableNoteText(entry.text)));
		if (base === note.id && used.size === 0) return note;
		return { id: note.id, wordings: note.wordings.filter((text) => !used.has(comparableNoteText(text))), exact: true };
	});
	if (found.length === 0) return [];
	// What they had forgotten stays out of the room's search of its chat, also once its words are gone from here.
	const forgotten = new Map(forgottenInArchive(room).map(({ id, at }) => [id, at]));
	keepPlacesForgotten(room, found.flatMap((note) => (forgotten.has(note.id) ? [{ texts: note.wordings, at: forgotten.get(note.id)! }] : [])));
	return eraseAsOneSave(room, found, { archiveDelete: true }).ids;
}

/** A note a delete asked for in the chat took, as the step's result keeps it: exactly what its Undo puts back. */
export interface DeletedNote {
	text: string;
	topic: string;
	kind: MemoryEntry["kind"];
	pinned?: true;
	/** Where its words came from, and its mark as a way of working (ways-of-working.ts), so it comes back as what it was. */
	origin?: MemoryEntry["origin"];
	source?: string;
	way?: string;
	/** Its days, whether it was ticked, whether the person changed it, and the messages it came from. */
	saved?: string;
	status?: MemoryEntry["status"];
	updated?: string;
	learned?: string;
	edited?: true;
	parts?: string;
	/** A note kept shortened: the words that stay, saved as a new note, which Undo takes out again. */
	kept?: string;
	/** And the words taken out, as the note wrote them (wordsTakenOut), which the row shows. */
	removed?: string;
}

/** The most notes one delete asked for in the chat takes, which its Undo can put back in one save. */
export const CHAT_DELETE_MOST = 100;

/**
 * The most bytes one delete asked for in the chat takes, its notes written as its Undo sends them back: within the
 * server's default limit on a request, 1 MiB, with room for the rest of the request.
 */
export const CHAT_DELETE_MOST_BYTES = 768 * 1024;
export const chatDeleteBytes = (notes: unknown): number => Buffer.byteLength(JSON.stringify(notes), "utf8");

/** What a delete asked for in the chat did: the notes it took and its save, or refused before anything went. */
export type ChatDelete = { notes: DeletedNote[]; saveId: string | null; /** Named notes left as they are: they say something else by now than the step read. */ changed?: Array<{ id: string; text: string }> } | "not-allowed" | "too-long";

/**
 * A delete the person asked for in the chat (persistent-room-forget-tool.ts), on the desktop: the notes, by id, go at
 * once as Forget erases them, every wording they ever had, from every place the room keeps for memory, as one save.
 * Inside the room's own answer, so it is not refused for the answer running. The step's row key (`key`,
 * forgottenRowKey) is the save's request id: the same step run again answers what the first took and takes nothing more.
 * Answers each note's words, topic, kind and pin, which the step's result keeps for its Undo. `shorten` names, by id,
 * the words that stay of a note kept shortened: checked again here (wordsTakenOut), it is erased whole as the others
 * are and saved again shortened in the same save's span; one that no longer passes is left as it is. So is a note that
 * says something else by now than in `read`: a correction made while the step waited was never meant. `allowed` is read
 * again under the lock; `keepForUndo` keeps the notes for an answer a kill ends before its step's result is saved
 * (turn-pieces-store.ts `forgot`), and where it throws nothing goes; `beforeErase` runs right before the erase, after every refusal; `afterErase` is where a cut
 * between the erase and the shortened notes' save lands, which the smokes use.
 */
export async function deleteNotesAskedInChat(agentId: string, request: { noteIds: readonly string[]; /** What each said as the step read it. */ read?: Readonly<Record<string, string>>; shorten?: Readonly<Record<string, string>>; key: string; by?: ForgetBy; allowed: () => boolean; conversationIds?: readonly string[]; keepForUndo?: (notes: readonly DeletedNote[]) => void; beforeErase?: () => void; afterErase?: () => void }): Promise<ChatDelete> {
	const room = createPersistentAgentInstance(agentId).agentId;
	const done = await withRoomSaveLock(room, (): ChatDelete => {
		if (!request.allowed()) return "not-allowed";
		settleRoom(room);
		refuseWhileForgetWaits(createPersistentAgentInstance(room).rootDir);
		const sent = findMemoryEditRecord(room, (record) => record.kind === "forget" && record.requestId === request.key);
		if (sent) return { notes: [], saveId: sent.memoryEditId ?? null };
		// A file without ids gets them first, in this answer, so the ids found are the file's.
		const load = loadMemoryDocument(room, { duringTurn: true });
		const inMemory = new Set(load.doc.topics.flatMap((topic) => topic.entries.map((entry) => entry.id)));
		let ids = [...new Set(request.noteIds)].filter((id) => id && inMemory.has(id));
		const notes: DeletedNote[] = [];
		const shortened: ShortenedNote[] = [];
		// A note changed since the step read it is left as it is.
		const changedSince: Array<{ id: string; text: string }> = [];
		for (const topic of load.doc.topics) {
			for (const entry of topic.entries) {
				if (!ids.includes(entry.id)) continue;
				const kept = Object.hasOwn(request.shorten ?? {}, entry.id) ? request.shorten![entry.id]!.trim() : undefined;
				const removed = kept === undefined ? null : wordsTakenOut(entry.text, kept);
				const was = Object.hasOwn(request.read ?? {}, entry.id) ? request.read![entry.id] : undefined;
				if ((kept !== undefined && removed === null) || (was !== undefined && was !== entry.text)) {
					changedSince.push({ id: entry.id, text: entry.text });
					continue;
				}
				notes.push({ text: entry.text, topic: topic.title, kind: entry.kind, ...(entry.pinned ? { pinned: true as const } : {}), ...(entry.origin ? { origin: entry.origin } : {}), ...(entry.source ? { source: entry.source } : {}), ...(entry.way ? { way: entry.way } : {}), saved: entry.saved, ...(entry.status ? { status: entry.status } : {}), ...(entry.updated ? { updated: entry.updated } : {}), ...(entry.learned ? { learned: entry.learned } : {}), ...(entry.edited ? { edited: true as const } : {}), ...(entry.parts ? { parts: entry.parts } : {}), ...(kept !== undefined && removed !== null ? { kept, removed } : {}) });
				if (kept !== undefined) shortened.push({ topic: topic.title, entry: { ...entry, text: kept } });
			}
		}
		ids = ids.filter((id) => !changedSince.some((note) => note.id === id));
		const changed = changedSince.length > 0 ? { changed: changedSince } : {};
		if (notes.length === 0) return { notes: [], saveId: null, ...changed };
		// Before anything goes: an Undo that could not be sent would leave them gone.
		if (chatDeleteBytes(notes) > CHAT_DELETE_MOST_BYTES) return "too-long";
		let found: NoteToErase[];
		try {
			found = noteWordingsLocked(room, ids);
		} catch (error) {
			throw notFinished(room, error, true);
		}
		// The shortened notes' save, tried on a copy before anything is written: one that throws after the erase would leave
		// the note erased and its save waiting, refusing every later change to memory.
		withShortenedNotes(load.doc, shortened);
		request.beforeErase?.();
		const erased = eraseAsOneSave(room, found, { requestId: request.key, askedInChat: true, shortened, beforeIntent: () => request.keepForUndo?.(notes), ...(request.afterErase ? { afterErase: request.afterErase } : {}), ...(request.by ? { by: request.by } : {}), ...(request.conversationIds ? { conversationIds: request.conversationIds } : {}) });
		return { notes, saveId: erased.writeId, ...changed };
	});
	if (typeof done === "object" && done.notes.length > 0) tellMemoryChanged(room);
	return done;
}

