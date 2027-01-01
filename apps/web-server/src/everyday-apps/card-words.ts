/**
 * What a person may write themselves on the card of a mail or an event, before their yes: a mail's subject and text
 * (mail-on-card.ts), an event's title, place and notes, which its guests read too, a new event's time, and what is written to guests by mail. Who hears of it
 * stays as asked: that is another question. Browser-safe: the page reads the words back with the same file.
 */
import type { ShownPart } from "./call-shown.js";
import { type MailWords, mailWordsOf, mailWordsTrouble, readMailWords, rewords, withWordsOfPerson } from "./mail-on-card.js";

/** An event's words, only those its call sets. Empty: it has none, or loses the one it had. */
export interface EventWords { title?: string; starts?: string; ends?: string; place?: string; notes?: string; message?: string }
export type CardWords = MailWords | EventWords;

type Args = Record<string, unknown>;
type Field = keyof EventWords;
interface EventField { arg: string; label: string; name: string; max: number }

/** As the calendar program takes them (calendar-program.mjs). */
const PLACE: EventField = { arg: "place", label: "Place", name: "place", max: 500 };
const NOTES: EventField = { arg: "notes", label: "Notes", name: "notes", max: 8000 };
const MESSAGE: EventField = { arg: "message", label: "Message", name: "message", max: 8000 };
const STARTS: EventField = { arg: "starts", label: "Starts", name: "start", max: 16 };
const ENDS: EventField = { arg: "ends", label: "Ends", name: "end", max: 16 };
/** The card shows both on one line. */
const WHEN = "When";
const EVENT_FIELDS: Readonly<Record<string, Readonly<Partial<Record<Field, EventField>>>>> = {
	add_event: { title: { arg: "title", label: "Event", name: "title", max: 300 }, starts: STARTS, ends: ENDS, place: PLACE, notes: NOTES },
	change_event: { title: { arg: "new_title", label: "New title", name: "title", max: 300 }, place: PLACE, notes: NOTES },
	invite_by_mail: { title: { arg: "title", label: "Event", name: "title", max: 300 }, place: PLACE, message: MESSAGE },
	change_invitation_by_mail: { title: { arg: "title", label: "Event", name: "title", max: 300 }, place: PLACE, message: MESSAGE },
	call_off_by_mail: { message: MESSAGE },
};
const FIELDS: readonly Field[] = ["title", "starts", "ends", "place", "notes", "message"];
/** For words whose tool isn't at hand; every tool names and measures them alike. */
const ANY: Readonly<Record<Field, EventField>> = { title: EVENT_FIELDS.add_event!.title!, starts: STARTS, ends: ENDS, place: PLACE, notes: NOTES, message: MESSAGE };

const isRecord = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);
const lines = (text: string): string => text.replace(/\r\n?/g, "\n");
export const isMailWords = (words: CardWords): words is MailWords => "subject" in words;
const fieldsIn = (words: EventWords): Field[] => FIELDS.filter((field) => words[field] !== undefined);

/** A day and time as a page's own field for them writes it: a whole day, or a time with an offset, is changed by asking. */
const DAY_AND_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
const isTime = (value: unknown): value is string => typeof value === "string" && DAY_AND_TIME.test(value);
/** The dates of a series follow from its first one, so there the time is another question. */
const timeStays = (args: Args): boolean => !isTime(args.starts) || !isTime(args.ends) || args.all_day === true || args.repeats !== undefined;

/** A new event can get each of them; a change only what it was asked to change. */
function eventWordsOf(tool: string, args: unknown, parts: readonly ShownPart[] | undefined): EventWords | null {
	const fields = Object.hasOwn(EVENT_FIELDS, tool) ? EVENT_FIELDS[tool]! : null;
	if (!fields || !parts || !isRecord(args)) return null;
	const words: EventWords = {};
	for (const field of FIELDS) {
		if (!fields[field]) continue;
		const { arg, label } = fields[field];
		if (field === "starts" || field === "ends") {
			if (!timeStays(args)) words[field] = String(args[arg]);
			continue;
		}
		const value = args[arg];
		if (value === undefined && tool === "change_event") continue;
		if (value !== undefined && typeof value !== "string") return null;
		const part = parts.find((each) => (each.kind === "line" || each.kind === "text") && each.label === label);
		// Where the card had to write out a hidden character, the person would change the written-out sign, not the letter.
		if ((part && "value" in part ? part.value : "") !== lines(value ?? "")) return null;
		words[field] = lines(value ?? "");
	}
	return fieldsIn(words).length > 0 ? words : null;
}

export const cardWordsOf = (tool: string, args: unknown, parts: readonly ShownPart[] | undefined): CardWords | null => mailWordsOf(tool, args, parts) ?? eventWordsOf(tool, args, parts);

export function readCardWords(value: unknown): CardWords | null {
	const mail = readMailWords(value);
	if (mail || !isRecord(value)) return mail;
	const names = Object.keys(value);
	if (names.length === 0 || !names.every((name) => FIELDS.includes(name as Field) && typeof value[name] === "string")) return null;
	return Object.fromEntries(names.map((name) => [name, lines(value[name] as string)]));
}

/** Cells pasted from a table have a tab between them, which a card would have to write out. They keep their distance. */
const withoutTabs = (words: unknown): unknown => (isRecord(words) ? Object.fromEntries(Object.entries(words).map(([name, value]) => [name, typeof value === "string" ? value.replaceAll("\t", "    ") : value])) : words);

