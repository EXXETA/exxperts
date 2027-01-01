/** What a room's History shows, read from the event records, the change log and the archived copies. It writes nothing. */

import fs from "node:fs";
import path from "node:path";
import {
	createPersistentAgentInstance,
	type AbsorbEventRecord,
	type CheckpointEventRecord,
	type ReviewEventRecord,
	type StructuralReviewEventRecord,
} from "./persistent-agents.js";
import { broughtFrom } from "./memory-brought.js";
import { extractMemorySourceParts, memoryMetrics } from "./memory-shape.js";
import { entryBaseId, renderMemoryContext } from "./memory-entries.js";
import { readArchive, readMemoryDocument, type MemoryEditEventRecord, type UndoneSaveKind } from "./memory-entries-store.js";
import { forgottenRowKeyOfSave } from "./persistent-room-tool-policy.js";
import { readChangeLog, readChangeSaves, savesOfMoveNewestFirst, undoneRowKey, undoneRowsOf, type MemoryChangeRow } from "./memory-changes.js";
import type { CallSpan } from "./call-span.js";
import { learningCostThisWeek } from "./memory-learn-cost.js";
import { memoryOn } from "./memory-switch.js";

/** What one row of a save did to a note or a page, as History words it. */
export type MemoryHistoryChangeKind = "added" | "restored" | "changed" | "moved" | "pinned" | "unpinned" | "finished" | "reopened" | "archived" | "removed" | "kept" | "deleted" | "remembered" | "folded" | "page-changed";

/** One row of a save: one note or page it changed. */
export interface MemoryHistoryChange {
	change: MemoryHistoryChangeKind;
	/** The note's id the undo route takes; null on a row Undo does not serve (a page, the archive alone, a migration, a note without an id). */
	note: string | null;
	/** The words before and after: a note's text, or a page's title. */
	before?: string;
	after?: string;
	/** The note's topic after the change (before, for one taken out). */
	topic?: string;
	/** A moved note's topic before. */
	fromTopic?: string;
	/** The assistant an added note was brought in from. */
	from?: string;
	/** A later undo put this row back. */
	undone?: true;
	/** On an undone row: the app took it back because the person said they told it in confidence. */
	inConfidence?: true;
	/** A Forget erased this row's words: it shows none, and has no Undo. */
	forgotten?: true;
	/** On a forgotten row: its note still stands (in memory or the archive), so only earlier words of it went. */
	earlierWords?: true;
	/** On an undone row: the undo's own row for the note, which Redo takes back through the same undo route. */
	redo?: { saveId: string; note: string };
	/** Where one save alone was asked for: a later learn gave this note other words. */
	later?: true;
}

