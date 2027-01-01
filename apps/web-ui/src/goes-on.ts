// A message that wasn't sent, and the press that gets it on: it goes by itself once what was in its way is over, so nobody
// presses twice. Four things can be waited for: the hour a plan's limit ends, the internet, the sign-in or key the person now
// gives, and the other AI they chose. Only their press starts any of these, only the message they pressed for goes, and only
// to the AI it was pressed for: a chat moved to another one meanwhile keeps it for them.
//
// The hour may be long off, so that one is kept in this browser, without the words, which the room holds. The message goes from
// whichever screen is open then.
// The others are for the room on screen, and are over as the person leaves it.

import { useEffect, useMemo, useState } from "react";
import type { LeftWords } from "./phone/send-left";
import type { OutgoingMessage } from "./outgoing-messages";
import type { RoomModelLock } from "./types";

/** `at`: when the limit ends, with a minute to spare. */
export type GoesOnce = { readonly on: "hour"; readonly at: number } | { readonly on: "sign-in" | "internet" | "model" };
interface GoesOn { readonly room: string; readonly conversation: string; readonly id: string; readonly memoryOff: boolean; readonly once: GoesOnce; /** The AI it goes to. */ readonly to: RoomModelLock; /** Files go from the room's own screen only. */ readonly files?: true }

/** A message nobody was here to send for this long waits for its person: what they asked may be past. */
const TOO_LATE_MS = 12 * 60 * 60_000;
const KEPT = "exxperts.goes-at";
/** The other AI not taken on by then was refused. */
const TAKES_ON_WITHIN_MS = 5_000;
const same = (a: RoomModelLock, b: RoomModelLock) => a.provider === b.provider && a.model === b.model;

function kept(): GoesOn[] {
	try {
		const read = JSON.parse(localStorage.getItem(KEPT) ?? "[]") as unknown;
		return Array.isArray(read) ? read.filter((entry): entry is GoesOn => typeof entry?.id === "string" && typeof entry.room === "string" && typeof entry.conversation === "string" && entry.once?.on === "hour" && Number.isFinite(entry.once.at) && typeof entry.to?.provider === "string") : [];
	} catch {
		return [];
	}
}
function keep(list: readonly GoesOn[]): void {
	try {
		const hours = list.filter((entry) => entry.once.on === "hour");
		if (hours.length) localStorage.setItem(KEPT, JSON.stringify(hours)); else localStorage.removeItem(KEPT);
	} catch {}
}

export interface GoesOnHost {
	readonly chat: { readonly agentId: string; readonly conversationId: string; readonly model: RoomModelLock } | null;
	readonly outgoing: readonly OutgoingMessage[];
	/** The room on screen has read what it holds and takes a message now. */
	readonly takesNow: boolean;
	/** The room says its sign-in or key is missing or refused. */
	readonly signedOut: boolean;
	/** The chat is moving to another AI. */
	readonly switching: boolean;
	readonly send: (id: string) => void;
}

export function useGoesOn({ chat, outgoing, takesNow, signedOut, switching, send }: GoesOnHost) {
	const [list, setList] = useState<readonly GoesOn[]>(kept);
	const [now, setNow] = useState(Date.now);
	const change = (next: (was: readonly GoesOn[]) => readonly GoesOn[]) => setList((was) => { const list = next(was); keep(list); return list; });
	const drop = (id: string) => change((was) => was.filter((entry) => entry.id !== id));

	const here = (entry: GoesOn) => entry.room === chat?.agentId && entry.conversation === chat.conversationId;
	// The next hour one waits for. A laptop that slept past it looks again as it wakes, so the clock is asked, not counted on.
	const next = Math.min(...list.map((entry) => (entry.once.on === "hour" ? entry.once.at : Number.POSITIVE_INFINITY)));
	const offline = list.some((entry) => entry.once.on === "internet");
	useEffect(() => {
		if (!Number.isFinite(next) && !offline) return;
		const look = () => setNow(Date.now());
		look();
		const timer = window.setInterval(look, 15_000);
		window.addEventListener("focus", look);
		window.addEventListener("online", look);
		return () => { window.clearInterval(timer); window.removeEventListener("focus", look); window.removeEventListener("online", look); };
	}, [next, offline]);

	// Another window of this browser made or ended one.
	useEffect(() => {
		const hear = (event: StorageEvent) => { if (event.key === KEPT) setList((was) => [...was.filter((entry) => entry.once.on !== "hour"), ...kept()]); };
		window.addEventListener("storage", hear);
		return () => window.removeEventListener("storage", hear);
	}, []);

	// Left, the room keeps its message, and the person presses again.
	useEffect(() => { change((was) => was.filter((entry) => entry.once.on === "hour" || here(entry))); }, [chat?.agentId, chat?.conversationId]);

	// Another AI that was refused, or one chosen by hand since: the message is the person's to send again.
	const lost = switching || !chat ? "" : list.filter((entry) => here(entry) && !same(entry.to, chat.model)).map((entry) => entry.id).join(" ");
	useEffect(() => {
		if (!lost) return;
		const timer = window.setTimeout(() => { const ids = lost.split(" "); change((was) => was.filter((entry) => !ids.includes(entry.id))); }, TAKES_ON_WITHIN_MS);
		return () => window.clearTimeout(timer);
	}, [lost]);

	useEffect(() => {
		const late = list.filter((entry) => entry.once.on === "hour" && now > entry.once.at + TOO_LATE_MS);
		if (late.length) return change((was) => was.filter((entry) => !late.includes(entry)));
		if (!takesNow || !chat) return;
		const mine = list.filter(here);
		// Sent, edited or removed meanwhile: there is nothing left to send.
		const gone = mine.filter((entry) => !outgoing.some((message) => message.id === entry.id && message.notSent));
		if (gone.length) return change((was) => was.filter((entry) => !gone.includes(entry)));
		const due = mine.find(({ once, to }) => same(to, chat.model) && (once.on === "hour" ? now >= once.at : once.on === "sign-in" ? !signedOut : once.on === "internet" ? navigator.onLine : true));
		if (!due) return;
		drop(due.id);
		send(due.id);
	});

	/** What the rooms nobody is in are owed now (phone/send-left.ts). */
	const elsewhere = useMemo((): ReadonlyMap<string, LeftWords> => {
		const rooms = new Map<string, LeftWords>();
		for (const { room, conversation, id, memoryOff, once, to, files } of list) {
			if (files || once.on !== "hour" || now < once.at || now > once.at + TOO_LATE_MS || rooms.has(room)) continue;
			rooms.set(room, { conversation, to, messages: [{ id, text: "", memoryOff, held: true }] });
		}
		return rooms;
	}, [list, now]);

	return {
		elsewhere,
		/** The person pressed: `message` goes once that is over. Each message waits for one thing. */
		goesOnce: (message: Pick<OutgoingMessage, "id" | "memoryOff" | "files">, once: GoesOnce, to: RoomModelLock) => {
			if (!chat) return;
			setNow(Date.now());
			change((was) => [...was.filter((entry) => entry.id !== message.id), { room: chat.agentId, conversation: chat.conversationId, id: message.id, memoryOff: message.memoryOff, once, to: { provider: to.provider, model: to.model }, ...(message.files?.length ? { files: true as const } : {}) }]);
		},
		stays: drop,
		/** What a message waits for, by its id. */
		waitsFor: (id: string): GoesOnce | undefined => list.find((entry) => entry.id === id)?.once,
	};
}
