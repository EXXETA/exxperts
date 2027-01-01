import { useEffect, useRef, useSyncExternalStore } from "react";
import type { RoomOrderChoice } from "../../web-server/src/room-order";
import { roomLastUsedTimes } from "../../web-server/src/room-order";
import { createHomeRoomOrderController, lastUsedRefreshFrom, type HomeRoomOrderController, type HomeRoomOrderView, type RefreshRooms } from "./home-room-order";
import { fetchRemoteClientContext } from "./remote-client-context";
import { fetchRoomOrder, saveRoomOrder, type RoomOrderResponse } from "./room-order-api";

/**
 * On a shared server the saved order would be one order for everyone, so it
 * is neither read nor offered: the rooms are listed A to Z, with no sentence
 * about an order that could not be loaded.
 */
const SHARED_SERVER_ORDER: RoomOrderResponse = { order: { mode: "name-asc", customOrder: [], updatedAt: null }, modes: [] };

function readRoomOrder(): Promise<RoomOrderResponse> {
	return fetchRemoteClientContext().then((context) => (context.sharedServer ? SHARED_SERVER_ORDER : fetchRoomOrder()));
}

/**
 * What a failed save was, while the controller remembers one: an arrangement
 * (arrange mode's Done, or the way out of All rooms while arranging), whose failure
 * the page says in its own words, or a choice from the menu, said in the
 * words the controller kept.
 */
export type HomeRoomOrderFailedSave = { kind: "arrangement" } | { kind: "mode"; sentence: string };

/**
 * The hook around the rooms' order controller: one controller for the life of
 * the app (a save may outlive the screen it was started on, and what it
 * answers must still be remembered), told each change of screen: `screen` is
 * the address shown, and `heldRoom` the room that screen opens, if any. Every
 * rule lives in `home-room-order.ts`.
 *
 * `rooms` is how the controller reaches the app's rooms for "recently used":
 * the list in hand and the app's own refresh, always this render's (the
 * refresh closes over the app's state, so only the newest instance is safe
 * to call). The hook only hands them over; when they are asked for, and what
 * is done with them, is the controller's.
 *
 * `failedSave` tells which kind of save the controller's sentence is about:
 * the transport notes whether each save it sends is an arrangement. Saves
 * never overlap and a starting save clears the sentence (home-room-order.ts,
 * rules 2 and 4), so a sentence always belongs to the last save sent.
 */
export function useHomeRoomOrder(screen: string, heldRoom: string | null, rooms: { statuses: ReadonlyArray<{ id: string; lastUsedAt?: string | null }>; refresh: RefreshRooms; /** What the person wrote last in the room on screen, and when. */ wrote?: { roomId: string; at: number } | null }): { view: HomeRoomOrderView; failedSave: HomeRoomOrderFailedSave | null; choose: (choice: RoomOrderChoice) => Promise<boolean> } {
	const roomsRef = useRef(rooms);
	roomsRef.current = rooms;
	const lastSentArrangementRef = useRef(false);
	const controllerRef = useRef<HomeRoomOrderController | null>(null);
	if (!controllerRef.current) {
		controllerRef.current = createHomeRoomOrderController({
			read: readRoomOrder,
			save: (choice) => {
				lastSentArrangementRef.current = choice.customOrder !== undefined;
				return saveRoomOrder(choice);
			},
			refreshLastUsed: lastUsedRefreshFrom((onFetched) => roomsRef.current.refresh(onFetched)),
			lastUsedInHand: () => roomLastUsedTimes(roomsRef.current.statuses),
		});
	}
	const controller = controllerRef.current;
	const view = useSyncExternalStore(controller.subscribe, controller.getView);
	useEffect(() => {
		controller.arrive(heldRoom);
		return () => controller.leave();
		// The held room belongs to the screen: a new screen is a new arrival, never the held room alone.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [controller, screen]);
	const { roomId: wroteIn, at: wroteAt } = rooms.wrote ?? {};
	useEffect(() => {
		if (wroteIn !== undefined && wroteAt !== undefined) controller.wrote(wroteIn, wroteAt);
	}, [controller, wroteIn, wroteAt]);
	const failedSave: HomeRoomOrderFailedSave | null = view.saveError === null ? null : lastSentArrangementRef.current ? { kind: "arrangement" } : { kind: "mode", sentence: view.saveError };
	return { view, failedSave, choose: controller.choose };
}
