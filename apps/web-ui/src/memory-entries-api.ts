// The room's memory, entry by entry. Every action here is one request, and
// every answer carries the budget the server recomputed, so the pane renders
// what the room now holds instead of guessing at it.

import { personInNotes } from "./notes-to-you-here";
import { noteInWords } from "../../web-server/src/memory-shown-words";
import { ApiRequestError, fetchJson } from "./api";
import type { FoundMessage } from "./finder-api";
import type { MemorySaveEvent } from "./memory-surface-copy";
import type { ArchivedEntryCard, EntryKind, MemoryArchiveResponse, MemoryEntriesResponse, MemoryEntryDeleteResponse, MemoryEntryWriteResponse, MemoryUndoResponse, PersistentAgentId } from "./types";

/** One page of the room's own memory history, newest first, and where the next one starts. Reads never refuse. */
export interface MemoryHistoryResponse {
	agentId: string;
	history: MemorySaveEvent[];
	/** Pass back as `before` for the page after this one; absent on the last page. */
	next?: string;
	readOnly?: boolean;
	reason?: string;
}

// The room's memory changed under this page (the live `memory_changed` frame, App.tsx): each screen that shows it
// reads it again before it offers anything it holds, an Undo or a card's Save.
const memoryChangedListeners = new Set<(agentId: string) => void>();

/** Called with the room's id each time its memory changes elsewhere; returns the unsubscribe. */
export function onMemoryChanged(listener: (agentId: string) => void): () => void {
	memoryChangedListeners.add(listener);
	return () => { memoryChangedListeners.delete(listener); };
}

export function memoryChangedElsewhere(agentId: string): void {
	for (const listener of [...memoryChangedListeners]) listener(agentId);
}

// This page's own changes: the lists' counts are read again, which the screen that made the change doesn't show.
const memoryWrittenListeners = new Set<() => void>();

/** Called each time this page has changed a room's memory; returns the unsubscribe. */
export function onMemoryWritten(listener: () => void): () => void {
	memoryWrittenListeners.add(listener);
	return () => { memoryWrittenListeners.delete(listener); };
}

const told = <T>(write: Promise<T>): Promise<T> => write.then((answer) => {
	for (const listener of [...memoryWrittenListeners]) listener();
	return answer;
});

function memoryBase(agentId: PersistentAgentId): string {
	return `/api/persistent-agents/${encodeURIComponent(agentId)}/memory`;
}

export function fetchMemoryEntries(agentId: PersistentAgentId): Promise<MemoryEntriesResponse> {
	return fetchJson<MemoryEntriesResponse>(`${memoryBase(agentId)}/entries`).then((read) => { personInNotes(read.you); return read; });
}

/** The message a note came from, as the page jumps to it; null where the chat doesn't show it any more. */
export async function fetchNoteMessage(agentId: PersistentAgentId, entryId: string): Promise<FoundMessage | null> {
	const { message } = await fetchJson<{ message: Omit<FoundMessage, "who" | "at"> | null }>(`${memoryBase(agentId)}/entries/${encodeURIComponent(entryId)}/message`);
	return message && { ...message, who: "you", at: null };
}

export function fetchMemoryArchive(agentId: PersistentAgentId, options?: { limit?: number; before?: string }): Promise<MemoryArchiveResponse> {
	const query = new URLSearchParams();
	// All of it at once, but for a room with thousands: each page makes the server read the whole archive again.
	query.set("limit", String(options?.limit ?? 2000));
	if (options?.before) query.set("before", options.before);
	return fetchJson<MemoryArchiveResponse>(`${memoryBase(agentId)}/archive?${query.toString()}`);
}

/** The Memory tab's Changes filters: every change, or those that took a note out. */
export type MemoryChangesFilter = "all" | "removed";

/**
 * One page of the history. With `changes`, the Memory tab's Changes: the server leaves out an undo's own save and
 * keeps only the rows the filter and the words match, so a match many pages down is on the first page. With `save`, that
 * one save alone, however old.
 */
