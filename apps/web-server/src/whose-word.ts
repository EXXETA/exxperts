// Whether a learned note stands on what the person said, or only on what the room read or answered itself.
//
// The note-taker is told that a page, a file or a command's output is information, but it still names one now and then as
// the reason to change a note: a page on rents in the area put its figure over the rent the person had told. What they
// told changes on their word alone, and what a page says otherwise is no note at all: beside theirs it read as a second
// truth. The room's own answer, a command's output and a list of search results are worth none until the person takes
// them up, and what a page's writer says of their own house is never the person's.

import { negationDiffers, dropsNoteValue, noteValueTokens, textDisagreesWith } from "./memory-duplicates.js";
import { ASKS, tellingWords, THEN_ASKS } from "./note-provenance.js";
import { onlyInPassing, TIME_IN_WORDS } from "./said-in-passing.js";
import { JOB } from "./told-not-noted.js";
import { datesIn } from "./years-in-notes.js";

export interface SaidRow {
	at: number;
	who: string;
	typed?: string;
	/** What stands in the chat, the room's words too. */
	text?: string;
}

/** Nothing but thanks: it takes nothing up. */
const THANKS = /^\P{L}*(?:(?:ok(?:ay)?|great|perfect|super|merci|thanks?|thank you|many|a lot|so much|very much|danke|vielen dank|schön|sehr|gut|beaucoup|gracias|muchas|grazie|mille|obrigad[oa]|muito|dank je|bedankt)\P{L}*)+$/iu;

/** Whether a message tells or agrees to something, beside what it asks for: "Yes, note that", "We take the second one." */
export function tells(typed: string): boolean {
	return !THANKS.test(typed) && typed.split(THEN_ASKS).some((sentence) => /\p{L}/u.test(sentence) && !/[?？¿]/.test(sentence) && !ASKS.test(sentence) && !JOB.test(sentence) && !THANKS.test(sentence));
}

/** Two in three of the note's words stand in what they wrote. Half is too few: a question about kilns holds half of who sells them. */
function mostOf(said: string, text: string): boolean {
	const words = tellingWords(text);
	const theirs = new Set(tellingWords(said));
	return words.length > 0 && words.filter((word) => theirs.has(word)).length * 3 >= words.length * 2;
}

/**
 * Whether the person gave or took up what `text` says. `before`: the note it would take the place of. `sources`: the rows
 * the note-taker named; `rows`: the chat they are from. A small AI often names only the room's answer ("Noted, it's on
 * Tuesday"), so the person's messages around that answer count as well.
 */
export function onTheirWord(text: string, before: string | undefined, sources: readonly SaidRow[], rows: readonly SaidRow[]): boolean {
	const others = sources.filter((row) => row.who !== "person");
	if (others.length === 0) return sources.length > 0;
	const theirs = rows.filter((row) => row.who === "person" && row.typed);
	const after = (row: SaidRow) => theirs.find((each) => each.at > row.at);
	const near = new Set(sources.filter((row) => row.who === "person"));
	for (const row of others) {
		const next = after(row);
		const last = theirs.filter((each) => each.at < row.at).at(-1);
		if (row.who !== "read" && last) near.add(last);
		// Whatever they write after a page is no word on a note it speaks against: the note-taker has to name that message.
		if (next && (row.who !== "read" || before === undefined)) near.add(next);
	}
	const said = [...near].map((row) => row.typed ?? "").join("\n");
	const had = new Set(before === undefined ? [] : noteValueTokens(before));
	const values = noteValueTokens(text).filter((value) => !had.has(value));
	const given = new Set(noteValueTokens(said));
	if (values.length > 0 ? values.every((value) => given.has(value)) : mostOf(said, text)) return true;
	// "I have an interview next week, look the firm up": a note may give the day, and a page read right after doesn't make it the page's.
	const tellingOnes = [...near].flatMap((row) => (row.typed ?? "").split(THEN_ASKS).filter(tells)).join("\n");
	if (TIME_IN_WORDS.test(tellingOnes)) {
		const bare = datesIn(text).reduceRight((left, day) => `${left.slice(0, day.at)} ${left.slice(day.end)}`, text);
		if (noteValueTokens(bare).every((value) => had.has(value) || given.has(value)) && mostOf(tellingOnes, bare)) return true;
	}
	const newest = Math.max(...others.map((row) => row.at));
	return [...near].some((row) => {
		if (!tells(row.typed ?? "")) return false;
		if (row.at > newest) return !onlyInPassing(row.typed ?? "", rows.filter((each) => each.who === "assistant" && each.at < row.at).at(-1)?.text);
		// Told before the room read anything: what they told is not what it read.
		const until = after(row)?.at ?? Infinity;
		return !rows.some((each) => each.who === "read" && each.at > row.at && each.at < until);
	});
}

/** Whether `text` in the place of `before` would lose or turn round something it says. */
export function speaksAgainst(text: string, before: string): boolean {
	return dropsNoteValue(text, before) || textDisagreesWith(text, before) || negationDiffers(text, before);
}