/** One memory-changing event for the room's history, composed from the event records under events/, never from model output. */
export interface MemoryHistoryEvent {
	ts: number;
	/** `user_edit` is a Memory pane change, `migrate` the one-time write that gave entry ids, `undo` a change taken back, `rename` the room's new name written into its notes, `forget` a note's words erased (no words, no Undo). */
	kind: "checkpoint" | "learn" | "review" | "chat-learn" | "user_edit" | "migrate" | "undo" | "rename" | "forget";
	/** the event record's own id: checkpointId, absorbId, reviewId, structuralReviewId, chatLearnId or memoryEditId */
	id?: string | null;
	/** The record id under the name the undo route takes; undo serves Memorize and Review rows only. */
	saveId?: string | null;
	/** checkpoint: the kept session's title (older records may lack it) */
	title?: string | null;
	/** learn: how many Recent Context sessions were consolidated */
	sessions?: number | null;
	/** learn: the Deep Memory and Active Items size before and after, estimated tokens */
	deepTokensBefore?: number | null;
	deepTokensAfter?: number | null;
	/** review: the Deep Memory and Active Items token delta (negative = trimmed) */
	tokenDelta?: number | null;
	topicsTidied?: number | null;
	notesChanged?: number | null;
	entryId?: string | null;
	/** user_edit: what was done to it (add | edit | pin | unpin | move | status | delete | restore | archive_delete) */
	operation?: string | null;
	/** user_edit archive_delete: the topic the deleted note had, so the row can name it */
	topic?: string | null;
	entriesAssigned?: number | null;
	/** undo: which save was taken back, of which kind, and when it had been saved */
	undoneSaveId?: string | null;
	undoneKind?: UndoneSaveKind | null;
	undoneAt?: string | null;
	/** undo: the one note whose row was undone; absent when the whole save was */
	undoneNote?: string | null;
	/** learn/review: a later undo took this save back; the row stays and says so. */
	undone?: boolean;
	/** chat-learn: the move rewrote at least one of the room's older notes. */
	rewritten?: boolean;
	/** chat-learn: a save of the room's memory update for the new version; History lists the whole update as one row, with no list. */
	upgrade?: boolean;
	/** chat-learn: the conversation it learned from. */
	conversationId?: string;
	/** chat-learn: the call everything the person said in it was said in (call-span.ts); none for a save from before, or where they also typed. */
	call?: CallSpan;
	/** chat-learn: the update this save is of, by its chat line, so the Memory tab's History shows its saves as one row. */
	move?: string;
	/** undo of the move's save: what its line said (memory-summaries-to-notes.ts). */
	undoneMove?: { summaries: number; rewritten: boolean } | null;
	/** Every note and page this save changed; absent on a save from before the change log. */
	changes?: MemoryHistoryChange[];
	/** forget: how many notes and waiting conversations went, counted only: the row names none of them. */
	forgottenNotes?: number;
	forgottenPages?: number;
	/** A delete or a kept part asked in the chat: the key of its line under that answer (forgottenRowKey), which History leads to. */
	askedIn?: string;
}

/** Each record folder as one answer read it (oneReadOfRecords), by folder; null outside one. */
let recordsThisAnswer: Map<string, unknown[]> | null = null;

/**
 * Runs one answer with each record folder read once: the Memory page's summary, sessions and History read the same
 * records, and a room with years of Remembers holds thousands. Nothing is kept once the answer is built.
 */
function oneReadOfRecords<T>(build: () => T): T {
	if (recordsThisAnswer) return build();
	recordsThisAnswer = new Map();
	try {
		return build();
	} finally {
		recordsThisAnswer = null;
	}
}

