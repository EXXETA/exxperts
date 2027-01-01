// Which rooms have a window of their own, and whether the person has it before them. The app's own window notifies for
// every room and sees none of the others: each of those holds a lock of the browser's that says how it stands, and that
// goes with the window, however it ends.
import { useEffect } from "react";
import { isMacPlatform } from "../platform";
import { inRoomWindow, inSmallWindow, shell } from "./shell";

/** "used": it has the keys. "seen": it stands on the screen beside what the person does. */
export type RoomWindowState = "used" | "seen" | "hidden";

const LOCK = "room-window:";

function stateNow(): RoomWindowState {
	if (document.hidden) return "hidden";
	if (document.hasFocus()) return "used";
	// The small window stands over all others. A room's own can lie under them, which only a Mac says (document.hidden).
	return !inRoomWindow() || isMacPlatform() ? "seen" : "hidden";
}

/** Holds the lock until it is let go of. */
function hold(name: string): () => void {
	let letGo = () => {};
	const held = new Promise<void>((resolve) => { letGo = resolve; });
	void navigator.locks?.request(name, { mode: "shared" }, () => held).catch(() => {});
	return letGo;
}

/** Says how this window stands, where it is a room's own or the small one. */
export function useRoomInSight(roomId: string | null): void {
	useEffect(() => {
		if (!roomId || !inSmallWindow()) return;
		let state = stateNow(), letGo = hold(`${LOCK}${state}:${roomId}`);
		const again = () => {
			const now = stateNow();
			if (now === state) return;
			const before = letGo;
			letGo = hold(`${LOCK}${state = now}:${roomId}`);
			before();
		};
		const events = ["focus", "blur"] as const;
		for (const event of events) window.addEventListener(event, again);
		document.addEventListener("visibilitychange", again);
		return () => {
			for (const event of events) window.removeEventListener(event, again);
			document.removeEventListener("visibilitychange", again);
			letGo();
		};
	}, [roomId]);
}

/** The rooms that have such a window now; null in a browser, which has none. */
export async function roomsInWindows(): Promise<ReadonlyMap<string, RoomWindowState> | null> {
	if (!shell()) return null;
	const rooms = new Map<string, RoomWindowState>();
	const { held = [] } = await navigator.locks?.query().catch(() => ({ held: [] })) ?? {};
	for (const { name = "" } of held) {
		const [, state, roomId] = /^room-window:(used|seen|hidden):(.+)$/.exec(name) ?? [];
		// Both the small window and its own may show it: the one nearer to the person counts.
		if (roomId && (state === "used" || !rooms.has(roomId) || rooms.get(roomId) === "hidden")) rooms.set(roomId, state as RoomWindowState);
	}
	return rooms;
}
