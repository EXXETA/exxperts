// What memory says twice, or differently (memory v2) — the pure layer.
//
// Two readers of a memory need the same answer to "do these two notes say one
// thing?": the fold, which refuses an add that repeats a note memory already
// holds, and the Review's first read, which lists the pairs a tidy should deal
// with. Both read this module, so a note the fold refuses as a twin is a note
// the first read would have listed, and the other way round. The same holds
// for topics: two headings that name one subject are found here with the one
// title predicate the fold and a move are judged by.
//
// The question has a second answer since 0.13. Two notes that share their
// words can still disagree: "renews on 1 June" against "renews on 1 July" is
// not one point said twice, it is one point with two values, and the newer
// note should replace the older. A word-overlap test alone calls that pair a
// twin, and the room ends up believing June. So every pair is classified:
// a duplicate has the same words and the same values; a conflict has the same
// words and a different date, number or negation; everything else is
// different. The values a note carries are its words with a digit in them,
// its month and weekday names in German and English, and its negations; a
// run of value words that sit next to each other is one value group, so a
// date written as three words is one thing that changed, not three. Short
// notes, under the twin test's six-word floor, are still a conflict when
// everything but one value group is the same words in the same order: that
// is how "Sprint 12 review on 3 May" and the same sprint on 2 June are caught
// while two different sprints on two dates stay apart. A number at the head
// of a note is its name, not its value: "Ticket 4711 is about the login page"
// and the same words about ticket 4712 are two tickets, so a value group that
// stands first or second in a note, with no month, weekday or negation in it,
// never makes a conflict on its own. Leading zeros are not a difference
// ("1.6.2026" says what "01.06.2026" says); a date written as an ISO string
// against the same date written with a month name is a known false pair.
//
// Nothing here talks to a model, a route or the disk. A document goes in and
// pairs come out; the sentences a person reads are built here too, so the
// screen and the prompt cannot drift apart. A note is read into its words
// once, with each word's place in the note, so the value a person wrote can
// be quoted back in their own spelling ("55,000", "1.6.2026") while the
// comparison runs on the normalised words.
//
// The title predicate lives in absorb-ops.ts and this module's note predicate
// is read by absorb-ops.ts: the two modules import each other. Both export
// functions only and neither reads the other at load time, so the cycle is
// harmless; it is kept rather than broken by a third module because one
// predicate per question, in one place, is the point.

import { nearDuplicateTopicTitle } from "./absorb-ops.js";
import { BROUGHT_IN_ADDRESS } from "./memory-brought.js";
import { SAYS_NO } from "./says-no.js";
import { monthsIn, weekdaysIn } from "./years-in-notes.js";
import { dayWords, type MemoryDocument, type MemorySection } from "./memory-entries.js";

/** One note as a duplicate pair names it: where it lives and what it says. */
export interface DuplicateNoteRef {
	id: string;
	topic: string;
	section: MemorySection;
	text: string;
}

export interface DuplicateNotePair {
	a: DuplicateNoteRef;
	b: DuplicateNoteRef;
}

export interface LookAlikeTopicPair {
	a: string;
	b: string;
}

/** What two notes are to each other: one point said twice, one point with two values, or two points. */
export type NotePairClass = "duplicate" | "conflict" | "different";

/** One note as a conflict pair names it: a duplicate ref plus the day that decides, `updated ?? saved` as YYYY-MM-DD. */
export interface ConflictNoteRef extends DuplicateNoteRef {
	/** The day the note's text was learned; absent when no dated conversation wrote it, and then no day decides. */
	date?: string;
}

/** `a` sits before `b` in the document; `newer` names the member learned later, null when the days are equal or one is unknown and nothing decides. */
export interface ConflictNotePair {
	a: ConflictNoteRef;
	b: ConflictNoteRef;
	newer: "a" | "b" | null;
	/** A Memorize save kept both notes beside each other (each names the other in `disagrees`); Keep both is the default, so it is a fact to weigh, not a decision. */
	kept?: true;
}

/** At most this many pairs come back from one document; a memory that says more than this twice is a memory for a Review, not a list. */
export const DUPLICATE_NOTE_PAIRS_MAX = 30;
/** The same ceiling for the pairs that disagree. */
export const CONFLICT_NOTE_PAIRS_MAX = 30;
/** Notes shorter than this, in words, are alike only when they are equal: five words that share four are two different points more often than one. */
export const NOTE_LOOKALIKE_MIN_WORDS = 6;
/** Two long notes whose word sets overlap this much say one thing. */
export const NOTE_LOOKALIKE_JACCARD = 0.8;
/**
 * Two short notes disagree only when the words around their values, the
 * same words in the same order, are at least this many: "Sprint review on"
 * is enough context for a moved review, "Kickoff on" or "Due" alone is not.
 */
const CONFLICT_MIN_REST_WORDS = 3;
/** A reason or a sentence names at most this many changed values. */
const CONFLICT_VALUE_PAIRS_MAX = 3;
/** The sentence a person reads quotes at most this much of a note. */
const SENTENCE_LINE_MAX_CHARS = 120;

const GERMAN_MONTHS = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const GERMAN_MONTH_ABBREVIATIONS = ["jan", "feb", "mär", "mrz", "apr", "mai", "jun", "jul", "aug", "sep", "sept", "okt", "nov", "dez"];
const ENGLISH_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const ENGLISH_MONTH_ABBREVIATIONS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"];
const GERMAN_WEEKDAYS = ["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonnabend", "sonntag"];
const ENGLISH_WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
/** A negation is a value of its own: "renewed" against "not renewed" is the other common contradiction. */
const NEGATIONS = ["nicht", "kein", "keine", "keinen", "keiner", "nie", "niemals", "not", "no", "never", "none", "without", "ohne"];

