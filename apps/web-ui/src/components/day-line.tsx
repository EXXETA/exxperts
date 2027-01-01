import { clockTime } from "../clock";
import { dayOf } from "../home-rooms";
import { useNow } from "../room-row-words";
import { opensTurn } from "../draw-turns";
import type { ChatItem } from "../types";

/** A pause this long is a new sitting, which the chat says with its time as it says a new day. */
const PAUSE_MS = 3 * 60 * 60 * 1000;

/** The person's messages a day line stands over: the first of a chat, the first of a day, and one after a long pause. Messages from before times were kept have none. `before`: when the last message above these was written, where they go on with one chat. */
export function dayLines(items: readonly ChatItem[], before?: number): ReadonlyMap<string, number> {
	const over = new Map<string, number>();
	for (const item of items) {
		const at = "ts" in item ? item.ts : undefined;
		if (at === undefined || !Number.isFinite(at)) continue;
		if (opensTurn(item) && (before === undefined || at - before >= PAUSE_MS || new Date(at).toDateString() !== new Date(before).toDateString())) over.set(item.id, at);
		before = Math.max(before ?? at, at);
	}
	return over;
}

/** When the last message of a chat's earlier part was written, for the part under it. A line with a day ends a part that another chat follows. */
export function lastWritten(part: { items: readonly ChatItem[] } | undefined): number | undefined {
	if (!part || part.items.at(-1)?.id.startsWith("day_")) return undefined;
	const times = part.items.flatMap((item) => ("ts" in item && Number.isFinite(item.ts) ? [item.ts as number] : []));
	return times.length ? times.reduce((a, b) => Math.max(a, b)) : undefined;
}

/** "Today 14:32" between two sittings. Read again as time goes by, so today becomes yesterday in a chat left open. */
export function DayLine({ at }: { at: number }) {
	useNow();
	const moment = new Date(at).toISOString();
	return <p className="chat-day"><time dateTime={moment}>{dayOf(at)} {clockTime(moment)}</time></p>;
}
