import { askedRoomsOf, askedTarget, ROUND_TABLE_MAX_ROOMS } from "../../web-server/src/round-table";
import { ANOTHER_ROOM, labelAtFirstSpace, listedRoom, type MentionCandidateRoom } from "./mention-popover";
import { listOf } from "./words";

// The box's label, a queued question and the question on its way each name the room asked by one id, or several joined
// (askedTarget). Everything that looks such a name up goes through here, so one room and several read the same.

/** The person's other rooms by id, with their names; several joined ids are there when each room is, under all their names. */
export class AskableRooms extends Map<string, string> {
	has(target: string): boolean {
		const rooms = askedRoomsOf(target);
		return rooms.length > 0 && rooms.every((id) => super.has(id));
	}
	get(target: string): string | undefined {
		return this.has(target) ? listOf(askedRoomsOf(target).map((id) => super.get(id)!)) : undefined;
	}
}

export function asksSeveral(target: string | null | undefined): boolean {
	return askedRoomsOf(target).length > 1;
}

/** The rooms on the box's label in the order they were picked, each with its name while the list has it (listedRoom). */
export function labelledRooms(asking: string | null, candidates: readonly MentionCandidateRoom[], currentRoomId: string): { id: string; name: string | null }[] {
	return askedRoomsOf(asking).map((id) => ({ id, name: listedRoom(id, candidates, currentRoomId)?.displayName ?? null }));
}

/** Who the box asks, for its hint; null for this room. */
export function labelledNames(asking: string | null, candidates: readonly MentionCandidateRoom[], currentRoomId: string): string | null {
	return asking ? listOf(labelledRooms(asking, candidates, currentRoomId).map((room) => room.name ?? ANOTHER_ROOM)) : null;
}

export function withRoom(asking: string | null, roomId: string): string {
	return askedTarget(askedRoomsOf(`${asking ?? ""},${roomId}`));
}

export function withoutRoom(asking: string | null, roomId: string): string | null {
	return askedTarget(askedRoomsOf(asking).filter((id) => id !== roomId)) || null;
}

/** The rooms the words' start names since `previous`, as the label holds them, and the words after them. Pasted with more
 *  rooms after the first, each goes on the label where it can hold several. */
export function roomsAskedAtStart(previous: string, next: string, candidates: MentionCandidateRoom[], currentRoomId: string, idsByStart: boolean, several: boolean): { rooms: string; rest: string } | null {
	let one = labelAtFirstSpace(previous, next, candidates, currentRoomId, idsByStart);
	if (!one) return null;
	let rooms = "", rest = next;
	while (one) {
		rest = one.rest;
		rooms = withRoom(rooms, one.room.id);
		const asked = askedRoomsOf(rooms);
		one = several && asked.length < ROUND_TABLE_MAX_ROOMS ? labelAtFirstSpace("", rest, candidates.filter((room) => !asked.includes(room.id)), currentRoomId, idsByStart) : null;
	}
	return { rooms, rest };
}

// Words typed in a room's box before the page knew which rooms it can ask (the room was still opening): a room they begin
// with goes on the label once it does. Without this the question would go to the open room, with the name as mere text.
let early: { readonly roomId: string; readonly from: string } | null = null;

/** `from`: what the box held before, whose own start was read already. */
export function typedEarly(roomId: string | null | undefined, from: string): void {
	if (roomId && early?.roomId !== roomId) early = { roomId, from };
}

/** What `typedEarly` kept of this room's box, once. */
export function takeTypedEarly(roomId: string | null | undefined): { readonly from: string } | null {
	if (!early || early.roomId !== roomId) return null;
	const was = early;
	early = null;
	return was;
}

// --- An @ for one more room, once the label has one -------------------------

/** After "@" in the empty box while one room is on the label. */
export const ADDS_A_ROOM = "adds another room";

const WORD = "[\\p{L}\\p{N}._-]";
const TYPING = new RegExp(`(?:^|\\s)@(${WORD}*)$`, "u");
const TYPED = new RegExp(`(?:^|\\s)@(${WORD}+)[\\s,;:?!]$`, "u");

/** An @ word anywhere in the question, up to the caret: with a room on the label it can only mean one more. */
export function detectNextRoom(text: string, caret: number): { start: number; caret: number; query: string } | null {
	const match = TYPING.exec(text.slice(0, caret));
	return match ? { start: caret - match[1]!.length - 1, caret, query: match[1]! } : null;
}

/** The @ word just ended by a space or a mark at the caret, with where it ends. */
export function endedNextRoom(text: string, caret: number): { start: number; caret: number; query: string } | null {
	const match = TYPED.exec(text.slice(0, caret));
	return match ? { start: caret - match[1]!.length - 2, caret: caret - 1, query: match[1]! } : null;
}

/**
 * The question once that word went on the label: gone at its start, and further on the room's name, so the sentence still
 * reads. The caret goes past the space or mark after it, which is added where there is none, so typing just goes on.
 */
export function draftAfterNextRoom(text: string, at: { start: number; caret: number }, name: string): { text: string; caret: number } {
	const before = text.slice(0, at.start);
	const after = text.slice(at.caret);
	if (!before.trim()) return { text: after.trimStart(), caret: 0 };
	const next = /^[\s,;:?!.]/.test(after) ? after : ` ${after}`;
	return { text: `${before}${name}${next}`, caret: at.start + name.length + 1 };
}
