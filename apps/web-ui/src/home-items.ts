import { personInNotes } from "./notes-to-you-here";
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { apiFetch, ServiceUnreachableError } from "./api";
import { HomeRooms } from "./home-rooms";
import { onMemoryChanged, updateMemoryEntry } from "./memory-entries-api";
import { noConnectionNow, sendOnceBack } from "./phone/connection";
import { useRemoteAccessStatus } from "./remote-access-api";
import { useRemoteClientContext } from "./remote-client-context";
import { ROOMS_CHANGED_EVENT } from "./room-additions";
import type { PersistentAgentId } from "./types";
import { pollWhileShown } from "./visible-poll";
import type { HomeView } from "../../web-server/src/home-view";

/** The open items of every room (GET /api/home) for All rooms, the list and the search, and the ticks made there, one store for all. */

const READ_EVERY_MS = 60_000;
/** With a second screen about, a phone or the computer it is paired with: what is ticked on one shows on the other soon. */
const READ_BESIDE_MS = 3_000;
/** How long an item ticked on the page in view keeps its place, struck through, so a tick by mistake can be taken back. */
const TICKED_STAYS_MS = 45_000;

/** What was read last, so a page opens with it while it reads again. */
let lastShown: HomeView | null = null;

/** Two rooms' items can have the same id. */
export const tickOf = (roomId: string, id: string) => `${roomId} ${id}`;

/** The ticks, kept for the page's life, so leaving All rooms and coming back keeps each item's save and what the ticks
 *  said. Done or open, by item, where a tick says other than the last read: what the tick asked while its save is
 *  on its way, then what the server answered, until the rooms are read again after it. */
const ticks = {
	said: new Map<string, boolean>() as ReadonlyMap<string, boolean>,
	// The items whose save is on its way: one at a time, so no tick waits in the page, where a reload would lose it, and
	// the server keeps the ticks in the order they were made. `gone`: its room went, so its answer shows nowhere.
	// `waits`: there is no connection; until there is, a press changes what will be saved.
	saves: new Map<string, { gone?: boolean; done: boolean; waits?: boolean }>(),
	/** Until when an item ticked done here keeps its place. */
	stays: new Map<string, number>(),
	// The items whose last tick could not be saved, as without a connection: each says so until it is ticked again.
	failed: new Set<string>(),
	// Reads started, the newest one shown, and the read each item's last save had come back by.
	reads: 0,
	shownRead: 0,
	settledAt: new Map<string, number>(),
	listeners: new Set<() => void>(),
};
function setSaid(next: ReadonlyMap<string, boolean>): void {
	ticks.said = next;
	for (const listener of ticks.listeners) listener();
}
function setShown(next: HomeView): void {
	if (JSON.stringify(next) === JSON.stringify(lastShown)) return;
	lastShown = next;
	for (const listener of ticks.listeners) listener();
}

/** Rooms that went, each with the last read started before it went: a read up to that one may still list it. */
const goneRooms = new Map<string, number>();
/** Rooms whose notes changed elsewhere (a Forget, an edit), each with the last read started before: an open item
 *  such a read lists may be one that went. */
const notesChanged = new Map<string, number>();
const withoutGone = (view: HomeView, started: number): HomeView => {
	const notesHold = (roomId: string) => (goneRooms.get(roomId) ?? -1) < started && (notesChanged.get(roomId) ?? -1) < started;
	return { ...view, open: view.open.filter((room) => notesHold(room.roomId)), };
};
/** A read sent before an item's save has answered may miss what the save did: the item keeps the row it was shown in. */
const withTicked = (view: HomeView, started: number): HomeView => {
	const waits = (key: string) => ticks.saves.has(key) || (ticks.settledAt.get(key) ?? -1) >= started || (ticks.stays.get(key) ?? 0) > Date.now();
	const open = view.open.map((room) => ({ ...room, items: [...room.items] }));
	for (const room of lastShown?.open ?? []) for (const item of room.items) {
		if (!waits(tickOf(room.roomId, item.id))) continue;
		let into = open.find((one) => one.roomId === room.roomId);
		if (!into) open.push(into = { roomId: room.roomId, items: [] });
		if (!into.items.some((one) => one.id === item.id)) into.items.push(item);
	}
	return { ...view, open };
};
// Heard while no page shows them too: it opens with what it showed last, and a forgotten item's words must not be in it.
onMemoryChanged((roomId) => {
	notesChanged.set(roomId, ticks.reads);
	if (lastShown) setShown(withoutGone(lastShown, ticks.reads));
});

/** A room that went, or a new one at a gone room's address: what was shown for it goes, and so it does from a read
 *  sent before; its ticks go, and an answer still on its way shows nowhere. */
export function forgetHomeRoom(roomId: string): void {
	goneRooms.set(roomId, ticks.reads);
	const ofRoom = (key: string) => key.startsWith(tickOf(roomId, ""));
	for (const [key, item] of ticks.saves) if (ofRoom(key)) { item.gone = true; ticks.saves.delete(key); }
	for (const kept of [ticks.settledAt, ticks.stays]) for (const key of kept.keys()) if (ofRoom(key)) kept.delete(key);
	setSaid(new Map([...ticks.said].filter(([key]) => !ofRoom(key))));
	if (lastShown) setShown(withoutGone(lastShown, ticks.reads));
}
const watchTicks = (listener: () => void) => { ticks.listeners.add(listener); return () => { ticks.listeners.delete(listener); }; };

