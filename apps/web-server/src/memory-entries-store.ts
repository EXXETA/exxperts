// The store between the pure entry model (memory-entries.ts) and the room's files. Every memory write refuses during a turn, which
// reads this memory, and a notes-file write also snapshots the old file and records an event. Reads write only one migration and the budget's settle.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import {
	localDay,
	appendToArchive,
	cloneDocument,
	entryBaseId,
	highestEntryNumber,
	isMigratedMemoryDocument,
	MEMORY_ARCHIVE_ENTRIES_FILE,
	migrateMemoryDocument,
	parseArchive,
	parseMemoryDocument,
	removeFromArchive,
	removeRowsFromArchive,
	renderMemoryContext,
	renderMemoryDocument,
	reviewTargetTokens,
	type ArchivedEntry,
	type ArchiveReason,
	type MemoryDocument,
	type MemoryEntry,
	type MemorySection,
} from "./memory-entries.js";
import { createPersistentAgentInstance, reviewTargetEstimatedTokensFromL1b, updateChronosForMemoryEdit, type PersistentAgentInstance } from "./persistent-agents.js";
import { getPersistentAgentRuntimeState, readJson } from "./persistent-agent-store.js";
import { activeThreadSummaryForRuntime } from "./persistent-agent-threads.js";
import { settleRoom } from "./room-settle.js";
import { refuseContentWriteOf } from "./room-content-source.js";
import { clearCommitIntent, readCommitIntent, registerCommitSettler, writeCommitIntent } from "./memory-commit.js";
import { isSharedServer } from "./server-hooks.js";
import { ARCHIVE_DELETE_KEEP_CHARS, changeLogPath, changeRowsOf, comparableNoteText, nextWriteOrder, wordingKeyOf, writeChangeLog, type ChangeLogFile, type MemoryChangeRow } from "./memory-changes.js";
import { MEMORY_BUDGET_DEFAULT_TOKENS, MEMORY_BUDGET_MAX_TOKENS, MEMORY_BUDGET_MIN_TOKENS, readPersistentRoomMaintenanceSettings, writePersistentRoomMaintenanceSettings } from "./persistent-room-maintenance-settings.js";

export { MEMORY_ARCHIVE_ENTRIES_FILE };

/** What every entries response discloses about the room's budget. */
export interface BudgetState {
	reviewTargetTokens: number;
	budgetTokens: number;
	overBudget: boolean;
}

/** "absorb", "review" and "chat-learn" (a learn's save, memory-learn.ts) go through this one write but record under their own folders (the `eventRecord` option); "undo" puts notes back as a save found them; "rename" writes the room's new name into the app's own lines (restoreMemoryFile; before 23 Dec 2026 into notes too); "forget" is a note erase's row (forget-note.ts), which names ids only. */
export type MemoryEditKind = "migrate" | "user_edit" | "absorb" | "review" | "chat-learn" | "undo" | "rename" | "forget";

/** The operation a `user_edit` record carries; "put_right", "nothing_said" and "words_back" are the app's own (notes-put-right.ts, notes-after-rename.ts); "archive_delete" of one archived note never touches the notes file (deleteArchivedEntry), and of several takes ticked items out of it (notesDeletedForGood). */
export type MemoryEditOperation = "add" | "edit" | "pin" | "unpin" | "move" | "status" | "delete" | "restore" | "archive_delete" | "forget" | "shorten" | "import" | "put_right" | "nothing_said" | "words_back";

/** What an archive delete keeps of the note it removed, so the history can say what went: where it was, never its words. */
export interface MemoryArchiveDeleteEdit {
	op: "archive_delete";
	id: string;
	topic: string;
	section: MemorySection;
	/** The note's first 200 characters, on records written before the field went; nothing reads it. */
	text?: string;
}

/** One archive row a write appends, with the address a restore needs. */
export interface MemoryArchiveAppend {
	entry: MemoryEntry;
	why: ArchiveReason;
	topic: string;
	section: MemorySection;
	/** YYYY-MM-DD; defaults to the write's own day. */
	archived?: string;
	/** YYYY-MM-DD the text stopped holding: the day the text that replaced it was learned. */
	until?: string;
	/** The conversation and step that took it out at the person's ask (ArchivedEntry.askedIn). */
	askedIn?: string;
	/** An Undo took it out (ArchivedEntry.undone). */
	undone?: true;
}

export interface MemoryWriteOptions {
	why: MemoryEditKind;
	/** The `<event>` half of the snapshot name and the event id's prefix ("migrate", "edit", …). */
	snapshotLabel: string;
	archiveAppend?: MemoryArchiveAppend[];
	/** Entries coming back out of the archive in this same write (a restore). */
	archiveRemoveIds?: string[];
	/** Archived entries deleted for good in this same write, each with its row as Delete for good writes it (Forget's take-back). */
	archiveDeleteIds?: string[];
	/**
	 * Notes this write takes out of the notes and deletes for good, never kept in the archive (ticked items deleted
	 * together with archived notes): each gets the row Delete for good writes and no row of a note taken out, so no Undo
	 * of this save or of an earlier one's row brings it back.
	 */
	notesDeletedForGood?: Array<{ entry: MemoryEntry; topic: string; section: MemorySection }>;
	/** The entry this write was about, and what was done to it — the history row's detail. */
	entryId?: string;
	operation?: MemoryEditOperation;
	/** The notes this write made, by id, kept in its record (a shortening, an Undo in the chat, or an import). */
	made?: string[];
	/** The page's id for this request: an add sent again after its answer was lost finds it here and adds nothing. */
	requestId?: string;
	/** On a shared server, who made the edit, kept with it so a second send can say who it was. */
	by?: { readonly person: string; readonly space: string };
	entriesAssigned?: number;
	/** The notes the save read, with the ids it gave them in memory (a first Memorize or Review): its rows pair against them. */
	notesBefore?: MemoryDocument;
	/** How the write stamps Chronos: the memory-edit stamp by default; Memorize and Review pass their own. */
	stampChronos?: (l1b: string, now: Date, writeId: string) => string;
	/** Builds the event record instead of the default memory-edit one. It only builds: the write keeps it in its intent and writes it after the core, so it lands with the memory or not at all. */
	eventRecord?: (input: {
		agentId: string;
		writeId: string;
		now: Date;
		currentL1b: string;
		writtenL1b: string;
		archivedL1bPath: string;
		updatedL1bPath: string;
		budgetBefore: BudgetState;
		budgetAfter: BudgetState;
		/** The record this write makes when no eventRecord is given, for a caller that only wraps it. */
		memoryEditPlan: () => MemoryEventRecordPlan;
	}) => MemoryEventRecordPlan;
	/** The room's memory limit this write sets (a limit the card raised): it lands with the core file or not at all, and the budget after is measured against it. */
	limitTo?: number;
	/** Fields the default memory-edit record carries besides its own: what an undo took back. */
	undo?: MemoryUndoFields;
	/** An undo's notes left as they were, with their words then: kept with the rows, never in the record. */
	leftNow?: ChangeLogFile["leftNow"];
	/** Lands while the room answers, where the answer keeps the memory it started with: a learn's save (memory-apply.ts), a person's note change on the desktop (memory-entries-api.ts), and the answer's own removal of notes the person asked it to forget (persistent-room-forget-tool.ts). */
	duringTurn?: true;
	now?: Date;
}

