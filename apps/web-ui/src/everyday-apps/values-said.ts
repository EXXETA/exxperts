import { NOT_LOOKED_UP, SAME_TIME } from "../../../web-server/src/everyday-apps/card-words";
import { clocked, clockOf } from "../clock";
import { dayLocale } from "../person-locale";
import { language, listOf, plural, said, t } from "../words";

/* THE VALUES ON A QUESTION'S CARD THAT THE APP WORDED ITSELF: a time, how an event repeats, an answer. They come in English
   (day-words.ts, repeats.mjs), and what a person or a service wrote stands beside them under other labels and stays as it is. */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]; // not shown
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]; // not shown

/** The labels over a time. The call keeps its times on 24 hours; the person reads their own clock. */
const SAYS_WHEN: readonly string[] = ["When", "New time", "It is at", "Starts", "Ends", "New start", "New end", SAME_TIME]; // not shown
/** The labels over one of a few words of the app's. */
const FEW_WORDS: readonly string[] = ["Your answer", "They can", "Priority", "Priority until now"]; // not shown
/** What the app says under any label where there is nothing else to say. */
const NO_VALUE: readonly string[] = ["(no subject)", "(none)", "The start of OneDrive", "Anyone who has the link"]; // not shown

const DAY = `(?:(?:${WEEKDAYS.join("|")}) )?\\d{1,2} (?:${MONTHS.join("|")}) \\d{4}`, TIME = "\\d{2}:\\d{2}";
const MOMENT = new RegExp(`^(${DAY})(?:, (${TIME}))?$`), SPAN = new RegExp(`^(${DAY}(?:, ${TIME})?) to (${DAY}(?:, ${TIME})?|${TIME})$`);

/** "Thursday 24 December 2026" in the person's language, with as much of it as there is. */
function daySaid(english: string): string {
	const [, weekday, day, month, year] = /^(?:(\p{L}+) )?(\d{1,2}) (\p{L}+)(?: (\d{4}))?$/u.exec(english) ?? [];
	if (!day) return english;
	const at = new Date(Date.UTC(Number(year ?? 2024), MONTHS.indexOf(month!), Number(day)));
	return new Intl.DateTimeFormat(dayLocale(), { ...(weekday ? { weekday: "long" } : {}), day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(at);
}
/** 1 February 2026 was a Sunday. */
const weekdaySaid = (english: string): string => new Intl.DateTimeFormat(dayLocale(), { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 1, 1 + WEEKDAYS.indexOf(english))));

function momentSaid(english: string): string {
	const [, day, time] = MOMENT.exec(english) ?? [];
	return day ? `${daySaid(day)}${time ? `, ${clockOf(time)}` : ""}` : clockOf(english);
}

/** A time the app worded, "Thursday 24 December 2026, 15:00 to 16:00", on the person's clock and in their language. */
export function whenSaid(value: string): string {
	if (language() === "en") return clocked(value);
	if (MOMENT.test(value)) return momentSaid(value);
	const [, from, to] = SPAN.exec(value) ?? [];
	return from ? t("{from} to {to}", { from: momentSaid(from), to: momentSaid(to!) }) : clocked(value);
}

const SHORT_MONTHS = MONTHS.map((month) => month.slice(0, 3));
/** "Tue 12 Jan 2027", as the calendar's program writes the day of another date. */
const SHORT_DAY = new RegExp(`, (?:${WEEKDAYS.map((day) => day.slice(0, 3)).join("|")}) (\\d{1,2}) (${SHORT_MONTHS.join("|")}) (\\d{4})(?=,)`, "g"); // not shown
const shortDay = (at: Date): string => new Intl.DateTimeFormat(dayLocale(), { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(at);

/** What else is on then: titles with their times, or that nobody looked. */
function sameTimeSaid(value: string): string {
	if (value === NOT_LOOKED_UP) return said(value);
	const own = language() === "en" ? value : value.replace(SHORT_DAY, (_, day: string, month: string, year: string) => `, ${shortDay(new Date(Date.UTC(Number(year), SHORT_MONTHS.indexOf(month), Number(day))))}`).replace(/, all day(?=;|$)/g, `, ${t("all day")}`);
	return whenSaid(own).replace(/; and (\d+) more$/, (_, more: string) => `; ${plural(Number(more), "and {n} more|and {n} more")}`);
}

const WHICH: Readonly<Record<string, (day: string) => string>> = {
	first: (day) => t("the first {day}", { day }), second: (day) => t("the second {day}", { day }), third: (day) => t("the third {day}", { day }),
	fourth: (day) => t("the fourth {day}", { day }), last: (day) => t("the last {day}", { day }),
};

/** "Every 2 weeks on Monday and Friday, until 5 March 2027", as repeats.mjs says it. */
function repeatSaid(value: string): string {
	const [, count, unit, on, end] = /^Every (?:(\d+) )?(day|week|month|year)s?(?: on (.+?))?(, (?:until .+|\d+ times in all|without an end))?$/.exec(value) ?? [];
	if (language() === "en" || !unit) return value;
	const every = Number(count ?? 1), [, which, weekday] = /^the (first|second|third|fourth|last) (\p{L}+)$/u.exec(on ?? "") ?? [];
	const repeats = unit === "day" ? plural(every, "Every day|Every {n} days")
		: unit === "week" ? plural(every, "Every week on {days}|Every {n} weeks on {days}", { days: listOf((on ?? "").split(/, | and /).map(weekdaySaid)) })
		: unit === "year" ? plural(every, "Every year on {date}|Every {n} years on {date}", { date: daySaid(on ?? "") })
		: which ? plural(every, "Every month on {day}|Every {n} months on {day}", { day: WHICH[which]!(weekdaySaid(weekday!)) })
		: plural(every, "Every month on day {date}|Every {n} months on day {date}", { date: (on ?? "").replace(/\D/g, "") });
	const until = /^, until (.+)$/.exec(end ?? "")?.[1], times = /^, (\d+)/.exec(end ?? "")?.[1];
	return until ? t("{repeats}, until {day}", { repeats, day: daySaid(until) })
		: times ? plural(Number(times), "{repeats}, {n} time in all|{repeats}, {n} times in all", { repeats })
		: end ? t("{repeats}, without an end", { repeats }) : repeats;
}

/** A value as the card shows it: the app's own words in the person's language, everything else as it came. */
export function valueSaid(label: string, value: string): string {
	if (label === SAME_TIME) return sameTimeSaid(value);
	if (SAYS_WHEN.includes(label)) return whenSaid(value);
	if (label === "Repeats") return repeatSaid(value);
	if (label === "Until") return language() === "en" ? value : whenSaid(value);
	return FEW_WORDS.includes(label) || NO_VALUE.includes(value) ? said(value) : value;
}