/**
 * Month names and their abbreviations, weekday names and negations, German
 * and English, as the normalised text spells them. A word with a digit in it
 * is a value by rule, not by this list.
 */
export const NOTE_VALUE_WORDS: readonly string[] = Object.freeze([
	...new Set([...GERMAN_MONTHS, ...GERMAN_MONTH_ABBREVIATIONS, ...ENGLISH_MONTHS, ...ENGLISH_MONTH_ABBREVIATIONS, ...GERMAN_WEEKDAYS, ...ENGLISH_WEEKDAYS, ...NEGATIONS]),
]);

const VALUE_WORD_SET = new Set(NOTE_VALUE_WORDS);
const NEGATION_SET = new Set(NEGATIONS);
const HAS_DIGIT = /\p{N}/u;
const WORD_RUNS = /[\p{L}\p{N}]+/gu;
/** A number written with group separators, "5,000", "5.000" or "1.250.000": one number, never "5" and "000". "1,5" and "10.25" stay two runs. */
const GROUPED_NUMBER = /(?<!\p{N})\p{N}{1,3}(?:[.,]\p{N}{3})+(?!\p{N})/gu;
const GROUPED_NUMBER_OR_WORD_RUNS = new RegExp(`${GROUPED_NUMBER.source}|${WORD_RUNS.source}`, "gu");
const NOT_WORD = /[^\p{L}\p{N}]+/u;

const LEADING_BULLET = /^\s*[-*+]\s+/;
/** The must-keep marker as the memory writes it: `**must-keep**`, `**must-keep:**`, `**must-keep —`. */
const MUST_KEEP_MARKERS = /\*\*must-keep\b:?\*{0,2}/gi;
/** The `(saved YYYY-MM-DD)` stamp older memories carry inside a note's words. */
const SAVED_STAMPS = /\(saved [^)]*\)/gi;
/** The address the context render writes into a note's first line: `[m-0031]`, `[m-0031 · pinned]`. */
const BRACKETED_IDS = new RegExp(String.raw`\[[A-Za-z][\w-]*(?:\s*·\s*pinned)?(?:${BROUGHT_IN_ADDRESS})?\]`, "g");
const LINE_TERMINATORS_G = /\r\n?|[\u2028\u2029]/g;

/** A note's words without the system's own marks: no bullet, no marker, no stamp, no id. Casing and punctuation kept. */
function stripNoteMarks(text: string): string {
	return text
		.replace(LEADING_BULLET, "")
		.replace(MUST_KEEP_MARKERS, "")
		.replace(SAVED_STAMPS, "")
		.replace(BRACKETED_IDS, "");
}

/**
 * A note reduced to the words it says: marks stripped, lowercased, letters and
 * digits of any alphabet kept and everything else a space, one space between
 * words. Two notes that normalise alike say one thing whatever their bullets,
 * stamps and punctuation.
 */
