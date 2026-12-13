// The checks before a linked room's turn (room-content-source.ts): the room
// whose content it reads must not be archived, nor have a memory save to
// finish. room-socket.ts asks both before each message, and memory search
// asks the second before it reads that room's memory.
//
// Apart from room-content-source.ts, which imports no package, because these
// read the room store.
import fs from "node:fs";

import { commitIntentPath, type CommitKind } from "./memory-commit.js";
import { createPersistentAgentInstance, isPersistentAgentArchived } from "./persistent-agent-store.js";
import { contentRoomOf } from "./room-content-source.js";

// A save the other room started and has not finished (memory-commit.ts): its
// memory file landed and what follows it may not have. Only that room's own
// readers finish it (room-settle.ts); a linked room never does, so it reads
// nothing of that room until then.
const PENDING_KINDS: readonly CommitKind[] = ["memory", "remember", "forget", "forget-note", "forget-messages"];

export const LINKED_ROOM_CONTENT_SAVING = "Room memory is being saved. Send your message again in a moment.";
export const LINKED_ROOM_ARCHIVED = "This room is archived, so you can't send messages here until it's restored.";

/** Throws for a linked room while the room whose content it reads is archived; one whose state can't be read counts as archived. Restoring that room lifts it. */
export function refuseWhileContentArchived(roomId: string): void {
	const source = contentRoomOf(roomId);
	if (source === roomId) return;
	let archived = true;
	try {
		const meta = createPersistentAgentInstance(source).readAgentJson();
		archived = !meta || isPersistentAgentArchived(meta);
	} catch {
		archived = true;
	}
	if (archived) throw Object.assign(new Error(LINKED_ROOM_ARCHIVED), { statusCode: 409, code: "room_archived" });
}

/** Throws for a linked room while the room whose content it reads has a save to finish; a read of that state that fails counts as pending. */
export function refuseWhileContentSaving(roomId: string): void {
	const source = contentRoomOf(roomId);
	if (source === roomId) return;
	let pending = true;
	try {
		const { rootDir } = createPersistentAgentInstance(source);
		pending = PENDING_KINDS.some((kind) => fs.existsSync(commitIntentPath(rootDir, kind)));
	} catch {
		pending = true;
	}
	if (pending) throw Object.assign(new Error(LINKED_ROOM_CONTENT_SAVING), { statusCode: 409, code: "room_memory_saving" });
}