/** Every record in a folder that parses, in folder order; none for a folder that can't be listed. Shared within one answer: callers copy before they sort. */
function recordsIn(dir: string): readonly unknown[] {
	const known = recordsThisAnswer?.get(dir);
	if (known) return known;
	let files: string[] = [];
	try {
		files = fs.readdirSync(dir);
	} catch {
		// none of this kind yet
	}
	const records: unknown[] = [];
	for (const file of files) {
		if (!file.endsWith(".json")) continue;
		try {
			records.push(JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")));
		} catch {
			// skip an unreadable/partial record rather than failing the whole room
		}
	}
	recordsThisAnswer?.set(dir, records);
	return records;
}

function readEventRecords<T extends { approvedAt: string }>(id: string, pickDir: (instance: ReturnType<typeof createPersistentAgentInstance>) => string): T[] {
	let dir: string;
	try {
		dir = pickDir(createPersistentAgentInstance(id));
	} catch {
		return [];
	}
	const records = recordsIn(dir) as T[];
	// A record with a malformed approvedAt would sort unpredictably and ship an
	// unparseable timestamp to the UI; drop it rather than guess.
	const usable = records.filter((r) => Number.isFinite(Date.parse(r.approvedAt)));
	usable.sort((a, b) => Date.parse(a.approvedAt) - Date.parse(b.approvedAt));
	return usable;
}

function readCheckpoints(id: string): CheckpointEventRecord[] {
	return readEventRecords<CheckpointEventRecord>(id, (instance) => instance.checkpointEventDir());
}

/** What the model reads: every size here is measured on this render, never the raw file, so the Memory tab and the room's limit (reviewTargetEstimatedTokensFromL1b) agree. */
function memoryContextRender(l1b: string): string {
	try {
		return renderMemoryContext(l1b);
	} catch {
		return l1b; // unparsable topology: the raw file is the only honest reading
	}
}

/** The Recent Context sessions, one per `### RC-#### | STATUS | date | Title` subsection, sized in the memory map's unit. */
function recentContextSessions(recentContext: string): Array<{ id: string | null; checkpointId: string | null; title: string; tokens: number; ts: number | null; tsPrecise: boolean; content: string }> {
	const headings = Array.from(recentContext.matchAll(/^###\s+(.+?)\s*$/gm));
	const out: Array<{ id: string | null; checkpointId: string | null; title: string; tokens: number; ts: number | null; tsPrecise: boolean; content: string }> = [];
	for (let i = 0; i < headings.length; i++) {
		const start = headings[i].index ?? 0;
		const end = i + 1 < headings.length ? (headings[i + 1].index ?? recentContext.length) : recentContext.length;
		const body = recentContext.slice(start, end);
		// Heading like "RC-0004 | OPEN | 2026-07-07 | Finalized reading list"; the date comes from the entry itself, so any "ago" is factual.
		const cells = headings[i][1].split("|").map((s) => s.trim()).filter(Boolean);
		const title = cells.length >= 4 ? cells.slice(3).join(" | ") : headings[i][1].trim();
		const id = cells.length > 0 && /^RC-\d+$/i.test(cells[0]) ? cells[0].toUpperCase() : null;
		let ts: number | null = null;
		const dateMatch = headings[i][1].match(/\d{4}-\d{2}-\d{2}/);
		if (dateMatch) {
			const parsed = Date.parse(dateMatch[0]);
			if (Number.isFinite(parsed)) ts = parsed;
		}
		// The join key is the rc_metadata checkpoint_id, never the RC label: labels are reused after a consolidation clears Recent Context. No metadata, no receipt.
		const rawBody = body.slice(headings[i][0].length);
		const meta = rawBody.match(/<!--\s*rc_metadata:([\s\S]*?)-->/);
		const cpMatch = meta ? meta[1].match(/checkpoint_id=([^;\s]+)/) : null;
		const checkpointId = cpMatch ? cpMatch[1] : null;
		// The approval instant in rc_metadata beats the heading's day, which parses to UTC midnight.
		let tsPrecise = false;
		const approvedMatch = meta ? meta[1].match(/approved_at=([^;\s]+)/) : null;
		if (approvedMatch) {
			const parsed = Date.parse(approvedMatch[1]);
			if (Number.isFinite(parsed)) {
				ts = parsed;
				tsPrecise = true;
			}
		}
		const content = rawBody.replace(/<!--[\s\S]*?-->/g, "").trim();
		out.push({ id, checkpointId, title, tokens: memoryMetrics(body).estimatedTokens, ts, tsPrecise, content });
	}
	return out;
}

function readRoomSessions(id: string): Array<{ id: string | null; checkpointId: string | null; title: string; tokens: number; ts: number | null; tsPrecise: boolean; content: string }> {
	try {
		const parts = extractMemorySourceParts(memoryContextRender(createPersistentAgentInstance(id).readL1b()));
		return recentContextSessions(parts.preservedRecentContext);
	} catch {
		return [];
	}
}

/** History entries the Memory tab shows, and one page of the room's own History: plenty for the timeline, bounded for the wire. */
const MEMORY_HISTORY_CAP = 40;

/** The kind a memory-edit record's history row and its "What changed" carry. */
function memoryEditHistoryKind(record: { kind?: string }): "migrate" | "undo" | "rename" | "forget" | "user_edit" {
	return record.kind === "migrate" || record.kind === "undo" || record.kind === "rename" || record.kind === "forget" ? record.kind : "user_edit";
}

/** `kind` is the save's: an open item a learn takes out of the list is removed, as its remove archives it; its tick is finished. */
function historyChangeKind(row: MemoryChangeRow, kind: MemoryHistoryEvent["kind"]): MemoryHistoryChangeKind {
	if (row.what === "archive") return row.change;
	if (row.what === "page") return !row.before ? "remembered" : !row.after ? "folded" : "page-changed";
	if (!row.before) return row.restored ? "restored" : "added";
	if (!row.after) return row.archived?.length && !(kind === "chat-learn" && row.before.section === "Active Items" && row.before.entry.status !== "done") ? "archived" : "removed";
	const was = row.before;
	const is = row.after;
	// The words exactly, as a row is told apart from no change at all: an edit of the spaces alone is a change of words.
	if (was.entry.text !== is.entry.text) return "changed";
	if (was.topic !== is.topic || was.section !== is.section) return "moved";
	if (was.entry.pinned !== is.entry.pinned) return is.entry.pinned ? "pinned" : "unpinned";
	return is.entry.status === "done" ? "finished" : "reopened";
}

/** A save's rows as History shows them; `undoable` false for a writer whose rows Undo never serves (a migration, a Remember). */
function historyChangesOf(changes: unknown, saveId: string, undone: { rows: ReadonlySet<string>; by: ReadonlyMap<string, string>; inConfidence: ReadonlySet<string> }, undoable: boolean, kind: MemoryHistoryEvent["kind"], standing: ReadonlySet<string>): MemoryHistoryChange[] | undefined {
	if (!Array.isArray(changes)) return undefined;
	const out: MemoryHistoryChange[] = [];
	for (const row of changes as MemoryChangeRow[]) {
		if (!row || (row.what !== "note" && row.what !== "page" && row.what !== "archive")) continue;
		const change = historyChangeKind(row, kind);
		const rowUndone = undone.rows.has(undoneRowKey(saveId, row.id));
		if (row.forgotten) {
			const noteId = row.what === "note" ? row.id : row.what === "archive" ? row.note.entry.id : undefined;
			const earlierWords = Boolean(noteId) && standing.has(entryBaseId(noteId!));
			out.push({ change, note: null, forgotten: true, ...(earlierWords ? { earlierWords: true as const } : {}), ...(rowUndone ? { undone: true as const } : {}) });
			continue;
		}
		const undoneBy = rowUndone && undoable && row.what === "note" && row.id ? undone.by.get(undoneRowKey(saveId, row.id)) : undefined;
		const textOf = (side: { entry: { text: string } } | { title: string } | null | undefined) => (side ? ("title" in side ? side.title : side.entry.text.trim()) : undefined);
		// A note deleted for good keeps its first words only: the line says the rest is gone.
		const before = row.what === "archive" ? (row.change === "deleted" ? `${textOf(row.note)}${row.cut ? "…" : ""}` : undefined) : textOf(row.before);
		const after = row.what === "archive" ? (row.change === "kept" ? textOf(row.note) : undefined) : textOf(row.after);
		const topic = row.what === "archive" ? row.note.topic : row.what === "note" ? (row.after ?? row.before)?.topic : undefined;
		out.push({
			change,
			note: undoable && row.what === "note" && row.id && !rowUndone ? row.id : null,
			...(before !== undefined ? { before } : {}),
			...(after !== undefined ? { after } : {}),
			...(topic ? { topic } : {}),
			...(row.what === "note" && row.before && row.after && row.before.topic !== row.after.topic ? { fromTopic: row.before.topic } : {}),
			...(change === "added" && row.what === "note" && row.after && broughtFrom(row.after.entry) ? { from: broughtFrom(row.after.entry)! } : {}),
			...(rowUndone ? { undone: true as const } : {}),
			...(rowUndone && row.id && undone.inConfidence.has(undoneRowKey(saveId, row.id)) ? { inConfidence: true as const } : {}),
			...(undoneBy ? { redo: { saveId: undoneBy, note: row.id } } : {}),
		});
	}
	return out;
}

/** The ids of the notes in memory and the archive's rows: a deleted row about one of them took only earlier words. */
function standingNoteIds(id: string): ReadonlySet<string> {
	const ids = new Set<string>();
	try {
		for (const topic of readMemoryDocument(id).topics) for (const entry of topic.entries) if (entry.id) ids.add(entry.id);
		for (const entry of readArchive(id)) ids.add(entry.id);
	} catch { /* no memory to read: no note stands */ }
	return ids;
}

/** A save is undone when an older undo put its file back, or every row of it an undo serves was put back. */
function saveUndone(saveId: string, changes: MemoryHistoryChange[] | undefined, undoneRows: ReadonlySet<string>, undoneSaves: ReadonlySet<string>): boolean {
	if (undoneSaves.has(saveId)) return true;
	return Boolean(changes?.length) && changes!.every((change) => change.undone === true || (change.note === null && change.change !== "folded")) && changes!.some((change) => change.undone === true);
}

/** One History row before its words are read: its time and id, and how to read the rest. */
interface HistoryEntry {
	ts: number;
	id: string | null;
	kind: MemoryHistoryEvent["kind"];
	read: () => MemoryHistoryEvent;
	/** A save of the memory update, by the update's line: History lists the update once. */
	move?: string;
}

/**
 * The room's History, newest first, each row read only when asked for: a room with years of saves reads the change
 * rows and archived copies of the rows a page shows, not of every save.
 */
function memoryHistoryEntries(id: string): HistoryEntry[] {
	const entries: HistoryEntry[] = [];
	const add = (approvedAt: string, kind: MemoryHistoryEvent["kind"], eventId: string | null | undefined, read: () => MemoryHistoryEvent) => entries.push({ ts: Date.parse(approvedAt), id: eventId ?? null, kind, read });
	// Older records carry no title; while their entry is still in the file its heading supplies one, joined on checkpoint_id so a title never comes from another entry.
	const titleByCheckpoint = new Map<string, string>();
	for (const s of readRoomSessions(id)) if (s.checkpointId) titleByCheckpoint.set(s.checkpointId, s.title);
	const memoryEdits = readEventRecords<MemoryEditEventRecord>(id, (instance) => instance.memoryEditEventDir());
	// What every undo put back: rows by save and note, and the saves an undo put back whole.
	const undone = undoneRowsOf(memoryEdits);
	const { rows: undoneRows, saves: undoneSaves } = undone;
	let instance: ReturnType<typeof createPersistentAgentInstance> | null = null;
	try {
		instance = createPersistentAgentInstance(id);
	} catch { /* no room: no rows */ }
	// The notes that stand, read once and only when a row is read.
	let standing: ReadonlySet<string> | undefined;
	const rowsOf = (record: unknown, saveId: string | null | undefined, undoable: boolean, kind: MemoryHistoryEvent["kind"]) => (saveId && instance ? historyChangesOf(readChangeLog(instance, record)?.changes, saveId, undone, undoable, kind, (standing ??= standingNoteIds(id))) : undefined);
	for (const record of readCheckpoints(id)) add(record.approvedAt, "checkpoint", record.checkpointId, () => {
		const fallback = record.checkpointId ? titleByCheckpoint.get(record.checkpointId) : undefined;
		const changes = rowsOf(record, record.checkpointId, false, "checkpoint");
		return { ts: Date.parse(record.approvedAt), kind: "checkpoint", id: record.checkpointId ?? null, saveId: record.checkpointId ?? null, title: record.checkpoint?.approvedEntry?.title ?? fallback ?? null, ...(changes ? { changes } : {}) };
	});
	for (const record of readEventRecords<AbsorbEventRecord>(id, (instance) => instance.absorbEventDir())) add(record.approvedAt, "learn", record.absorbId, () => {
		const absorb = record.absorb;
		const changes = rowsOf(record, record.absorbId, true, "learn");
		return {
			ts: Date.parse(record.approvedAt),
			kind: "learn",
			id: record.absorbId ?? null,
			saveId: record.absorbId ?? null,
			sessions: absorb ? Math.max(0, absorb.recentContextEntryCountBefore - absorb.recentContextEntryCountAfter) : null,
			deepTokensBefore: absorb?.stableMemoryEstimatedTokensBefore ?? null,
			deepTokensAfter: absorb?.stableMemoryEstimatedTokensAfter ?? null,
			...(record.absorbId && saveUndone(record.absorbId, changes, undoneRows, undoneSaves) ? { undone: true } : {}),
			...(changes ? { changes } : {}),
		};
	});
	// A learn's saves (memory-learn.ts): "learn" above is Memorize's. Its rows say what changed, and Undo takes it back whole.
	// The move's saves, by id, with what their line said: an Undo of one names it in those words.
	const moves = new Map<string, { summaries: number; rewritten: boolean }>();
	for (const record of readEventRecords<{ chatLearnId?: string; approvedAt: string; trigger?: unknown; lineId?: unknown; conversationId?: unknown; call?: CallSpan; run?: { summaries?: unknown; rewritten?: unknown } }>(id, (instance) => instance.chatLearnEventDir())) {
		if (record.trigger === "summaries" && record.chatLearnId) moves.set(record.chatLearnId, { summaries: Number(record.run?.summaries) || 0, rewritten: Number(record.run?.rewritten) > 0 });
		add(record.approvedAt, "chat-learn", record.chatLearnId, () => {
			const changes = rowsOf(record, record.chatLearnId, true, "chat-learn");
			return {
				ts: Date.parse(record.approvedAt),
				kind: "chat-learn",
				id: record.chatLearnId ?? null,
				saveId: record.chatLearnId ?? null,
				// The move rewrote the room's older notes: History says so as its chat line does.
				...(Number(record.run?.rewritten) > 0 ? { rewritten: true } : {}),
				...(record.trigger === "summaries" ? { upgrade: true } : {}),
				...(typeof record.conversationId === "string" ? { conversationId: record.conversationId } : {}),
				...(typeof record.call?.since === "number" && typeof record.call.seconds === "number" ? { call: { since: record.call.since, seconds: record.call.seconds } } : {}),
				...(record.chatLearnId && saveUndone(record.chatLearnId, changes, undoneRows, undoneSaves) ? { undone: true } : {}),
				...(changes ? { changes } : {}),
			};
		});
		if (record.trigger === "summaries" && typeof record.lineId === "string") entries[entries.length - 1].move = record.lineId;
	}
	// Note-level Review saves and the older whole-rewrite ones: both are reviews to a person.
	for (const record of readEventRecords<ReviewEventRecord>(id, (instance) => instance.reviewEventDir())) add(record.approvedAt, "review", record.reviewId, () => {
		const changes = rowsOf(record, record.reviewId, true, "review");
		return {
			ts: Date.parse(record.approvedAt),
			kind: "review",
			id: record.reviewId ?? null,
			saveId: record.reviewId ?? null,
			tokenDelta: record.review?.reviewTargetEstimatedTokenDelta ?? null,
			topicsTidied: record.review?.topicsTidied ?? null,
			notesChanged: record.review?.notesChanged ?? null,
			...(record.reviewId && saveUndone(record.reviewId, changes, undoneRows, undoneSaves) ? { undone: true } : {}),
			...(changes ? { changes } : {}),
		};
	});
	for (const record of readEventRecords<StructuralReviewEventRecord>(id, (instance) => instance.structuralReviewEventDir())) add(record.approvedAt, "review", record.structuralReviewId, () => ({
		ts: Date.parse(record.approvedAt),
		kind: "review",
		id: record.structuralReviewId ?? null,
		saveId: record.structuralReviewId ?? null,
		tokenDelta: record.structuralReview?.reviewTargetEstimatedTokenDelta ?? null,
		...(record.structuralReviewId && undoneSaves.has(record.structuralReviewId) ? { undone: true } : {}),
	}));
	for (const record of memoryEdits) {
		const kind = memoryEditHistoryKind(record);
		add(record.approvedAt, kind, record.memoryEditId, () => {
			const changes = kind === "forget" ? undefined : rowsOf(record, record.memoryEditId, kind !== "migrate", kind);
			return {
				ts: Date.parse(record.approvedAt),
				kind,
				id: record.memoryEditId ?? null,
				saveId: record.memoryEditId ?? null,
				entryId: record.entryId ?? null,
				operation: record.entryOperation ?? null,
				...(record.entryOperation === "archive_delete" ? { topic: record.edit?.topic ?? null } : {}),
				entriesAssigned: record.entriesAssigned ?? null,
				...(((kind === "forget" && record.entryOperation === "delete") || (kind === "user_edit" && record.entryOperation === "shorten")) && typeof record.requestId === "string" ? { askedIn: forgottenRowKeyOfSave(record.requestId) ?? record.requestId } : {}),
				...(kind === "forget" && Array.isArray(record.forgotten?.notes) && Array.isArray(record.forgotten?.pages) ? { forgottenNotes: record.forgotten.notes.length, forgottenPages: record.forgotten.pages.length } : {}),
				...(record.kind === "undo" ? { undoneSaveId: record.undoneSaveId ?? null, undoneKind: record.undoneKind ?? null, undoneAt: record.undoneAt ?? null, ...(record.undoneNote ? { undoneNote: record.undoneNote } : { ...(record.undoneSaveId && moves.has(record.undoneSaveId) ? { undoneMove: moves.get(record.undoneSaveId) } : {}) }) } : {}),
				...(changes ? { changes } : {}),
			};
		});
	}
	return entries.filter((entry) => Number.isFinite(entry.ts)).sort((a, b) => b.ts - a.ts || String(b.id ?? "").localeCompare(String(a.id ?? "")));
}

/** Where a History page ends: the save's time and id, so the next page starts after it whatever saves share a time. */
function historyCursorOf(event: Pick<MemoryHistoryEvent, "ts" | "id">): string {
	return `${String(event.ts).padStart(15, "0")}_${event.id ?? ""}`;
}

/** The newest page of the room's History. */
export function buildRoomMemoryHistory(agentId: string): MemoryHistoryEvent[] {
	return buildRoomMemoryHistoryPage(agentId).history;
}

/** The Memory tab's Changes filters: every change, or those that took a note out (to the archive, deleted from it, or an add undone). */
export type MemoryChangesFilter = "all" | "removed";

/** How the Memory tab's Changes reads the history: one filter and the words searched for. */
export interface MemoryChangesQuery {
	filter: MemoryChangesFilter;
	/** Matched, ignoring case, in a row's words before and after and its topics; empty matches every row. */
	q: string;
}

function changeRemoved(change: MemoryHistoryChange): boolean {
	return change.change === "archived" || change.change === "deleted" || (change.change === "added" && change.undone === true);
}

function changeMatches(change: MemoryHistoryChange, needle: string): boolean {
	return [change.before, change.after, change.topic, change.fromTopic].some((words) => words?.toLowerCase().includes(needle));
}

/**
 * The history as Changes lists it. An undo's own save is left out: it shows as "Undone" on the change it took back,
 * with that change's Redo. Each save keeps only its rows the filter and search keep, and a save left with none is
 * dropped. A save without rows (one from before the change log) has nothing to match, so it stays only in All with
 * no words searched for.
 */
function changesView(event: MemoryHistoryEvent, query: MemoryChangesQuery): MemoryHistoryEvent | null {
	const needle = query.q.trim().toLowerCase();
	if (event.kind === "undo") return null;
	if (!event.changes) return query.filter === "all" && !needle ? event : null;
	const changes = event.changes.filter((change) => (query.filter === "all" || changeRemoved(change)) && (!needle || changeMatches(change, needle)));
	return changes.length > 0 ? { ...event, changes } : null;
}

/** A learn with each note marked that one of the `newer` learns changed again: its line in the chat keeps what was noted then. */
function changedLater(event: MemoryHistoryEvent, newer: readonly HistoryEntry[]): MemoryHistoryEvent {
	const open = new Set(event.changes?.flatMap((change) => (change.note && !change.undone ? [change.note] : [])));
	const later = new Set<string>();
	for (const entry of newer) {
		if (later.size === open.size) break;
		if (entry.kind !== "chat-learn" || entry.move) continue;
		for (const change of entry.read().changes ?? []) if (change.change === "changed" && change.note && !change.undone && open.has(change.note)) later.add(change.note);
	}
	return later.size === 0 ? event : { ...event, changes: event.changes!.map((change) => (change.note && later.has(change.note) ? { ...change, later: true as const } : change)) };
}

/**
 * One page of the room's History, newest first, and where the next one starts, when there is one; `changes` reads it
 * as the Memory tab's Changes. Where the room learns by itself, the first page says what learning cost this week; a
 * usage log that can't be read says nothing. `save` asks for that one save alone, however old; none when it is gone.
 */
export function buildRoomMemoryHistoryPage(agentId: string, before?: string, changes?: MemoryChangesQuery, save?: string): { history: MemoryHistoryEvent[]; next?: string; learningCost?: ReturnType<typeof learningCostThisWeek> } {
	return oneReadOfRecords(() => {
		// Each entry's id is its save's, so only that save is read; a save of the move of saved summaries reads as the whole
		// move, oldest change first, as its one line in the chat names it.
		if (save) {
			const move = new Set(savesOfMoveNewestFirst(readChangeSaves(createPersistentAgentInstance(agentId)), save));
			const entries = memoryHistoryEntries(agentId);
			const read = entries.filter((entry) => entry.id === save || (entry.id !== null && move.has(entry.id))).map((entry) => ({ id: entry.id, ts: entry.ts, event: entry.read() }));
			const named = read.find((each) => each.id === save);
			if (!named) return { history: [] };
			if (read.length === 1) return { history: [named.event.kind === "chat-learn" ? changedLater(named.event, entries.slice(0, entries.findIndex((entry) => entry.id === save))) : named.event] };
			return { history: [{ ...named.event, changes: read.sort((a, b) => a.ts - b.ts).flatMap((each) => each.event.changes ?? []) }] };
		}
		// Read newest first, as far as the page and one more, which says whether there is a next page.
		const page: MemoryHistoryEvent[] = [];
		let more = false;
		// The memory update's saves read as one row, its newest, with no list: a person sees one update, not its steps.
		const entries = memoryHistoryEntries(agentId);
		const newest = new Map<string, HistoryEntry>();
		for (const entry of entries) if (entry.move && !newest.has(entry.move)) newest.set(entry.move, entry);
		for (const entry of entries) {
			if (!changes && entry.move && newest.get(entry.move) !== entry) continue;
			if (before && historyCursorOf(entry) >= before) continue;
			if (!changes && page.length === MEMORY_HISTORY_CAP) {
				more = true;
				break;
			}
			const read = changes ? changesView(entry.read(), changes) : entry.read();
			if (!read) continue;
			const { changes: _list, ...unlisted } = read;
			const event = !changes && entry.move ? unlisted : read;
			if (page.length === MEMORY_HISTORY_CAP) {
				more = true;
				break;
			}
			page.push(entry.move ? { ...event, move: entry.move } : event);
		}
		let learningCost: ReturnType<typeof learningCostThisWeek> | undefined;
		if (!before && memoryOn(agentId)) {
			try {
				learningCost = learningCostThisWeek(agentId);
			} catch {
				learningCost = undefined;
			}
		}
		return { history: page, ...(more && page.length > 0 ? { next: historyCursorOf(page[page.length - 1]) } : {}), ...(learningCost ? { learningCost } : {}) };
	});
}