/** Marks an open item done, or open again. A tick is taken once the item's save before it has answered; until then the tick shows what that save asked. Without a connection the save waits for it. */
export function tick(roomId: PersistentAgentId, id: string): void {
	const key = tickOf(roomId, id);
	const before = ticks.saves.get(key);
	if (before && !before.waits) return;
	const done = !(ticks.said.get(key) ?? false);
	const show = (value: boolean | undefined) => {
		const next = new Map(ticks.said);
		if (value === undefined) next.delete(key); else next.set(key, value);
		setSaid(next);
	};
	if (before) {
		before.done = done;
		show(done);
		return;
	}
	const item: { gone?: boolean; done: boolean; waits?: boolean } = { done };
	ticks.saves.set(key, item);
	ticks.stays.delete(key);
	ticks.failed.delete(key);
	ticks.settledAt.delete(key);
	show(done);
	const save = () => {
		item.waits = false;
		return updateMemoryEntry(roomId, id, { status: item.done ? "done" : "open" }).catch((error) => {
			item.waits = noConnectionNow() && error instanceof ServiceUnreachableError;
			setSaid(new Map(ticks.said));
			throw error;
		});
	};
	void sendOnceBack(save).then((saved) => saved.entry?.status === "done", () => undefined).then((answer) => {
		if (item.gone) return;
		// The save is back: the server's answer shows; with none, the last read does.
		ticks.saves.delete(key);
		ticks.settledAt.set(key, ticks.reads);
		if (answer === undefined) ticks.failed.add(key);
		if (answer === true) ticks.stays.set(key, Date.now() + TICKED_STAYS_MS);
		show(answer);
	});
}

/** Whether this item's last tick could not be saved. */
export const tickFailed = (roomId: string, id: string): boolean => ticks.failed.has(tickOf(roomId, id));
/** Whether this item's save is on its way: until it answers, its tick takes no other. */
export const tickSaves = (roomId: string, id: string): boolean => ticks.saves.has(tickOf(roomId, id));
/** Whether that save waits for the connection. */
export const tickWaits = (roomId: string, id: string): boolean => ticks.saves.get(tickOf(roomId, id))?.waits === true;

export interface HomeNow {
	/** What was read last; null until a first read has answered. */
	view: HomeView | null;
	/** The newest read didn't answer: what shows is older, or nothing. */
	failed: boolean;
	/** The items ticked done here, by tickOf. */
	ticked: ReadonlySet<string>;
}

/** Every room's open items, what the rooms learned and what comes up, read now and every minute while this is on screen. */
export function useHomeView(): HomeNow {
	const view = useSyncExternalStore(watchTicks, () => lastShown);
	const said = useSyncExternalStore(watchTicks, () => ticks.said);
	const [failed, setFailed] = useState(false);
	const { remote } = useRemoteClientContext(), phones = useRemoteAccessStatus()?.enabled === true;
	const every = remote || phones ? READ_BESIDE_MS : READ_EVERY_MS;
	const readNow = useRef(() => {});
	useEffect(() => {
		let current = true;
		const read = () => {
			const started = ++ticks.reads;
			void apiFetch("/api/home").then(async (response) => {
				if (!response.ok) throw new Error(String(response.status));
				const read = await response.json() as HomeView;
				// A read that lands after a newer one has been shown is older than what is shown.
				if (!current || started < ticks.shownRead) return;
				ticks.shownRead = started;
				personInNotes(read.you);
				setFailed(false);
				setShown(withoutGone(withTicked(read, started), started));
				// A read sent after an item's saves came back is newer than their answer: it shows the item as it is now.
				// One ticked here keeps its place and its tick for a while, unless it was opened again on another screen.
				const openNow = new Set(read.open.flatMap((room) => room.items.map((item) => tickOf(room.roomId, item.id))));
				const stale = [...ticks.settledAt].filter(([key, at]) => at < started && (openNow.has(key) || (ticks.stays.get(key) ?? 0) <= Date.now())).map(([key]) => key);
				for (const key of stale) { ticks.settledAt.delete(key); ticks.stays.delete(key); }
				if (stale.length) setSaid(new Map([...ticks.said].filter(([key]) => !stale.includes(key))));
			}).catch(() => { if (current && started >= ticks.shownRead) setFailed(true); });
		};
		readNow.current = read;
		// Come to anew, the page shows what is open now: only under the person's eyes does a ticked item keep its place.
		const cameTo = () => ticks.stays.clear();
		cameTo();
		document.addEventListener("visibilitychange", cameTo);
		const stop = pollWhileShown(read, every);
		// A room's notes changed: its open items left what is shown (above), and this read brings back what is still open.
		const stopHearing = onMemoryChanged(read);
		// A task was made, moved or put off.
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		return () => { current = false; document.removeEventListener("visibilitychange", cameTo); window.removeEventListener(ROOMS_CHANGED_EVENT, read); stop(); stopHearing(); };
	}, [every]);
	// A room that comes to the list, back from the archive say, may hold notes the last read had not: without them its tile says there is nothing.
	const { statuses } = useContext(HomeRooms);
	const listed = useRef<ReadonlySet<string> | null>(null);
	useEffect(() => {
		const before = listed.current;
		listed.current = new Set(statuses.map((status) => status.id));
		if (before?.size && statuses.some((status) => !before.has(status.id))) readNow.current();
	}, [statuses]);
	// A task's words came into a chat: what it was, and whether a reminder is due, only this read knows.
	const newestWords = statuses.filter((status) => status.scheduleSummary.totalCount > 0).map((status) => status.lastMessage?.at ?? "").join();
	const heard = useRef(newestWords);
	useEffect(() => { if (heard.current !== newestWords) { heard.current = newestWords; readNow.current(); } }, [newestWords]);
	return { view, failed, ticked: useMemo(() => new Set([...said].filter(([, done]) => done).map(([key]) => key)), [said]) };
}
