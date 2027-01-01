// The colour inside every room, as chosen in Settings, Appearance: the app keeps it for all its windows and the phone.
import { useSyncExternalStore } from "react";
import { ROOM_COLOURS, type RoomColours } from "../../web-server/src/room-colours-choice";
import { apiFetch } from "./api";

const ADDRESS = "/api/settings/room-colours";
/** What this browser saw last, so a room opens in its colour at once and doesn't change it a moment later. */
const KEY = "exxperts.roomColours";
const known = (value: unknown): RoomColours => ROOM_COLOURS.find((each) => each === value) ?? "room";

function lastSeen(): RoomColours {
	try {
		return known(localStorage.getItem(KEY));
	} catch {
		return "room";
	}
}

let now: RoomColours = lastSeen();
/** Counts the choices made here: an answer to a question asked before one is out of date. */
let choices = 0;
const heard = new Set<() => void>();
const show = (next: RoomColours) => {
	// A check reads this file without a page.
	if (typeof document !== "undefined") document.documentElement.dataset.roomColours = next;
	if (next === now) return;
	now = next;
	try {
		localStorage.setItem(KEY, next);
	} catch {
		// Without storage the app's own answer sets it at each start.
	}
	for (const tell of heard) tell();
};
show(now);

/** The same outside a component. */
export const roomColoursNow = (): RoomColours => now;

export const useRoomColours = (): RoomColours => useSyncExternalStore((tell) => { heard.add(tell); return () => { heard.delete(tell); }; }, () => now);

async function readRoomColours(): Promise<void> {
	const before = choices;
	const answer = await apiFetch(ADDRESS).catch(() => null);
	// A shared server keeps none: this browser's own choice holds.
	// Read all the same, since an answer left unread keeps its connection taken.
	if (!answer?.ok) return void await answer?.text();
	const { colours } = await answer.json() as { colours?: unknown };
	if (before === choices) show(known(colours));
}

/** Follows a choice made in another window or on the phone: read at the start, and when the page is looked at again. */
export function followRoomColours(): () => void {
	const read = () => { if (!document.hidden) void readRoomColours().catch(() => {}); };
	const stored = (event: StorageEvent) => { if (event.key === KEY) show(known(event.newValue)); };
	read();
	document.addEventListener("visibilitychange", read);
	window.addEventListener("focus", read);
	window.addEventListener("storage", stored);
	return () => {
		document.removeEventListener("visibilitychange", read);
		window.removeEventListener("focus", read);
		window.removeEventListener("storage", stored);
	};
}

/** Shows at once, and goes back when it can't be saved: then false. */
export async function chooseRoomColours(next: RoomColours): Promise<boolean> {
	const before = now, mine = (choices += 1);
	show(next);
	const answer = await apiFetch(ADDRESS, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ colours: next }) }).catch(() => null);
	await answer?.text().catch(() => "");
	if (answer?.ok || answer?.status === 404) return true;
	if (mine === choices) show(before);
	return false;
}