/** What an undo's record says it took back, so a second send finds it and History marks the rows. */
export interface MemoryUndoFields {
	undoneSaveId: string;
	undoneKind: UndoneSaveKind;
	/** The undone save's own `approvedAt`. */
	undoneAt: string;
	/** Present when one note's row was undone; absent when the whole save was. */
	undoneNote?: string;
	/** The app took these notes out to learn an edited message again: no removal of the person's. */
	relearn?: true;
	/** On an undo: the person said that what the note holds was told in confidence. */
	inConfidence?: true;
	/** Every row this undo put back, by its save and note. */
	undid: Array<{ saveId: string; note: string }>;
	/** The save's notes that had changed again since, so they stayed, each with the later change's time. Their words then are kept with the rows (leftNow). */
	left?: Array<{ note: string; laterAt: string | null; laterDeletedForGood?: true }>;
	/** The undone save had raised the room's limit, and this undo put it back to this value. */
	limitLoweredTo?: number;
}

/** The writer of the save an undo took back, as the history names it. */
export type UndoneSaveKind = "memorize" | "review" | "chat-learn" | "edit" | "remember" | "rename" | "undo" | "migrate";

/** An event record a write will put down after its core file, and where. */
export interface MemoryEventRecordPlan {
	eventRecordPath: string;
	record: unknown;
}

export interface MemoryEditEventRecord {
	schemaVersion: 1;
	operation: "memory_edit";
	kind: MemoryEditKind;
	agentId: string;
	memoryEditId: string;
	/** ISO. Named `approvedAt` because every event reader in the product sorts on that field. */
	approvedAt: string;
	entryId?: string;
	entryOperation?: MemoryEditOperation;
	/** The page's id for the request that made this edit (an add), kept so a second send adds nothing. */
	requestId?: string;
	/** Who made the edit, on a shared server when the caller says. */
	by?: { readonly person: string; readonly space: string };
	entriesAssigned?: number;
	archived?: Array<{ id: string; why: ArchiveReason; topic: string; section: MemorySection }>;
	restored?: string[];
	/** entryOperation "archive_delete": the archived note that was deleted for good. */
	edit?: MemoryArchiveDeleteEdit;
	/** kind "forget": the notes and waiting conversations' pages erased, by id. */
	forgotten?: { notes: string[]; pages: string[] };
	/**
	 * entryOperation "shorten": the notes this save made, by id, which Undo takes out, never another note with their words.
	 * entryOperation "restore": the notes it brought back, which a learn never changes on the ask of that forget.
	 */
	made?: string[];
	/** entryOperation "import": the assistant the notes came from (memory-import.ts), whose ids `made` holds. */
	importedFrom?: string;
	/** entryOperation "import": the notes it brought in, and those the person left out, each as a digest of its words. */
	brought?: string[];
	leftOut?: string[];
	/** kind "undo": the save this write put back, named so the history can show that save as undone. */
	undoneSaveId?: string;
	undoneKind?: UndoneSaveKind;
	/** The undone save's own `approvedAt`, so the row can say which save was taken back without reading its record. */
	undoneAt?: string;
	/** kind "undo": one note's row was undone, this one; absent when the whole save was. */
	undoneNote?: string;
	/** kind "undo": every row it put back. Absent on an undo from before the change log, which put the whole file back. */
	undid?: MemoryUndoFields["undid"];
	/** kind "undo": the notes it left, which had changed again since. */
	left?: MemoryUndoFields["left"];
	/** kind "undo": the undone save had raised the room's limit, and this undo put it back to this value. */
	limitLoweredTo?: number;
	/** The file holding every note and page this write changed, with their words (memory-changes.ts). */
	changesRelPath?: string;
	paths: {
		/** Absent on an archive delete: the notes file did not change, so there is nothing to snapshot. */
		archivedL1bRelPath?: string;
		updatedL1bRelPath: string;
		eventRelPath: string;
	};
	budget: {
		budgetTokens: number;
		reviewTargetTokensBefore: number;
		reviewTargetTokensAfter: number;
		overBudgetBefore: boolean;
		overBudgetAfter: boolean;
	};
}

export interface MemoryWriteResult {
	agentId: string;
	memoryEditId: string;
	archivedL1bPath: string;
	updatedL1bPath: string;
	eventRecordPath: string;
	eventRelPath: string;
	budget: BudgetState;
	archived: ArchivedEntry[];
	restored: ArchivedEntry[];
}

export interface MemoryDocumentLoad {
	doc: MemoryDocument;
	archive: ArchivedEntry[];
	budget: BudgetState;
	/** True only on the one load that migrated a v1 file AND wrote it. */
	migrated: boolean;
	migration?: MemoryWriteResult;
	/** Set when the load migrated in memory only: the caller holds ids the file does not have yet, and owes that write (or none). */
	pendingMigration?: { entriesAssigned: number };
}

export interface LoadMemoryDocumentOptions {
	/**
	 * What a load may do to a file without entry ids: `true` (default) migrates and writes, as a pane edit does before its own
	 * write; `false` leaves it alone, for readers that never write; `"in-memory"` migrates and writes nothing (pendingMigration), as the pane's reads do.
	 */
	migrate?: boolean | "in-memory";
	/** The migration's write may land while the room answers, as the caller's own write after it does (MemoryWriteOptions.duringTurn). */
	duringTurn?: true;
	now?: Date;
}

/** The room is mid-turn: the model is reading this memory right now, which is why the edit waits. */
export const MEMORY_ROOM_BUSY_SENTENCE = "This room is in the middle of a turn. Wait for it to finish, then change the memory.";
export const MEMORY_ENTRY_UNKNOWN_SENTENCE = "That entry is not in this room's memory any more.";
export const MEMORY_ARCHIVED_ENTRY_UNKNOWN_SENTENCE = "That entry is not in this room's archive any more.";
/** A restore of a note the core already holds, in this or another version: nothing is put in beside it. */
export const MEMORY_ENTRY_ALREADY_IN_CORE_SENTENCE = "This note is already in memory.";
/** A restore of an older value a newer conversation replaced: it stays in the archive as history. */
export const MEMORY_ENTRY_HISTORY_SENTENCE = "This is an older value kept as history, so it cannot be restored as current.";

function productError(message: string, code: string, statusCode = 400): Error {
	const error = new Error(message);
	(error as any).statusCode = statusCode;
	(error as any).code = code;
	return error;
}

export function memoryRoomBusyError(): Error {
	return productError(MEMORY_ROOM_BUSY_SENTENCE, "memory_room_busy");
}

