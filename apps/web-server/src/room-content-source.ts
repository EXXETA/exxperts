// The room whose content a room reads: its instructions, skills, memory, model,
// connector grants and memory budget. A room reads its own, except a linked
// room: a room of its own (its own conversations and files) that reads another
// room's content live, at every read, and never writes it.
//
// A linked room is known by the shape of its id, so every other room's read
// costs one test of a string and never asks the edition. For a linked id the
// edition answers (the contentRoomOf slot, server-hooks.ts); an answer of
// nothing, a throw, or no slot at all leaves the linked room on its own
// content, where its door refuses it, and its model resolves to none rather
// than to the server's default (room-models.ts).
//
// Reads go through the path functions of each store, which call contentRoomOf.
// Writes keep the room's own id: every writer of that content calls
// refuseContentWriteOf first, so a write a linked room could reach is refused
// before it lands anywhere, never redirected. The checks before a linked
// room's turn are linked-room-turn.ts.
//
// It imports no package and no store, so a program that only reads a room's
// connector settings carries neither.

import { isSharedServer, serverHooks } from "./server-hooks.js";

/** A linked room's id: the prefix, then 32 lowercase hex characters. */
const LINKED_ROOM_ID = /^linked-[0-9a-f]{32}$/;

export const LINKED_ROOM_ID_PREFIX = "linked-";

/** Whether this id names a linked room. Only a shared server has them. */
export function isLinkedRoomId(roomId: string): boolean {
	return LINKED_ROOM_ID.test(roomId) && isSharedServer();
}

/** The room whose content this room reads: its own id, or for a linked room the edition's answer. */
export function contentRoomOf(roomId: string): string {
	if (!isLinkedRoomId(roomId)) return roomId;
	let source: string | undefined;
	try {
		source = serverHooks().contentRoomOf?.(roomId);
	} catch {
		source = undefined;
	}
	return typeof source === "string" && source !== "" && !LINKED_ROOM_ID.test(source) ? source : roomId;
}

/** Whether a linked room's content can't be found now: it then reads nothing of another room. */
export function linkedRoomUnresolved(roomId: string): boolean {
	return isLinkedRoomId(roomId) && contentRoomOf(roomId) === roomId;
}

/** A linked room's name where it is listed apart from its room (a person's own usage): the room's name, marked private. */
export function linkedRoomName(roomName: string): string {
	return `${roomName} (private)`;
}

export const LINKED_ROOM_WRITE_REFUSED = "This can't be changed from a private conversation.";

/** Throws for a linked room: its content is another room's, which it never writes. */
export function refuseContentWriteOf(roomId: string): void {
	if (!isLinkedRoomId(roomId)) return;
	throw Object.assign(new Error(LINKED_ROOM_WRITE_REFUSED), { statusCode: 403, code: "private_conversation_write" });
}