/** Whether two notes say the same but for the figures: "Open on Saturdays from 8 to 13" and "from 9 to 16". What only a page has more to say of, such as the average in a town, is another matter. */
export function ofTheSame(text: string, other: string): boolean {
	const wordsOf = (note: string) => new Set(tellingWords(note).filter((word) => !/\d/.test(word)));
	const a = wordsOf(text), b = wordsOf(other);
	const both = [...a].filter((word) => b.has(word)).length;
	return both >= 2 && both * 4 >= Math.max(a.size, b.size) * 3;
}

/**
 * Tools that give a list or a state of things: appointments, mails that wait, what a long job found. It lives where it
 * comes from and changes there, so a note of it is old the next day. search_file isn't one: it reads a file of the room's.
 */
const GIVES_A_LIST = /(?:^|_)(?:(?:list|search|find)_(?!file$)\w+|free_time|open_invitations|needs_answer|invitations_in_mail|sent_invitations|check_jobs)$/;

/** Where a note came from that no one took up is worth keeping only for a page, a mail or a file the room opened. */
export function worthNoNote(from: { origin: string; source?: string } | undefined): boolean {
	return !from || from.origin === "chat" || (from.origin === "tool" && (from.source === "bash" || GIVES_A_LIST.test(from.source ?? ""))) || (from.origin === "web" && !from.source);
}

/** Somebody speaking of their own: "Our house: 140 square metres. My old boiler is gone, says Rolf K." */
const THEIR_OWN = /(?<!\p{L})(?:I|I['’]m|I['’]ve|my|we|our|ich|mein\p{L}*|wir|unser\p{L}*|je|j['’](?=\p{L})|mon|ma|mes|nous|notre|nos|yo|mi|mis|nosotros|nuestr\p{L}*|io|mio|mia|noi|nostr\p{L}*|eu|meu|minha|nós|noss\p{L}*|ik|mijn|wij|ons|onze)(?!\p{L})/iu;

/**
 * Whether a note says only what a read text's writer says of themselves, so that it reads as the person's own: every
 * word of it stands in such sentences. "Norvane builds boats" out of "We build boats" names whose it is, and stays.
 */
export function saidOfThemselves(text: string, read: readonly string[]): boolean {
	const words = tellingWords(text);
	if (words.length < 2) return false;
	return read.some((each) => {
		const sentences = each.split(/(?<=[^\d\s][.!?])\s+|\n+/);
		const own = new Set(sentences.filter((sentence) => THEIR_OWN.test(sentence)).flatMap(tellingWords));
		return words.every((word) => own.has(word));
	});
}

/** One person speaking of themselves. */
const SPEAKS_OF_SELF = /(?<!\p{L})(?:I|I['’]m|I['’]ve|I['’]ll|my|ich|mein\p{L}*|je|j['’](?=\p{L})|mon|ma|mes|yo|mi|mis|io|mio|mia|eu|meu|minha|ik|mijn)(?!\p{L})/iu;
/** What a letter ends with: ", Jonna", "Hug, Jonna", a line of its own. */
const SIGNED = /(?:^|[,.!\n])[ \t]*(\p{Lu}\p{Ll}+(?:[ -]\p{Lu}\p{Ll}+)?)[ \t]*[.!]?\s*$/u;

/**
 * The note with the letter's writer in front, where it tells what somebody wrote of themselves in a letter the person
 * pasted and names nobody: "Starts at the sawmill in Grindau" out of a sister's letter read as the person's own news.
 * `typed`: the messages the note rests on. Left alone where the person says it themselves too, and where nobody signed.
 */
export function withWriterNamed(text: string, typed: readonly string[]): string {
	const words = tellingWords(text);
	for (const message of typed) {
		const cut = message.search(/:[ \t]*\n/u);
		if (cut < 0) continue;
		const own = [message.slice(0, cut), ...typed.filter((each) => each !== message)].join("\n");
		const letter = message.slice(cut + 1).trim();
		const writer = SIGNED.exec(letter)?.[1];
		if (!writer || !SPEAKS_OF_SELF.test(letter)) continue;
		const named = new Set(tellingWords(text));
		if (tellingWords(writer).some((word) => named.has(word))) continue;
		const inOwn = new Set(tellingWords(own));
		const ofSelf = letter.split(/(?<=[^\d\s][.!?])\s+|\n+/).filter((sentence) => SPEAKS_OF_SELF.test(sentence)).map((sentence) => new Set(tellingWords(sentence)));
		const from = words.filter((word) => ofSelf.some((sentence) => sentence.has(word)) && !inOwn.has(word) && [...word].length >= 3);
		// A capital inside the note may be somebody it does name: "Her sister Runa".
		if (from.length >= 2 && !/(?<!\p{L})(?:sister|brother|friend|mother|father|schwester|bruder|freund\p{L}*|mutter|vater|sœur|frère|hermana|hermano|sorella|fratello|irmã|irmão|zus|broer)(?!\p{L})/iu.test(text)) return `${writer}: ${text}`;
	}
	return text;
}
