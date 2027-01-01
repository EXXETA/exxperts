// What each room showed as the person left it, in this page's memory only: its messages, how they are drawn, and the
// place in them. A press on the room paints this at once, behind nothing but a picture: it is never saved, sent or
// bound, and the room itself is still opened from the server as always, which then takes its place.
//
// Whatever takes messages away takes them from here first: Forget, a delete, Clear screen, an archived, deleted or
// refused room, Sign out, another person at this page. When in doubt a room is dropped, and opens with its frame empty.
import type { ChatPlace } from "./chat-place";
import { whenForgotten } from "./components/kept-state";
import { dropStoodNotes, forgetRoomNotes } from "./room-notes-now";
import { dropRoomPicture } from "./room-picture";
import type { ChatItem, EarlierMessages, PersistentAgentId, PersistentAgentStatus } from "./types";
import type { RoomShelfFile } from "./room-files-api";
import type { WorkspaceHint } from "./workspace-nudge";

export interface KeptPart { seq: number; items: ChatItem[]; from?: string }

export interface KeptRoom {
	agentId: PersistentAgentId;
	conversationId: string;
	/** When the room at this address was made: another room made there since has none of this. */
	createdAt?: number;
	/** Oldest first, the conversation itself last, as the chat drew them. */
	parts: KeptPart[];
	place: ChatPlace;
	/** How much stood between the chat and the box, as a card there does: the chat ends where it did. */
	below?: number;
	/** The chat's earlier parts as the page held them, when the place is in one of them: they come back with the room. */
	earlier?: EarlierMessages;
}

/** The room said something since: its newest words are not those the copy holds. Then it opens at them, for news read nowhere is what the person comes for. */
export function saidMoreSince(kept: KeptRoom, items: readonly ChatItem[]): boolean {
	const newest = (all: readonly ChatItem[]) => { const said = [...all].reverse().find((item) => item.kind === "assistant"); return said?.kind === "assistant" ? { id: said.id, words: said.text.trim() } : null; };
	const now = newest(items), then = newest(kept.parts.at(-1)?.items ?? []);
	return now !== null && (now.id !== then?.id || now.words !== then.words);
}

/** A room's files, and what its folder lacks (null: nothing), as this page last read them. A picture in the chat and the
 *  line that asks for a folder hang on them: with these they stand from the press on, and nothing moves once they are read again. */
const files = new Map<PersistentAgentId, readonly RoomShelfFile[]>();
const folders = new Map<PersistentAgentId, WorkspaceHint | null>();
export const keepFiles = (agentId: PersistentAgentId, now: readonly RoomShelfFile[]): void => { files.set(agentId, now); };
export const filesKept = (agentId: PersistentAgentId): readonly RoomShelfFile[] | undefined => files.get(agentId);
export const keepFolder = (agentId: PersistentAgentId, now: WorkspaceHint | null): void => { folders.set(agentId, now); tell(); };
export const folderKept = (agentId: PersistentAgentId): WorkspaceHint | null | undefined => folders.get(agentId);

/** The rooms a person goes between; the one left longest ago makes room. */
const ROOMS_KEPT = 10;
const rooms = new Map<PersistentAgentId, KeptRoom>();
const listeners = new Set<() => void>();
// Counts what was taken away, so a read begun before that is not kept after it.
let drops = 0;
export const keptDrops = (): number => drops;
// And the times everything went, as at a sign-out: where a room works outlasts the drop of a single room's words, such as of an empty one left.
let emptied = 0;
export const keptEmptied = (): number => emptied;
const tell = () => listeners.forEach((each) => each());

export function onKeptChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

export function keepRoom(room: KeptRoom): void {
	rooms.delete(room.agentId);
	rooms.set(room.agentId, room);
	while (rooms.size > ROOMS_KEPT) rooms.delete(rooms.keys().next().value!);
	tell();
}

export function keptRoom(agentId: PersistentAgentId): KeptRoom | undefined {
	return rooms.get(agentId);
}

// Another window of this browser that forgot or deleted something says so: this one's copy goes too.
const windows = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("exxperts.kept-rooms");
windows?.addEventListener("message", (event: MessageEvent) => {
	if (typeof event.data !== "string") return;
	drops += 1;
	dropRoomPicture(event.data);
	forgetRoomNotes(event.data);
	if (rooms.delete(event.data)) tell();
});
// A test's process ends though the channel is open.
(windows as { unref?: () => void } | null)?.unref?.();

/** The room's copy goes, in every window of this browser. */
export function dropKeptRoom(agentId: PersistentAgentId): void {
	drops += 1;
	files.delete(agentId);
	windows?.postMessage(agentId);
	dropRoomPicture(agentId);
	dropStoodNotes(agentId);
	if (rooms.delete(agentId)) tell();
}

/** The room is open here now: its copy is made anew as it is left. Other windows keep theirs. */
export function takeUpKeptRoom(agentId: PersistentAgentId): void {
	rooms.delete(agentId);
}

/** Rooms the newest list doesn't hold (archived, deleted, hidden from this person) or made again since are gone here too. */
export function dropKeptRoomsNotIn(statuses: readonly PersistentAgentStatus[]): void {
	for (const [agentId, room] of rooms) {
		const status = statuses.find((each) => each.id === agentId);
		if (!status?.exists || (room.createdAt !== undefined && status.createdAt !== undefined && status.createdAt !== room.createdAt)) {
			drops += 1;
			dropRoomPicture(agentId);
			forgetRoomNotes(agentId);
			files.delete(agentId);
			rooms.delete(agentId);
		}
	}
	for (const agentId of [...files.keys(), ...folders.keys()]) if (!statuses.some((each) => each.id === agentId && each.exists)) { files.delete(agentId); folders.delete(agentId); }
}

export function dropAllKeptRooms(): void {
	drops += 1;
	emptied += 1;
	files.clear();
	folders.clear();
	rooms.clear();
	tell();
}
whenForgotten(dropAllKeptRooms);

/**
 * The room's copy, when it may be shown for what the list says of the room: the same conversation, and nobody else
 * holding the room. `leftHere`: this page has only just left it, so the lock the list still names is its own.
 */
export function keptRoomFor(status: PersistentAgentStatus | undefined, leftHere: boolean): KeptRoom | null {
	const kept = status && rooms.get(status.id);
	if (!kept || !status.exists) return null;
	if (status.runtime.activeThreadId !== kept.conversationId) return null;
	if (status.activeLock && !status.answeringDetached && !leftHere) return null;
	if (kept.createdAt !== undefined && status.createdAt !== undefined && kept.createdAt !== status.createdAt) return null;
	return kept;
}
