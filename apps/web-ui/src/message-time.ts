/**
 * The time a message shows in its action row, and the tooltip on it: a short
 * relative label ("5 minutes ago", "yesterday") that turns into the plain
 * date once it is a week old, with the full date and time on hover. Pure over
 * epoch milliseconds so it can be checked without a DOM; the locale is the
 * person's (person-locale.ts), like every other date the app shows.
 */
import { clockTime } from "./clock";
import { personLocale } from "./person-locale";
import { language, t } from "./words";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// A formatter costs more to make than the message around it to draw, so each kind is made once. It holds the time zone
// it was made in: one made before the computer moved to another is made again.
const made = new Map<string, unknown>();
function kept<T>(kind: string, make: () => T): T {
	const key = `${kind}:${new Date().getTimezoneOffset()}`;
	if (!made.has(key)) made.set(key, make());
	return made.get(key) as T;
}

/** A day in words, as toLocaleDateString says it, which makes its formatter anew each time: a room of hundreds of notes kept a slow computer busy with that for seconds. */
export function dayInWords(at: Date | number, locale: string | undefined, how: Intl.DateTimeFormatOptions): string {
	return kept(`words ${locale ?? ""} ${JSON.stringify(how)}`, () => new Intl.DateTimeFormat(locale, how)).format(at);
}

/**
 * Relative label for `ts` as seen at `now`. Under a minute: the
 * word for the present ("now"). Then minutes, hours and days up to six days ("yesterday" comes from the
 * formatter); seven days and older read as the date alone. A timestamp in
 * the future (clock skew) counts as now rather than "in 3 minutes".
 */
export function formatRelativeTime(ts: number, now: number = Date.now()): string {
	const elapsed = Math.max(0, now - ts);
	if (elapsed >= 7 * DAY) return kept("day", () => new Intl.DateTimeFormat(personLocale(), { dateStyle: "medium" })).format(ts);
	const relative = kept("ago", () => new Intl.RelativeTimeFormat(language() === "en" ? "en" : personLocale(), { numeric: "auto" }));
	if (elapsed < MINUTE) return relative.format(0, "second");
	if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), "minute");
	if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), "hour");
	return relative.format(-Math.floor(elapsed / DAY), "day");
}

/** When a message was written, on the clock the chat's own lines of day and time use: "16:37" today, "Yesterday 16:37", else "21 Dec 16:37". */
export function messageWhen(ts: number, now = new Date()): string {
	const at = new Date(ts), before = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1), time = clockTime(ts);
	if (at.toDateString() === now.toDateString()) return time;
	if (at.toDateString() === before.toDateString()) return t("Yesterday {time}", { time });
	return at.getFullYear() === now.getFullYear() ? `${kept("short", () => new Intl.DateTimeFormat(personLocale(), { day: "numeric", month: "short" })).format(ts)} ${time}` : formatAbsoluteTime(ts);
}

/** Full date and time for the tooltip: "Sep 10, 2026, 11:18 PM" in an English locale. */
export function formatAbsoluteTime(ts: number): string {
	if (!Number.isFinite(ts)) return "";
	return `${kept("day", () => new Intl.DateTimeFormat(personLocale(), { dateStyle: "medium" })).format(ts)}, ${clockTime(ts)}`;
}
