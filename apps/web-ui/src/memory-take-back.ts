// What the room's memory changed lately, as every place that offers to take a change back reads it: the panel's Just
// learned card, its Undo beside a note, Ctrl+Z, and the learned line in the chat. They all read the same history and
// tell each other through onMemoryChanged, so a change taken back in one shows as taken back in the others.
// A note's words are never kept here for a line in the chat: those come from room-notes-now.ts, or, once a change is
// taken back, from the history as last read, from which a Forget erases them. A lost connection shows neither.

import { useEffect, useState } from "react";
import { whenForgotten } from "./components/kept-state";
import { fetchMemoryHistory, memoryChangedElsewhere, onMemoryChanged, undoMemorySave } from "./memory-entries-api";
import { askUntilAnswered, saveAnswerLost } from "./memory-save-answer";
import { memoryChangeListRows, type MemoryChange, type MemoryChangeListRow, type MemorySaveEvent } from "./memory-surface-copy";
import type { MemoryUndoResponse } from "./types";

/** The room's newest saves, or one save alone, as last read; undefined until read. */
const recent = new Map<string, MemorySaveEvent[]>();
const single = new Map<string, MemorySaveEvent | null>();
/** Single saves as read before a room's connection began anew: for a room that just opens, until its own read is there. */
const stood = new Map<string, MemorySaveEvent | null>();
/** A room's newest saves as read before its connection began anew: only for the marks of notes that stand in its panel, until they are read again (recentAsItOpens). */
const stoodRecent = new Map<string, MemorySaveEvent[]>();
const STOOD_KEPT = 200;
const dropOf = (from: Map<string, unknown>, roomId: string): void => { for (const key of [...from.keys()]) if (key.startsWith(`${roomId}\u0000`)) from.delete(key); };
export const dropStoodChanges = (roomId: string): void => { dropOf(stood, roomId); stoodRecent.delete(roomId); };
export const forgetRecentChanges = (roomId: string): void => dropOf(single, roomId);
whenForgotten(() => { stood.clear(); stoodRecent.clear(); });
const reading = new Map<string, Promise<void>>();
const turns = new Map<string, number>();
const listeners = new Set<(roomId: string) => void>();
const tell = (roomId: string) => { for (const listener of [...listeners]) listener(roomId); };
const oneKey = (roomId: string, saveId: string) => `${roomId}\u0000${saveId}`;

// The words and marks read before the change stay until the next read lands; whoever shows them asks for it at once.
onMemoryChanged((roomId) => {
	dropStoodChanges(roomId);
	turns.set(roomId, (turns.get(roomId) ?? 0) + 1);
	for (const key of [...reading.keys()]) if (key === roomId || key.startsWith(`${roomId}\u0000`)) reading.delete(key);
	tell(roomId);
});

/** The live connection is ready again: a change made while it was down was never heard, so nothing read before it stands. */
export function recentChangesMissed(): void {
	const rooms = new Set([...recent.keys(), ...[...single.keys(), ...reading.keys()].map((key) => key.split("\u0000")[0]!)]);
	for (const [key, save] of single) { stood.delete(key); stood.set(key, save); }
	while (stood.size > STOOD_KEPT) stood.delete(stood.keys().next().value!);
	for (const [roomId, saves] of recent) stoodRecent.set(roomId, saves);
	recent.clear();
	single.clear();
	reading.clear();
	for (const roomId of rooms) {
		turns.set(roomId, (turns.get(roomId) ?? 0) + 1);
		tell(roomId);
	}
}

function readOnce(key: string, roomId: string, read: () => Promise<void>): Promise<void> {
	const going = reading.get(key);
	if (going) return going;
	const started = read().then(() => tell(roomId), () => {});
	reading.set(key, started);
	void started.finally(() => { if (reading.get(key) === started) reading.delete(key); });
	return started;
}

function readRecent(roomId: string): Promise<void> {
	return readOnce(roomId, roomId, async () => {
		const asked = turns.get(roomId) ?? 0;
		const { history } = await fetchMemoryHistory(roomId, undefined, { filter: "all" });
		if (asked === (turns.get(roomId) ?? 0)) { recent.set(roomId, history ?? []); stoodRecent.delete(roomId); }
	});
}
/** For a room about to open: its panel marks what is new with the notes themselves, not a moment after them. */
export const readRecentAhead = (roomId: string): Promise<void> => (recent.has(roomId) || stoodRecent.has(roomId) ? Promise.resolve() : readRecent(roomId));
/** What stood before the connection began anew, while nothing newer is read. */
export const recentAsItOpens = (roomId: string): MemorySaveEvent[] | undefined => (recent.has(roomId) ? undefined : stoodRecent.get(roomId));

/** The room's newest saves, read again on each change of its memory while `wanted`; undefined until the first read. */
export function useRecentChanges(roomId: string, wanted: boolean): MemorySaveEvent[] | undefined {
	const [, heard] = useState(0);
	const [turn, setTurn] = useState(() => turns.get(roomId) ?? 0);
	useEffect(() => {
		const listener = (changed: string) => { if (changed === roomId) { heard((n) => n + 1); setTurn(turns.get(roomId) ?? 0); } };
		listeners.add(listener);
		return () => { listeners.delete(listener); };
	}, [roomId]);
	useEffect(() => {
		if (wanted) void readRecent(roomId);
	}, [roomId, wanted, turn]);
	return recent.get(roomId);
}

