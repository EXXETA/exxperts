/**
 * The one clock of the app: every time of day a person reads is worded here, so the chat, All rooms, a task and a question
 * can't say "5:54 PM" and "17:54" of the same moment. A 24-hour computer reads "17:54", a 12-hour one "5:54 PM".
 *
 * Times in a field, in a task as it is stored, in a note and in what an AI is told stay on 24 hours: those are values.
 * one-clock.test.mjs fails where a time is put together anywhere else.
 */

import { personLocale } from "./person-locale";
import { language, t } from "./words";

export type Clock = "12" | "24";

/** What the computer said it shows, kept so that the next start reads right from the first line on. */
const KEPT = "exxperts.clock";
const isClock = (value: unknown): value is Clock => value === "12" || value === "24";

function keptClock(): Clock | null {
	try {
		const value = localStorage.getItem(KEPT);
		return isClock(value) ? value : null;
	} catch {
		return null;
	}
}

let told: Clock | null = keptClock();

/**
 * The clock in the computer's own settings. A browser goes by its language alone: in English (US) it says 12 hours to
 * someone in Zürich whose menu bar says 17:54. Null, as on a phone, leaves it to the person's region or language.
 */
export function setComputerClock(value: unknown): void {
	told = isClock(value) ? value : null;
	try {
		if (told) localStorage.setItem(KEPT, told);
		else localStorage.removeItem(KEPT);
	} catch { /* A browser that keeps nothing reads it again at the next start. */ }
}

let placed: Clock | undefined;
/** Which clock this person uses. */
export const clock = (): Clock => told ?? (placed ??= /^h1[12]$/.test(new Intl.DateTimeFormat(personLocale(), { hour: "numeric" }).resolvedOptions().hourCycle ?? "") ? "12" : "24");

let halves: readonly [am: string, pm: string] | undefined;
/** "AM" and "PM" as the language of the app's own words writes them, in English as this person's English does. */
function halfOf(hour: number): string {
	halves ??= (() => {
		const own = personLocale() ?? Intl.DateTimeFormat().resolvedOptions().locale;
		const format = new Intl.DateTimeFormat(own.startsWith(language()) ? own : "en-US", { hour: "numeric", hour12: true, timeZone: "UTC" });
		const half = (at: number) => format.formatToParts(at * 3_600_000).find((part) => part.type === "dayPeriod")?.value ?? (at < 12 ? "AM" : "PM");
		return [half(9), half(15)] as const;
	})();
	return halves[hour < 12 ? 0 : 1];
}

const two = (part: number) => String(part).padStart(2, "0");
/** A line never breaks between a time and its half of the day. */
const TOGETHER = "\u00a0";

function said(hour: number, minute: number): string {
	return clock() === "24" ? `${two(hour)}:${two(minute)}` : `${hour % 12 || 12}:${two(minute)}${TOGETHER}${halfOf(hour)}`;
}

/** The time of day of a moment, in this person's zone: "17:54" or "5:54 PM". Empty where it is no moment. */
export function clockTime(moment: string | number | Date): string {
	const at = new Date(moment);
	return Number.isNaN(at.getTime()) ? "" : said(at.getHours(), at.getMinutes());
}

/** A time kept as "08:30", as this person's clock says it; anything else as it stands. */
export function clockOf(value: string): string {
	const [, hour, minute] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) ?? [];
	return hour ? said(Number(hour), Number(minute)) : value;
}

/** A whole hour, 0 to 24: "17:00" or "5 PM". */
export const clockHour = (hour: number): string => (clock() === "24" ? `${two(hour % 24)}:00` : `${hour % 12 || 12}${TOGETHER}${halfOf(hour % 24)}`);

/**
 * A line the app itself worded on 24 hours, as this person's clock says it: "Thursday 24 December 2026, 15:00 to 16:00".
 * Only for such a line, never for words of a person, a mail or an AI.
 */
export const clocked = (line: string): string => (clock() === "24" ? line : line.replace(/(?<![\d:.T+-])(?:[01]\d|2[0-3]):[0-5]\d(?![\d:])/g, clockOf));

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const daysOn = (from: Date, days: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);

/** When something happens: "at 15:40", "tomorrow at 09:10", or "on 23 Oct at 09:10". */
export function clockWhen(iso: string, now = new Date()): string {
	const at = new Date(iso);
	if (sameDay(at, now)) return t("at {time}", { time: clockTime(iso) });
	if (sameDay(at, daysOn(now, 1))) return t("tomorrow at {time}", { time: clockTime(iso) });
	return t("on {day} at {time}", { day: at.toLocaleDateString(personLocale(), { day: "numeric", month: "short" }), time: clockTime(iso) });
}

/** When something within the last day happened: "today at 15:40", "yesterday at 09:10". Words that are no moment stay. */
export function clockAgo(iso: string, now = new Date()): string {
	const at = new Date(iso);
	return Number.isNaN(at.getTime()) ? iso : sameDay(at, now) ? t("today at {time}", { time: clockTime(at) }) : t("yesterday at {time}", { time: clockTime(at) });
}

/** A sentence of the server's with the moment it sent beside it: "This room is currently open in another window (since 15:40). …" In English, as the chat keeps it. */
export function withSince(sentence: string, since: unknown): string {
	const time = typeof since === "string" || typeof since === "number" ? clockTime(since) : "";
	return time ? sentence.replace(/(?=\.(?: |$))/, ` (since ${time})`) : sentence; // not shown
}
