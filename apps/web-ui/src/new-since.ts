import { useEffect, useLayoutEffect, useRef, useState } from "react";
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

function keepLeftAt(person: string, room: string, id: string | undefined): void {
	if (!id) return;
	try { localStorage.setItem(KEY, JSON.stringify({ person, rooms: { ...readLeftAt(person), [room]: id } } satisfies LeftAt)); } catch { /* no line next time */ }
}

/** The last thing said in the chat: a line the room adds under an answer may be gone or renamed the next time. */
const lastSaid = (items: readonly ChatItem[]): string | undefined => (items.filter((item) => item.kind === "user" || item.kind === "assistant").at(-1) ?? items.at(-1))?.id;
const lastAsked = (items: readonly ChatItem[]): string | undefined => items.filter((item) => item.kind === "user").at(-1)?.id;

/**
 * The first answer after `seen`, or null when there is none or the person wrote since. A reply is never cut in two: one
 * whose first part they saw is new from its beginning (a reply's parts are named by the message it answers).
 */
export function firstNewAnswer(items: readonly ChatItem[], seen: string): string | null {
	const at = items.findIndex((item) => item.id === seen);
	if (at === -1) return null;
	const since = items.slice(at + 1);
	if (since.some((item) => item.kind === "user")) return null;
	const first = since.find((item) => item.kind === "assistant");
	if (!first) return null;
	const asked = items.slice(0, at + 1).findIndex((item) => item.kind === "user" && first.id.startsWith(`${item.id}-`));
	return asked === -1 ? first.id : items.slice(asked + 1).find((item) => item.kind === "assistant")!.id;
}

/** The same for a room about to open, so that its frame has the line too. `items`: the newest part of its chat. */
export function newAsItOpens(room: string, person: string, items: readonly ChatItem[]): string | null {
	const rooms = readLeftAt(person);
	return Object.hasOwn(rooms, room) ? firstNewAnswer(items, rooms[room]!) : null;
}

/** The first answer that came while the person was away from the room or the window: "New" stands above it until they write, open another room, or a newer answer comes while they are away. So it never goes, and nothing moves, while they look. `person`: who is signed in, or "" on one's own computer. `busy`: this page sees the room answer; what the room list says is older than the chat and would call an answer unread that the person has read. */
export function useNewSince(room: string | null, person: string, items: readonly ChatItem[], busy: boolean): string | null {
	// By room: as the next one opens, the one left still has its own last look. A map: a room may be called "constructor".
	const now = useRef(new Map<string, { items: readonly ChatItem[]; busy: boolean }>());
	if (room && items.length > 0) now.current.set(room, { items, busy });
	const lastSeen = () => {
		const rooms = room ? readLeftAt(person) : {}, id = room && Object.hasOwn(rooms, room) ? rooms[room] : undefined;
		return room && id ? { room, id } : null;
	};
	const [after, setAfter] = useState(lastSeen);
	// With the room's first drawing: a line put in after it pushed the chat down from where its frame stood.
	const [drawnFor, setDrawnFor] = useState(room);
	if (drawnFor !== room) {
		setDrawnFor(room);
		setAfter(lastSeen());
	}
	const stands = useRef<string | null>(null);
	useLayoutEffect(() => {
		if (!room) return;
		// An answer still being written was not read: what counts as seen then is the message it answers.
		const leave = () => {
			const { items: all, busy: answering } = now.current.get(room) ?? { items: [], busy: false };
			keepLeftAt(person, room, answering ? lastAsked(all) : lastSaid(all));
		};
		const back = () => setAfter(lastSeen());
		// One still being written as they come back is written in front of them.
		const turned = () => (document.hidden ? leave() : now.current.get(room)?.busy ? setAfter(null) : back());
		back();
		document.addEventListener("visibilitychange", turned);
		return () => { document.removeEventListener("visibilitychange", turned); leave(); stands.current = null; };
	}, [room, person]);
	// What is written in front of the person is not new to them, nor is it after a reload. While it is being written they
	// have seen the message it answers: a page that goes away then leaves the answer new.
	const watched = !!room && items.length > 0 && !document.hidden;
	const lastId = busy ? lastAsked(items) : lastSaid(items);
	useEffect(() => {
		if (!watched || !room) return;
		if (busy) setAfter(null);
		keepLeftAt(person, room, lastId);
	}, [watched, room, person, busy, lastId]);
	const found = after && after.room === room && !busy ? firstNewAnswer(items, after.id) : null;
	const line = found ?? stands.current;
	const at = line === null ? -1 : items.findIndex((item) => item.id === line);
	const shown = at === -1 || items.slice(at).some((item) => item.kind === "user") ? null : line;
	useEffect(() => { stands.current = shown; });
	return shown;
}