export function normalizeNoteText(text: string): string {
	return stripNoteMarks(text)
		.replace(GROUPED_NUMBER, (number) => number.replace(/[.,]/g, ""))
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

function wordsOf(normalized: string): string[] {
	return normalized ? normalized.split(" ") : [];
}

/**
 * Whether the words of `inner` appear in `outer` in the same order, not
 * necessarily next to each other: "Anna pays Bert" is within "Anna pays Bert
 * the deposit", never within "Bert pays Anna the deposit". On its own this is
 * no judgement of meaning ("never on weekends" holds "on weekends"); a caller
 * reads it only for a pair the classifier calls a duplicate.
 */
export function noteWordsWithin(inner: string, outer: string): boolean {
	const have = wordsOf(normalizeNoteText(outer));
	let at = 0;
	for (const word of wordsOf(normalizeNoteText(inner))) {
		while (at < have.length && have[at] !== word) at += 1;
		if (at === have.length) return false;
		at += 1;
	}
	return true;
}

// --- A note read once: its words, its values and where they sit -------------

/** A run of value words that stand next to each other in the note: one date, one number with its thousands, or one negation on its own. */
interface ValueGroup {
	/** How many words that are not values come before the group; the place two notes are aligned by. */
	anchor: number;
	tokens: string[];
	/** The group's first and last character in the note's marks-stripped text, so its spelling can be quoted. */
	start: number;
	end: number;
}

interface AnalyzedNote {
	/** The note with the system's marks gone, casing and punctuation kept: the text a value is quoted from. */
	stripped: string;
	/** The same words `normalizeNoteText` gives, joined by one space. */
	normalized: string;
	words: string[];
	/** The distinct words, for the twin test's overlap. */
	wordSet: Set<string>;
	/** The value words in note order. */
	values: string[];
	/** The words that are not values, in note order. */
	rest: string[];
	groups: ValueGroup[];
}

function isValueWord(word: string): boolean {
	return VALUE_WORD_SET.has(word) || HAS_DIGIT.test(word);
}

/**
 * "may" is the one month that is also an everyday verb. It is read as the
 * month when a day or a year stands beside it or when it ends the note
 * ("on 3 May", "May 2026", "due in May"), and as the verb when an ordinary
 * word follows it ("invoices may go out"); "in May the contract renews" is
 * read as the verb too, the price of not calling every "may" a date.
 */
function isMonthOfMay(words: readonly string[], at: number): boolean {
	if (words[at] !== "may") return true;
	const next = words[at + 1];
	if (next === undefined) return true;
	const previous = words[at - 1];
	return HAS_DIGIT.test(next) || (previous !== undefined && HAS_DIGIT.test(previous));
}

/**
 * The note read once. Each run of letters and digits in the stripped text is
 * a word, lowercased; a word that lowercases into more than one run (rare,
 * a dotted capital I) becomes those runs, so the words are exactly the ones
 * `normalizeNoteText` yields. Values that follow each other form one group,
 * except a negation, which is always a group of its own; the group remembers
 * its place in the stripped text and how many plain words came before it.
 */
function analyzeNote(text: string): AnalyzedNote {
	const stripped = stripNoteMarks(text);
	const placed: Array<{ word: string; start: number; end: number }> = [];
	for (const match of stripped.matchAll(GROUPED_NUMBER_OR_WORD_RUNS)) {
		const start = match.index ?? 0;
		const end = start + match[0].length;
		const run = /^\p{N}+[.,]/u.test(match[0]) ? match[0].replace(/[.,]/g, "") : match[0];
		for (const word of run.toLowerCase().split(NOT_WORD)) if (word) placed.push({ word, start, end });
	}
	const words = placed.map((token) => token.word);
	const values: string[] = [];
	const rest: string[] = [];
	const groups: ValueGroup[] = [];
	let open: ValueGroup | null = null;
	placed.forEach(({ word, start, end }, at) => {
		if (!isValueWord(word) || !isMonthOfMay(words, at)) {
			rest.push(word);
			open = null;
			return;
		}
		values.push(word);
		const negation = NEGATION_SET.has(word);
		if (open && !negation) {
			open.tokens.push(word);
			open.end = end;
			return;
		}
		open = { anchor: rest.length, tokens: [word], start, end };
		groups.push(open);
		if (negation) open = null;
	});
	return { stripped, normalized: words.join(" "), words, wordSet: new Set(words), values, rest, groups };
}

/** The normalised words of a note that carry a value, in note order: any word with a digit, or a word in `NOTE_VALUE_WORDS`. */
export function noteValueTokens(text: string): string[] {
	return analyzeNote(text).values;
}

/** A quoted run: between double quotes or typographic quotes, never an apostrophe inside a word. */
const QUOTED_RUN = /["\u201c\u201e\u00ab\u2018]([^"\u201c\u201d\u201e\u00ab\u00bb\u2018\u2019\r\n]{2,120})["\u201d\u201c\u00bb\u2019]/gu;
/** An email address, in any case: "alice@example.com". */
const EMAIL_ADDRESS = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
/** A capitalised word, or a run of them: "Nordwind", "Maria Schmidt", "ACME". */
const CAPITALISED_RUN = /\p{Lu}[\p{L}\p{N}'\u2019-]*(?:[ \t]+\p{Lu}[\p{L}\p{N}'\u2019-]*)*/gu;
/** A word written in lowercase: "the", "packaging". */
const LOWERCASE_WORD = /(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}'\u2019-]*/gu;
/** Text ending in a lowercase word and a space or two, an optional comma between: what comes next is mid-sentence. */
const AFTER_LOWERCASE_WORD = /(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}'\u2019-]*,?[ \t]+$/u;
/** Where a sentence starts, so its first word is not read as a name: the text's start, a new line, or after . ! ? : ; */
const SENTENCE_START_BEFORE = /(?:^|[.!?:;]\s+|[\r\n]\s*(?:(?:[-*+]|\d+[.)])\s+)?)$/u;

/**
 * The names the texts use right after a lowercase word, so a capital there is the word's own: "We order from
 * Nordwind" makes "Nordwind" a name, which a note opening with it ("Nordwind supplies packaging") then carries.
 */
export function namesMidSentence(texts: Iterable<string>): Set<string> {
	const names = new Set<string>();
	const lower = new Set<string>();
	for (const text of texts) {
		const stripped = analyzeNote(text).stripped;
		for (const match of stripped.matchAll(LOWERCASE_WORD)) lower.add(match[0]);
		for (const match of stripped.matchAll(CAPITALISED_RUN)) {
			const at = match.index ?? 0;
			// Only right after a lowercase word ("boxes from Nordwind"): a heading, a label or a list's mark says nothing.
			if (!AFTER_LOWERCASE_WORD.test(stripped.slice(Math.max(0, at - 40), at))) continue;
			for (const word of match[0].split(/[ \t]+/)) if (word.length >= 2 && !VALUE_WORD_SET.has(word.toLowerCase())) names.add(word);
		}
	}
	// A word the texts also write in lowercase is an ordinary word with a capital, as in a title: "The codes".
	for (const name of names) if (lower.has(name.toLowerCase())) names.delete(name);
	return names;
}

/** `value` in `text` as a whole: 573 is not said by 1573 or 97,912's 912, nor 2 July by 12 July. */
export function saysValue(text: string, value: string): boolean {
	return new RegExp(`(?<![\\p{L}\\p{N}]|\\p{N}[,.'’])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}]|[,.'’]\\p{N})`, "iu").test(text);
}

/**
 * The values a note carries, as its own text spells them, for finding the same words elsewhere by exact text: each
 * run of values that holds a digit (an amount, a code, a date), each name (a capitalised word or run of them not
 * opening a sentence, or opening one when `knownNames` has that word: namesMidSentence over the room's texts), each
 * email address and each quoted run. Months, weekdays and negations alone are no value here: they say too little to find a repeat by.
 */
