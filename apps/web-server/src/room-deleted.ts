// What works on a room in this process and must end when the room is deleted
// for good. Each kind of work says once, at import, how it ends; the deletion
// (persistent-agent-archive.ts) tells them all as soon as the room's folder is
// away. Work that went on would make the folder again from what it had read,
// or show in a room made again under the same name.

const ends: Array<(agentId: string) => void> = [];

/** `end` stops the work on the room at once and forgets it: nothing of it is written or shown any more. */
export function whenRoomIsDeleted(end: (agentId: string) => void): void {
	ends.push(end);
}

/** The room's folder is away. One kind that can't end leaves the others to end, and never fails the deletion. */
export function endWorkOfDeletedRoom(agentId: string): void {
	for (const end of ends) {
		try {
			end(agentId);
		} catch (error) {
			console.warn(`[room-deleted] some work of a deleted room did not end: ${(error as Error)?.name ?? "Error"}`);
		}
	}
}
