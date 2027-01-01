import { allRoomsFollow } from "./all-rooms-notes.js";
import { roomHosts } from "./room-live-sessions.js";
import { isSharedServer } from "./server-hooks.js";

/** The one live message that tells every open page of a room to read its notes, the archive and the history again before it shows anything cached or offers Undo. */
export const MEMORY_CHANGED_FRAME = "memory_changed";

// Each live connection of a room on the desktop, the room's newest or not: a second window that opened the room took
// its live handle, and the first must still hear a Forget, or it keeps showing the words it read.
const pagesOfRoom = new Map<string, Set<() => void>>();

/** Has `tell` called at each change to the room's memory until the returned stop; one per live connection. */
export function hearMemoryChanges(agentId: string, tell: () => void): () => void {
	const pages = pagesOfRoom.get(agentId) ?? new Set();
	pagesOfRoom.set(agentId, pages.add(tell));
	return () => {
		pages.delete(tell);
		if (pages.size === 0 && pagesOfRoom.get(agentId) === pages) pagesOfRoom.delete(agentId);
	};
}

/** Sends { type: "memory_changed", agentId } to every open page of the room; nothing when none is open. No lock: call it after the save lock is let go. */
export function tellMemoryChanged(agentId: string): void {
	// Before the pages read again: what every room reads, where the note was given to all of them.
	allRoomsFollow(agentId);
	// The host where there is one (a shared server), else each live connection (the desktop): connections are heard on a
	// shared server too, and its sockets there reach every page of the room, so they never send there.
	const host = roomHosts.get(agentId);
	if (host) host.memoryChanged();
	else if (!isSharedServer()) for (const tell of [...(pagesOfRoom.get(agentId) ?? [])]) tell();
}
