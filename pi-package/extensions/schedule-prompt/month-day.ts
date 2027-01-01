/**
 * The day a monthly task comes on: "the 15th", "the last day", "the first Sunday". Read the same way by the server, which
 * runs it, and by the page, which shows it. Browser-safe.
 *
 * Cron has no word for "the first Sunday". Its usual form is a weekday beside the seven dates it can fall on, `1-7 * 0`, and
 * that is what the store holds: an older version of the app reads it as a pattern it can't run, and leaves the task alone.
 */
export type MonthDay = { /** 31 is the last day, whichever date that is; 29 and 30 are too, in a month without them. */ day: number } | { /** 1 to 4, and 5 for the last one of the month. */ nth: number; /** 0 is Sunday. */ weekday: number };

/** The dates the first, second, third, fourth and last of a weekday fall on. The last one's are counted from the month's end. */
const DATES = ["1-7", "8-14", "15-21", "22-28", "25-31"];
const NTH = ["first", "second", "third", "fourth", "last"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** What two fields of a stored pattern say, or null where they say something else. */
export function monthDayOfCron(dayOfMonth: string, dayOfWeek: string): MonthDay | null {
	if (dayOfWeek === "*") return /^\d{1,2}$/.test(dayOfMonth) && Number(dayOfMonth) >= 1 && Number(dayOfMonth) <= 31 ? { day: Number(dayOfMonth) } : null;
	const nth = DATES.indexOf(dayOfMonth) + 1;
	return nth > 0 && /^[0-7]$/.test(dayOfWeek) ? { nth, weekday: Number(dayOfWeek) % 7 } : null;
}

/** The fields day of the month, month and day of the week. */
export const cronOfMonthDay = (on: MonthDay): string => ("day" in on ? `${on.day} * *` : `${DATES[on.nth - 1]} * ${on.weekday}`);

/** Whether a day is the one meant: its date, how many days its month has, and its weekday. */
export function isMonthDay(on: MonthDay, day: { date: number; ofMonth: number; weekday: number }): boolean {
	if ("day" in on) return day.date === Math.min(on.day, day.ofMonth);
	if (day.weekday !== on.weekday) return false;
	return on.nth === 5 ? day.date > day.ofMonth - 7 : Math.ceil(day.date / 7) === on.nth;
}

/** "15", "15th", "last day", "first Sunday", "2nd Tue": as an AI fills it in. Null for anything else. */
export function readMonthDay(value: unknown): MonthDay | null {
	const said = (typeof value === "number" ? String(value) : typeof value === "string" ? value : "").toLowerCase().replace(/\b(?:the|on|day of the month|of (?:the|each|every) month)\b/g, " ").replace(/\s+/g, " ").trim();
	if (said === "last day" || said === "last") return { day: 31 };
	const date = /^(?:day )?(\d{1,2})(?:st|nd|rd|th|\.)?$/.exec(said) ?? (said === "first day" ? ["", "1"] : null);
	if (date) return Number(date[1]) >= 1 && Number(date[1]) <= 31 ? { day: Number(date[1]) } : null;
	const [, which = "", name = ""] = /^(first|second|third|fourth|last|1st|2nd|3rd|4th) ([a-z]{3,9})$/.exec(said) ?? [];
	const nth = (NTH.indexOf(which) + 1) || Number(which[0]) || 0, weekday = WEEKDAYS.findIndex((day) => name.startsWith(day.slice(0, 3).toLowerCase()));
	return nth > 0 && weekday >= 0 ? { nth, weekday } : null;
}

export function ordinal(day: number): string {
	const tail = day % 100;
	return `${day}${tail >= 11 && tail <= 13 ? "th" : ["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

/** "first Sunday", "last day", "15th": what `readMonthDay` reads again, and what a sentence puts "the" before. */
export const monthDayWords = (on: MonthDay): string => ("day" in on ? (on.day === 31 ? "last day" : ordinal(on.day)) : `${NTH[on.nth - 1]} ${WEEKDAYS[on.weekday]}`);
