import { isPhoneScreen } from "./phone/phone-app";

/*
 * WHERE THE APP OPENS with no page named: on All rooms, or in the one room of a person who has a single one. On a
 * phone, which has no list beside its page, always on the list. The room open last is kept for what asks a room from
 * outside the app's page: the small window, and the door over other programs.
 */

const LAST_ROOM = "exxperts.last-room";

export function lastRoom(): string | null {
	try { return localStorage.getItem(LAST_ROOM); } catch { return null; }
}
export function keepLastRoom(roomId: string): void {
	try { localStorage.setItem(LAST_ROOM, roomId); } catch { /* They begin with the first room of the list then. */ }
}

export const startsOnList = isPhoneScreen;
