// A call with the room, as the chat's own lines around it say (the page's voice/call-line.ts): when it began, and how long
// it was. A learn whose every word of the person was said in one call belongs to that call, and All changes says so.

export interface CallSpan {
	/** By Date.now(). */
	since: number;
	seconds: number;
}

/** A message is stamped once it is sent, which can be a moment after the call's end. */
const SENT_LATE_MS = 15_000;

/** The one ended call all of these moments fall in, or null: none, more than one, or something typed outside it. */
export function theOneCall(items: readonly unknown[], saidAt: ReadonlyArray<number | undefined>): CallSpan | null {
	const moments = saidAt.filter((at): at is number => typeof at === "number" && at > 0);
	if (moments.length === 0 || moments.length !== saidAt.length) return null;
	for (const item of items as ReadonlyArray<{ ts?: unknown; call?: { seconds?: unknown } } | null>) {
		const seconds = item?.call?.seconds;
		if (typeof seconds !== "number" || !(seconds >= 0) || typeof item?.ts !== "number") continue;
		const since = item.ts - seconds * 1000;
		if (moments.every((at) => at >= since && at <= (item.ts as number) + SENT_LATE_MS)) return { since, seconds };
	}
	return null;
}