export function memoryEntryUnknownError(archived = false): Error {
	return productError(archived ? MEMORY_ARCHIVED_ENTRY_UNKNOWN_SENTENCE : MEMORY_ENTRY_UNKNOWN_SENTENCE, "memory_entry_unknown");
}

/** A conflict, not a bad request: the row is real, and a newer value holds its place. */
export function memoryEntryHistoryError(): Error {
	return productError(MEMORY_ENTRY_HISTORY_SENTENCE, "memory_entry_history", 409);
}

/** A conflict, not a bad request: the archive row is real, the core just holds the note already. */
export function memoryEntryAlreadyInCoreError(): Error {
	return productError(MEMORY_ENTRY_ALREADY_IN_CORE_SENTENCE, "memory_entry_already_in_core", 409);
}

function ensureDir(dir: string): void {
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/** A save's time as its ids and file names spell it: 20261202T183333Z. */
export function slugTimestamp(date: Date): string {
	return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** The short random tail a save's id ends with. */
export function shortRandomId(): string {
	return Math.random().toString(36).slice(2, 8);
}

const isoDay = localDay;

interface RoomFiles {
	instance: PersistentAgentInstance;
	agentId: string;
	l1bPath: string;
	archiveDir: string;
	archiveEntriesPath: string;
}

function roomFiles(agentIdRaw: string): RoomFiles {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const meta = instance.readAgentJson();
	if (!meta) throw productError("This room's memory cannot be opened: its record is missing or unreadable.", "memory_room_unreadable");
	const archiveDir = instance.l1bArchiveDir(meta);
	return {
		instance,
		agentId: instance.agentId,
		l1bPath: instance.l1bCurrentPath(meta),
		archiveDir,
		archiveEntriesPath: path.join(archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE),
	};
}

function readL1bOrThrow(files: RoomFiles): string {
	if (!fs.existsSync(files.l1bPath)) throw productError("This room has no memory file yet.", "memory_missing");
	return fs.readFileSync(files.l1bPath, "utf-8");
}

function readArchiveText(files: RoomFiles): string {
	try {
		return fs.readFileSync(files.archiveEntriesPath, "utf-8");
	} catch {
		return "";
	}
}

/**
 * The archive as a save that rewrites it reads it: only a missing file is empty. Any other failed read refuses the save
 * before anything lands, so an archive that can't be read is never written over with the new rows alone.
 */
function readArchiveTextToRewrite(files: RoomFiles): string {
	try {
		return fs.readFileSync(files.archiveEntriesPath, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "";
		throw productError("The archive can't be read, so nothing was changed.", "memory_archive_unreadable", 500);
	}
}

/** The guard every write passes: activeThread.inFlight, as the background-run classifier reads it, never the room lock, which the open pane holds. */
export function memoryRoomBusy(agentIdRaw: string): boolean {
	try {
		settleRoom(agentIdRaw);
		return activeThreadSummaryForRuntime(agentIdRaw, getPersistentAgentRuntimeState(agentIdRaw))?.inFlight === true;
	} catch {
		return false; // an unreadable room fails on its own file reads, with its own sentence
	}
}

/** A Maintain save that meets a turn waits up to two minutes for it to end, then refuses as before; the caller holds the save lock and writes with no await after this. */
export async function waitForMemoryRoomTurn(agentIdRaw: string, limitMs = 120_000): Promise<void> {
	for (const until = Date.now() + limitMs; memoryRoomBusy(agentIdRaw) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 250));
}

export function assertMemoryWriteAllowed(agentIdRaw: string): void {
	refuseContentWriteOf(String(agentIdRaw ?? "").trim());
	if (memoryRoomBusy(agentIdRaw)) throw memoryRoomBusyError();
}

/** The budget line: Deep Memory and Active Items in their context render against the owner's budget; the shared numerator in persistent-agent-memory-files.ts measures the same render. */
export function memoryBudgetState(agentIdRaw: string, doc: MemoryDocument, limitTo?: number): BudgetState {
	settleMemoryBudget(agentIdRaw);
	const budgetTokens = limitTo ?? readPersistentRoomMaintenanceSettings(agentIdRaw).memoryBudgetTokens;
	const tokens = reviewTargetTokens(doc);
	return { reviewTargetTokens: tokens, budgetTokens, overBudget: tokens > budgetTokens };
}

/** What settling the budget did: `settled` is true only when the budget moved; `from` and `to` are the budget before and after. */
export interface MemoryBudgetSettlement {
	settled: boolean;
	from: number;
	to: number;
}

/**
 * The first read of a room without entry ids on the default budget sets the budget to the room's size plus a quarter (at least the default, at most the ceiling), so its first Memorize does not archive most notes.
 * Call it before reading a room's budget, as getPersistentAgentStatus does; it writes the settings once per room, never the memory file, and callers refuse archived rooms.
 */
export function settleMemoryBudget(agentIdRaw: string): MemoryBudgetSettlement {
	const settings = readPersistentRoomMaintenanceSettings(agentIdRaw);
	const from = settings.memoryBudgetTokens;
	const unchanged: MemoryBudgetSettlement = { settled: false, from, to: from };
	if (settings.memoryBudgetSettled) return unchanged;
	let files: RoomFiles;
	let raw: string;
	try {
		files = roomFiles(agentIdRaw);
		raw = readL1bOrThrow(files);
	} catch {
		return unchanged;
	}
	try {
		if (isMigratedMemoryDocument(raw) || from !== MEMORY_BUDGET_DEFAULT_TOKENS) {
			writePersistentRoomMaintenanceSettings(files.agentId, { memoryBudgetSettled: true });
			return unchanged;
		}
		const size = reviewTargetEstimatedTokensFromL1b(raw);
		const to = Math.min(MEMORY_BUDGET_MAX_TOKENS, Math.max(MEMORY_BUDGET_MIN_TOKENS, Math.max(MEMORY_BUDGET_DEFAULT_TOKENS, Math.ceil((size * 1.25) / 1000) * 1000)));
		writePersistentRoomMaintenanceSettings(files.agentId, { memoryBudgetTokens: to, memoryBudgetSettled: true, ...(to !== from ? { memoryBudgetSettledTo: to } : {}) });
		if (to !== from) console.info(`memory budget settled for ${files.agentId}: ${from} -> ${to}`);
		return { settled: to !== from, from, to };
	} catch {
		return unchanged; // a settings file that cannot be written leaves the question for the next reader
	}
}

export function readArchive(agentIdRaw: string): ArchivedEntry[] {
	return parseArchive(readArchiveText(roomFiles(agentIdRaw)));
}

/** The archive as a delete that picks its rows reads it: one that can't be read refuses, never reads as empty (readArchiveTextToRewrite). */
export function readArchiveToRewrite(agentIdRaw: string): ArchivedEntry[] {
	return parseArchive(readArchiveTextToRewrite(roomFiles(agentIdRaw)));
}

export function appendArchive(agentIdRaw: string, appends: MemoryArchiveAppend[], now = new Date()): ArchivedEntry[] {
	const files = roomFiles(agentIdRaw);
	assertMemoryWriteAllowed(files.agentId);
	if (appends.length === 0) return [];
	const { text, archived } = archiveTextWith(readArchiveTextToRewrite(files), appends, [], now);
	ensureDir(files.archiveDir);
	writeFileAtomic(files.archiveEntriesPath, text);
	return archived;
}

function archiveTextWith(current: string, appends: MemoryArchiveAppend[], removeIds: string[], now: Date): { text: string; archived: ArchivedEntry[]; restored: ArchivedEntry[] } {
	let { text, entries: restored } = removeRowsFromArchive(current, removeIds);
	if (restored.length < removeIds.length) throw memoryEntryUnknownError(true);
	const day = isoDay(now);
	const entries = appends.map((append) => append.entry);
	const meta = appends.map((append) => ({ archived: append.archived ?? day, why: append.why, ...(append.until ? { until: append.until } : {}), topic: append.topic, section: append.section, ...(append.askedIn ? { askedIn: append.askedIn } : {}), ...(append.undone ? { undone: append.undone } : {}) }));
	if (entries.length > 0) text = appendToArchive(text, entries, meta);
	const archived: ArchivedEntry[] = entries.map((entry, i) => ({ ...entry, ...meta[i] }));
	return { text, archived, restored };
}

export interface MemoryArchiveDeleteResult {
	agentId: string;
	memoryEditId: string;
	deleted: ArchivedEntry;
	archive: ArchivedEntry[];
	eventRecordPath: string;
	eventRelPath: string;
}

const keptOfArchiveDelete = (deleted: ArchivedEntry) => (deleted.text ? deleted.text.slice(0, ARCHIVE_DELETE_KEEP_CHARS) : "");

/**
 * The change row of an archived note deleted for good: its topic and first characters, for the history, and on the
 * desktop the key of its whole words for an erase. A shared server, where no erase reads it, writes no key: it would let
 * a deleted tail be checked by guessing.
 */
function archiveDeleteRow(deleted: ArchivedEntry): MemoryChangeRow {
	const kept = keptOfArchiveDelete(deleted);
	return { what: "archive", id: deleted.id, change: "deleted", note: { topic: deleted.topic, section: deleted.section, entry: { id: deleted.id, kind: deleted.kind, saved: deleted.saved, pinned: deleted.pinned, text: kept } }, ...(kept.length < (deleted.text?.length ?? 0) ? { cut: true as const } : {}), ...(deleted.text && !isSharedServer() ? { wordsKey: wordingKeyOf(deleted.text) } : {}) };
}

/**
 * Deletes one archived note for good; the other writes here that destroy anything are a save's `archiveDeleteIds`
 * (Forget's take-back) and `notesDeletedForGood`, which write the same row (archiveDeleteRow). The notes file is untouched, so no
 * snapshot; the record keeps the note's topic for the history, never its words, and its row keeps its first
 * characters. It goes through the memory commit with the core unchanged, so the row and the removal land together.
 */
export function deleteArchivedEntry(agentIdRaw: string, entryId: string, now = new Date()): MemoryArchiveDeleteResult {
	const files = roomFiles(agentIdRaw);
	assertMemoryWriteAllowed(files.agentId);
	const removal = removeFromArchive(readArchiveText(files), entryId);
	if (!removal.entry) throw memoryEntryUnknownError(true);
	const deleted = removal.entry;

	const stamp = slugTimestamp(now);
	const memoryEditId = `edit_${stamp}_${shortRandomId()}`;
	const eventRecordPath = files.instance.memoryEditEventRecordPath(memoryEditId);
	const currentL1b = readL1bOrThrow(files);
	const budget = memoryBudgetState(files.agentId, parseMemoryDocument(currentL1b));

	const record: MemoryEditEventRecord = {
		schemaVersion: 1,
		operation: "memory_edit",
		kind: "user_edit",
		agentId: files.agentId,
		memoryEditId,
		approvedAt: now.toISOString(),
		entryId,
		entryOperation: "archive_delete",
		edit: {
			op: "archive_delete",
			id: deleted.id,
			topic: deleted.topic,
			section: deleted.section,
		},
		paths: {
			updatedL1bRelPath: files.instance.rootRelativePath(files.l1bPath),
			eventRelPath: files.instance.rootRelativePath(eventRecordPath),
		},
		budget: {
			budgetTokens: budget.budgetTokens,
			reviewTargetTokensBefore: budget.reviewTargetTokens,
			reviewTargetTokensAfter: budget.reviewTargetTokens,
			overBudgetBefore: budget.overBudget,
			overBudgetAfter: budget.overBudget,
		},
	};
	const changes: MemoryChangeRow[] = [archiveDeleteRow(deleted)];
	commitMemoryWrite(files, { writeId: memoryEditId, currentL1b, nextL1b: currentL1b, archivedL1bPath: null, archiveRemoveIds: [entryId], plan: { eventRecordPath, record }, changes });

	return {
		agentId: files.agentId,
		memoryEditId,
		deleted,
		archive: parseArchive(removal.text),
		eventRecordPath,
		eventRelPath: record.paths.eventRelPath,
	};
}

/** The memory as the room reads it, with archive pointers; a never-migrated file comes back verbatim. Never writes or migrates. */
export function contextRender(agentIdRaw: string): string {
	const files = roomFiles(agentIdRaw);
	return renderMemoryContext(readL1bOrThrow(files), readArchiveText(files), { asRead: true });
}

/** Migration's fallback saved-on date: the file's last checkpoint day, else its last consolidation day, each a day this memory demonstrably changed; today when there is neither. */
function fallbackSavedDate(doc: MemoryDocument, now: Date): string {
	for (const label of ["Last checkpoint at", "Last consolidation at"]) {
		const match = new RegExp(`^-\\s*${label}:\\s*(\\d{4}-\\d{2}-\\d{2})`, "m").exec(doc.chronos);
		if (match) return match[1];
	}
	return isoDay(now);
}

/** The parsed document with its counter never below one past the highest number the archive holds or a Forget erased: an id minted below it would duplicate an archived row the day it is restored, or give a forgotten note's id out again. */
function parseWithCounterAboveArchive(l1b: string, archive: ArchivedEntry[], forgotten: readonly string[]): MemoryDocument {
	const doc = parseMemoryDocument(l1b);
	doc.nextEntryNumber = Math.max(doc.nextEntryNumber, highestEntryNumber([...archive.map((entry) => entry.id), ...forgotten]) + 1);
	return doc;
}

/**
 * The file a whole save's Undo puts back, its id counter never below today's: the next note would take an undone note's
 * id, and Forget would leave the undone words with it. Byte for byte but for that number, and as given while its notes'
 * own ids already reach that counter. A file from before ids has no counter: its notes go back with the ids they have
 * now, or the save's own for a note it changed, and any other with an id never given out, so none takes the id of a
 * note in the archive or one the save added.
 */
export function memoryFileKeepingCounter(agentIdRaw: string, fileBefore: string, rows: readonly MemoryChangeRow[], now: Date): string {
	const parsed = parseMemoryDocument(fileBefore);
	const current = readMemoryDocument(agentIdRaw);
	// Its own ids reach today's counter: no id was given out past them, and it goes back as it was.
	if (migrateMemoryDocument(parsed, { fallbackSaved: fallbackSavedDate(parsed, now) }).doc.nextEntryNumber >= current.nextEntryNumber) return fileBefore;
	const counted = fileBefore.replace(/^([ \t]*<!--\s*entries:\s*next=)\d+/m, `$1${current.nextEntryNumber}`);
	if (counted !== fileBefore) return counted;
	const had = new Set(parsed.topics.flatMap((topic) => topic.entries.map((entry) => entry.id)).filter(Boolean));
	const { doc } = migrateMemoryDocument({ ...parsed, nextEntryNumber: Math.max(parsed.nextEntryNumber, current.nextEntryNumber) }, { fallbackSaved: fallbackSavedDate(parsed, now) });
	const saved = new Set(rows.map((row) => entryBaseId(row.id)));
	const known = [
		...rows.flatMap((row) => (row.what === "note" && row.id && row.before ? [{ id: row.id, topic: row.before.topic, text: comparableNoteText(row.before.entry.text) }] : [])),
		...current.topics.flatMap((topic) => topic.entries.filter((entry) => entry.id && !saved.has(entryBaseId(entry.id))).map((entry) => ({ id: entry.id, topic: topic.title, text: comparableNoteText(entry.text) }))),
	];
	const taken = new Set(had);
	for (const topic of doc.topics) for (const entry of topic.entries) {
		if (had.has(entry.id)) continue;
		const text = comparableNoteText(entry.text);
		const match = known.find((candidate) => !taken.has(candidate.id) && candidate.topic === topic.title && candidate.text === text);
		if (!match) continue;
		taken.add(match.id);
		entry.id = match.id;
	}
	return renderMemoryDocument(doc, "storage");
}

// --- the erased ids ---------------------------------------------------------------------

/** An id a Forget erased, with when: ids only, never words, so the id is never given out again and Undo can say when it went. */
export interface ForgottenNote {
	id: string;
	at: string;
}

function forgottenNotesFile(files: RoomFiles): string {
	return path.join(files.archiveDir, "forgotten-notes.json");
}

function readForgottenNotesIn(files: RoomFiles): ForgottenNote[] {
	const list = (readJson(forgottenNotesFile(files)) as { notes?: unknown } | null)?.notes;
	return Array.isArray(list) ? list.filter((row): row is ForgottenNote => typeof row?.id === "string" && typeof row?.at === "string") : [];
}

export function readForgottenNotes(agentIdRaw: string): ForgottenNote[] {
	return readForgottenNotesIn(roomFiles(agentIdRaw));
}

/** Locked. Adds the ids not on the list yet; an id already there keeps its first time. */
export function recordForgottenNotesLocked(agentIdRaw: string, ids: readonly string[], at: string): void {
	const files = roomFiles(agentIdRaw);
	const known = readForgottenNotesIn(files);
	const have = new Set(known.map((row) => row.id));
	const added = [...new Set(ids)].filter((id) => !have.has(id)).map((id) => ({ id, at }));
	if (added.length === 0) return;
	ensureDir(files.archiveDir);
	writeFileAtomic(forgottenNotesFile(files), JSON.stringify({ schemaVersion: 1, notes: [...known, ...added] }, null, 2) + "\n");
}

/** The memory as the file holds it, parsed and never migrated or written: what a read inside another save's span uses. */
export function readMemoryDocument(agentIdRaw: string): MemoryDocument {
	const files = roomFiles(agentIdRaw);
	return parseWithCounterAboveArchive(readL1bOrThrow(files), parseArchive(readArchiveText(files)), readForgottenNotesIn(files).map((row) => row.id));
}

export function loadMemoryDocument(agentIdRaw: string, options: LoadMemoryDocumentOptions = {}): MemoryDocumentLoad {
	const files = roomFiles(agentIdRaw);
	const now = options.now ?? new Date();
	const raw = readL1bOrThrow(files);
	const archive = parseArchive(readArchiveText(files));
	const forgotten = readForgottenNotesIn(files).map((row) => row.id);
	const parsed = parseWithCounterAboveArchive(raw, archive, forgotten);
	// A marked file can still hold a note without its marker (the scaffold's
	// starter goal): it is marked like a file nobody has migrated yet.
	const unmarked = parsed.topics.some((topic) => topic.entries.some((entry) => !entry.id));
	if ((isMigratedMemoryDocument(raw) && !unmarked) || options.migrate === false) {
		return { doc: parsed, archive, budget: memoryBudgetState(files.agentId, parsed), migrated: false };
	}
	const migrated = migrateMemoryDocument(parsed, { fallbackSaved: fallbackSavedDate(parsed, now) });
	if (options.migrate === "in-memory") {
		return {
			doc: migrated.doc,
			archive,
			budget: memoryBudgetState(files.agentId, migrated.doc),
			migrated: false,
			pendingMigration: { entriesAssigned: migrated.assigned },
		};
	}
	const migration = writeMemoryDocument(files.agentId, migrated.doc, {
		why: "migrate",
		snapshotLabel: "migrate",
		entriesAssigned: migrated.assigned,
		now,
		...(options.duringTurn ? { duringTurn: true as const } : {}),
	});
	// Re-read what landed: the caller's document must be the one on disk, stamped Chronos included, or its next write would revert it.
	const doc = parseWithCounterAboveArchive(fs.readFileSync(files.l1bPath, "utf-8"), archive, forgotten);
	return { doc, archive, budget: migration.budget, migrated: true, migration };
}

/** How many of a room's newest records a resent request reads: it comes minutes after the first, so a long history is never read whole. */
export const RECENT_RECORDS_READ = 500;

/** A folder's newest records, newest first: a name is its label then its write time, so the order is the time's, whatever the label. */
export function newestRecordFiles(dir: string): string[] {
	const time = (file: string) => file.slice(file.indexOf("_") + 1);
	return fs.readdirSync(dir).filter((file) => file.endsWith(".json")).sort((a, b) => time(b).localeCompare(time(a))).slice(0, RECENT_RECORDS_READ);
}

/** The newest of the room's recent edit records that matches, or null: what a request sent again finds out from. */
export function findMemoryEditRecord(agentIdRaw: string, matches: (record: MemoryEditEventRecord) => boolean): MemoryEditEventRecord | null {
	const dir = roomFiles(agentIdRaw).instance.memoryEditEventDir();
	let files: string[];
	try {
		files = newestRecordFiles(dir);
	} catch {
		return null;
	}
	for (const file of files) {
		const record = readEditRecord(dir, file);
		if (record && matches(record)) return record;
	}
	return null;
}

/** Every edit record of the room that matches, however many saves came since: for what must hold as long as the chat does. */
export function memoryEditRecordsWhere(agentIdRaw: string, matches: (record: MemoryEditEventRecord) => boolean): MemoryEditEventRecord[] {
	const dir = roomFiles(agentIdRaw).instance.memoryEditEventDir();
	let files: string[];
	try {
		files = fs.readdirSync(dir).filter((file) => file.endsWith(".json"));
	} catch (error) {
		// A room with no edit yet has no folder; any other failure is not "none".
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	return files.map((file) => readEditRecord(dir, file)).filter((record): record is MemoryEditEventRecord => !!record && matches(record));
}

/** One edit record, or null when it can't be read: an unreadable record matches nothing. */
function readEditRecord(dir: string, file: string): MemoryEditEventRecord | null {
	try {
		return JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")) as MemoryEditEventRecord;
	} catch {
		return null;
	}
}

/**
 * The one write, in this order: the intent (memory-commit.ts), the snapshot, the core as the commit point, then the
 * archive's new rows and removals, the limit and the event record, which a crash leaves to the next request. The intent
 * carries the new rows, so a note leaving the core is never in both files and never in neither.
 */
export function writeMemoryDocument(agentIdRaw: string, doc: MemoryDocument, options: MemoryWriteOptions): MemoryWriteResult {
	const files = roomFiles(agentIdRaw);
	if (options.duringTurn) refuseContentWriteOf(files.agentId);
	else assertMemoryWriteAllowed(files.agentId);
	return writeMemoryDocumentNow(files, doc, options);
}

/**
 * The same write from inside another save's span, Forget's, whose caller holds the room quiet under the lock: no turn
 * check, since it reads the room's status, which would settle that very save again (room-settle.ts).
 */
export function writeMemoryDocumentInSave(agentIdRaw: string, doc: MemoryDocument, options: Omit<MemoryWriteOptions, "duringTurn">, span: { withinForget?: true } = {}): MemoryWriteResult {
	const files = roomFiles(agentIdRaw);
	refuseContentWriteOf(files.agentId);
	return writeMemoryDocumentNow(files, doc, options, span);
}

function writeMemoryDocumentNow(files: RoomFiles, doc: MemoryDocument, options: MemoryWriteOptions, span: { withinForget?: true } = {}): MemoryWriteResult {
	const now = options.now ?? new Date();
	const currentL1b = readL1bOrThrow(files);
	const before = memoryBudgetState(files.agentId, parseMemoryDocument(currentL1b));

	const stamp = slugTimestamp(now);
	const memoryEditId = `${options.snapshotLabel}_${stamp}_${shortRandomId()}`;
	const archivedL1bPath = path.join(files.archiveDir, `${stamp}-before-${memoryEditId}.md`);
	const stampChronos = options.stampChronos ?? ((l1b: string, at: Date) => updateChronosForMemoryEdit(l1b, at));
	const nextL1b = stampChronos(renderMemoryDocument(cloneDocument(doc), "storage"), now, memoryEditId);
	const deleteIds = options.archiveDeleteIds ?? [];
	const rewritesArchive = (options.archiveAppend?.length ?? 0) > 0 || (options.archiveRemoveIds?.length ?? 0) > 0 || deleteIds.length > 0;
	const archiveBefore = rewritesArchive ? readArchiveTextToRewrite(files) : readArchiveText(files);
	const archiveUpdate = archiveTextWith(archiveBefore, options.archiveAppend ?? [], [...(options.archiveRemoveIds ?? []), ...deleteIds], now);
	const goneForGood = options.notesDeletedForGood ?? [];
	const goneIds = new Set(goneForGood.map((gone) => gone.entry.id));
	const deletedRows = [
		...archiveUpdate.restored.filter((entry) => deleteIds.includes(entry.id)),
		...goneForGood.map((gone): ArchivedEntry => ({ ...gone.entry, archived: isoDay(now), why: "user", topic: gone.topic, section: gone.section })),
	].map(archiveDeleteRow);

	const after = memoryBudgetState(files.agentId, parseMemoryDocument(nextL1b), options.limitTo);
	const plan = options.eventRecord
		? options.eventRecord({
			agentId: files.agentId,
			writeId: memoryEditId,
			now,
			currentL1b,
			writtenL1b: nextL1b,
			archivedL1bPath,
			updatedL1bPath: files.l1bPath,
			budgetBefore: before,
			budgetAfter: after,
			memoryEditPlan: () => memoryEditRecordPlan(files, memoryEditId, now, archivedL1bPath, before, after, options),
		})
		: memoryEditRecordPlan(files, memoryEditId, now, archivedL1bPath, before, after, options);
	const noteRows = changeRowsOf(currentL1b, nextL1b, { archiveAppend: options.archiveAppend, archiveRemoveIds: options.archiveRemoveIds, notesBefore: options.notesBefore });
	const changes = [...noteRows.filter((row) => !(row.what === "note" && goneIds.has(row.id))), ...deletedRows];
	commitMemoryWrite(files, {
		writeId: memoryEditId,
		currentL1b,
		nextL1b,
		archivedL1bPath,
		...(span.withinForget ? { withinForget: true as const } : {}),
		...(options.archiveAppend?.length ? { archiveAppend: options.archiveAppend.map((append) => ({ ...append, archived: append.archived ?? isoDay(now) })) } : {}),
		...(options.archiveRemoveIds?.length || deleteIds.length ? { archiveRemoveIds: [...(options.archiveRemoveIds ?? []), ...deleteIds] } : {}),
		...(options.limitTo !== undefined ? { limitTo: options.limitTo } : {}),
		plan,
		changes,
		...(options.leftNow?.length ? { leftNow: options.leftNow } : {}),
	});
	return {
		agentId: files.agentId,
		memoryEditId,
		archivedL1bPath,
		updatedL1bPath: files.l1bPath,
		eventRecordPath: plan.eventRecordPath,
		eventRelPath: files.instance.rootRelativePath(plan.eventRecordPath),
		budget: after,
		archived: archiveUpdate.archived,
		restored: archiveUpdate.restored.filter((entry) => !deleteIds.includes(entry.id)),
	};
}

function memoryEditRecordPlan(files: RoomFiles, memoryEditId: string, now: Date, archivedL1bPath: string, before: BudgetState, after: BudgetState, options: MemoryWriteOptions): MemoryEventRecordPlan {
	const eventRecordPath = files.instance.memoryEditEventRecordPath(memoryEditId);
	const record: MemoryEditEventRecord = {
		schemaVersion: 1,
		operation: "memory_edit",
		kind: options.why,
		agentId: files.agentId,
		memoryEditId,
		approvedAt: now.toISOString(),
		...(options.entryId ? { entryId: options.entryId } : {}),
		...(options.operation ? { entryOperation: options.operation } : {}),
		...(options.requestId ? { requestId: options.requestId } : {}),
		...(options.made?.length ? { made: [...options.made] } : {}),
		...(options.by ? { by: { person: options.by.person, space: options.by.space } } : {}),
		...(options.entriesAssigned !== undefined ? { entriesAssigned: options.entriesAssigned } : {}),
		...(options.archiveAppend?.length ? { archived: options.archiveAppend.map((append) => ({ id: append.entry.id, why: append.why, topic: append.topic, section: append.section })) } : {}),
		...(options.archiveRemoveIds?.length ? { restored: [...options.archiveRemoveIds] } : {}),
		...(options.undo ?? {}),
		paths: {
			archivedL1bRelPath: files.instance.rootRelativePath(archivedL1bPath),
			updatedL1bRelPath: files.instance.rootRelativePath(files.l1bPath),
			eventRelPath: files.instance.rootRelativePath(eventRecordPath),
		},
		budget: {
			budgetTokens: after.budgetTokens,
			reviewTargetTokensBefore: before.reviewTargetTokens,
			reviewTargetTokensAfter: after.reviewTargetTokens,
			overBudgetBefore: before.overBudget,
			overBudgetAfter: after.overBudget,
		},
	};
	return { eventRecordPath, record };
}

/** A memory write in flight (memory-commit.ts): ids, the hash of the core it writes, and what follows the core. */
interface MemoryCommitIntent {
	writeId: string;
	l1bSha256: string;
	/** Absent on a write that leaves the core as it is (a delete for good): no copy, and the core is not written. */
	archivedL1bRelPath?: string;
	limitTo?: number;
	/** Archive rows that join the archive after the core landed, each with its own day. */
	archiveAppend?: MemoryArchiveAppend[];
	/** Archive rows that leave the archive after the core landed. */
	archiveRemoveIds?: string[];
	eventRecordRelPath: string;
	record: unknown;
	/** The write's rows and the file they go to, written before the record, which names it. */
	changeLog?: { relPath: string; log: ChangeLogFile };
	/** An earlier save whose rest could not be finished yet: finished first, never written over. */
	earlier?: MemoryCommitIntent;
}

export function sha256(text: string): string {
	return crypto.createHash("sha256").update(text, "utf-8").digest("hex");
}

/**
 * The intent, the snapshot, the core (the commit point), then the rest. A failure after the core
 * keeps its intent for the next request to finish, so the caller hears that the save landed, which is true.
 */
function commitMemoryWrite(files: RoomFiles, input: { writeId: string; currentL1b: string; nextL1b: string; archivedL1bPath: string | null; archiveAppend?: MemoryArchiveAppend[]; archiveRemoveIds?: string[]; limitTo?: number; plan: MemoryEventRecordPlan; changes: MemoryChangeRow[]; leftNow?: ChangeLogFile["leftNow"]; withinForget?: true }): void {
	const rootDir = files.instance.rootDir;
	// The rows hold the notes' words, so they go to their own file and the record, whichever writer built it, only names it.
	// Its write order tells two saves of one millisecond apart (memory-changes.ts, writtenOrder), and `copySha256` whether
	// the copy of memory from before the save is still what it was (memory-undo.ts, fileBeforeIfNewest).
	const changesRelPath = files.instance.rootRelativePath(changeLogPath(files.archiveDir, input.writeId));
	const record = input.plan.record !== null && typeof input.plan.record === "object" ? { ...input.plan.record, changesRelPath, writeOrder: nextWriteOrder(), ...(input.archivedL1bPath ? { copySha256: sha256(input.currentL1b) } : {}) } : input.plan.record;
	const intent: MemoryCommitIntent = {
		writeId: input.writeId,
		l1bSha256: sha256(input.nextL1b),
		...(input.archivedL1bPath ? { archivedL1bRelPath: files.instance.rootRelativePath(input.archivedL1bPath) } : {}),
		...(input.limitTo !== undefined ? { limitTo: input.limitTo } : {}),
		...(input.archiveAppend?.length ? { archiveAppend: input.archiveAppend } : {}),
		...(input.archiveRemoveIds?.length ? { archiveRemoveIds: input.archiveRemoveIds } : {}),
		eventRecordRelPath: files.instance.rootRelativePath(input.plan.eventRecordPath),
		record,
		changeLog: { relPath: changesRelPath, log: { saveId: input.writeId, changes: input.changes, ...(input.leftNow?.length ? { leftNow: input.leftNow } : {}) } },
	};
	// A pending save rides along only when its core is the one on disk now; one
	// whose core never landed is settled here, so nothing of it is finished.
	const earlier = readCommitIntent<MemoryCommitIntent>(rootDir, "memory");
	if (earlier && earlier.l1bSha256 === sha256(input.currentL1b)) intent.earlier = earlier;
	else if (earlier) {
		try {
			settleMemoryIntent(files.agentId, rootDir, input.currentL1b, earlier);
		} catch (error) {
			console.error(`[memory-commit] a memory save in ${files.agentId} that never landed could not be cleared: ${(error as Error)?.name ?? "Error"}`);
		}
	}
	// Synchronous from the intent to its clear: the settle runs outside the save lock, so an await here would let a status request finish or drop this save mid-flight.
	writeCommitIntent(rootDir, "memory", intent, input.withinForget ? { withinForget: true } : {});
	if (input.archivedL1bPath) {
		ensureDir(files.archiveDir);
		writeFileAtomic(input.archivedL1bPath, input.currentL1b);
		writeFileAtomic(files.l1bPath, input.nextL1b);
	}
	try {
		finishMemoryCommit(files.agentId, rootDir, intent);
		clearCommitIntent(rootDir, "memory");
	} catch (error) {
		console.error(`[memory-commit] a memory save in ${files.agentId} landed; its record waits for the next request: ${(error as Error)?.name ?? "Error"}`);
	}
}

/** The archive's side of a save, safe to run twice. */
function applyArchiveRows(agentId: string, appends: MemoryArchiveAppend[], removeIds: string[]): void {
	if (appends.length === 0 && removeIds.length === 0) return;
	const files = roomFiles(agentId);
	const before = readArchiveTextToRewrite(files);
	const held = parseArchive(before);
	// A row already in: this step ran before.
	const missing = appends.filter((append) => !held.some((row) => row.id === append.entry.id && row.archived === append.archived && row.why === append.why));
	// An id with no row is already out: this step ran before.
	const { text } = removeRowsFromArchive(archiveTextWith(before, missing, [], new Date()).text, removeIds);
	if (text !== before) writeFileAtomic(files.archiveEntriesPath, text);
}

/** What follows the core file, each step safe to run twice. */
function finishMemoryCommit(agentId: string, rootDir: string, intent: MemoryCommitIntent): void {
	if (intent.earlier) finishMemoryCommit(agentId, rootDir, intent.earlier);
	applyArchiveRows(agentId, intent.archiveAppend ?? [], intent.archiveRemoveIds ?? []);
	if (intent.limitTo !== undefined && readPersistentRoomMaintenanceSettings(agentId).memoryBudgetTokens !== intent.limitTo) {
		writePersistentRoomMaintenanceSettings(agentId, { memoryBudgetTokens: intent.limitTo });
	}
	// The rows before the record that names them, so a record on disk always has its rows.
	if (intent.changeLog) writeChangeLog(path.join(rootDir, intent.changeLog.relPath), intent.changeLog.log);
	const eventRecordPath = path.join(rootDir, intent.eventRecordRelPath);
	// A record a kill cut short before this write was atomic reads as none, and is written whole.
	if (!readJson(eventRecordPath)) {
		ensureDir(path.dirname(eventRecordPath));
		writeFileAtomic(eventRecordPath, JSON.stringify(intent.record, null, 2) + "\n");
	}
}

/** A memory write a crash left pending: its core landed, so it is finished; it did not, so nothing was saved and its snapshot goes. */
registerCommitSettler("memory", (agentId, rootDir, intent: MemoryCommitIntent) => {
	const files = roomFiles(agentId);
	const core = fs.existsSync(files.l1bPath) ? fs.readFileSync(files.l1bPath, "utf-8") : "";
	settleMemoryIntent(files.agentId, rootDir, core, intent);
	clearCommitIntent(rootDir, "memory");
});

/** The newest core that landed is finished with every earlier save it carries; any other leaves its earlier saves to be settled on their own. */
function settleMemoryIntent(agentId: string, rootDir: string, core: string, intent: MemoryCommitIntent): void {
	if (sha256(core) === intent.l1bSha256) return finishMemoryCommit(agentId, rootDir, intent);
	if (intent.archivedL1bRelPath) {
		const snapshot = path.join(rootDir, intent.archivedL1bRelPath);
		if (fs.existsSync(snapshot) && fs.readFileSync(snapshot, "utf-8") !== core) settleRowByRow(agentId, core, intent);
		fs.rmSync(snapshot, { force: true });
	}
	if (intent.earlier) settleMemoryIntent(agentId, rootDir, core, intent.earlier);
}

/**
 * A core that is neither side of its save was changed after the kill, by a person or another writer, so it cannot say
 * whether the save landed. Each row can: one leaving the core is owed to the archive once its id is gone from the core,
 * and one coming back leaves the archive only once its id is in the core. No note ends in both files or in neither.
 * The save's record and limit are dropped, since nothing shows they apply.
 */
function settleRowByRow(agentId: string, core: string, intent: MemoryCommitIntent): void {
	const inCore = new Set(parseMemoryDocument(core).topics.flatMap((topic) => topic.entries.map((entry) => entry.id)));
	applyArchiveRows(agentId, (intent.archiveAppend ?? []).filter((append) => !inCore.has(append.entry.id)), (intent.archiveRemoveIds ?? []).filter((id) => inCore.has(id)));
}

export interface MemoryRestoreOptions {
	/** The bytes to write as `current.md`, verbatim: a rename's text, or an earlier copy of this room. */
	restoredL1b: string;
	/** The `<event>` half of the snapshot name and the write id's prefix ("rename"). */
	snapshotLabel: string;
	/** Archive rows taken out with the file. */
	archiveRemoveIds?: string[];
	/** The written file's notes with the ids an earlier save gave them (an undo putting back a file from before ids): its rows pair against them. */
	notesAfter?: MemoryDocument;
	/** This write's event record and where it lands, built before the core is written. Same seam Memorize uses. */
	eventRecord(input: {
		agentId: string;
		writeId: string;
		now: Date;
		currentL1b: string;
		restoredL1b: string;
		archivedL1bPath: string;
		updatedL1bPath: string;
		budgetBefore: BudgetState;
		budgetAfter: BudgetState;
	}): MemoryEventRecordPlan;
	/** The room's memory limit this write sets with the file. */
	limitTo?: number;
	/** A rename writes during a turn, as it always has: the turn check is the other writers'. */
	duringTurn?: true;
	now?: Date;
}

export interface MemoryRestoreResult {
	agentId: string;
	writeId: string;
	archivedL1bPath: string;
	updatedL1bPath: string;
	eventRecordPath: string;
	eventRelPath: string;
	budget: BudgetState;
	/** The ids actually taken out of the archive; a row already gone is not one of them. */
	removedArchiveIds: string[];
}

/**
 * The other write: a whole file as given, byte for byte, never re-rendered through writeMemoryDocument, in the same
 * order as every write here, with its rows. Chronos is not stamped: the file carries its own.
 */
export function restoreMemoryFile(agentIdRaw: string, options: MemoryRestoreOptions): MemoryRestoreResult {
	const files = roomFiles(agentIdRaw);
	if (!options.duringTurn) assertMemoryWriteAllowed(files.agentId);
	const now = options.now ?? new Date();
	const currentL1b = readL1bOrThrow(files);
	const before = memoryBudgetState(files.agentId, parseMemoryDocument(currentL1b));

	const stamp = slugTimestamp(now);
	const writeId = `${options.snapshotLabel}_${stamp}_${shortRandomId()}`;
	const archivedL1bPath = path.join(files.archiveDir, `${stamp}-before-${writeId}.md`);

	// A row the archive no longer holds is skipped, not refused: the caller's staleness check vouches for the rows, and a memory already back is never held hostage to a row taken out by hand.
	const removedArchiveIds = removeRowsFromArchive(readArchiveText(files), options.archiveRemoveIds ?? []).entries.map((row) => row.id);

	const after = memoryBudgetState(files.agentId, parseMemoryDocument(options.restoredL1b), options.limitTo);
	const plan = options.eventRecord({
		agentId: files.agentId,
		writeId,
		now,
		currentL1b,
		restoredL1b: options.restoredL1b,
		archivedL1bPath,
		updatedL1bPath: files.l1bPath,
		budgetBefore: before,
		budgetAfter: after,
	});
	commitMemoryWrite(files, {
		writeId,
		currentL1b,
		nextL1b: options.restoredL1b,
		archivedL1bPath,
		...(removedArchiveIds.length > 0 ? { archiveRemoveIds: removedArchiveIds } : {}),
		...(options.limitTo !== undefined ? { limitTo: options.limitTo } : {}),
		plan,
		changes: changeRowsOf(currentL1b, options.restoredL1b, { archiveRemoveIds: removedArchiveIds, ...(options.notesAfter ? { notesAfter: options.notesAfter } : {}) }),
	});
	return {
		agentId: files.agentId,
		writeId,
		archivedL1bPath,
		updatedL1bPath: files.l1bPath,
		eventRecordPath: plan.eventRecordPath,
		eventRelPath: files.instance.rootRelativePath(plan.eventRecordPath),
		budget: after,
		removedArchiveIds,
	};
}
