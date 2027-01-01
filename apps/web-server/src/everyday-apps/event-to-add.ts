/**
 * An event a room filled in for a calendar that can only be read, as Google's by its secret address: the person adds it
 * themselves, on the calendar's own page, which opens with everything filled in, or by a file. Nothing goes anywhere before
 * they press. Browser-safe: the chat's card reads it back with the same file.
 */

/** Under this name in what the calendar program answers, beside the words for the model, which never sees it. */
export const EVENT_TO_ADD = "exxperts/event-to-add";
export const PREPARE_EVENT = "prepare_event";

/** Which page it opens on; `file` for a calendar whose page takes none. */
export type AddsTo = "google" | "outlook" | "outlook-work" | "file";
const PLACES: readonly unknown[] = ["google", "outlook", "outlook-work", "file"] satisfies AddsTo[];

export interface EventToAdd {
	to: AddsTo;
	title: string;
	/** As the person's calendar shows it: 2026-12-24T15:00, or a day. `ends` is the last day, included. */
	starts: string;
	ends: string;
	/** The same in UTC, for a page that takes no zone. */
	from?: string;
	until?: string;
	zone: string;
	place?: string;
	notes?: string;
	/** How it repeats: for the person, and as calendars write it. */
	repeats?: string;
	rule?: string;
	/** Which of the person's Google accounts the calendar is in. */
	account?: string;
	/** What else is on then. */
	sameTime?: string;
	/** Nobody said when it ends: the room chose. */
	endGuessed?: true;
	/** The calendar file, where there is no page to open. */
	file?: string;
}

const WHEN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/;
const WORDS = ["title", "zone"] as const;
const MORE = ["place", "notes", "repeats", "rule", "account", "sameTime", "file"] as const;
const LONGEST = 20_000;

/** Whole or not at all: a card with a part missing would add another event than the one shown. */
export function readEventToAdd(value: unknown): EventToAdd | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const given = value as Record<string, unknown>;
	const text = (name: string) => typeof given[name] === "string" && (given[name] as string).length <= LONGEST;
	if (!PLACES.includes(given.to) || !WORDS.every(text) || !MORE.every((name) => given[name] === undefined || text(name))) return null;
	if (![given.starts, given.ends].every((when) => typeof when === "string" && WHEN.test(when)) || String(given.starts).length !== String(given.ends).length) return null;
	const timed = String(given.starts).includes("T");
	if (timed !== [given.from, given.until].every((when) => typeof when === "string" && UTC_TIME.test(when)) || (given.to === "file") !== (given.file !== undefined)) return null;
	if (given.endGuessed !== undefined && given.endGuessed !== true) return null;
	return Object.fromEntries(["to", "starts", "ends", "from", "until", "endGuessed", ...WORDS, ...MORE].flatMap((name) => (given[name] === undefined ? [] : [[name, given[name]]]))) as unknown as EventToAdd;
}

const digits = (when: string): string => `${when.replace(/[-:]/g, "")}${when.includes("T") ? "00" : ""}`;
const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The calendar's own page with the event filled in; null for a file. The pages count a whole day's end as the day after. */
export function pageToAdd(event: EventToAdd): string | null {
	const timed = event.starts.includes("T");
	const [starts, ends] = [event.starts, timed ? event.ends : dayAfter(event.ends)];
	if (event.to === "google") {
		const page = new URL("https://calendar.google.com/calendar/render");
		const ask = { action: "TEMPLATE", text: event.title, dates: `${digits(starts)}/${digits(ends)}`, ctz: timed ? event.zone : undefined, location: event.place, details: event.notes && forGoogle(event.notes), recur: event.rule && `RRULE:${event.rule}`, authuser: event.account };
		for (const [name, words] of Object.entries(ask)) if (words) page.searchParams.set(name, words);
		return page.href;
	}
	if (event.to === "file") return null;
	const page = new URL(`https://${event.to === "outlook" ? "outlook.live.com" : "outlook.office.com"}/calendar/deeplink/compose`);
	const ask = { path: "/calendar/action/compose", rru: "addevent", subject: event.title, startdt: event.from ?? starts, enddt: event.until ?? ends, allday: timed ? undefined : "true", location: event.place, body: event.notes };
	for (const [name, words] of Object.entries(ask)) if (words) page.searchParams.set(name, words);
	// Outlook shows the plus signs that stand for spaces here as they are.
	return page.href.replace(/\+/g, "%20");
}

/** Google reads the notes as a page: a sign of its own would vanish, or make a link of something. */
const forGoogle = (notes: string): string => notes.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
