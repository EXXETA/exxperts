/**
 * The weekdays of the days a text names, worked out by the app. An AI asked for a plan for "9 to 11 April" wrote "Thu 9,
 * Fri 10, Sat 11", which was right for the year before: it counts weekdays badly and doesn't say so. Beside its work it
 * reads them here instead (room-state-message.ts). A day in numbers alone, "9/4", is left out: countries read it both ways.
 */
import { localDateStamp } from "./local-date.js";
import { NOTES_HEADING } from "./memory-plain-start.js";

interface Named { day: number; month: number; year?: number }
/** `from` alone is one day. */
interface Span { from: Named; to?: Named }

const LANGUAGES = ["en", "de", "fr", "it", "es", "pt"];
const LINES_MAX = 16;
const RANGE_MAX = 31;
const DAY_MS = 86_400_000;
/** A day without its year may have been this lately. */
const JUST_OVER_DAYS = 120;

const monthNames: ReadonlyMap<string, number> = new Map([
	...LANGUAGES.flatMap((language) => Array.from({ length: 12 }, (_, month) => [new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" }).format(Date.UTC(2026, month, 15)).toLowerCase(), month + 1] as const)),
	...Object.entries({ jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12 }),
]);

const MONTH = `(?:${[...monthNames.keys()].sort((a, b) => b.length - a.length).join("|")})(?!\\p{L})\\.?`;
const DAY = String.raw`\d{1,2}(?:st|nd|rd|th|º|er|\.)?(?![\d:])`;
const YEAR = String.raw`(?:,?\s+(?:de\s+)?(20\d\d)(?!\d))?`;
const TO = String.raw`\s*(?:-|–|—|to|until|till|through|bis|au|al?|até)\s*(?:the\s+)?`;
const START = String.raw`(?<![\p{L}\p{N}.:-])`;
const RANGE = new RegExp(String.raw`${START}(${DAY})${TO}(${DAY})\s+(?:of\s+|de\s+)?(${MONTH})${YEAR}|${START}(${MONTH})\s+(${DAY})${TO}(${DAY})(?!\s*(?:${MONTH}))${YEAR}`, "giu");
const SINGLE = new RegExp(String.raw`${START}(${DAY})\s+(?:of\s+|de\s+)?(${MONTH})${YEAR}|${START}(${MONTH})\s+(?:the\s+)?(${DAY})${YEAR}|(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)`, "giu");
const MONTH_AND_YEAR = new RegExp(String.raw`${START}(${MONTH})\s+(?:de\s+)?(20\d\d)(?!\d)`, "giu");
const BETWEEN = new RegExp(`^${TO}$`, "iu");

const monthOf = (name: string): number => monthNames.get(name.toLowerCase().replace(/\.$/, "")) ?? 0;
/** "you may 9", "march 9 people": in small letters these are English words before they are months. */
const isWord = (name: string): boolean => /^(?:may|march|mar)\b/.test(name);

function named(day: string, month: string | number, year?: string): Named | null {
	if (typeof month === "string" && isWord(month)) return null;
	const at = { day: Number.parseInt(day, 10), month: typeof month === "string" ? monthOf(month) : month, ...(year ? { year: Number(year) } : {}) };
	// A leap year, so that 29 February is a day until its year says otherwise.
	return at.month >= 1 && at.month <= 12 && at.day >= 1 && at.day <= new Date(Date.UTC(at.year ?? 2028, at.month, 0)).getUTCDate() ? at : null;
}

function spansIn(text: string): Span[] {
	const ranges: Array<Span & { at: number; end: number }> = [], singles: typeof ranges = [];
	// Matches come in their order, so a single day is held against the next range alone: a pasted calendar has thousands of days.
	let next = 0;
	const add = (match: RegExpMatchArray, from: Named | null, to?: Named | null) => {
		const at = match.index!, end = at + match[0].length;
		if (!from || to === null) return;
		if (to) return void ranges.push({ at, end, from, to });
		while (next < ranges.length && ranges[next]!.end <= at) next += 1;
		if (next === ranges.length || ranges[next]!.at >= end) singles.push({ at, end, from });
	};
	for (const match of text.matchAll(RANGE)) {
		const [, first, last, month, year, monthFirst, start, end, yearAfter] = match;
		if (month) add(match, named(first!, month, year), named(last!, month, year));
		else add(match, named(start!, monthFirst!, yearAfter), named(end!, monthFirst!, yearAfter));
	}
	for (const match of text.matchAll(SINGLE)) {
		const [, day, month, year, monthFirst, dayAfter, yearAfter, isoYear, isoMonth, isoDay] = match;
		if (isoYear) add(match, named(isoDay!, Number(isoMonth), isoYear));
		else if (month) add(match, named(day!, month, year));
		else add(match, named(dayAfter!, monthFirst!, yearAfter));
	}
	const found = [...ranges, ...singles].sort((a, b) => a.at - b.at);
	// "30 March to 2 April 2027": two days with a word between them are a span too, and share the year.
	const spans: Array<Span & { at: number; end: number }> = [];
	for (const each of found) {
		const before = spans.at(-1);
		if (before && !before.to && !each.to && BETWEEN.test(text.slice(before.end, each.at))) Object.assign(before, { to: each.from, end: each.end, from: { ...before.from, ...(before.from.year === undefined && each.from.year !== undefined ? { year: each.from.year - (each.from.month < before.from.month ? 1 : 0) } : {}) } });
		else spans.push({ ...each });
	}
	return spans;
}

/** The one year a text gives a month, for the days of that month it names without one. */
function yearsIn(text: string): Map<number, number> {
	const years = new Map<number, Set<number>>();
	const add = (month: number, year: number | undefined) => { if (month && year) years.set(month, (years.get(month) ?? new Set()).add(year)); };
	for (const match of text.matchAll(MONTH_AND_YEAR)) if (!isWord(match[1]!)) add(monthOf(match[1]!), Number(match[2]));
	for (const { from, to } of spansIn(text)) for (const day of [from, to]) if (day) add(day.month, day.year);
	return new Map([...years].flatMap(([month, all]) => (all.size === 1 ? [[month, [...all][0]!] as const] : [])));
}

const utc = (day: Named & { year: number }): number => Date.UTC(day.year, day.month - 1, day.day);
/** Kept by what they write: making one takes longer than hundreds of days written with it. */
const writers = new Map<string, Intl.DateTimeFormat>();
function wordsFor(at: number, options: Intl.DateTimeFormatOptions): string {
	const key = JSON.stringify(options);
	const writer = writers.get(key) ?? new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
	writers.set(key, writer);
	return writer.format(at);
}
const today = (now: Date): number => Date.parse(localDateStamp(now));

/** The year of a day named without one: the next such day. */
function nextYear(day: Named, now: Date): number {
	let year = now.getFullYear();
	while (utc({ ...day, year }) < today(now) || new Date(utc({ ...day, year })).getUTCDate() !== day.day) year += 1;
	return year;
}

function lineFor({ from, to }: Span, year: number): string | null {
	const first = utc({ ...from, year }), last = to ? utc({ ...to, year: to.year ?? year + (to.month < from.month ? 1 : 0) }) : first;
	const days = Math.round((last - first) / DAY_MS) + 1;
	if (days < 1 || days > RANGE_MAX) return null;
	const whole = { day: "numeric", month: "long", year: "numeric" } as const;
	if (days === 1) return `- ${wordsFor(first, whole)}: ${wordsFor(first, { weekday: "long" })}`;
	return `- ${wordsFor(first, whole)} to ${wordsFor(last, whole)}: ${Array.from({ length: days }, (_, at) => first + at * DAY_MS).map((at) => `${wordsFor(at, { weekday: "short" })} ${wordsFor(at, { day: "numeric" })}`).join(", ")}`;
}

const MONTH_ALONE = new RegExp(String.raw`${START}(${MONTH})(?!\s+(?:de\s+)?20\d\d)`, "giu");
/**
 * The year of a month the person names without one, where this year's is over. "I'm moving in March", written on
 * 25 December 2026, was answered with "from March 2026" five times in five, and noted so.
 */
export function monthsSection(typed: string, now: Date): string {
	const withYear = yearsIn(typed), said = new Map<string, string>();
	for (const [, name] of typed.matchAll(MONTH_ALONE)) {
		const month = monthOf(name!);
		if (isWord(name!) || month > now.getMonth() || withYear.has(month)) continue;
		const written = wordsFor(Date.UTC(2026, month - 1, 1), { month: "long" });
		said.set(written, `${written} still to come is ${written} ${now.getFullYear() + 1}; one that is over is ${written} ${now.getFullYear()}.`);
	}
	return said.size === 0 ? "" : `\n\nThe user names a month without its year. ${[...said.values()].slice(0, 4).join(" ")}`;
}

/** What the days named in `text` fall on, today and later first, and the Mondays of the coming year for every other day. */
export function weekdaysSection(text: string, now: Date): string {
	const years = yearsIn(text), lines = new Map<string, number>();
	const isDay = (day: Named, year: number): boolean => new Date(utc({ ...day, year })).getUTCDate() === day.day;
	const add = (span: Span, year: number) => { const line = isDay(span.from, year) ? lineFor(span, year) : null; if (line) lines.set(line, utc({ ...span.from, year })); };
	for (const span of spansIn(text)) {
		const year = span.from.year ?? years.get(span.from.month);
		if (year !== undefined) {
			add(span, year);
			continue;
		}
		const next = nextYear(span.from, now);
		add(span, next);
		const before = today(now) - utc({ ...span.from, year: next - 1 });
		if (before > 0 && before <= JUST_OVER_DAYS * DAY_MS) add(span, next - 1);
	}
	const byTime = [...lines].sort(([, a], [, b]) => a - b), coming = byTime.filter(([, at]) => at >= today(now)), over = byTime.filter(([, at]) => at < today(now));
	const shown = [...coming, ...over.reverse()].slice(0, LINES_MAX).map(([line]) => line);
	return `

## Weekdays

Worked out by the app. Take every weekday from here, never from memory. A day named without its year is the next one unless it is told as past; write the year where it isn't this one.${shown.length > 0 ? `\n${shown.join("\n")}` : ""}
- Mondays: ${mondays(now)}`;
}

function mondays(now: Date): string {
	return Array.from({ length: 13 }, (_, ahead) => {
		const first = Date.UTC(now.getFullYear(), now.getMonth() + ahead, 1), month = new Date(first).getUTCMonth(), all: number[] = [];
		for (let at = first; new Date(at).getUTCMonth() === month; at += DAY_MS) if (new Date(at).getUTCDay() === 1) all.push(new Date(at).getUTCDate());
		return `${wordsFor(first, { month: "short" })}${ahead === 0 || month === 0 ? ` ${new Date(first).getUTCFullYear()}` : ""} ${all.join(" ")}`;
	}).join("; ");
}

/** What `words` leave out for someone who doesn't see the chat they come from: the year the chat gave a day of theirs, where it isn't the next one. */
export function yearsLeftOut(words: string, chat: string, now: Date): string {
	const here = yearsIn(words), there = yearsIn(chat), said = new Set<string>();
	for (const { from } of spansIn(words)) {
		const year = from.year ?? here.get(from.month) ?? there.get(from.month);
		if (from.year !== undefined || here.has(from.month) || year === undefined || year === nextYear(from, now)) continue;
		said.add(`${wordsFor(Date.UTC(year, from.month - 1, 1), { month: "long" })} is ${wordsFor(Date.UTC(year, from.month - 1, 1), { month: "long", year: "numeric" })}`);
	}
	return said.size > 0 ? `\n\nIn the chat, ${[...said].join(" and ")}.` : "";
}

/** A room's notes in the text its session starts with, without the app's own rules around them. */
export function notesIn(startText: string): string {
	const shown = startText.indexOf(`\n${NOTES_HEADING}\n`);
	const at = shown < 0 ? startText.indexOf("\n## Deep Memory") : shown + 1;
	return at < 0 ? "" : startText.slice(at).split(/\n(?=# )/)[0]!;
}

/** What was written in a conversation, by the person or the AI where `roles` says so; the app's own words for the AI left out. */
export function writtenIn(messages: readonly unknown[], roles: readonly string[]): string {
	return (messages as ReadonlyArray<{ role?: string; content?: unknown } | undefined>).filter((message) => roles.includes(message?.role ?? "")).map(({ content }: any) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n") : "")).join("\n\n");
}
