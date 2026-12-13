import { createContext, useContext } from "react";
import { roomActivity, roomActivityMark } from "./components/launcher-room-card";
import { useRemoteClientContext } from "./remote-client-context";
import type { PersistentAgentId, PersistentAgentStatus } from "./types";
import { shownRoomName } from "../../web-server/src/room-name";
import { sharedRoomLabel } from "../../web-server/src/shared-room-label";

/** What Home knows about the rooms, the same the sidebar shows, and its ways into one. */
export interface HomeRoomsValue {
	statuses: readonly PersistentAgentStatus[];
	/** Rooms whose answer finished after the person left them. */
	ready: ReadonlySet<PersistentAgentId>;
	open: (roomId: PersistentAgentId) => void;
	/** Opens the room with these words in its box, ahead of what the person had begun there; `send` sends them. */
	write: (roomId: PersistentAgentId, words: string, send: boolean) => void;
}

export const HomeRooms = createContext<HomeRoomsValue>({ statuses: [], ready: new Set(), open: () => {}, write: () => {} });

/** A room's name as every list shows it. */
export const roomNameOf = (status: PersistentAgentStatus): string => sharedRoomLabel(shownRoomName(status.displayName) || status.id, status.sharing);

/** When a room was used last. */
export function agoOf(at: string | number): string {
	const min = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60_000));
	return min < 2 ? "Just now" : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : min < 2880 ? "Yesterday" : `${Math.round(min / 1440)} days ago`;
}

export type Waiting = { status: PersistentAgentStatus; is: "asks" | "answered" | "works" };
const FIRST = { asks: 0, answered: 1, works: 2 };

/** The rooms with something for the person, the ones that can't go on without them first; then the ones at work. */
export function useWaiting(): Waiting[] {
	const { statuses, ready } = useContext(HomeRooms), { sharedServer } = useRemoteClientContext();
	return statuses.filter((status) => status.exists).flatMap((status): Waiting[] => {
		const mark = roomActivityMark(status, ready.has(status.id), sharedServer);
		const is = mark === "input-needed" ? "asks" : mark === "answer-ready" ? "answered" : mark === "answering" || roomActivity(status, sharedServer).lockedByScheduler ? "works" : null;
		return is ? [{ status, is }] : [];
	}).sort((a, b) => FIRST[a.is] - FIRST[b.is] || (b.status.lastUsedAt ?? "").localeCompare(a.status.lastUsedAt ?? ""));
}
