// The notes a room still has once it forgets "everything about Odile Brandt": those that don't name them, but come from
// a message that does, such as "No cedar in the walk-in shower" (told-with-it.ts). The room's AI is shown them in the
// answer to its delete (persistent-room-forget-tool.ts), or where it answered without one (forget-unmet.ts): it deletes
// what is on the matter too, or asks. Code deletes none of them.

import { askedGone, notesLeft, toldWithIt } from "./asked-gone.js";
import type { MemoryEntry } from "./memory-entries.js";
import type { messageWordsOfNotes } from "./note-message.js";

const SHOWN_MOST = 12;

/** `more`: how many there are beyond those shown. `messagesOf` is handed in: loaded here, it would load in a circle. No lock. */
export function notesLeftBeside(messagesOf: typeof messageWordsOfNotes, roomId: string, typed: readonly string[], entries: readonly MemoryEntry[], taken: ReadonlySet<string> = new Set()): { notes: MemoryEntry[]; more: number } {
	const asks = askedGone(typed.map((text, at) => ({ ref: `M${at + 1}`, who: "person" as const, text, typed: text })), { forgetRan: new Set(), notes: entries.map((entry) => entry.text) });
	if (asks.length === 0) return { notes: [], more: 0 };
	const left = entries.filter((entry) => !taken.has(entry.id));
	let from: string[];
	try {
		from = messagesOf(roomId, left);
	} catch {
		// A part of the chat that can't be read tells nothing of its notes; those that say the name are still found.
		from = left.map(() => "");
	}
	const known = left.map((entry, at) => ({ id: entry.id, text: entry.text, from: () => from[at]! }));
	const stay = new Set(notesLeft(known, asks).map((note) => note.id));
	const beside = new Set(toldWithIt([], asks, [], known).map((note) => note.id));
	// Those that name the matter and were passed over stand first.
	const found = [...left.filter((entry) => !stay.has(entry.id)), ...left.filter((entry) => beside.has(entry.id))];
	return { notes: found.slice(0, SHOWN_MOST), more: Math.max(0, found.length - SHOWN_MOST) };
}
