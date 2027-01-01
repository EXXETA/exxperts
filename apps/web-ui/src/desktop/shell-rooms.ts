import type { DoorState } from "../components/door-picture";
import { roomActivity, roomActivityMark } from "../components/launcher-room-card";
import { roomGroups, type HomeRoomOrder } from "../home-room-order";
import { roomNameOf } from "../home-rooms";
import { fetchPersistentAgentStatuses } from "../room-list-api";
import { noteRooms } from "../room-look";
import { fetchRoomOrder } from "../room-order-api";
import { roomIsBroken, roomSays, type RoomSays } from "../room-row-words";
import type { PersistentAgentStatus } from "../types";
import { roomLastUsedTimes } from "../../../web-server/src/room-order";

/** A room outside the app's window: in the menu of its icon, and in the small window's list. */
export interface RoomRow {
	id: string;
	name: string;
	/** Its door, as every list in the app shows it. */
	door: DoorState;
	/** What it asks, does or has for the person; "" for a room with nothing new, which needs no words. */
	says: string;
	/** Another one means something new to look at; "" while there is nothing. */
	news: string;
	/** Its AI takes words only. */
	noPictures?: true;
}

/** What a room says where only news has a place: what it asks, what it does now, or that there is an answer. */
function newsWords(door: DoorState, { beside, words, tone }: RoomSays): string {
	return door === "waits" || (door === "works" && tone === "works") ? words : beside ?? words;
}

export function roomRow(status: PersistentAgentStatus, ready: boolean): RoomRow {
	const mark = roomActivityMark(status, ready, false);
	const door: DoorState = mark === "input-needed" ? "waits" : mark === "answering" || roomActivity(status, false).lockedByScheduler ? "works" : mark === "answer-ready" ? "news" : "quiet";
	const news = door === "waits" ? `waits ${status.asks ?? status.waitsInBrowser ?? ""}` : door === "news" ? `news ${status.unseenLandedAnswer?.turnId ?? status.longJob?.at ?? status.lastMessage?.at ?? ""}` : "";
	return { id: status.id, name: roomNameOf(status), door, says: door === "quiet" ? "" : newsWords(door, roomSays(status, mark)), news, ...(status.messageBox?.noPictures ? { noPictures: true as const } : {}) };
}

/** An answer that landed while no page watched is the server's to know, one this page saw land the page's own. */
export const answerIsNew = (status: PersistentAgentStatus): boolean => status.unseenLandedAnswer?.terminalReason === "completed";

/**
 * The person's rooms as they are this moment, in the order of the app's own list. Read when it is asked for: the page may
 * be hidden, and a hidden page reads nothing by itself.
 */
export async function readRoomRows(seen: ReadonlySet<string> = new Set()): Promise<RoomRow[]> {
	const [statuses, order] = await Promise.all([fetchPersistentAgentStatuses(), fetchRoomOrder().then(({ order: { mode, customOrder } }): HomeRoomOrder => ({ mode, customOrder, unreadable: null, saveBlocked: false, loadFailed: false }), () => null)]);
	noteRooms(statuses);
	const { yours } = roomGroups(statuses.filter((status) => !roomIsBroken(status)), order ?? { mode: "recent", customOrder: [], unreadable: null, saveBlocked: false, loadFailed: false }, roomLastUsedTimes(statuses), false);
	return yours.map((status) => roomRow(status, seen.has(status.id) || answerIsNew(status)));
}
