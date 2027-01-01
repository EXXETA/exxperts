/**
 * A mail on its question's card: its words, which the person may change before the yes, and what the same people got since
 * the question was asked. Browser-safe: the page reads both back with the same file.
 */
import type { ShownPart } from "./call-shown.js";

/** What a person may change on the card. Who it goes to stays as asked: another person is another mail. `files`: those that still go, by the name the card shows; all of them without it. One can be left out, never added. */
export interface MailWords { subject: string; text: string; files?: string[] }

/** A mail that went to somebody the waiting one is for, after that one was asked about. */
export interface WrittenSince { at: number; to: string[]; subject: string; text: string }

const SUBJECT_MAX = 500;
const TEXT_MAX = 200_000;
/** The card shows how it began; the whole mail is in Sent. */
const BEGINNING_MAX = 240;
const SINCE_KEPT = 3;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const lines = (text: string): string => text.replace(/\r\n?/g, "\n");
const lineOf = (parts: readonly ShownPart[], label: string): string | undefined => {
	const part = parts.find((each) => (each.kind === "line" || each.kind === "text") && each.label === label);
	return part && "value" in part ? part.value : undefined;
};

/** The words to change, for a mail that is sent or saved as a draft. None where the card had to write out a hidden character: the person would change the written-out sign, not the letter. */
export function mailWordsOf(tool: string, args: unknown, parts: readonly ShownPart[] | undefined): MailWords | null {
	if ((tool !== "send_mail" && tool !== "save_draft") || !parts || !isRecord(args) || typeof args.subject !== "string" || typeof args.text !== "string") return null;
	const words = { subject: args.subject, text: lines(args.text) };
	return lineOf(parts, "Subject") === words.subject && lineOf(parts, "Message") === words.text ? words : null;
}

export function readMailWords(value: unknown): MailWords | null {
	if (!isRecord(value) || typeof value.subject !== "string" || typeof value.text !== "string") return null;
	const words: MailWords = { subject: value.subject, text: lines(value.text) };
	if (Object.keys(value).length === 2) return words;
	return Object.keys(value).length === 3 && Array.isArray(value.files) && value.files.every((file) => typeof file === "string") ? { ...words, files: value.files } : null;
}

/** The call with what the person changed in it. Only what the app itself read for the question can stay: a name it never showed is no file of this mail. */
export function withWordsOfPerson(args: Record<string, unknown>, { subject, text, files }: MailWords): Record<string, unknown> {
	const next: Record<string, unknown> = { ...args, subject, text };
	if (!files || !Array.isArray(args.attached) || !Array.isArray(args.files) || args.files.length !== args.attached.length) return next;
	const stays = args.attached.map((one: unknown) => isRecord(one) && typeof one.shown === "string" && files.includes(one.shown));
	next.files = args.files.filter((_, at) => stays[at]);
	next.attached = args.attached.filter((_, at) => stays[at]);
	if ((next.files as unknown[]).length === 0) {
		// A draft's files are left behind only by a list that says so.
		if (args.draft === undefined) delete next.files;
		delete next.attached;
	}
	return next;
}

/** Whether these are other words than before, not only fewer files. */
export const rewords = (before: unknown, { subject, text }: MailWords): boolean => !isRecord(before) || before.subject !== subject || typeof before.text !== "string" || lines(before.text) !== text;

/** Why these words can't be taken, for the person; null when they can. The mail program checks them once more. */
export function mailWordsTrouble({ subject, text }: MailWords): string | null {
	if (!subject.trim()) return "A mail needs a subject.";
	if (/[\r\n]/.test(subject)) return "The subject has to stay on one line.";
	if (subject.length > SUBJECT_MAX) return "The subject is too long.";
	if (!text.trim()) return "The mail is empty.";
	if (text.length > TEXT_MAX) return "The mail is too long.";
	return null;
}

/** An address as it is compared: without its name, and however its letters are written. */
export function bareAddress(person: string): string {
	return (/<([^<>]*)>\s*$/.exec(person)?.[1] ?? person).trim().toLowerCase();
}

const peopleOf = (parts: readonly ShownPart[], ...labels: string[]): string[] => parts.flatMap((part) => (part.kind === "who" && (labels.length === 0 || labels.includes(part.label)) ? part.people.map(bareAddress) : []));

/** Who the waiting mail is for. A copy doesn't count: it is written to somebody else. */
export const mailIsFor = (parts: readonly ShownPart[]): string[] => peopleOf(parts, "To");

/** Everyone the waiting mail reaches, copies too, those it is written to first. */
export const mailGoesTo = (parts: readonly ShownPart[]): string[] => [...new Set([...mailIsFor(parts), ...(mailIsFor(parts).length > 0 ? peopleOf(parts) : [])])];

const beginning = (text: string): string => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > BEGINNING_MAX ? `${line.slice(0, BEGINNING_MAX - 1).trimEnd()}…` : line;
};

/** A mail that went out, by what its card showed. `missed`: who the mail server refused. */
export function sentMailOf(parts: readonly ShownPart[], at: number, missed: readonly string[] = []): WrittenSince {
	const refused = missed.map(bareAddress);
	return { at, to: peopleOf(parts).filter((address) => !refused.includes(address)), subject: lineOf(parts, "Subject") ?? "", text: beginning(lineOf(parts, "Message") ?? "") };
}

/** What of `sent` matters to a mail for these people; null when nobody of them got it. */
export function writtenTo(people: readonly string[], sent: WrittenSince): WrittenSince | null {
	const to = sent.to.map(bareAddress).filter((address) => people.includes(address));
	return to.length > 0 ? { ...sent, to: [...new Set(to)], text: beginning(sent.text) } : null;
}

/** The newest last. */
export const withWritten = (before: readonly WrittenSince[] | undefined, ...more: WrittenSince[]): WrittenSince[] => [...(before ?? []), ...more].sort((a, b) => a.at - b.at).slice(-SINCE_KEPT);

export function readWrittenSince(value: unknown): WrittenSince[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((each) => (isRecord(each) && typeof each.at === "number" && Array.isArray(each.to) && each.to.every((one) => typeof one === "string") && typeof each.subject === "string" && typeof each.text === "string"
		? [{ at: each.at, to: each.to as string[], subject: each.subject, text: each.text }] : [])).slice(-SINCE_KEPT);
}

/** The yes for a card that changed while it was open names the state it was pressed on. */
export const yesOn = (stamp: number): string => `once#${stamp}`;
