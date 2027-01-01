// The places of the rooms in the left column, without React or a page, so a smoke can hold it. What each row says is in room-row-words.ts.

/**
 * The places the rooms keep while the pointer is over them or the keyboard is in the column: a row that moved then would take a
 * click meant for its neighbour. A new one comes last, where it pushes nothing; only `back`, the room the person just
 * made or brought back, goes to its own place, where they look for it. Let go, the rooms stand where they belong now.
 */
export function heldRooms(shown: readonly string[] | null, now: readonly string[], held: boolean, back: string | null = null): readonly string[] {
	if (!shown?.length || !held) return now;
	const known = new Set(shown);
	const all = [...shown, ...now.filter((id) => !known.has(id) && id !== back)];
	const place = back === null || known.has(back) ? -1 : now.indexOf(back);
	if (place >= 0) all.splice(place === 0 ? 0 : all.indexOf(now[place - 1]!) + 1, 0, back!);
	return all;
}

/** Which room each of the number keys opens, from the first time they were used. */
export interface RoomNumbers {
	/** The first is number 1; undefined where a number has no room any more. */
	rooms: readonly (string | undefined)[];
	/** The order the person had chosen for the list. */
	order: string;
	usedAt: number;
}

const NUMBERS = 9;
/** Fingers keep a number through a working day, not over the night. */
const NUMBERS_KEPT_MS = 4 * 60 * 60_000;

/**
 * The rooms of the number keys: their places in the list, until a key is used. From then on a number stays with its
 * room, however the list moves by use or as a room asks for something: a key learned a minute ago must not open another
 * room, whose box would take the words. A new room gets a free number, and another order of the list begins anew.
 */
export function numberedRooms(kept: RoomNumbers | null, listed: readonly string[], order: string, now: number): readonly (string | undefined)[] {
	if (!kept || now - kept.usedAt > NUMBERS_KEPT_MS || (order !== "" && order !== kept.order)) return listed.slice(0, NUMBERS);
	const free = listed.filter((id) => !kept.rooms.includes(id));
	const rooms = kept.rooms.map((id) => (id !== undefined && listed.includes(id) ? id : free.shift()));
	return [...rooms, ...free].slice(0, NUMBERS);
}
