import { useEffect, useRef } from "react";
import type { AskedFile } from "./asked";
import type { DoorState } from "../components/door-picture";
import { deskDoorPicture, doorPng } from "./door-png";
import { faceFrom, type RoomFace } from "./room-face";
import { inSmallWindow, shell } from "./shell";
import { readRoomRows, type RoomRow } from "./shell-rooms";

/** A room's row for the menu, with its door as pictures of the sizes asked for. */
export interface MenuRoom extends RoomRow {
	doors: string[];
	/** The one on the screen, where this room's stands there. */
	desk?: string;
}

/** What the desktop app calls in its main window's page (apps/desktop/src/rooms-menu.ts). */
export interface RoomsForShell {
	/** `doors`: the sizes, in pixels, its menu draws a door in. `desk`: the room whose door stands on the screen. */
	rows: (doors: readonly number[], desk?: string | null) => Promise<MenuRoom[]>;
	/** Opens a room; `unsent` and `files` land in its box. */
	open: (roomId: string, unsent?: string, files?: readonly AskedFile[]) => void;
	/** Opens the room whose own window closed, with the message begun there. */
	back: (roomId: string, begun?: string) => void;
	allRooms: () => void;
	settings: () => void;
	/** How the room looks that is asked about something on the screen: the one of this id, else the one asked last, or `steps` further in the list. */
	face: (from: string | null, steps: number, asked?: boolean) => Promise<RoomFace | null>;
}

type Ways = Omit<RoomsForShell, "rows" | "face"> & {
	/** The app looks at the rooms while its window isn't in front, also closed to its icon, where the page reads nothing by itself: a reminder is told then too. */
	looked: () => void;
};

/** A door in the menu of the icon by the clock, in points (DOOR_SIDE in apps/desktop/src/rooms-menu.ts). */
const MENU_DOOR = 20;

/** Answers the desktop app's menu from this page, which knows the rooms and draws their doors. Nothing in a browser. */
export function useShellMenu(ready: ReadonlySet<string>, ways: Ways): void {
	const now = useRef({ ready, ways });
	now.current = { ready, ways };
	useEffect(() => {
		if (!shell() || inSmallWindow()) return;
		const here: RoomsForShell = {
			rows: async (doors, desk) => { now.current.ways.looked(); return Promise.all((await readRoomRows(now.current.ready)).map(async (row) => ({ ...row, doors: await Promise.all(doors.map((side) => doorPng(row.id, row.name, row.door as DoorState, side, MENU_DOOR))), ...(row.id === desk ? { desk: await deskDoorPicture(row.id, row.name, row.door) } : {}) }))); },
			open: (roomId, unsent, files) => now.current.ways.open(roomId, unsent, files),
			back: (roomId, begun) => now.current.ways.back(roomId, begun),
			allRooms: () => now.current.ways.allRooms(),
			settings: () => now.current.ways.settings(),
			face: faceFrom,
		};
		(window as unknown as { exxpertsRooms?: RoomsForShell }).exxpertsRooms = here;
		return () => { delete (window as unknown as { exxpertsRooms?: RoomsForShell }).exxpertsRooms; };
	}, []);
}
