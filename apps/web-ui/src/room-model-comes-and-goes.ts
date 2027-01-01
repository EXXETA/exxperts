import { useEffect, useRef } from "react";
import { onCameBack } from "./came-back";
import type { PersistentAgentAiProfileSelectionStatus } from "./types";

type RoomModel = { provider: string; model: string };
/** Offered here, its AI there but without a key or sign-in, or gone. */
export type RoomModelStanding = "offered" | "signed-out" | "gone";

/** How the model a conversation is on stands here; undefined while that is not known. */
export function roomModelStanding(status: PersistentAgentAiProfileSelectionStatus | null, lock: RoomModel | undefined): RoomModelStanding | undefined {
	if (!status || !lock) return undefined;
	const offering = status.profiles.filter((profile) => profile.provider.id === lock.provider && (profile.processes?.persistentRoom.models ?? []).some((model) => model.model === lock.model));
	return offering.length === 0 ? "gone" : offering.some((profile) => profile.provider.configured) ? "offered" : "signed-out";
}

/**
 * Dials an open room again when the model its conversation is on goes, once no
 * answer runs, and when it comes back: the server then says that the room
 * stopped, or lets it go on. A change made in another window is looked for as
 * the person comes back to this one.
 */
export function useRoomModelComesAndGoes({ room, lock, status, stopped, live, dialAgain }: {
	room: string | null | undefined;
	lock: RoomModel | undefined;
	status: PersistentAgentAiProfileSelectionStatus | null;
	/** What the room was refused for, and says: its model is not offered, or its AI has no key or sign-in. */
	stopped: "not-offered" | "signed-out" | null;
	/** It is connected, and no answer runs. */
	live: boolean;
	dialAgain: () => void;
}): void {
	const standing = roomModelStanding(status, lock);
	const place = `${room ?? ""}\n${lock?.provider ?? ""}\n${lock?.model ?? ""}`;
	/** How it stood when the room was last dialled for it, or first seen. A change waits here while an answer runs. */
	const told = useRef<{ place: string; standing: RoomModelStanding | undefined }>({ place: "", standing: undefined });
	const dial = useRef(dialAgain);
	dial.current = dialAgain;
	useEffect(() => {
		if (told.current.place !== place || told.current.standing === undefined) {
			told.current = { place, standing };
			return;
		}
		if (!room || standing === undefined || standing === told.current.standing) return;
		if (!stopped && !live) return;
		const before = told.current.standing;
		told.current = { place, standing };
		// A room that goes on needs no word of its model coming back; one signed out is dialled for its sign-in where that is watched.
		if (standing === "offered" ? stopped === "not-offered" : before === "offered" || stopped !== null) dial.current();
	}, [room, place, standing, stopped, live]);
	useEffect(() => {
		if (stopped !== "not-offered") return;
		return onCameBack(() => dial.current());
	}, [stopped]);
}
