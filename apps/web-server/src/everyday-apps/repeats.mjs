// How a new event repeats: the arguments a room gives, the line a calendar file holds for them, and the words the person reads.
// One place for the question's card and for the program that writes the event, so that what the person read is what is saved.
// Browser-safe.

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WEEKS = { first: 1, second: 2, third: 3, fourth: 4, last: -1 };
const UNITS = { daily: ["DAILY", "day"], weekly: ["WEEKLY", "week"], monthly: ["MONTHLY", "month"], yearly: ["YEARLY", "year"] };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY = 86_400_000;

/** Every argument about repeating, for the tools that make an event. */
export const REPEAT_ARGUMENTS = ["repeats", "repeat_every", "repeat_on", "repeat_week", "repeat_until", "repeat_times"];

export const REPEAT_SCHEMA = {
	repeats: { type: "string", enum: Object.keys(UNITS), description: "Only for an event that repeats. starts and ends are then its first date." },
	repeat_every: { type: "integer", minimum: 1, maximum: 99, description: "2 for every second week, month and so on. 1 when left out." },
	repeat_on: { type: "array", items: { type: "string", enum: WEEKDAYS }, minItems: 1, maxItems: 7, description: "With weekly: the days of the week, when it is more than the one it starts on. With monthly: the one day of the week, together with repeat_week." },
	repeat_week: { type: "string", enum: Object.keys(WEEKS), description: "With monthly and one repeat_on: which one of the month, as in the first Monday." },
	repeat_until: { type: "string", maxLength: 10, description: "The last day it may fall on, such as 2027-06-30. Without it and repeat_times it repeats for good." },
	repeat_times: { type: "integer", minimum: 2, maximum: 999, description: "How many dates there are in all, in place of repeat_until." },
};

const upper = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const listed = (words) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]);
const nth = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** A day of the calendar as UTC midnight; null for anything else. */
function dayOf(text) {
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(String(text));
	if (!m) return null;
	const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return day.getUTCMonth() === Number(m[2]) - 1 ? day : null;
}

/**
 * The day a start falls on where the event is written: a time with another place's offset behind it may be the day before
 * or after there. `zone`: the event's time zone by name, or this computer's.
 */
function firstDay(text, zone) {
	const day = dayOf(text);
	const m = /T(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(?:Z|([+-])(\d{2})(?::?(\d{2}))?)$/i.exec(String(text).trim());
	if (!day || !m) return day;
	const ahead = (m[3] === "-" ? -1 : 1) * (Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0));
	const at = day.getTime() + (Number(m[1]) * 60 + Number(m[2]) - ahead) * 60_000;
	const parts = (timeZone) => new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(at);
	let there;
	try {
		there = parts(zone || undefined);
	} catch {
		// A zone nobody knows is refused where the event is made.
		there = parts();
	}
	const { year, month, day: date } = Object.fromEntries(there.map(({ type, value }) => [type, Number(value)]));
	return new Date(Date.UTC(year, month - 1, date));
}

/** Which one of its weekday a day is in its month: the third Friday, and whether it is the last. */
function placeInMonth(day) {
	const days = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
	return { nth: Math.ceil(day.getUTCDate() / 7), last: day.getUTCDate() + 7 > days };
}

/**
 * What the arguments say. `wrong`: why they can't be taken, for the model. `words`: for the person. `rule`: the calendar
 * file's line without its end, which depends on the event's zone: `until` is the last day, `times` how many dates.
 * Null for an event that doesn't repeat. `zone`: the event's time zone by name, where it isn't this computer's.
 */