export function fetchMemoryHistory(agentId: PersistentAgentId, before?: string, changes?: { filter: MemoryChangesFilter; q?: string }, save?: string): Promise<MemoryHistoryResponse> {
	const query = new URLSearchParams();
	if (save) query.set("save", save);
	if (before) query.set("before", before);
	if (changes) {
		query.set("filter", changes.filter);
		if (changes.q?.trim()) query.set("q", changes.q.trim());
	}
	const tail = query.toString();
	return fetchJson<MemoryHistoryResponse>(`${memoryBase(agentId)}/history${tail ? `?${tail}` : ""}`);
}

/**
 * `topic` left out: the server files the note by code under the topic that shares its words (the Memory tab's Add a
 * note). `newTopic`: the name was typed as a new topic. `requestId`: the add sent again after a lost answer finds its first one.
 */
export function createMemoryEntry(agentId: PersistentAgentId, entry: { topic?: string; kind: EntryKind; text: string; newTopic?: boolean; requestId?: string }): Promise<MemoryEntryWriteResponse> {
	return told(fetchJson<MemoryEntryWriteResponse>(`${memoryBase(agentId)}/entries`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(entry),
	}));
}

/** A note an answer's step deleted at the person's ask, as its result keeps it (forget-note.ts DeletedNote). */
export type DeletedNote = { readonly text: string; readonly topic: string; readonly kind: EntryKind; readonly pinned?: true; readonly origin?: string; readonly source?: string; readonly way?: string; readonly kept?: string; readonly removed?: string };

/**
 * Undo under that answer: the notes go back into memory, as one save named by the step's row key, so a second press
 * adds nothing, and a note whose words are in memory already is not added twice.
 */
export function restoreDeletedNotes(agentId: PersistentAgentId, undoOf: string, notes: readonly DeletedNote[]): Promise<{ restored: number; alreadySaved?: true }> {
	return told(fetchJson<{ restored: number; alreadySaved?: true }>(`${memoryBase(agentId)}/entries`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ undoOf, notes }),
	}));
}

/** Whether a save was refused because the note says something else by now, changed in another window or by the room. */
export const changedMeanwhile = (error: unknown): boolean => error instanceof ApiRequestError && error.code === "memory_note_changed_meanwhile";

/** The note says something else by now; the message says what. */
export class ChangedMeanwhile extends Error {}

/**
 * Saves words typed in a small field of its own. `over`: what the note said as the field opened. Where it says something
 * else by now, nothing is saved: the field says what, and only a second Save puts these words in its place.
 */
export async function saveTypedOver(agentId: PersistentAgentId, entryId: string, text: string, over: { current: string | undefined }): Promise<void> {
	try {
		await updateMemoryEntry(agentId, entryId, { text, over: over.current });
		over.current = text;
	} catch (error) {
		const now = changedMeanwhile(error) ? (error as ApiRequestError).details as { now?: unknown } | undefined : undefined;
		if (typeof now?.now !== "string") throw error;
		over.current = now.now;
		throw new ChangedMeanwhile(`This note changed meanwhile and says now: “${noteInWords(now.now)}”. Save again to put your words in its place.`);
	}
}

/** One field at a time, exactly as the route accepts it. `over`: the note's words that `text` was typed over; where it says others by now, nothing is saved (changedMeanwhile). */
export function updateMemoryEntry(agentId: PersistentAgentId, entryId: string, change: { text: string; over?: string; status?: "open" | "done" } | { pinned: boolean } | { topic: string; newTopic?: boolean } | { status: "open" | "done" }): Promise<MemoryEntryWriteResponse> {
	return told(fetchJson<MemoryEntryWriteResponse>(`${memoryBase(agentId)}/entries/${encodeURIComponent(entryId)}`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(change),
	}));
}