/** What a card answers with, beside yes and no: the person's own words for it. `leaving`: they go away from it without Done. */
export function readCardChange(value: unknown): CardWords | null {
	return isRecord(value) && Object.keys(value).length === (value.leaving === true ? 2 : 1) ? readCardWords(withoutTabs(value.words)) : null;
}
export const isLeaving = (value: unknown): boolean => isRecord(value) && value.leaving === true;

/** Nobody is there any more to put a word right: each field that can be taken is kept, and one that can't stays as it was. */
export function wordsThatFit(before: CardWords, mine: CardWords, trouble: (words: CardWords) => string | null): CardWords {
	if (!trouble(mine)) return mine;
	let kept = before;
	const { starts, ends, ...others } = mine as EventWords;
	// A start and an end are one time: half of it is one nobody wrote.
	for (const some of [...(starts === undefined && ends === undefined ? [] : [{ starts, ends }]), ...Object.entries(others).map(([name, value]) => ({ [name]: value }))]) {
		const next = { ...kept, ...some } as CardWords;
		if (!trouble(next)) kept = next;
	}
	return kept;
}

/** Whether `words` are for the very fields this card offers: an event's card takes no mail, and no field its call doesn't set. */
export function fitsCard(offered: CardWords, words: CardWords): boolean {
	if (isMailWords(offered) || isMailWords(words)) return isMailWords(offered) && isMailWords(words);
	return fieldsIn(offered).join() === fieldsIn(words).join();
}

/** The call with what the person changed in it. */
export function withCardWords(tool: string, args: Args, words: CardWords): Args {
	if (isMailWords(words)) return withWordsOfPerson(args, words);
	const next: Args = { ...args };
	const fields = EVENT_FIELDS[tool];
	for (const field of fields ? fieldsIn(words) : []) {
		const arg = fields![field]?.arg;
		if (!arg) continue;
		// Left empty, a new event simply has none; a change takes it out.
		if (words[field] === "" && (tool === "add_event" || tool === "invite_by_mail") && field !== "title") delete next[arg];
		else next[arg] = words[field];
	}
	// Theirs is no guess of the room's.
	if (words.ends !== undefined && words.ends !== args.ends) delete next.end_guessed;
	return next;
}

/** Whether these are other words than before, not only fewer files. */
export function rewordsCard(before: CardWords | null | undefined, words: CardWords): boolean {
	if (!before || isMailWords(words)) return isMailWords(words) ? rewords(before, words) : true;
	return isMailWords(before) || FIELDS.some((field) => before[field] !== words[field]);
}

/** Why these words can't be taken, for the person; null when they can. The program that does it checks them once more. */
export function cardWordsTrouble(words: CardWords): string | null {
	if (isMailWords(words)) return mailWordsTrouble(words);
	if (words.title !== undefined && !words.title.trim()) return "An event needs a title.";
	if (words.message !== undefined && !words.message.trim()) return "The mail needs a message.";
	if (words.starts !== undefined || words.ends !== undefined) {
		if (!isTime(words.starts) || !isTime(words.ends)) return "An event needs a day and a time for its start and its end.";
		if (words.ends <= words.starts) return "The event has to end after it starts.";
	}
	for (const field of fieldsIn(words)) {
		const { name, max } = ANY[field];
		if (field !== "notes" && field !== "message" && words[field]!.includes("\n")) return `The ${name} has to stay on one line.`;
		if (words[field]!.length > max) return field === "notes" ? "The notes are too long." : `The ${name} is too long.`;
	}
	return null;
}

/** The card's line for what else is in the calendar then, and what it says once the time is another. */
export const SAME_TIME = "At the same time";
export const NOT_LOOKED_UP = "Not looked up for the new time";

/** What else is on at the old time says nothing of the new one, from the moment the time that is being written is another. */
export const whenMoved = (parts: readonly ShownPart[], from: EventWords, now: EventWords): readonly ShownPart[] => (now.starts === from.starts && now.ends === from.ends ? parts : parts.map((part) => (part.kind === "line" && part.label === SAME_TIME ? { ...part, value: NOT_LOOKED_UP } : part)));

/** The rest of an event, to stand under its words while they are written: when it is and which calendar it is in. */
export function besideWords(parts: readonly ShownPart[], words: EventWords): ShownPart[] {
	// In a change, "Event" is the title it has now, which stays in view.
	const labels = fieldsIn(words).map((field) => (field === "title" && parts.some((part) => part.kind === "line" && part.label === "New title") ? "New title" : ANY[field].label));
	if (words.starts !== undefined) labels.push(WHEN);
	// Both are made from the words being written, and would show the ones from before.
	if (words.message !== undefined) labels.push("Subject", "Below the message");
	return parts.filter((part) => (part.kind === "line" || part.kind === "text" ? !labels.includes(part.label) : part.kind !== "note" || !labels.some((label) => part.words === `${label} taken out.`)));
}

/** What the model hears after an event went with the person's words. */
export function changedEventNote(parts: readonly ShownPart[] | undefined): string | null {
	const words = parts?.flatMap((part) => ((part.kind === "line" && ["Event", "New title", WHEN, "Place"].includes(part.label)) || (part.kind === "text" && ["Notes", "Message"].includes(part.label)) ? [`${part.label}: ${part.value}`] : part.kind === "note" && part.words.endsWith(" taken out.") ? [part.words] : [])) ?? [];
	return words.length > 0 ? `The person changed your words on the card first. This is the event as they wrote it:\n${words.join("\n")}` : null;
}
