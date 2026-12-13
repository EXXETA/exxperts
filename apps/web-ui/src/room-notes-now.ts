// The room's notes as this page last read them, by id, for a learn's line in the chat that names its one note
// (learned-line.tsx): the Memory tab's own read fills it (memory-notes.tsx), and a line reads it once for the room only
// where nothing has. Any change to the room's memory empties it, so no line keeps the words of a note taken out since,
// and a read begun before that change is dropped; so does a connection that comes back, which may have missed one.
// The same read says which deletes asked in the chat were undone (forgotten-notes-row.tsx), so their lines read back.
// Only a cache: a reload reads it again.

import type { MemoryEntriesResponse } from "./types";
import { fetchMemoryEntries, onMemoryChanged } from "./memory-entries-api";

type Notes = { readonly words: ReadonlyMap<string, string>; readonly undone: ReadonlySet<string> };
const held = new Map<string, Notes>();
const reading = new Map<string, Promise<void>>();
/** Counts each room's memory changes: a read that began before the latest one is older than the page. */
const changes = new Map<string, number>();
const listeners = new Set<(roomId: string) => void>();

const tell = (roomId: string) => { for (const listener of [...listeners]) listener(roomId); };

function drop(roomId: string): void {
	changes.set(roomId, (changes.get(roomId) ?? 0) + 1);
	held.delete(roomId);
	reading.delete(roomId);
	tell(roomId);
}

onMemoryChanged(drop);

/** The room's live connection is ready again: a change made while it was down was never heard, so all is read again. */
export function roomNotesMissed(): void {
	for (const roomId of new Set([...held.keys(), ...reading.keys()])) drop(roomId);
}

/** Where the room's memory stands for this page: give it back with what a read begun now found. */
export function roomNotesTurn(roomId: string): number {
	return changes.get(roomId) ?? 0;
}

/** What a read of the room's notes found, begun at `turn`; dropped where the memory changed since. */
export function holdRoomNotes(roomId: string, turn: number, read: MemoryEntriesResponse): void {
	if (turn !== roomNotesTurn(roomId)) return;
	held.set(roomId, { words: new Map(read.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry.text] as const))), undone: new Set(read.undoneInChat ?? []) });
	tell(roomId);
}

/** A note's words as the page holds them: undefined until read, null where it is not in memory. */
export function noteWordsNow(roomId: string, noteId: string): string | null | undefined {
	const notes = held.get(roomId);
	return notes ? (notes.words.get(noteId) ?? null) : undefined;
}

/** Whether the delete asked in the chat that the line `key` names was undone: undefined until read. */
export function chatDeleteUndone(roomId: string, key: string): boolean | undefined {
	return held.get(roomId)?.undone.has(key);
}

/** Reads the room's notes where nothing holds them yet, one read at a time per room; a failed read leaves them unknown. */
export function readRoomNotes(roomId: string): void {
	if (held.has(roomId) || reading.has(roomId)) return;
	const turn = roomNotesTurn(roomId);
	const started = fetchMemoryEntries(roomId).then((read) => holdRoomNotes(roomId, turn, read), () => {});
	reading.set(roomId, started);
	void started.finally(() => { if (reading.get(roomId) === started) reading.delete(roomId); });
}

/** Called with the room's id each time what the page holds of its notes changes; returns the unsubscribe. */
export function onRoomNotes(listener: (roomId: string) => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}
