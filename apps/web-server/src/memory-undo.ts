// Undo on a memory change (memory v2, with the change log).
//
// Every save keeps rows of the notes it changed, each with the note before and
// after (memory-changes.ts). Undo works from those rows, never from a whole-file
// copy: on one row it puts that note back as it was; on a Memorize or Review it
// puts back each of that save's notes, and the pages it folded away.
//
// The one thing undo must never do is guess. A note goes back only while it is
// still exactly as the save left it, in the core and in the archive rows the
// save added for it. A note changed since is left as it is, and the answer names
// the later change: on one row that is a refusal, and nothing is written; on a
// whole save the other notes still go back, and the answer lists those left.
//
// A whole save that is still the newest change to the memory is put back as the
// file it replaced, byte for byte but for the id counter, which never goes back:
// that brings back too what rows do not carry, the Chronos lines, a summary note's
// re-read marks, a kept disagreement and the ranking counts. Once anything changed
// after it, the save goes back note by note.
//
// An undo is a change like any other: one write, with its own record and rows,
// under the room's save lock (the route's). A note a whole save added leaves with
// it, since the conversation it came from waits again; one row's added note goes
// to the archive, as a delete does. Its words stay in the rows either way.

import fs from "node:fs";

import { hasActiveAbsorbRun } from "./absorb-run.js";
import { eraseHeldChangesLocked, readHeldChanges } from "./memory-apply.js";
import { keepAnswersSoFarOutOfLearningLocked } from "./memory-learn.js";
import { openConversation, updateRoomChangeLine } from "./room-change-line.js";
import { readRoomChange } from "./thread-items-by-id.js";
import { changedAgainSentence, forgottenNoteSentence, type MemoryUndoLaterChange } from "./memory-undo-refusal.js";
import { laterRowOf, laterRowTouching, noteNow, notesWithIdsFrom, pagesOf, readChangeSaves, recentContextWithPages, savesOfMoveNewestFirst, sameNote, undoneRowKey, undoneRowsOf, withNotePutBack, writtenOrder, type ChangeSave, type NoteChangeRow, type NoteSide, type PageSide } from "./memory-changes.js";
import { parseRecentContextBlocks } from "./absorb-consolidation.js";
import { entryBaseId, findEntryVersion, parseMemoryDocument, renderMemoryContext, type MemoryDocument } from "./memory-entries.js";
import { assertMemoryWriteAllowed, loadMemoryDocument, memoryFileKeepingCounter, readArchiveToRewrite, readForgottenNotes, restoreMemoryFile, sha256, writeMemoryDocument, type MemoryArchiveAppend, type MemoryEditEventRecord, type MemoryUndoFields, type UndoneSaveKind } from "./memory-entries-store.js";
import { createPersistentAgentInstance, l1bStateMetrics, type PersistentAgentInstance } from "./persistent-agents.js";
import { overMemoryBudget, readPersistentRoomMaintenanceSettings } from "./persistent-room-maintenance-settings.js";
import { hasActiveReviewRun } from "./review-run.js";
import { countRecentContextEntries } from "./recent-context-entries.js";

export type { UndoneSaveKind };

/** A note a whole-save undo left as it is, because it changed again after the save. */
export interface MemoryUndoLeft {
	/** The note's id. */
	note: string;
	/** The note's words as the save left them. */
	words: string;
	/** The note's words now, which stay; null when it is no longer among the notes. */
	now: string | null;
	/** When the later change was saved; null when no row names one. */
	laterAt: string | null;
	/** The later change deleted it from the archive for good. */
	laterDeletedForGood?: true;
}

export interface MemoryUndoResponse {
	agentId: string;
	undoId: string;
	/** The save taken back, and the one note of it when only that row was undone. */
	undone: { saveId: string; kind: UndoneSaveKind; approvedAt: string; note?: string };
	/** The same budget block the two approvals return, measured after the undo, and after the limit went back down, when it did. */
	memoryBudget: { budgetTokens: number; reviewTargetEstimatedTokens: number; overBudget: boolean };
	/** How many conversations wait in Recent Context now. */
	recentContextCount: number;
	/** Present when the undone save had raised the room's limit and this undo put it back: the limit the room has again. */
	limitLoweredTo?: number;
	/** An Undo sent again after its answer was lost: it was undone already, and nothing was written this time. */
	alreadyUndone?: true;
	/** The save's notes that changed again since, left as they are. */
	left: MemoryUndoLeft[];
}