/** One save as the history holds it, for its line in the chat; null when it is gone, undefined until read. */
export function useSave(roomId: string, saveId: string | null, wanted: boolean, /** The room just opens: what was read before stands until its own read is there. */ opening = false): MemorySaveEvent | null | undefined {
	const [, heard] = useState(0);
	const [turn, setTurn] = useState(() => turns.get(roomId) ?? 0);
	useEffect(() => {
		if (!saveId) return;
		const listener = (changed: string) => { if (changed === roomId) { heard((n) => n + 1); setTurn(turns.get(roomId) ?? 0); } };
		listeners.add(listener);
		return () => { listeners.delete(listener); };
	}, [roomId, saveId]);
	useEffect(() => {
		if (!wanted || !saveId) return;
		readSave(roomId, saveId);
	}, [roomId, saveId, wanted, turn]);
	if (!saveId) return null;
	const key = oneKey(roomId, saveId);
	return opening && !single.has(key) ? stood.get(key) : single.get(key);
}

function readSave(roomId: string, saveId: string): void {
	const key = oneKey(roomId, saveId);
	readOnce(key, roomId, async () => {
		const asked = turns.get(roomId) ?? 0;
		const { history } = await fetchMemoryHistory(roomId, undefined, undefined, saveId);
		if (asked === (turns.get(roomId) ?? 0)) single.set(key, history?.[0] ?? null);
	});
}

/** One save read before its room opens, where nothing holds it. */
export function readSaveAhead(roomId: string, saveId: string): void {
	const key = oneKey(roomId, saveId);
	if (!single.has(key) && !stood.has(key)) readSave(roomId, saveId);
}

/** One note a learn added or changed. */
export interface LearnedNote {
	readonly note: string;
	readonly saveId: string;
	readonly ts: number;
	/** The words it had before, on a note the learn changed. */
	readonly was?: string;
	/** The words the learn left, as the history holds them; none once a Forget erased them. */
	readonly words?: string;
	readonly undone: boolean;
	/** Taken back by the app: the person said they told it in confidence. */
	readonly inConfidence?: true;
	readonly redo?: { saveId: string; note: string };
	/** A later learn gave it other words; known where the learn was read alone. */
	readonly later?: true;
}

const TAUGHT = new Set<MemoryChange["change"]>(["added", "changed", "restored"]);
/** A learn from the chat, not the room's one-time update of its older memory, which is one row with no notes named. */
export const isLearn = (event: MemorySaveEvent): boolean => event.kind === "chat-learn" && event.upgrade !== true && !event.move && Boolean(event.saveId);

/** The notes a learn added or changed, each once, in the save's order; what else it did (moved, archived) is `others`. */
export function learnedNotesOf(event: MemorySaveEvent): { notes: LearnedNote[]; others: number } {
	const notes = new Map<string, LearnedNote>();
	let others = 0;
	for (const [index, change] of (event.changes ?? []).entries()) {
		if (!TAUGHT.has(change.change)) { others += 1; continue; }
		// A note that left the memory has no id on its own change: the way back names it, or it stands under a made one.
		const note = change.note ?? change.redo?.note ?? `gone-${index}`;
		if (notes.has(note)) continue;
		notes.set(note, { note, saveId: event.saveId!, ts: event.ts, undone: change.undone === true, ...(change.inConfidence ? { inConfidence: true as const } : {}), ...(change.change === "changed" && change.before ? { was: change.before } : {}), ...(change.after && !change.forgotten ? { words: change.after } : {}), ...(change.redo ? { redo: change.redo } : {}), ...(change.later ? { later: true as const } : {}) });
	}
	return { notes: [...notes.values()], others };
}

/** Sends one Undo; a lost answer is asked for again with this press's own id, so nothing is undone twice. */
async function sendUndo(roomId: string, target: { saveId: string; note: string }, requestId: string): Promise<MemoryUndoResponse> {
	const send = () => undoMemorySave(roomId, target.saveId, { note: target.note, requestId });
	try {
		return await send();
	} catch (error) {
		if (!saveAnswerLost(error)) throw error;
		return askUntilAnswered(send);
	}
}

/** Takes back, or puts back, one named change, and tells every screen that shows this memory. */
export async function takeBack(roomId: string, target: { saveId: string; note: string }, requestId: string): Promise<void> {
	await sendUndo(roomId, target, requestId);
	memoryChangedElsewhere(roomId);
}

/**
 * Takes back the newest change `wanted` picks that is not taken back yet, as the history has it now: an edit after a
 * learn goes first, then the learn. Answers its row, or null where there is none on the history's first page.
 */
export async function takeBackNewest(roomId: string, wanted: (row: MemoryChangeListRow) => boolean, requestId: string): Promise<MemoryChangeListRow | null> {
	const { history } = await fetchMemoryHistory(roomId, undefined, { filter: "all" });
	const row = memoryChangeListRows(history ?? []).find((each) => each.undo !== null && !each.undone && wanted(each));
	if (!row?.undo) return null;
	await takeBack(roomId, row.undo, requestId);
	return row;
}

/** Every wording a note had before the one it has now, newest first, over the whole history. */
export async function earlierVersions(roomId: string, note: string): Promise<Array<{ words: string; until: number }>> {
	const found: Array<{ words: string; until: number }> = [];
	for (let before: string | undefined, more = true; more;) {
		const page = await fetchMemoryHistory(roomId, before, { filter: "all" });
		for (const event of page.history ?? []) {
			for (const change of event.changes ?? []) {
				if (change.note === note && change.change === "changed" && change.before && !change.undone && !change.forgotten && found.at(-1)?.words !== change.before) found.push({ words: change.before, until: event.ts });
			}
		}
		before = page.next;
		more = before !== undefined;
	}
	return found;
}
