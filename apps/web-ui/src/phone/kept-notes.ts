import { useEffect, useSyncExternalStore } from "react";
import { whenForgotten } from "../components/kept-state";
import { type NotesRead, notesReadOf } from "../components/room-memory-entries";
import type { MemoryEntriesResponse } from "../types";
import { onMemoryChanged, onMemoryWritten } from "../memory-entries-api";

// What each room's memory held as this page last read it, for a phone that loses its connection: read then, never
// changed, and in this page's memory only. A room whose memory changed, as by a Forget, loses its copy at once.
const kept = new Map<string, { notes: NotesRead; at: number }>();
whenForgotten(() => kept.clear());
onMemoryChanged((roomId) => { kept.delete(roomId); });
onMemoryWritten(() => kept.clear());

const listeners = new Set<() => void>();
export const keepNotes = (roomId: string, notes: NotesRead): void => { kept.set(roomId, { notes, at: Date.now() }); for (const listener of [...listeners]) listener(); };
export const onNotesKept = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Whether a room's notes are here, for its panel to stand with them while the room opens: they may land a moment after the press. */
export const useNotesKept = (roomId: string): boolean => useSyncExternalStore(onNotesKept, () => kept.has(roomId));
export const notesKept = (roomId: string): { notes: NotesRead; at: number } | undefined => kept.get(roomId);

const changes = new Map<string, number>();
let written = 0;
onMemoryChanged((roomId) => { changes.set(roomId, (changes.get(roomId) ?? 0) + 1); });
onMemoryWritten(() => { written += 1; });
const onTheWay = new Map<string, Promise<void>>();
/** Reads the notes of a room about to open, where nothing holds them. One that a change overtook may still hold what is gone, and a move at work shows none. */
export function readNotesAhead(roomId: string, read: () => Promise<MemoryEntriesResponse>): Promise<void> {
	if (kept.has(roomId)) return Promise.resolve();
	const going = onTheWay.get(roomId);
	if (going) return going;
	const before = `${changes.get(roomId) ?? 0} ${written}`;
	const reading = read().then((answer) => {
		if (!answer.move && !kept.has(roomId) && before === `${changes.get(roomId) ?? 0} ${written}`) keepNotes(roomId, notesReadOf(answer));
	}, () => {}).finally(() => onTheWay.delete(roomId));
	onTheWay.set(roomId, reading);
	return reading;
}

/** Long enough for the room to have opened, or a change to be saved, first. */
const READ_AFTER_MS = 2_500;
/** On a phone the memory of the room it is in is read ahead, so that it is there to look at when the connection goes. */
export function useNotesAhead(roomId: string | undefined, read: (roomId: string) => Promise<NotesRead>): void {
	useEffect(() => {
		if (!roomId || !document.documentElement.classList.contains("phone-app")) return;
		let timer = 0, turn = 0;
		const soon = () => {
			const mine = ++turn;
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				if (kept.has(roomId)) return;
				// One that a change overtook may still hold what is gone.
				void read(roomId).then((notes) => { if (mine === turn && !kept.has(roomId)) keepNotes(roomId, notes); }, () => {});
			}, READ_AFTER_MS);
		};
		soon();
		const stops = [onMemoryChanged((id) => { if (id === roomId) soon(); }), onMemoryWritten(soon)];
		return () => { turn += 1; window.clearTimeout(timer); for (const stop of stops) stop(); };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [roomId]);
}