export function noteRepeatValues(text: string, knownNames: ReadonlySet<string> = new Set()): string[] {
	const note = analyzeNote(text);
	const stripped = note.stripped;
	const found: string[] = [];
	for (const group of note.groups) {
		if (!group.tokens.some((token) => HAS_DIGIT.test(token))) continue;
		found.push(stripped.slice(group.start, group.end).trim());
	}
	for (const match of stripped.matchAll(CAPITALISED_RUN)) {
		const at = match.index ?? 0;
		let words = match[0].split(/[ \t]+/);
		// The first word of a sentence is capitalised by rule: the run counts from its second word, unless the room
		// writes that word with a capital mid-sentence too.
		if (SENTENCE_START_BEFORE.test(stripped.slice(Math.max(0, at - 12), at)) && !knownNames.has(words[0]!)) words = words.slice(1);
		const name = words.filter((word) => !VALUE_WORD_SET.has(word.toLowerCase())).join(" ").trim();
		if (name.length >= 2 && name !== "I") found.push(name);
	}
	for (const match of stripped.matchAll(EMAIL_ADDRESS)) found.push(match[0]);
	for (const match of stripped.matchAll(QUOTED_RUN)) found.push(match[1].trim());
	return [...new Set(found.filter((value) => value.length >= 2))];
}

/**
 * The note holds a value the text does not say: a number, an amount, a date
 * or a negation dropped or replaced, however the rest is worded. A note with
 * no values drops none.
 */
export function dropsNoteValue(text: string, note: string): boolean {
	const said = new Set(analyzeNote(text).values.map(comparableToken));
	return analyzeNote(note).values.some((value) => !said.has(comparableToken(value)));
}

/** A text disagrees with a note when the two may disagree, when one says no and the other does not, or when it drops or replaces a value the note holds, however it is worded. */
export function textDisagreesWith(text: string, note: string): boolean {
	return classifyNotePair(text, note) === "conflict" || negationDiffers(text, note) || dropsNoteValue(text, note);
}

/** One of the two texts says no, not, never or without, and the other does not: "renews" against "does not renew". */
export function negationDiffers(a: string, b: string): boolean {
	const negated = (text: string) => analyzeNote(text).values.some((value) => NEGATION_SET.has(value));
	return negated(a) !== negated(b);
}

/** A value word as two notes compare it: a run of digits loses its leading zeros, so "01" and "1", "06" and "6" are one value; every other word is itself. */
function comparableToken(word: string): string {
	return /^\d+$/.test(word) ? word.replace(/^0+(?=\d)/, "") : word;
}

function sameMultiset(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	const sortedA = a.map(comparableToken).sort();
	const sortedB = b.map(comparableToken).sort();
	return sortedA.every((word, i) => word === sortedB[i]);
}

/**
 * Whether two analysed notes say one thing: their normalised words are equal;
 * or both are at least six words and one contains the other as a phrase; or
 * both are at least six words and their word sets overlap by four fifths or more.
 */
function analyzedLookAlike(a: AnalyzedNote, b: AnalyzedNote): boolean {
	if (!a.normalized || !b.normalized) return false;
	if (a.normalized === b.normalized) return true;
	if (a.words.length < NOTE_LOOKALIKE_MIN_WORDS || b.words.length < NOTE_LOOKALIKE_MIN_WORDS) return false;
	if (` ${a.normalized} `.includes(` ${b.normalized} `) || ` ${b.normalized} `.includes(` ${a.normalized} `)) return true;
	let shared = 0;
	for (const word of a.wordSet) if (b.wordSet.has(word)) shared += 1;
	const union = a.wordSet.size + b.wordSet.size - shared;
	return union > 0 && shared / union >= NOTE_LOOKALIKE_JACCARD;
}

function sameSequence(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((word, i) => word === b[i]);
}

/** What the groups at one anchor say, as one comparable string; "" when there are none. */
function anchorKey(groups: readonly ValueGroup[]): string {
	return groups.map((group) => group.tokens.map(comparableToken).join(" ")).join(" | ");
}

function groupsAt(note: AnalyzedNote, anchor: number): ValueGroup[] {
	return note.groups.filter((group) => group.anchor === anchor);
}

/** The anchors, ascending, where the two notes' value groups do not say the same; a group present on one side only is a difference. */
function differingAnchors(a: AnalyzedNote, b: AnalyzedNote): number[] {
	const anchors = [...new Set([...a.groups, ...b.groups].map((group) => group.anchor))].sort((x, y) => x - y);
	return anchors.filter((anchor) => anchorKey(groupsAt(a, anchor)) !== anchorKey(groupsAt(b, anchor)));
}

/** How many plain words may stand before a value group that is a note's name rather than its value: "Ticket 4711 …", "Rechnung 2026-117 …", "4711: …". */
const NAME_ANCHOR_MAX = 1;

/**
 * Whether the one differing value group is the note's name: it stands first or
 * second in the note and none of its words, on either side, is a month, a
 * weekday or a negation. Two tickets, two invoices or two sprints that share
 * every other word are two things, not one thing with two values.
 */
function isNameAnchor(anchor: number, a: AnalyzedNote, b: AnalyzedNote): boolean {
	if (anchor > NAME_ANCHOR_MAX) return false;
	return [...groupsAt(a, anchor), ...groupsAt(b, anchor)].every((group) => group.tokens.every((token) => !VALUE_WORD_SET.has(token)));
}

