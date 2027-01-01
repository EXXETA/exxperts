import { useEffect, useSyncExternalStore } from "react";
import { appRouteHash } from "../app-route";
import { jumpTo, type PlaceInChat } from "../finder-jump";
import { usePhoneBack } from "../phone/phone-bar";
import { BackArrowIcon } from "./icons";

/**
 * The way back to where the person was, once something found or asked took them elsewhere: to the room they came from, at
 * the message they were reading there. A browser has its own Back for it, the desktop app has none, and in a long chat
 * neither helps after a jump within it. It goes once they are back, or go somewhere else by themselves.
 */
interface Left extends PlaceInChat {
	name: string;
	/** The room it led to. */
	to: string;
	/** They have been there since. */
	arrived?: boolean;
}

let left: Left | null = null;
const listeners = new Set<() => void>();
const set = (next: Left | null): void => {
	left = next;
	for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
};
const now = () => left;

/** A chat this near its end is read at its end. */
const AT_END = 60;

/** Called as something leads from the room on screen to a place in `to`: remembers what stands at the top of its chat. */
export function leaveWayBack(from: { roomId: string; name: string } | null, to: string): void {
	const chat = document.querySelector<HTMLElement>(".messages");
	if (!from || !chat) return void set(null);
	const { top } = chat.getBoundingClientRect(), atEnd = chat.scrollHeight - chat.scrollTop - chat.clientHeight < AT_END;
	if (from.roomId === to) {
		// The newest of the chat is one press away as it is; and from one place found to the next, the way back leads to where the search began.
		if (atEnd || left?.to === to) return void set(atEnd ? null : left);
	} else if (left?.to === from.roomId && left.roomId !== from.roomId) {
		// Further on from there it still leads to where it began, and there it ends.
		return void set(left.roomId === to ? null : { ...left, to, arrived: false });
	}
	const row = atEnd ? undefined : [...chat.querySelectorAll<HTMLElement>("[data-item]")].find((each) => each.getBoundingClientRect().bottom > top + 8);
	set({ roomId: from.roomId, name: from.name, to, ...(row?.dataset.item ? { itemId: row.dataset.item, from: row.dataset.from ?? "", above: row.getBoundingClientRect().top - top } : {}) });
}

/** Called once for the page with the room it shows: back there, or gone somewhere else by themselves, the person needs it no longer. */
export function useWayBackEnds(here: string | null): void {
	useEffect(() => {
		if (!left || !here) return;
		if (here === left.to) left.arrived = true;
		else if (left.arrived || here !== left.roomId) set(null);
	}, [here]);
}

export function WayBack({ here }: { here: string | null }) {
	const back = useSyncExternalStore(subscribe, now, now);
	const phone = usePhoneBack();
	// The phone app's arrow leads back already.
	if (!back || phone || back.to !== here) return null;
	const inRoom = back.roomId === here;
	return (
		<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm way-back" title={inRoom ? "Back to where you were in this chat" : `Back to ${back.name}, where you were`} onClick={() => {
			set(null);
			jumpTo({ roomId: back.roomId, place: back });
			if (!inRoom) location.hash = appRouteHash({ screen: "room", agentId: back.roomId });
		}}>
			<BackArrowIcon size={14} />
			<span className="way-back-words">{inRoom ? "Back to where you were" : `Back to ${back.name}`}</span>
		</button>
	);
}
