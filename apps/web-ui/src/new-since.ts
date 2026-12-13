import { useEffect, useRef, useState } from "react";
import type { ChatItem } from "./types";

const KEY = "exxperts.left-at";

/** Per room, the last thing its person had on screen as they left it; another person's, on a shared server, is never read and goes with the next write. */
interface LeftAt {
	person: string;
	rooms: Record<string, string>;
}

function readLeftAt(person: string): LeftAt["rooms"] {
	try {
		const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as LeftAt | null;
		return kept?.person === person && kept.rooms ? kept.rooms : {};
	} catch {
		return {};
	}
}

/** The first answer that came while the person was away from the room or the window: "New" stands above it until they write or leave again. `person`: who is signed in, or "" on one's own computer. */
export function useNewSince(room: string | null, person: string, items: readonly ChatItem[], busy: boolean): string | null {
	// By room: as the next one opens, the one left still has its own last look.
	const now = useRef<Record<string, { items: readonly ChatItem[]; busy: boolean }>>({});
	if (room && items.length > 0) now.current[room] = { items, busy };
	const [after, setAfter] = useState<{ room: string; id: string } | null>(null);
	useEffect(() => {
		if (!room) return;
		// An answer still being written was not read: what counts as seen then is the message it answers.
		const leave = () => {
			const { items: all, busy: answering } = now.current[room] ?? { items: [], busy: false };
			const last = answering ? all.filter((item) => item.kind === "user").at(-1) : all.at(-1);
			if (!last) return;
			try { localStorage.setItem(KEY, JSON.stringify({ person, rooms: { ...readLeftAt(person), [room]: last.id } } satisfies LeftAt)); } catch { /* no line next time */ }
		};
		const back = () => {
			const id = readLeftAt(person)[room];
			setAfter(id ? { room, id } : null);
		};
		const turned = () => (document.hidden ? leave() : back());
		back();
		document.addEventListener("visibilitychange", turned);
		return () => { document.removeEventListener("visibilitychange", turned); leave(); };
	}, [room, person]);
	if (!after || after.room !== room) return null;
	const seen = items.findIndex((item) => item.id === after.id);
	if (seen === -1) return null;
	const since = items.slice(seen + 1);
	return since.some((item) => item.kind === "user") ? null : since.find((item) => item.kind === "assistant")?.id ?? null;
}
