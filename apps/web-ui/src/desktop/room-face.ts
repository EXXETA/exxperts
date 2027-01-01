import { PLAIN_COLOURS } from "../components/room-door";
import { lastRoom } from "../open-start";
import { roomColoursNow } from "../room-colours";
import { roomAccent, roomLook } from "../room-look";
import { lastAskedRoom } from "./asked";
import { doorPng, plainDoorPng } from "./door-png";
import { readRoomRows } from "./shell-rooms";

/** A room as the desktop app shows it over other programs: its pointer in the room's colour, with its door beside it. */
export interface RoomFace {
	id: string;
	name: string;
	/** The ground, and what is written on it. */
	colour: string;
	ink: string;
	/** The icon by the clock, as a PNG in a data address: on a Mac its door. */
	door: string;
	/** Its door for over other programs, large. */
	solid: string;
	/** The icon with the sign of an answer that is there. */
	news: string;
}

/** Sharp on the finest screens where it stands largest, as the door on the desktop. */
const SIDE = 144;
/** The icon by the clock on a Mac: 18 points on a sharp screen. */
const ICON_SIDE = 36;

export async function roomFace({ id, name }: { id: string; name: string }): Promise<RoomFace> {
	const chosen = roomColoursNow(), { light, ink } = roomAccent(chosen === "room" ? roomLook(id, name).colour : PLAIN_COLOURS[chosen]);
	const mac = navigator.userAgent.includes("Macintosh");
	const solid = await doorPng(id, name, "quiet", SIDE);
	return { id, name, colour: light, ink, door: mac ? await doorPng(id, name, "quiet", ICON_SIDE, ICON_SIDE / 2) : plainDoorPng(light, false), solid, news: plainDoorPng(light, true) };
}

/** `asked`: only where one was asked before. */
export async function faceFrom(from: string | null, steps: number, asked = false): Promise<RoomFace | null> {
	const rooms = await readRoomRows(), wanted = from ?? lastAskedRoom() ?? (asked ? null : lastRoom()), at = rooms.findIndex(({ id }) => id === wanted);
	if (asked && at < 0) return null;
	const room = rooms[at < 0 ? 0 : (at + steps + rooms.length) % rooms.length];
	return room ? roomFace(room) : null;
}
