import type { ChatItem } from "../types";

/**
 * Where a call began and ended, as two lines in the conversation around what
 * was said in it, saved with it; the room's AI never reads them. The chat draws
 * the two and all between them as one (call-fold.ts).
 */
export type CallMark = {
	/** The room whose colour it has. */
	room: string;
	/** How long it was: only on the line that ends it. */
	seconds?: number;
	/** Hung up while the room still wrote: its last answer was never heard. On the line that ends it. */
	unheard?: true;
	/** What came of it, as the room's AI puts it (call-title.ts of the server). On the line that ends it. */
	title?: string;
	/** Everything said and done in it, where it began: drawn only (call-fold.ts). `on`: no line shows there, as it is still on or has its line further down. */
	said?: ChatItem[];
	on?: boolean;
	/** The same, on the line under what came of it. */
	words?: ChatItem[];
};

/** The ids of the lines around a call that began then. */
export const callId = (since: number) => `call_${since.toString(36)}`;
const endId = (since: number) => `${callId(since)}_end`;

export type EndedCall = { room: string; /** By Date.now(). */ since: number; seconds: number; unheard?: boolean };

/** "40 s", "4 min", "1 h 5 min". */
export function callLength(seconds: number): string {
	if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
	const minutes = Math.round(seconds / 60);
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

/** The same as a clock shows it: "0:40", "2:14", "1:05:09". */
export function callClock(seconds: number): string {
	const whole = Math.max(0, Math.floor(seconds)), two = (part: number) => String(part).padStart(2, "0");
	const hours = Math.floor(whole / 3600), minutes = Math.floor(whole / 60) % 60;
	return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(whole % 60)}`;
}

/** The chat with the call's two lines in it; as it was when nothing came of the call. */
export function withCallLines(items: ChatItem[], { room, since, seconds, unheard }: EndedCall): ChatItem[] {
	const first = items.findIndex((item) => item.kind === "user" && typeof item.ts === "number" && item.ts >= since);
	const id = callId(since);
	if (first < 0 || items.some((item) => item.id === endId(since))) return items;
	const began: ChatItem = { kind: "system", id, text: "Call", level: "info", ts: since, call: { room } }; // not shown
	const ended: ChatItem = { kind: "system", id: endId(since), text: `Call ended, ${callLength(seconds)}`, level: "info", ts: since + seconds * 1000, call: { room, seconds, ...(unheard ? { unheard: true as const } : {}) } }; // not shown
	return [...items.slice(0, first), began, ...items.slice(first), ended];
}

/** The chat with the title on the call's line. */
export const withCallTitle = (items: ChatItem[], since: number, title: string): ChatItem[] => items.map((item) => (item.kind === "system" && item.call && item.id === endId(since) ? { ...item, call: { ...item.call, title } } : item));