// --- product sentences (drafts) ------------------------------------------------

export const MEMORY_UNDO_UNKNOWN_SENTENCE = "That change is not in this room's memory history.";
export const MEMORY_UNDO_KIND_SENTENCE = "Only a Memorize or Review save can be undone.";
export const MEMORY_UNDO_ROW_SENTENCE = "This change can't be undone.";
export const MEMORY_UNDO_RUN_ACTIVE_SENTENCE = "This room is updating its memory right now. Wait for that update to finish, then undo.";
export const MEMORY_UNDO_NOTHING_LEFT_SENTENCE = "Everything this save changed is undone already.";
export const MEMORY_UNDO_ROW_DONE_SENTENCE = "This note is already as it was before this change.";
export const MEMORY_UNDO_ALL_CHANGED_SENTENCE = "Every note this save changed has changed again since, so nothing was undone.";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A later change's moment as History says it, "13 Sep, 14:02", on this computer's clock; the page says it on its own. */
function momentOf(iso: string): string {
	const at = new Date(iso);
	if (!Number.isFinite(at.getTime())) return "";
	return `${at.getDate()} ${MONTHS[at.getMonth()]}, ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** The refusal for one note changed since its row, with the later change in its details for the page to name. */
function changedAgainError(left: MemoryUndoLeft): Error {
	const sentence = changedAgainSentence(left.laterAt ? momentOf(left.laterAt) : "", left.laterDeletedForGood === true);
	const details: MemoryUndoLaterChange | undefined = left.laterAt ? { laterAt: left.laterAt, ...(left.laterDeletedForGood ? { laterDeletedForGood: true as const } : {}) } : undefined;
	return productError(sentence, "memory_undo_changed_since", 409, details);
}

function productError(message: string, code: string, statusCode = 400, details?: unknown): Error {
	const error = new Error(message);
	(error as any).statusCode = statusCode;
	(error as any).code = code;
	if (details !== undefined) (error as any).details = details;
	return error;
}

// --- the save being undone -------------------------------------------------------

function undoneKindOf(save: ChangeSave): UndoneSaveKind {
	if (save.kind === "absorb") return "memorize";
	if (save.kind === "review") return "review";
	if (save.kind === "chat-learn") return "chat-learn";
	if (save.kind === "checkpoint") return "remember";
	const kind = save.record?.kind;
	return kind === "undo" || kind === "rename" || kind === "migrate" ? kind : "edit";
}

/** The raise a Memorize or Review record carries, or null when that save raised nothing (or is too old to say). */
function limitRaiseOf(save: ChangeSave): { from: number; to: number } | null {
	const budget = save.record?.run?.budget;
	if (save.kind !== "absorb" && save.kind !== "review") return null;
	if (!budget || typeof budget.raisedFrom !== "number" || typeof budget.budgetTokens !== "number") return null;
	return { from: budget.raisedFrom, to: budget.budgetTokens };
}

/**
 * The limit a whole save's undo puts back: the one before the save raised it, but only while the room still has the
 * limit that save wrote. A limit the person has changed since is theirs, and the undo leaves it alone without a word.
 */
function limitRaiseLoweredTo(agentId: string, save: ChangeSave): number | undefined {
	const raise = limitRaiseOf(save);
	return raise && readPersistentRoomMaintenanceSettings(agentId).memoryBudgetTokens === raise.to ? raise.from : undefined;
}

function wordsOf(row: NoteChangeRow): string {
	return (row.after ?? row.before)?.entry.text.trim() ?? "";
}

function leftOf(row: NoteChangeRow, later: ReturnType<typeof laterRowOf>, current: NoteSide | null): MemoryUndoLeft {
	const deletedForGood = later?.row.what === "archive" && later.row.change === "deleted";
	return { note: row.id, words: wordsOf(row), now: current ? current.entry.text.trim() : null, laterAt: later?.save.at ?? null, ...(deletedForGood ? { laterDeletedForGood: true as const } : {}) };
}

/**
 * The file a whole save replaced, when that save is still the newest change: no save of any kind after it, and the
 * file on disk is the one it wrote, measured as its record measured it. Null otherwise, or when the copy is gone or no
 * longer what the save wrote: the notes then go back one by one. A save from before `copySha256` can't tell. A save
 * of the same millisecond counts as after it unless it was written before, as in laterRowTouching: a delete for good
 * leaves the file as it was, so only this keeps the deleted words from going back with it.
 */
function fileBeforeIfNewest(instance: PersistentAgentInstance, saves: readonly ChangeSave[], save: ChangeSave): string | null {
	if (saves.some((other) => other.saveId !== save.saveId && writtenOrder(other, save) >= 0)) return null;
	const wrote = save.record?.result?.l1bFingerprint?.value;
	if (typeof wrote !== "string" || l1bStateMetrics(renderMemoryContext(instance.readL1b())).l1bFingerprint.value !== wrote) return null;
	const copy = save.record?.paths?.archivedL1bRelPath;
	if (typeof copy !== "string" || !copy) return null;
	try {
		const text = fs.readFileSync(instance.resolveRootRelativePath(copy, "archived memory path"), "utf-8");
		const was = save.record?.copySha256;
		return typeof was !== "string" || sha256(text) === was ? text : null;
	} catch {
		return null;
	}
}

/** The answer an undo already written gives again, from its own record. */
function answerFrom(agentId: string, undo: ChangeSave, save: ChangeSave, currentL1b: string): MemoryUndoResponse {
	const record = undo.record;
	const rows = (save.changes ?? []).filter((row): row is NoteChangeRow => row.what === "note");
	const left: MemoryUndoLeft[] = (Array.isArray(record.left) ? record.left : []).map((entry: NonNullable<MemoryUndoFields["left"]>[number]) => {
		const row = rows.find((candidate) => candidate.id === entry.note);
		const now = undo.leftNow?.find((candidate) => candidate.note === entry.note)?.now;
		return { note: entry.note, words: row ? wordsOf(row) : "", now: typeof now === "string" ? now : null, laterAt: entry.laterAt ?? null, ...(entry.laterDeletedForGood ? { laterDeletedForGood: true as const } : {}) };
	});
	return {
		agentId,
		undoId: String(record.memoryEditId),
		undone: { saveId: save.saveId, kind: undoneKindOf(save), approvedAt: save.at, ...(typeof record.undoneNote === "string" ? { note: record.undoneNote } : {}) },
		memoryBudget: { budgetTokens: record.budget?.budgetTokens ?? 0, reviewTargetEstimatedTokens: record.budget?.reviewTargetTokensAfter ?? 0, overBudget: record.budget?.overBudgetAfter === true },
		recentContextCount: countRecentContextEntries(currentL1b),
		...(typeof record.limitLoweredTo === "number" ? { limitLoweredTo: record.limitLoweredTo } : {}),
		alreadyUndone: true,
		left,
	};
}

// --- the undo ---------------------------------------------------------------------

/** What the request names beside the save: one note's row (absent for the whole save), and the page's id for this click. */
export interface MemoryUndoRequest {
	note?: unknown;
	requestId?: unknown;
	/** The caller learns that chat again at once (memory-learn.ts learnAgainAfterEdit): one row taken back leaves it learnable. */
	relearn?: true;
	/** The person said later that it was told in confidence: what the chat holds unread is learned as always, and the chat's line doesn't repeat the words. */
	inConfidence?: true;
}

function trimmedOrNull(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null;
}

/**
 * Undoes one row of a save (`request.note`, a note's id) or a whole Memorize, Review or learn save. Every refusal is a
 * product sentence with a stable code; nothing is written unless something goes back.
 *
 * The room-usable check and the room lock belong to the route (they are the server's doors, and the lock lives
 * there), exactly as they do for the entry routes and Forget.
 */
export function undoMemorySave(agentIdRaw: string, saveIdRaw: unknown, now = new Date(), request: MemoryUndoRequest = {}): MemoryUndoResponse {
	// The move of saved summaries saves once a summary: its whole Undo takes back every save of the move, newest first.
	const named = String(saveIdRaw ?? "").trim();
	const whole = request.note === undefined || request.note === null;
	let answer: MemoryUndoResponse | undefined;
	const move = whole ? savesOfMoveNewestFirst(readChangeSaves(createPersistentAgentInstance(agentIdRaw)), named) : [];
	for (const saveId of move) {
		// The move's first save taken back last leaves memory laid out as it was before the move.
		const first = saveId === move.at(-1);
		if (saveId === named) {
			answer = undoMemorySaveNow(agentIdRaw, saveId, now, request, first);
			continue;
		}
		// Another save of the move with nothing left to take back, every note of it changed since, leaves the rest to go.
		try {
			undoMemorySaveNow(agentIdRaw, saveId, now, {}, first);
		} catch (error) {
			if (!["memory_undo_done", "memory_undo_changed_since"].includes((error as { code?: string })?.code ?? "")) throw error;
		}
	}
	answer ??= undoMemorySaveNow(agentIdRaw, saveIdRaw, now, request);
	if (answer.undone.kind === "chat-learn" && answer.undone.note === undefined) afterLearnUndone(answer.agentId, answer.undone.saveId);
	else if (!request.relearn) learnLineFollowsRows(answer.agentId, answer.undone.saveId);
	return answer;
}


/**
 * Memory after the Undo of a move's first save, laid out as the copy of memory that save kept from before it: the waiting
 * summaries' section in its own bytes when the same summaries are back, and no topic left empty that was not there. A
 * copy that can't be read changes nothing.
 */
function laidOutAsBefore(instance: PersistentAgentInstance, save: ChangeSave, doc: MemoryDocument): MemoryDocument {
	const copy = typeof save.record?.paths?.archivedL1bRelPath === "string" ? save.record.paths.archivedL1bRelPath : "";
	let was: MemoryDocument;
	try {
		was = parseMemoryDocument(fs.readFileSync(instance.resolveRootRelativePath(copy, "archived memory path"), "utf-8"));
	} catch {
		return doc;
	}
	const blocks = (text: string) => JSON.stringify(parseRecentContextBlocks(text).blocks.map((block) => [block.id, block.text]));
	const had = new Set(was.topics.map((topic) => `${topic.section}\u0000${topic.title}`));
	return {
		...doc,
		...(blocks(doc.recentContext) === blocks(was.recentContext) ? { recentContext: was.recentContext } : {}),
		topics: doc.topics.filter((topic) => topic.entries.length > 0 || had.has(`${topic.section}\u0000${topic.title}`)),
	};
}

/**
 * Locked: the Undo runs under the room's save lock. A whole learn taken back: the changes it left waiting for her go,
 * then its line says so. Both are safe to repeat, and an Undo sent again runs this again, so a stop between them leaves
 * the line offering Undo, never an Undone line with a suggestion still waiting.
 */
function afterLearnUndone(agentId: string, saveId: string): void {
	const record = readChangeSaves(createPersistentAgentInstance(agentId)).find((save) => save.kind === "chat-learn" && save.saveId === saveId)?.record;
	const runId = typeof record?.runId === "string" ? record.runId : "";
	if (runId) {
		try {
			eraseHeldChangesLocked(agentId, { runIds: new Set([runId]) });
		} catch { /* a waiting-changes file that can't be read shows nothing and takes no pick either */ }
	}
	const lineId = typeof record?.lineId === "string" ? record.lineId : "";
	const line = lineId ? openConversation(agentId)?.items.find((item) => (item as { id?: unknown } | null)?.id === lineId) : undefined;
	const change = readRoomChange((line as { roomChange?: unknown } | undefined)?.roomChange);
	if (change?.kind === "learned" && !change.undone) updateRoomChangeLine(agentId, lineId, { ...change, undone: true });
}

/**
 * Locked. One note taken back, or brought back by Redo: the chat's line of the learn it came from says "undone" once every
 * note of that learn is, and stops saying so when one is back. It went on saying "1 new note" of a note she had undone.
 * While a change of that learn waits for her pick, the line stays as it is.
 */
function learnLineFollowsRows(agentId: string, saveId: string): void {
	const saves = readChangeSaves(createPersistentAgentInstance(agentId));
	let save = saves.find((candidate) => candidate.saveId === saveId);
	// Redo takes back an Undo, which names the save it took back; and so on down to the learn.
	for (let step = 0; save && save.kind !== "chat-learn" && step < 20; step += 1) save = saves.find((candidate) => candidate.saveId === save!.record?.undoneSaveId);
	const lineId = save?.kind === "chat-learn" && typeof save.record?.lineId === "string" ? save.record.lineId : "";
	if (!save || !lineId) return;
	const line = openConversation(agentId)?.items.find((item) => (item as { id?: unknown } | null)?.id === lineId);
	const change = readRoomChange((line as { roomChange?: unknown } | undefined)?.roomChange);
	if (change?.kind !== "learned" || change.upgrade || change.summaries || change.rewritten) return;
	const rows = (save.changes ?? []).filter((row) => row.what === "note");
	const undone = undoneRowsOf(saves.filter((candidate) => candidate.kind === "memory-edit").map((candidate) => candidate.record));
	const all = rows.length > 0 && rows.every((row) => undone.rows.has(undoneRowKey(save!.saveId, row.id)));
	if (all === (change.undone === true)) return;
	if (all && readHeldChanges(agentId).some((held) => held.runId === save!.record?.runId)) return;
	const { undone: _was, ...rest } = change;
	updateRoomChangeLine(agentId, lineId, all ? { ...rest, undone: true } : rest);
}

/**
 * Locked, right before a whole learn goes back, or one row of it that takes a note out: the chat its conversation holds
 * that no learn has read yet stays out of learning (memory-learn.ts), so the notes she took back are never learned again
 * from what was said before.
 */
function beforeLearnTakenBack(agentId: string, save: ChangeSave): void {
	const conversationId = save.record?.conversationId;
	keepAnswersSoFarOutOfLearningLocked(agentId, typeof conversationId === "string" ? [conversationId] : []);
}

function undoMemorySaveNow(agentIdRaw: string, saveIdRaw: unknown, now: Date, request: MemoryUndoRequest, firstOfMove = false): MemoryUndoResponse {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const agentId = instance.agentId;
	const saveId = String(saveIdRaw ?? "").trim();
	const note = trimmedOrNull(request.note);
	const requestId = trimmedOrNull(request.requestId);
	if (!saveId) throw productError(MEMORY_UNDO_UNKNOWN_SENTENCE, "memory_undo_unknown", 404);

	const saves = readChangeSaves(instance);
	const save = saves.find((candidate) => candidate.saveId === saveId);
	if (!save) throw productError(MEMORY_UNDO_UNKNOWN_SENTENCE, "memory_undo_unknown", 404);
	const kind = undoneKindOf(save);
	// Notes brought in from another assistant came in one save, and go back in one.
	const imported = save.record?.entryOperation === "import";
	// So did what the app put right in the notes a room wrote.
	const putRight = save.record?.entryOperation === "put_right" || save.record?.entryOperation === "nothing_said" || save.record?.entryOperation === "words_back";
	if (!note && !imported && !putRight && kind !== "memorize" && kind !== "review" && kind !== "chat-learn") throw productError(MEMORY_UNDO_KIND_SENTENCE, "memory_undo_kind");
	// A migration's and a Remember's rows have no Undo in History (memory-api.ts, historyChangesOf), and none here.
	if (note && (kind === "migrate" || kind === "remember")) throw productError(MEMORY_UNDO_ROW_SENTENCE, "memory_undo_row");

	// An Undo sent again after its answer was lost: it was written once, and its record says what it did. The page's
	// id for the click finds it; a row undone already was undone by it; a whole save without an id, by its newest undo.
	const undone = undoneRowsOf(saves.filter((candidate) => candidate.kind === "memory-edit").map((candidate) => candidate.record));
	const undos = [...saves].reverse().filter((candidate) => candidate.kind === "memory-edit" && candidate.record?.kind === "undo" && Array.isArray(candidate.record.undid) && candidate.record.undoneSaveId === saveId);
	const sent = requestId
		? undos.find((candidate) => candidate.record.requestId === requestId)
		: note
			? undefined
			: undos.find((candidate) => candidate.record.undoneNote === undefined);
	const sentForRow = note && undone.rows.has(undoneRowKey(saveId, note))
		? undos.find((candidate) => candidate.record.undid.some((row: { saveId?: string; note?: string }) => row.note === note))
		: undefined;
	// A save taken back whole with no rows to name (one from before the change log), undone from another window.
	const sentForSave = !note && undone.saves.has(saveId) ? undos.find((candidate) => candidate.record.undoneNote === undefined) : undefined;
	const replay = sent ?? sentForRow ?? sentForSave;
	// A replay writes nothing, so it answers even while a turn or a run would refuse a new undo.
	if (replay) return answerFrom(agentId, replay, save, instance.readL1b());

	// A row a Forget erased keeps no words to put back: one row's Undo says so, and a whole save's goes back without it.
	if (note && save.changes?.some((row) => row.id === note && row.forgotten)) {
		const at = readForgottenNotes(agentId).find((row) => row.id === note || row.id === entryBaseId(note))?.at;
		throw productError(forgottenNoteSentence(at ? momentOf(at) : ""), "memory_undo_forgotten", 409);
	}

	// Memory is what a running turn is reading, and what a running Memorize is
	// about to write: an undo underneath either is how a room answers from a
	// memory nobody has any more.
	assertMemoryWriteAllowed(agentId);
	if (hasActiveAbsorbRun(agentId) || hasActiveReviewRun(agentId)) throw productError(MEMORY_UNDO_RUN_ACTIVE_SENTENCE, "memory_undo_run_active", 409);

	// An archive that can't be read just now refuses here: taken for empty, a note would be back and its archived copy stay.
	readArchiveToRewrite(agentId);

	if (!save.changes) {
		// A Memorize or Review saved before the change log has no rows, but while it is still the newest change its
		// whole file can go back, as it always could.
		const fileBefore = note ? null : fileBeforeIfNewest(instance, saves, save);
		if (fileBefore === null) throw productError(MEMORY_UNDO_ROW_SENTENCE, "memory_undo_row");
		return undoWholeFile(instance, save, kind, fileBefore, [], limitRaiseLoweredTo(agentId, save), requestId, now);
	}
	const noteRows = save.changes.filter((row): row is NoteChangeRow => row.what === "note" && row.id !== "" && !row.forgotten && !undone.rows.has(undoneRowKey(saveId, row.id)));
	const rows = note ? noteRows.filter((row) => row.id === note) : noteRows;
	if (note && rows.length === 0) {
		const known = save.changes.some((row) => row.id === note);
		throw known ? productError(MEMORY_UNDO_ROW_SENTENCE, "memory_undo_row") : productError(MEMORY_UNDO_UNKNOWN_SENTENCE, "memory_undo_unknown", 404);
	}

	const limitLoweredTo = note ? undefined : limitRaiseLoweredTo(agentId, save);

	const fileBefore = note ? null : fileBeforeIfNewest(instance, saves, save);
	const wholeLearn = !note && kind === "chat-learn";
	if (fileBefore !== null) {
		if (wholeLearn) beforeLearnTakenBack(agentId, save);
		return undoWholeFile(instance, save, kind, fileBefore, noteRows, limitLoweredTo, requestId, now);
	}

	const load = loadMemoryDocument(agentId, { now });
	let doc = load.doc;
	const inArchive = new Set(load.archive.map((entry) => entry.id));
	const archiveRemoveIds: string[] = [];
	const archiveAppend: MemoryArchiveAppend[] = [];
	const undid: MemoryUndoFields["undid"] = [];
	const left: MemoryUndoLeft[] = [];
	for (const row of rows) {
		const current = noteNow(doc, row.id);
		// Only the newest change to a note still in force goes back; a later one is named. A note gone while another
		// version of it is in the notes, with no save to name, is refused plainly too. A later save that deleted an
		// archive row this one wrote is a later change; one an undo took out, and an undo of that undo left out, is not.
		const later = laterRowOf(saves, save, row, undone);
		const versionBack = current === null && row.before !== null && findEntryVersion(doc, row.id) !== undefined;
		if (!later && !versionBack && sameNote(current, row.after)) {
			const put = withNotePutBack(doc, row);
			doc = put.doc;
			for (const id of row.archived ?? []) if (inArchive.has(id) && !archiveRemoveIds.includes(id)) archiveRemoveIds.push(id);
			// One row's added (or brought back) note goes to the archive, as a delete does; a whole save's leaves with
			// the save, since the conversation it came from waits again.
			if (note && !row.before && put.takenOut) archiveAppend.push({ entry: put.takenOut.entry, why: "user", undone: true, topic: put.takenOut.topic, section: put.takenOut.section });
			undid.push({ saveId, note: row.id });
		} else if (!sameNote(current, row.before)) {
			left.push(leftOf(row, later, current));
		}
		// Otherwise the note is as it was before the save already: nothing to put back.
	}

	// A whole Memorize also takes back the older values it kept as history alone, each still in the archive and
	// touched by no later save; one a later save changed is named with it.
	if (!note) {
		for (const row of save.changes) {
			if (row.what !== "archive" || row.change !== "kept" || row.forgotten || undone.rows.has(undoneRowKey(saveId, row.id))) continue;
			const later = laterRowTouching(saves, save, (candidate) => candidate.what !== "page" && candidate.id === row.id, undone);
			if (!later && inArchive.has(row.id)) {
				if (!archiveRemoveIds.includes(row.id)) archiveRemoveIds.push(row.id);
				undid.push({ saveId, note: row.id });
			} else if (later) {
				const deletedForGood = later.row.what === "archive" && later.row.change === "deleted";
				left.push({ note: row.id, words: row.note.entry.text.trim(), now: null, laterAt: later.save.at, ...(deletedForGood ? { laterDeletedForGood: true as const } : {}) });
			}
		}
	}

	// A whole Memorize also brings back the waiting conversations it folded away, each one not back already.
	if (!note) {
		const present = pagesOf(doc.recentContext);
		const pages: PageSide[] = [];
		for (const row of save.changes) {
			if (row.what !== "page" || !row.before || row.after || row.forgotten || undone.rows.has(undoneRowKey(saveId, row.id))) continue;
			if (!present.has(row.id)) pages.push(row.before);
			undid.push({ saveId, note: row.id });
		}
		if (pages.length) doc = { ...doc, recentContext: recentContextWithPages(doc.recentContext, pages) };
	}

	if (undid.length === 0) {
		if (note) throw left[0] ? changedAgainError(left[0]) : productError(MEMORY_UNDO_ROW_DONE_SENTENCE, "memory_undo_done", 409);
		throw left.length ? productError(MEMORY_UNDO_ALL_CHANGED_SENTENCE, "memory_undo_changed_since", 409) : productError(MEMORY_UNDO_NOTHING_LEFT_SENTENCE, "memory_undo_done", 409);
	}

	if (wholeLearn || (kind === "chat-learn" && archiveAppend.length > 0 && request.relearn !== true && request.inConfidence !== true)) beforeLearnTakenBack(agentId, save);
	if ((firstOfMove || imported) && !note) doc = laidOutAsBefore(instance, save, doc);
	const written = writeMemoryDocument(agentId, doc, {
		why: "undo",
		snapshotLabel: "undo",
		...(note ? { entryId: note } : {}),
		...(requestId ? { requestId } : {}),
		...(archiveRemoveIds.length ? { archiveRemoveIds } : {}),
		...(archiveAppend.length ? { archiveAppend } : {}),
		...(limitLoweredTo !== undefined ? { limitTo: limitLoweredTo } : {}),
		undo: {
			undoneSaveId: saveId,
			undoneKind: kind,
			undoneAt: save.at,
			...(note ? { undoneNote: note } : {}),
			...(request.relearn ? { relearn: true as const } : {}),
			...(request.inConfidence ? { inConfidence: true as const } : {}),
			undid,
			...(left.length ? { left: left.map(({ note: id, laterAt, laterDeletedForGood }) => ({ note: id, laterAt, ...(laterDeletedForGood ? { laterDeletedForGood } : {}) })) } : {}),
			...(limitLoweredTo !== undefined ? { limitLoweredTo } : {}),
		},
		...(left.length ? { leftNow: left.map(({ note: id, now: words }) => ({ note: id, now: words })) } : {}),
		now,
	});

	return {
		agentId,
		undoId: written.memoryEditId,
		undone: { saveId, kind, approvedAt: save.at, ...(note ? { note } : {}) },
		memoryBudget: { budgetTokens: written.budget.budgetTokens, reviewTargetEstimatedTokens: written.budget.reviewTargetTokens, overBudget: written.budget.overBudget },
		recentContextCount: countRecentContextEntries(instance.readL1b()),
		...(limitLoweredTo !== undefined ? { limitLoweredTo } : {}),
		left,
	};
}

/** The newest save put back as the file it replaced, its id counter kept, with exactly the archive rows it added taken back out. */
function undoWholeFile(instance: PersistentAgentInstance, save: ChangeSave, kind: UndoneSaveKind, fileBefore: string, noteRows: readonly NoteChangeRow[], limitLoweredTo: number | undefined, requestId: string | null, now: Date): MemoryUndoResponse {
	const agentId = instance.agentId;
	const added: unknown[] = Array.isArray(save.record?.run?.archived) ? save.record.run.archived : [];
	const archiveRemoveIds = added.map((row) => String((row as { id?: unknown })?.id ?? "")).filter(Boolean);
	const undid: MemoryUndoFields["undid"] = [
		...noteRows.map((row) => ({ saveId: save.saveId, note: row.id })),
		...(save.changes ?? []).filter((row) => row.what === "page").map((row) => ({ saveId: save.saveId, note: row.id })),
	];
	const restoredL1b = memoryFileKeepingCounter(agentId, fileBefore, save.changes ?? [], now);
	// A note still without an id goes back with the one this save gave it, so the undo's rows pair by them.
	const notesAfter = notesWithIdsFrom(restoredL1b, save.changes ?? []);
	const written = restoreMemoryFile(agentId, {
		restoredL1b,
		snapshotLabel: "undo",
		archiveRemoveIds,
		...(notesAfter ? { notesAfter } : {}),
		...(limitLoweredTo !== undefined ? { limitTo: limitLoweredTo } : {}),
		now,
		eventRecord: (input) => {
			const budgetTokens = limitLoweredTo ?? input.budgetAfter.budgetTokens;
			const eventRecordPath = instance.memoryEditEventRecordPath(input.writeId);
			const record: MemoryEditEventRecord = {
				schemaVersion: 1,
				operation: "memory_edit",
				kind: "undo",
				agentId,
				memoryEditId: input.writeId,
				approvedAt: input.now.toISOString(),
				...(requestId ? { requestId } : {}),
				undoneSaveId: save.saveId,
				undoneKind: kind,
				undoneAt: save.at,
				undid,
				...(limitLoweredTo !== undefined ? { limitLoweredTo } : {}),
				paths: {
					archivedL1bRelPath: instance.rootRelativePath(input.archivedL1bPath),
					updatedL1bRelPath: instance.rootRelativePath(input.updatedL1bPath),
					eventRelPath: instance.rootRelativePath(eventRecordPath),
				},
				budget: {
					budgetTokens,
					reviewTargetTokensBefore: input.budgetBefore.reviewTargetTokens,
					reviewTargetTokensAfter: input.budgetAfter.reviewTargetTokens,
					overBudgetBefore: input.budgetBefore.overBudget,
					overBudgetAfter: overMemoryBudget(input.budgetAfter.reviewTargetTokens, budgetTokens),
				},
			};
			return { eventRecordPath, record };
		},
	});
	return {
		agentId,
		undoId: written.writeId,
		undone: { saveId: save.saveId, kind, approvedAt: save.at },
		memoryBudget: { budgetTokens: written.budget.budgetTokens, reviewTargetEstimatedTokens: written.budget.reviewTargetTokens, overBudget: written.budget.overBudget },
		recentContextCount: countRecentContextEntries(fileBefore),
		...(limitLoweredTo !== undefined ? { limitLoweredTo } : {}),
		left: [],
	};
}