/** Archives a note. `text`: the words an open note was changed to, saved first in the same change; not saved, nothing is archived. `over`: as in updateMemoryEntry. */
export function deleteMemoryEntry(agentId: PersistentAgentId, entryId: string, text?: string, over?: string): Promise<MemoryEntryDeleteResponse> {
	return told(fetchJson<MemoryEntryDeleteResponse>(`${memoryBase(agentId)}/entries/${encodeURIComponent(entryId)}`, text === undefined
		? { method: "DELETE" }
		: { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, over }) }));
}

/** `askedIn`: the archive row an answer's row took out; one of that id taken out again since is refused as gone. */
const askedInQuery = (askedIn?: string): string => (askedIn ? `?askedIn=${encodeURIComponent(askedIn)}` : "");

export function restoreMemoryEntry(agentId: PersistentAgentId, entryId: string, askedIn?: string): Promise<MemoryEntryWriteResponse> {
	return told(fetchJson<MemoryEntryWriteResponse>(`${memoryBase(agentId)}/archive/${encodeURIComponent(entryId)}/restore${askedInQuery(askedIn)}`, { method: "POST" }));
}

/** What the server answers when an archived note is deleted for good: the note as it was, and the archive as it is now. */
export interface MemoryArchiveDeleteResponse {
	agentId: string;
	deleted: ArchivedEntryCard;
	archive: { count: number; history?: number };
}

/**
 * The one way out of the archive. The server refuses a busy room and a row already gone with its own sentences, and a
 * row whose idInUse changed since its question was asked, as the question said what stays (deleteKeepsEarlierVersions),
 * or whose words did: `over` is the note as the question showed it.
 */
export function deleteArchivedMemoryEntry(agentId: PersistentAgentId, row: { id: string; text: string; idInUse?: true }, askedIn?: string): Promise<MemoryArchiveDeleteResponse> {
	const query = new URLSearchParams({ ...(askedIn ? { askedIn } : {}), ...(row.idInUse ? { inUse: "1" } : {}) }).toString();
	return told(fetchJson<MemoryArchiveDeleteResponse>(`${memoryBase(agentId)}/archive/${encodeURIComponent(row.id)}${query ? `?${query}` : ""}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ over: row.text }) }));
}

/**
 * Several notes deleted for good in one call: the archive's, and ticked items. Sent again, it deletes nothing more. The
 * rows its question said go from the archive alone go with it, so one that changed since is refused, as above.
 */
export function deleteNotesForGood(agentId: PersistentAgentId, rows: ReadonlyArray<{ id: string; text: string; idInUse?: true }>): Promise<unknown> {
	const body = { ids: rows.map((row) => row.id), inUse: rows.filter((row) => row.idInUse).map((row) => row.id), over: rows.map(({ id, text }) => ({ id, text })) };
	return fetchJson(`${memoryBase(agentId)}/archive/delete`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

/** Her pick for a run's change that met a note she changed: "hers" keeps her note, "run" saves the run's version as one save with its Undo. */
export function answerHeldChange(agentId: PersistentAgentId, heldId: string, pick: "hers" | "run"): Promise<{ agentId: string; saveId: string | null }> {
	return told(fetchJson<{ agentId: string; saveId: string | null }>(`${memoryBase(agentId)}/held/${encodeURIComponent(heldId)}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ pick }),
	}));
}

/**
 * Takes back one note's change (`note`) or a whole Memorize or Review save,
 * named by its `saveId`. `requestId` is the click's own id: the same Undo sent
 * again after a lost answer is answered from the first one, not done twice.
 * The server refuses with its own sentence when the note has changed since, so
 * the screen shows that refusal rather than deciding for itself.
 */
export function undoMemorySave(agentId: PersistentAgentId, saveId: string, options: { note?: string; requestId?: string } = {}): Promise<MemoryUndoResponse> {
	return told(fetchJson<MemoryUndoResponse>(`${memoryBase(agentId)}/undo`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ saveId, ...(options.note ? { note: options.note } : {}), ...(options.requestId ? { requestId: options.requestId } : {}) }),
	}));
}
