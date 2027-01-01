import { createContext, useContext, useEffect, useState } from "react";
import { fetchRoomReader, type RoomReader } from "./api";
import type { EverydayApp } from "./connect-store";
import { APPS } from "./words";

/** Where no room is open, so its AI has no name: true of one that runs on this computer too. */
export const goesToItsAi = (app: EverydayApp): string => `What a room reads in ${APPS[app].what} goes to that room's AI, and so to the company behind it, unless the AI runs on this computer. Each room can have another AI.`;

/** The room a connect window was opened in; null where it was opened from Settings. */
export const ConnectRoomId = createContext<string | null>(null);

/**
 * Who gets what a room reads, in sight of the button that lets it read: the
 * password stays on this computer, the mails themselves don't. Named where a
 * room is open, since each room can have an AI of its own.
 */
export function WhoReads({ app }: { app: EverydayApp }) {
	const roomId = useContext(ConnectRoomId);
	const [reader, setReader] = useState<RoomReader | null>(null);
	useEffect(() => {
		if (!roomId) return;
		let gone = false;
		// Unknown says it without a name, which is as true.
		void fetchRoomReader(roomId).then((read) => { if (!gone) setReader(read); }, () => undefined);
		return () => { gone = true; };
	}, [roomId]);
	const what = APPS[app].what;
	if (!roomId || !reader?.name) return <p className="everyday-hint everyday-who-reads">{goesToItsAi(app)}</p>;
	if (reader.here) return <p className="everyday-hint everyday-who-reads">What this room reads in {what} goes to its AI, which runs on this computer. Another room can have another AI.</p>;
	return <p className="everyday-hint everyday-who-reads">What this room reads in {what} goes to <strong>{reader.name}</strong>, {reader.company ? "the company behind its AI" : "which runs its AI"}. Another room can have another AI.</p>;
}
