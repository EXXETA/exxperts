import { createContext } from "react";
import { fmtMemoryDay } from "./memory-surface-copy";
import { shortWhen, whoseRoomLabel } from "./room-row-words";
import type { PersistentAgentId, PersistentAgentStatus } from "./types";
import { shownRoomName } from "../../web-server/src/room-name";
import { dayLocale } from "./person-locale";

/** What All rooms and the window that asks them know about the rooms, the same the sidebar shows, and their ways into one. */
export interface HomeRoomsValue {
	statuses: readonly PersistentAgentStatus[];
	/** Rooms whose answer finished after the person left them. */
	ready: ReadonlySet<PersistentAgentId>;
	open: (roomId: PersistentAgentId) => void;
	/** Opens the room with these words in its box, ahead of what the person had begun there; `send` sends them. */
	write: (roomId: PersistentAgentId, words: string, send: boolean) => void;
	/** What the person has begun to write in a room and not sent; "" for nothing. */
	draftOf: (roomId: PersistentAgentId) => string;
	/** How many messages written there wait for this phone's connection. */
	waitsOf: (roomId: PersistentAgentId) => number;
}

export const HomeRooms = createContext<HomeRoomsValue>({ statuses: [], ready: new Set(), open: () => {}, write: () => {}, draftOf: () => "", waitsOf: () => 0 });

/** "1 message waits for the connection". */
export const waitingToGo = (count: number): string => `${count} ${count === 1 ? "message waits" : "messages wait"} for the connection`;

/** A room's name as every list shows it. */
export const roomNameOf = (status: PersistentAgentStatus): string => whoseRoomLabel(shownRoomName(status.displayName) || status.id, status.sharing);

/** When something happened, in every list alike: "4 min ago", "12:40" today, "Yesterday", "Tue" within a week, "3 Dec" before. */
export const agoOf = (at: string | number): string => shortWhen(new Date(at).toISOString());

/** The day something happened: "Today", "Yesterday", "Monday" within a week, "9 Jan" before. */
export function dayOf(at: number): string {
	const midnight = (time: number) => new Date(new Date(time).toDateString()).getTime();
	const days = Math.round((midnight(Date.now()) - midnight(at)) / 86_400_000);
	return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? new Date(at).toLocaleDateString(dayLocale(), { weekday: "long" }) : fmtMemoryDay(at);
}
