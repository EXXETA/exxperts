/**
 * Who a room's answer is for, while it is prepared and runs: the person whose
 * message started it, or the person who set up the schedule a run is for. A
 * room's connectors are the ones that person may use (the roomConnectors slot,
 * server-hooks.ts), read here by every door that hands an answer its
 * connectors: the grants' fingerprint (persistent-room-mcp-settings.ts) and the
 * room's tools and calls (pi-package/extensions/mcp/room-scope.ts).
 *
 * One reservation per room. A message or a run takes it only when the room
 * holds none, before anything reads the room's connectors, and only the turn
 * that holds it lets it go, by its key: when it ends, fails to start, or never
 * started. A message that meets it never touches it, so a steer and a refused
 * message keep the first asker. It is the running answer's own state: a
 * restart ends the answer too.
 */

/**
 * Who an answer is for: opaque ids, as the edition's roomPerson slot gives them, or
 * "nobody" for a schedule whose setter can't be read, which may use no connector.
 * No asker at all is the room's owner, as for the room's settings.
 */
export type AnswerAsker = { readonly person: string; readonly space: string } | "nobody";

type Reservation = { readonly turn: string; readonly asker: AnswerAsker | undefined };

const reservations = new Map<string, Reservation>();

/** Takes the room's reservation for this turn when the room holds none: true when this turn holds it now. */
export function reserveAnswerAsker(roomId: string, turn: string, asker: AnswerAsker | undefined): boolean {
	const held = reservations.get(roomId);
	if (held) return held.turn === turn;
	reservations.set(roomId, { turn, asker });
	return true;
}

/** The asker of the answer the room is preparing or running; undefined when none is, or when it is the owner's. */
export function answerAskerOf(roomId: string): AnswerAsker | undefined {
	return reservations.get(roomId)?.asker;
}

/** Whether the room is preparing or running an answer, whoever it is for. */
export function roomAnswerReserved(roomId: string): boolean {
	return reservations.has(roomId);
}

/** Lets the room's reservation go, only when this turn holds it. */
export function releaseAnswerAsker(roomId: string, turn: string): void {
	if (reservations.get(roomId)?.turn === turn) reservations.delete(roomId);
}

/** Runs an answer that starts with no connection, holding the room's reservation for `turn` until it ends; refuses with a turn_running error while another answer holds it. */
export async function whileReserved<T>(roomId: string, turn: string, asker: AnswerAsker | undefined, answer: () => Promise<T>): Promise<T> {
	if (!reserveAnswerAsker(roomId, turn, asker)) throw Object.assign(new Error("Another answer is being prepared in this room."), { code: "turn_running" });
	try {
		return await answer();
	} finally {
		releaseAnswerAsker(roomId, turn);
	}
}