// --- Two notes of the same words that don't say the same ----------------------

/** What a name is written with beside its letters: "C++" and "C#" are not "C". */
const NAME_SIGNS = /(?<=\p{L})[+#]+/gu;
/** What turns a number into another: "-18", "minus 18", "< 40". Not the dash of a range or a list. */
const NUMBER_SIGNS = /(?<!\S)(?:[-−](?=\p{N})|(?:minus|moins|menos|meno|min)\s+(?=\p{N})|(?:[<>]=?|[≤≥])\s*(?=[-−]?\p{N}))/giu;
const UNIT_SIGNS = /[€$£¥₹%]/gu;
const signsOf = (text: string, signs: RegExp): string => (text.match(signs) ?? []).map((sign) => (/^(?:[-−]|\p{L})/u.test(sign) ? "-" : sign.trim())).sort().join(" ");

/** Where one part of a sentence ends and the next begins: "500 euros in March and 600 in April", "Lena pays 40, Marco 55". */
const PART_ENDS = /[,;:.!?]\s|[\n()–—]|\s-\s/u;
const JOINS_PARTS = new Set(["and", "but", "while", "whereas", "und", "aber", "während", "et", "mais", "y", "pero", "e", "ma", "mas", "en", "maar"]);

/** A word where it stands: in which part of the note, and what is next to it there. */
interface PlacedWord {
	word: string;
	part: number;
	before: string;
	after: string;
	capital: boolean;
}

/** "31.12.2026" as "2026-12-31": one day written in two ways has its figures in another order. */
const DAY_FIRST = /(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?!\d)/gu;

function placedWords(note: AnalyzedNote): PlacedWord[] {
	const text = note.stripped.replace(DAY_FIRST, "$3-$2-$1");
	let part = 0;
	let end = 0;
	const placed: PlacedWord[] = [];
	for (const match of text.matchAll(GROUPED_NUMBER_OR_WORD_RUNS)) {
		const word = comparableToken(match[0].replace(/[.,]/g, "").toLowerCase());
		if (placed.length > 0 && (PART_ENDS.test(text.slice(end, match.index)) || JOINS_PARTS.has(word))) part += 1;
		end = match.index + match[0].length;
		if (JOINS_PARTS.has(word)) continue;
		const last = placed.at(-1);
		const beside = last?.part === part ? last : undefined;
		if (beside) beside.after = word;
		placed.push({ word, part, before: beside?.word ?? "", after: "", capital: /^\p{Lu}/u.test(match[0]) });
	}
	return placed;
}

/**
 * Whether two notes of the same words give their values to different things: "500 in March and 600 in April" against "600
 * in March and 500 in April", "Lena pays Marco" against "Marco pays Lena". Two values of a kind have changed places where
 * each stands in the one note among the words the other has around it in the other note, or, within one part, right next
 * to the word the other stands next to. Both of them must have moved: one alone is the same thing told in other words.
 */
function valuesSwapped(a: AnalyzedNote, b: AnalyzedNote): boolean {
	const [inA, inB] = [placedWords(a), placedWords(b)];
	const onlyOnce = (all: readonly PlacedWord[]) => new Map(all.filter((each) => all.every((other) => other === each || other.word !== each.word)).map((each) => [each.word, each]));
	const [onceA, onceB] = [onlyOnce(inA), onlyOnce(inB)];
	/** A word that both notes open with may have its capital from there: no name. */
	const kindOf = (here: PlacedWord, there: PlacedWord) => (HAS_DIGIT.test(here.word) ? "figure" : VALUE_WORD_SET.has(here.word) ? "day" : here.capital && there.capital && !(here === inA[0] && there === inB[0]) ? "name" : null);
	const values = [...onceA.values()].flatMap((here) => {
		const there = onceB.get(here.word);
		const kind = there && kindOf(here, there);
		return kind ? [{ here, there, kind }] : [];
	});
	type Value = (typeof values)[number];
	/** How many words of `one`'s part of `a` stand around `value` in `b`: none of its own kind, as a day and its hour move together. */
	const around = (value: Value, one: Value) => [...onceA.values()].filter((each) => each.part === one.here.part && each !== one.here && onceB.get(each.word)?.part === value.there.part && !values.some((other) => other.here === each && other.kind === value.kind)).length;
	const nextTo = (value: Value, one: Value) => Number(one.here.before !== "" && one.here.before === value.there.before) + Number(one.here.after !== "" && one.here.after === value.there.after);
	const standsAs = (value: Value, one: Value) => (value.here.part === one.here.part ? nextTo(value, one) > nextTo(value, value) : around(value, one) > around(value, value));
	return values.some((one, n) => values.slice(n + 1).some((other) => one.kind === other.kind && standsAs(one, other) && standsAs(other, one)));
}

/**
 * One says no and the other doesn't, or each names another weekday or month, in the languages the lists above don't hold:
 * "Le bail ne se renouvelle pas" and later "Le bail se renouvelle" passed for one note, and the newer one was left out.
 */
function saysOtherwise(a: string, b: string): boolean {
	const other = (inA: ReadonlySet<number>, inB: ReadonlySet<number>) => inA.size > 0 && inB.size > 0 && (inA.size !== inB.size || [...inA].some((each) => !inB.has(each)));
	return SAYS_NO.test(a) !== SAYS_NO.test(b) || other(weekdaysIn(a), weekdaysIn(b)) || other(monthsIn(a), monthsIn(b));
}

/** The words decide first. Two notes that share them all still differ by a sign, or by which value goes with what. */
function classifyAnalyzed(a: AnalyzedNote, b: AnalyzedNote): NotePairClass {
	const pair = classifyByWords(a, b);
	if (pair !== "duplicate") return pair;
	if (a.normalized !== b.normalized && saysOtherwise(a.normalized, b.normalized)) return "conflict";
	if (signsOf(a.stripped, NAME_SIGNS) !== signsOf(b.stripped, NAME_SIGNS)) return "different";
	const units = [signsOf(a.stripped, UNIT_SIGNS), signsOf(b.stripped, UNIT_SIGNS)];
	if (signsOf(a.stripped, NUMBER_SIGNS) !== signsOf(b.stripped, NUMBER_SIGNS) || (units[0] !== "" && units[1] !== "" && units[0] !== units[1])) return "conflict";
	return valuesSwapped(a, b) ? "conflict" : "duplicate";
}

function classifyByWords(a: AnalyzedNote, b: AnalyzedNote): NotePairClass {
	if (!a.normalized || !b.normalized) return "different";
	if (a.normalized === b.normalized) return "duplicate";
	// The plain words the same, in the same order, and enough of them: the
	// values decide. None differs once leading zeros are read away: one thing
	// said twice. One differs and it is the note's name: two things.
	const restEqual = a.rest.length >= CONFLICT_MIN_REST_WORDS && sameSequence(a.rest, b.rest);
	const differing = restEqual ? differingAnchors(a, b) : null;
	if (differing && differing.length === 0) return "duplicate";
	if (differing && differing.length === 1 && isNameAnchor(differing[0], a, b)) return "different";
	if (analyzedLookAlike(a, b)) return sameMultiset(a.values, b.values) ? "duplicate" : "conflict";
	if (!differing) return "different";
	return differing.length === 1 ? "conflict" : "different";
}

/**
 * What two notes are to each other. Equal normalised text is a duplicate.
 * Notes that look alike by the twin test are a duplicate when they carry the
 * same values (as a multiset) and a conflict when they do not. Notes that do
 * not look alike are still a conflict when their plain words are the same
 * sequence, at least three of them, and exactly one value group differs at one
 * place: the moved date of an event, the changed number of a fact, a negation
 * added. A number that opens a note is its name, never its value, so two notes
 * that differ only there are different; and a digit that differs only by its
 * leading zeros is the same digit. Everything else is different. Only the text
 * is read, never the kind.
 */
export function classifyNotePair(a: string, b: string): NotePairClass {
	return classifyAnalyzed(analyzeNote(a), analyzeNote(b));
}

/** The same by the words alone. For what was asked to be forgotten: a sentence that says it with another sign, or the other way round, goes too. */
export function sameByWords(a: string, b: string): boolean {
	return classifyByWords(analyzeNote(a), analyzeNote(b)) === "duplicate";
}

/** classifyNotePair for many pairs of the same notes: each note is read once, not once a pair. */
export function notePairClassifier(): typeof classifyNotePair {
	const read = new Map<string, AnalyzedNote>();
	const analyzed = (text: string): AnalyzedNote => {
		const known = read.get(text) ?? analyzeNote(text);
		read.set(text, known);
		return known;
	};
	return (a, b) => classifyAnalyzed(analyzed(a), analyzed(b));
}

// --- The pairs of a document -------------------------------------------------

interface AnalyzedNoteRef extends ConflictNoteRef {
	analyzed: AnalyzedNote;
	/** The notes a save kept beside this one though they may disagree. */
	keptWith: string[];
}

function analyzedNotesOf(doc: MemoryDocument): AnalyzedNoteRef[] {
	const notes: AnalyzedNoteRef[] = [];
	for (const topic of doc.topics) {
		for (const entry of topic.entries) {
			if (!entry.id) continue;
			notes.push({ id: entry.id, topic: topic.title, section: topic.section, text: entry.text, ...(entry.learned ? { date: entry.learned } : {}), analyzed: analyzeNote(entry.text), keptWith: entry.disagrees ? entry.disagrees.split(",") : [] });
		}
	}
	return notes;
}

export interface NotePairs {
	duplicates: DuplicateNotePair[];
	conflicts: ConflictNotePair[];
}

/**
 * Both lists of a document in ONE walk over its pairs, each pair classified
 * once: the notes that say one thing twice (both sections, every topic) and
 * the notes in one section that disagree. Each pair once, in the document
 * order of the pair's first member, at most thirty of either kind; the walk
 * ends when both lists are full. A reader that wants both lists reads this,
 * since on a large memory the walk is what a first read costs.
 */
export function findNotePairs(doc: MemoryDocument): NotePairs {
	const notes = analyzedNotesOf(doc);
	const duplicates: DuplicateNotePair[] = [];
	const conflicts: ConflictNotePair[] = [];
	const full = () => duplicates.length >= DUPLICATE_NOTE_PAIRS_MAX && conflicts.length >= CONFLICT_NOTE_PAIRS_MAX;
	for (let i = 0; i < notes.length && !full(); i++) {
		for (let j = i + 1; j < notes.length && !full(); j++) {
			const kind = classifyAnalyzed(notes[i].analyzed, notes[j].analyzed);
			if (kind === "duplicate" && duplicates.length < DUPLICATE_NOTE_PAIRS_MAX) {
				const { analyzed: _a, date: _da, keptWith: _ka, ...a } = notes[i];
				const { analyzed: _b, date: _db, keptWith: _kb, ...b } = notes[j];
				duplicates.push({ a, b });
			} else if (kind === "conflict" && conflicts.length < CONFLICT_NOTE_PAIRS_MAX && notes[i].section === notes[j].section) {
				const { analyzed: _a, keptWith: keptA, ...a } = notes[i];
				const { analyzed: _b, keptWith: keptB, ...b } = notes[j];
				// A saved day is no day the point was learned: without both learned days nothing decides.
				const newer = !a.date || !b.date || a.date === b.date ? null : a.date > b.date ? "a" : "b";
				const kept = keptA.includes(b.id) && keptB.includes(a.id);
				conflicts.push({ a, b, newer, ...(kept ? { kept: true as const } : {}) });
			}
		}
	}
	return { duplicates, conflicts };
}

/**
 * Every pair of notes in the document that say one thing twice, in both
 * sections and every topic, among notes that carry an id: each pair once, in
 * the document order of the pair's first member, at most thirty of them. Only
 * duplicates: a pair whose values differ is a conflict, listed by
 * `findConflictingNotePairs`, and never appears here. The walk is
 * `findNotePairs`'s; a reader that wants both lists reads that once.
 */
export function findDuplicateNotePairs(doc: MemoryDocument): DuplicateNotePair[] {
	return findNotePairs(doc).duplicates;
}

/**
 * Every pair of notes in one section that disagree, of every kind, topics
 * apart or not, each pair once, in the document order of the pair's first
 * member, at most thirty of them. The member with the later `updated ?? saved`
 * day is the newer; when the days are equal nothing decides and `newer` is
 * null. A Deep Memory note and an Active Items note are never paired. The walk
 * is `findNotePairs`'s; a reader that wants both lists reads that once.
 */
export function findConflictingNotePairs(doc: MemoryDocument): ConflictNotePair[] {
	return findNotePairs(doc).conflicts;
}

/**
 * Every pair of topic titles in one section that name one subject by the fold's
 * own title predicate, each pair once, in document order.
 */
export function findLookAlikeTopics(doc: MemoryDocument): LookAlikeTopicPair[] {
	const pairs: LookAlikeTopicPair[] = [];
	for (let i = 0; i < doc.topics.length; i++) {
		for (let j = i + 1; j < doc.topics.length; j++) {
			if (doc.topics[i].section !== doc.topics[j].section) continue;
			if (nearDuplicateTopicTitle(doc.topics[i].title, [doc.topics[j].title]) === undefined) continue;
			pairs.push({ a: doc.topics[i].title, b: doc.topics[j].title });
		}
	}
	return pairs;
}

/** The first line of a note as a person reads it: marks gone, casing and punctuation kept, cut at 120 characters. */
function noteLine(text: string): string {
	const first = stripNoteMarks(text).replace(LINE_TERMINATORS_G, "\n").split("\n").find((line) => line.trim()) ?? "";
	const one = first.replace(LEADING_BULLET, "").replace(/\s+/g, " ").trim();
	return one.length <= SENTENCE_LINE_MAX_CHARS ? one : `${one.slice(0, SENTENCE_LINE_MAX_CHARS - 1)}…`;
}

/** `"Topic A" and "Topic B" both say: <line>`, or `"Topic A" says twice: <line>` when the pair sits under one topic. The line is the shorter note's. */
export function duplicateNoteSentence(pair: DuplicateNotePair): string {
	const shorter = pair.a.text.length <= pair.b.text.length ? pair.a : pair.b;
	const line = noteLine(shorter.text);
	const sameTopic = pair.a.topic === pair.b.topic && pair.a.section === pair.b.section;
	return sameTopic ? `"${pair.a.topic}" says twice: ${line}` : `"${pair.a.topic}" and "${pair.b.topic}" both say: ${line}`;
}

/** `"A" and "B" look like one topic.` */
export function lookAlikeTopicSentence(pair: LookAlikeTopicPair): string {
	return `"${pair.a}" and "${pair.b}" look like one topic.`;
}

// --- What changed between two notes, in the person's own spelling ----------

/** Today as the local YYYY-MM-DD: the day a person reading the card is in. */
function localDay(date = new Date()): string {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The groups as the note writes them, from the first group's first character to the last group's last; "" when there is no group. */
function spellingOf(note: AnalyzedNote, groups: readonly ValueGroup[]): string {
	if (groups.length === 0) return "";
	return note.stripped.slice(groups[0].start, groups[groups.length - 1].end).replace(/\s+/g, " ");
}

/**
 * The value groups that differ between the older and the newer note, in the
 * person's own spelling ("55,000", "1.6.2026", "3 May 2026"), at most three.
 * When the plain words of the two notes are the same sequence, the groups are
 * aligned by their place among those words, and a group present on one side
 * only reads as "" on the other. When the plain words differ too (a long pair
 * the twin test matched), the groups are aligned by their order instead: the
 * first value of one note against the first of the other.
 */
export function conflictValuePairs(older: string, newer: string): Array<{ older: string; newer: string }> {
	const a = analyzeNote(older);
	const b = analyzeNote(newer);
	const pairs: Array<{ older: string; newer: string }> = [];
	if (sameSequence(a.rest, b.rest)) {
		for (const anchor of differingAnchors(a, b)) pairs.push({ older: spellingOf(a, groupsAt(a, anchor)), newer: spellingOf(b, groupsAt(b, anchor)) });
	} else {
		const count = Math.max(a.groups.length, b.groups.length);
		for (let i = 0; i < count; i++) {
			const groupA = a.groups[i];
			const groupB = b.groups[i];
			if (groupA && groupB && anchorKey([groupA]) === anchorKey([groupB])) continue;
			pairs.push({ older: groupA ? spellingOf(a, [groupA]) : "", newer: groupB ? spellingOf(b, [groupB]) : "" });
		}
	}
	return pairs.slice(0, CONFLICT_VALUE_PAIRS_MAX);
}

/** One side of the changed values as a person reads it: the spellings joined by commas, "nothing" for a side that has no such value. */
function valuesSide(pairs: ReadonlyArray<{ older: string; newer: string }>, side: "older" | "newer"): string {
	return pairs.map((pair) => pair[side] || "nothing").join(", ");
}

/**
 * Why the newer note replaced the older, for the card and History:
 * `1 July (as of 14 Sep) replaces 1 June (as of 2 Jun); the newer date decides`,
 * several values joined by commas, and with equal days
 * `1 July replaces 1 June (both as of 14 Sep)`. The days are the ones each
 * text was learned; when either is unknown, or the newer text's day is not
 * the later one, no date decides and none is named: `1 July replaces 1 June`.
 * Only the values that differ are named, in the notes' own spelling; the year
 * is written only when it is not the year of `today`.
 */
export function conflictReason(before: string, after: string, olderDate: string | undefined, newerDate: string | undefined, today = localDay()): string {
	const pairs = conflictValuePairs(before, after);
	const was = pairs.length > 0 ? valuesSide(pairs, "older") : noteLine(before);
	const is = pairs.length > 0 ? valuesSide(pairs, "newer") : noteLine(after);
	if (!olderDate || !newerDate || newerDate < olderDate) return `${is} replaces ${was}`;
	if (olderDate === newerDate) return `${is} replaces ${was} (both as of ${dayWords(newerDate, today)})`;
	return `${is} (as of ${dayWords(newerDate, today)}) replaces ${was} (as of ${dayWords(olderDate, today)}); the newer date decides`;
}

/** The pair's members with the older first; document order when nothing decides. */
function orderedMembers(pair: ConflictNotePair): [ConflictNoteRef, ConflictNoteRef] {
	return pair.newer === "a" ? [pair.b, pair.a] : [pair.a, pair.b];
}

/** " (as of 2 Jun)" for a note learned that day; nothing when no day is known. */
function asOf(ref: ConflictNoteRef, today: string): string {
	return ref.date ? ` (as of ${dayWords(ref.date, today)})` : "";
}

/**
 * `"Topic" disagrees with itself: 1 June (as of 2 Jun) or 1 July (as of 14 Sep)`
 * under one topic, `"A" and "B" disagree: …` across two, the older note's
 * value and topic first; with equal days `…: 1 June or 1 July, both as of 14 Sep`
 * in document order, and a day nobody knows is not named.
 */
export function conflictNoteSentence(pair: ConflictNotePair, today = localDay()): string {
	const [first, second] = orderedMembers(pair);
	const pairs = conflictValuePairs(first.text, second.text);
	const firstValues = pairs.length > 0 ? valuesSide(pairs, "older") : noteLine(first.text);
	const secondValues = pairs.length > 0 ? valuesSide(pairs, "newer") : noteLine(second.text);
	const sameTopic = pair.a.topic === pair.b.topic && pair.a.section === pair.b.section;
	const subject = sameTopic ? `"${pair.a.topic}" disagrees with itself` : `"${first.topic}" and "${second.topic}" disagree`;
	if (first.date && first.date === second.date) return `${subject}: ${firstValues} or ${secondValues}, both as of ${dayWords(first.date, today)}`;
	return `${subject}: ${firstValues}${asOf(first, today)} or ${secondValues}${asOf(second, today)}`;
}

/**
 * The line the Review's prompt carries for one pair, quoting each note's
 * first line the way `duplicateNoteSentence` quotes one:
 * `m-0101 (as of 2 Jun) says "…"; m-0301 (as of 14 Sep) says "…": the newer
 * date decides; merge them keeping the newer text, or say in the narrative
 * why both stay`; with equal days `m-0101 says "…"; m-0301 says "…": both
 * as of 14 Sep; keep the one the conversation confirms, or both`, and when a
 * day is unknown `…: no day decides; keep the one the conversation confirms,
 * or both`.
 */
export function conflictPromptLine(pair: ConflictNotePair, today = localDay()): string {
	const [first, second] = orderedMembers(pair);
	// A pair a save kept says so: the default, so a fact to weigh, never a decision.
	const kept = pair.kept ? "saved as kept both; " : "";
	if (pair.newer === null) {
		if (first.date && first.date === second.date) return `${first.id} says "${noteLine(first.text)}"; ${second.id} says "${noteLine(second.text)}": ${kept}both as of ${dayWords(first.date, today)}; keep the one the conversation confirms, or both`;
		return `${first.id}${asOf(first, today)} says "${noteLine(first.text)}"; ${second.id}${asOf(second, today)} says "${noteLine(second.text)}": ${kept}no day decides; keep the one the conversation confirms, or both`;
	}
	return `${first.id}${asOf(first, today)} says "${noteLine(first.text)}"; ${second.id}${asOf(second, today)} says "${noteLine(second.text)}": ${kept}the newer date decides; merge them keeping the newer text, or say in the narrative why both stay`;
}
