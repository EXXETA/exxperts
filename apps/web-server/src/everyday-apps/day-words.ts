/** A day and a time as a question says them. Browser-safe. */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** 2026-12-24T15:00 as Thursday 24 December 2026, 15:00: the day and the time as they were given, never turned into another zone. The weekday is there to be checked against what was meant. Anything that isn't such a day stays as it was given. */
export function when(value: unknown): string {
	const given = String(value);
	const [, year, month, day, time] = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2})(?::00)?)?$/.exec(given) ?? [];
	if (!year) return given;
	const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
	if (date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return given;
	return `${DAYS[date.getUTCDay()]} ${Number(day)} ${MONTHS[Number(month) - 1]} ${year}${time ? `, ${time}` : ""}`;
}

/** Two of them on one line, the day said once where it is the same; null where either isn't such a day, so both stay as they were given. */
export function span(starts: unknown, ends: unknown): string | null {
	const [from, to] = [starts, ends].map((value) => (value === undefined ? "" : when(value)));
	if (!from || !to || from === String(starts) || to === String(ends)) return null;
	const [fromDay, fromTime] = from!.split(", "), [toDay, toTime] = to!.split(", ");
	if (!fromTime !== !toTime) return null;
	return fromDay !== toDay ? `${from} to ${to}` : fromTime ? `${from} to ${toTime}` : from!;
}

/** When an event is, in words. */
export const spanWords = (starts: string, ends: string): string => span(starts, ends) ?? `${when(starts)} to ${when(ends)}`;
