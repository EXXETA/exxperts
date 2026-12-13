/**
 * Whose a room is, as a person sees it, in one place. Browser-safe on purpose
 * (no node imports): the server names a consult's room with it and the page
 * names a room on its card, title and pickers with it, so a room shared with
 * you always says whose it is, the same way everywhere.
 */

/**
 * How a linked room (room-content-source.ts) names a file of the room it reads:
 * "Room files/<name>", read-only, beside its own files' plain names, so two
 * files of one name stay apart. No plain name holds a slash, so the two never
 * meet. The file tools, the manifest and the page's Attachments all use it.
 */
export const ROOM_FILES_FOLDER = "Room files";
export const ROOM_FILES_PREFIX = `${ROOM_FILES_FOLDER}/`;

/** A room's sharing, as the asker sees it: their role, the owner's name (null when the asker owns it; "" when the owner's sign-in gives none), whether the room is new to them, whether anyone besides its owner is in it, and whether a note there names them that no page of theirs has shown yet. */
export type RoomSharing = {
	readonly yourRole: "owner" | "editor" | "member";
	readonly ownerName: string | null;
	readonly isNew: boolean;
	readonly withOthers: boolean;
	readonly mentioned?: true;
};

/** Beside the room's name while `mentioned`. */
export const MENTIONED_MARK = "Mentioned";

/** "Budget (Anna Berg's room)" for a room someone else owns; the name alone for your own, or with no sharing. */
export function sharedRoomLabel(name: string, sharing: RoomSharing | undefined): string {
	if (sharing === undefined || sharing.ownerName === null) return name;
	return sharing.ownerName === "" ? `${name} (someone else's room)` : `${name} (${sharing.ownerName}'s room)`;
}

/** Whether someone else owns this room and shared it with the asker. */
export function isSharedWithYou(room: { readonly sharing?: RoomSharing }): boolean {
	return room.sharing !== undefined && room.sharing.ownerName !== null;
}

/** Leave room's button, and the question before it, wherever a room shared with you offers it. */
export const LEAVE_ROOM_WORDS = Object.freeze({
	leave: "Leave room",
	leaving: "Leaving…",
	question: (room: string) => ({ title: `Leave ${room}?`, body: "You'll lose access to its conversation and files.", confirmLabel: "Leave room" }),
	left: (room: string) => `You left ${room}.`,
});

/**
 * In a room shared with anyone else nobody edits a message, as that would take back an answer others have read:
 * `hint` where Edit would be, `refused` when an edit reaches a room that became shared meanwhile.
 */
export const SHARED_ROOM_EDIT_WORDS = Object.freeze({
	hint: "In a shared room, send a correction as a new message.",
	refused: "This room is shared now, so messages can't be edited. Send your correction as a new message.",
});

/**
 * Which room controls the asker's role shows, from the one role the room's
 * row carries: a change (the owner's and editors', as the server's room
 * routes rule) and the owner's own (archive, restore, delete). Without
 * sharing (the desktop, a room not shared) every control shows.
 */
export function roomControls(sharing: RoomSharing | undefined): { readonly changes: boolean; readonly ownerOnly: boolean } {
	const role = sharing?.yourRole ?? "owner";
	return { changes: role !== "member", ownerOnly: role === "owner" };
}