export function repeatOf(args, zone) {
	const given = REPEAT_ARGUMENTS.filter((name) => args[name] !== undefined);
	if (given.length === 0) return null;
	const unit = Object.hasOwn(UNITS, String(args.repeats)) ? UNITS[args.repeats] : null;
	if (!unit) return { wrong: `"${given[0]}" needs "repeats" with it: ${Object.keys(UNITS).join(", ")}.` };
	const start = firstDay(args.starts, zone);
	if (!start) return { wrong: '"starts" has to be the first date, such as 2026-12-24 or 2026-12-24T15:00.' };
	const here = start.getTime() === dayOf(args.starts).getTime() ? "" : ` in ${zone || "the person's"} time`;
	const count = (name, from, to) => args[name] === undefined || (Number.isInteger(args[name]) && args[name] >= from && args[name] <= to);
	if (!count("repeat_every", 1, 99) || !count("repeat_times", 2, 999)) return { wrong: '"repeat_every" has to be a whole number from 1 to 99, and "repeat_times" one from 2 to 999.' };
	if (args.repeat_on !== undefined && !(Array.isArray(args.repeat_on) && args.repeat_on.length > 0 && args.repeat_on.every((day) => WEEKDAYS.includes(day)))) return { wrong: `"repeat_on" has to be a list of days: ${WEEKDAYS.join(", ")}.` };
	if (args.repeat_week !== undefined && !Object.hasOwn(WEEKS, String(args.repeat_week))) return { wrong: `"repeat_week" has to be one of ${Object.keys(WEEKS).join(", ")}.` };
	const every = args.repeat_every ?? 1;
	const own = start.getUTCDay();
	const on = args.repeat_on ? [...new Set(args.repeat_on.map((day) => WEEKDAYS.indexOf(day)))] : [];
	const parts = [`FREQ=${unit[0]}`, ...(every > 1 ? [`INTERVAL=${every}`] : [])];
	let words = every > 1 ? `Every ${every} ${unit[1]}s` : `Every ${unit[1]}`;
	let note;
	if (on.length > 0 && !["weekly", "monthly"].includes(args.repeats)) return { wrong: '"repeat_on" goes only with weekly and monthly.' };
	if (args.repeat_week !== undefined && (args.repeats !== "monthly" || on.length !== 1)) return { wrong: '"repeat_week" goes only with monthly and one day in "repeat_on".' };
	// The first date has to be one of them: calendars otherwise add it as an odd one of its own, or leave it out.
	if (on.length > 0 && !on.includes(own)) return { wrong: `"starts" is a ${upper(WEEKDAYS[own])}${here}, which isn't in "repeat_on". Give the first date it really happens on.` };
	if (args.repeats === "weekly") {
		// Monday first, as the week is counted in the file too.
		const days = (on.length > 0 ? on : [own]).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
		parts.push(`BYDAY=${days.map((day) => CODES[day]).join(",")}`, "WKST=MO");
		words += ` on ${listed(days.map((day) => upper(WEEKDAYS[day])))}`;
	} else if (args.repeats === "monthly" && on.length > 0) {
		if (args.repeat_week === undefined) return { wrong: 'Say in "repeat_week" which one of the month it is.' };
		const place = placeInMonth(start), wanted = WEEKS[args.repeat_week];
		if (wanted === -1 ? !place.last : place.nth !== wanted) return { wrong: `"starts" isn't the ${args.repeat_week} ${upper(WEEKDAYS[own])} of its month${here}. Give the first date it really happens on.` };
		parts.push(`BYDAY=${wanted}${CODES[own]}`);
		words += ` on the ${args.repeat_week} ${upper(WEEKDAYS[own])}`;
	} else if (args.repeats === "monthly") {
		parts.push(`BYMONTHDAY=${start.getUTCDate()}`);
		words += ` on the ${nth(start.getUTCDate())}`;
		if (start.getUTCDate() > 28) note = `Months without a ${nth(start.getUTCDate())} are left out.`;
	} else if (args.repeats === "yearly") {
		words += ` on ${start.getUTCDate()} ${MONTHS[start.getUTCMonth()]}`;
		if (start.getUTCMonth() === 1 && start.getUTCDate() === 29) note = "Only in years with a 29 February.";
	}
	if (args.repeat_until !== undefined && args.repeat_times !== undefined) return { wrong: 'Give "repeat_until" or "repeat_times", not both.' };
	const until = args.repeat_until === undefined ? undefined : /^\d{4}-\d{2}-\d{2}$/.test(args.repeat_until) ? dayOf(args.repeat_until) : null;
	if (until === null) return { wrong: '"repeat_until" has to be a day such as 2027-06-30.' };
	if (until && until.getTime() < start.getTime() + DAY) return { wrong: '"repeat_until" has to be after the first date.' };
	words += until ? `, until ${until.getUTCDate()} ${MONTHS[until.getUTCMonth()]} ${until.getUTCFullYear()}` : args.repeat_times ? `, ${args.repeat_times} times in all` : ", without an end";
	return { words, rule: parts.join(";"), ...(until ? { until: until.getTime() } : {}), ...(args.repeat_times ? { times: args.repeat_times } : {}), ...(note ? { note } : {}) };
}
