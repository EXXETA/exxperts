// Where a note came from, decided by code.
//
// A note is the person's own only from something she did on it: her Add, her
// edit, her Pin (memory-entries-api.ts). A note the room writes is never hers,
// whatever the words: a "remember this" a model copied out of an email reads
// exactly like one she typed, and code can't tell them apart by their wording.
// What tells where a note the room wrote came from is the conversation itself,
// read from its session file: the role of each message, the person's typed
// words as the consent parser reads them (persistent-room-delegate-tool.ts,
// handed in by absorb-run.ts), and the text the room read through its tools. A note's values (its numbers,
// dates and negations, memory-duplicates.ts) or its words, found in something
// the room read about it, with a value or word her messages don't give, make
// it a fact with a source; anything else came from the chat. What changes a
// note that is hers is hers to decide (absorb-ops.ts).
//
// Each page names the parts of its conversation Remember read by their first
// and last session entry, and each note folded from it carries them, so a later
// Forget on a stretch, or "where it came from", finds it by ids that survive a
// cut of the conversation.
//
// Pure, and it and what it reads days and times with load no room or model store: absorb-ops.ts imports it, and the
// memory bench loads absorb-ops before it sets its own HOME, so a store loaded
// here would fix its paths in the real home. The run reads a page's messages
// off disk (absorb-run.ts) and hands them to evidenceFromMessages with the
// consent parser.

import path from "node:path";

import { ATTACHED_WORDS_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { dropsNoteValue, negationDiffers, normalizeNoteText, noteValueTokens } from "./memory-duplicates.js";
import type { NoteOrigin, ReadKind } from "./memory-entries.js";
import type { RememberReadPart } from "./persistent-agent-types.js";
import { days, sameTime, times } from "./room-browser/when-written.js";
import { minutesOf, momentWritten } from "./room-jobs/task-from-words.js";
import { WEEKDAY_OF } from "./years-in-notes.js";

// --- Parts, by stable ids ----------------------------------------------------

/** A part a note came from: its conversation and the part's first and last session entry. */
export interface NotePart extends RememberReadPart {
	conversationId: string;
}

/** A session entry id or a conversation id as a part names it: no separator, space or quote can ride in one. */
const PART_ID = /^[A-Za-z0-9_-]{1,160}$/;

function partRange(raw: string): RememberReadPart | undefined {
	const [first, last, extra] = raw.split("..");
	return extra === undefined && PART_ID.test(first ?? "") && PART_ID.test(last ?? "") ? { first: first!, last: last! } : undefined;
}

/** A page's parts as its rc_metadata line carries them: `first..last,first..last`. */
export function formatPageParts(parts: readonly RememberReadPart[]): string {
	return parts.map((part) => `${part.first}..${part.last}`).join(",");
}

/** A page's parts read back; anything not in that shape is none (a page from before, or one changed by hand). */
export function parsePageParts(raw: string | undefined): RememberReadPart[] | undefined {
	if (!raw) return undefined;
	const parts = raw.split(",").map(partRange);
	return parts.length > 0 && parts.every(Boolean) ? (parts as RememberReadPart[]) : undefined;
}

/** A note's parts as its metadata carries them: `conversation:first..last,...`. */
export function formatNoteParts(parts: readonly NotePart[]): string {
	return parts.map((part) => `${part.conversationId}:${part.first}..${part.last}`).join(",");
}

/** A note's parts read back, leniently: a piece not in that shape is skipped, never trusted. */
export function parseNoteParts(raw: string | undefined): NotePart[] {
	if (!raw) return [];
	return raw.split(",").flatMap((piece) => {
		const at = piece.indexOf(":");
		const conversationId = piece.slice(0, at);
		const range = at > 0 && PART_ID.test(conversationId) ? partRange(piece.slice(at + 1)) : undefined;
		return range ? [{ conversationId, ...range }] : [];
	});
}

/** Both lists in order, each part once: a note a later page rewrote came from both. */
export function mergeNoteParts(a: readonly NotePart[], b: readonly NotePart[]): NotePart[] {
	const seen = new Set<string>();
	return [...a, ...b].filter((part) => {
		const key = `${part.conversationId}:${part.first}..${part.last}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/**
 * The parts Remember read, by the session entries beside its transcript items:
 * each stretch's first and last item. A long message cut into pieces across
 * two stretches is one entry, so stretches that share an entry are one part.
 * None when an item has no entry (a conversation with no session file).
 */
export function rememberReadParts(stretches: ReadonlyArray<{ firstIndex: number; lastIndex?: number; items: readonly unknown[] }>, entryIds: readonly string[] | undefined): RememberReadPart[] | undefined {
	if (!entryIds) return undefined;
	const ranges: Array<[number, number]> = [];
	for (const stretch of stretches) {
		if (stretch.items.length === 0) continue;
		const first = stretch.firstIndex;
		const last = Math.max(first, stretch.lastIndex ?? first + stretch.items.length - 1);
		const previous = ranges[ranges.length - 1];
		if (previous && first <= previous[1]) previous[1] = Math.max(previous[1], last);
		else ranges.push([first, last]);
	}
	const parts: RememberReadPart[] = [];
	for (const [firstAt, lastAt] of ranges) {
		const first = entryIds[firstAt];
		const last = entryIds[lastAt];
		if (!first || !last || !PART_ID.test(first) || !PART_ID.test(last)) return undefined;
		parts.push({ first, last });
	}
	return parts.length > 0 ? parts : undefined;
}

/** Parts that name entries of this conversation's path, each in order and after the one before. */
export function partsOnPath(parts: readonly RememberReadPart[], entryIds: readonly string[]): boolean {
	let after = -1;
	for (const part of parts) {
		const first = entryIds.indexOf(part.first);
		const last = entryIds.indexOf(part.last);
		if (first < 0 || last < first || first <= after) return false;
		after = last;
	}
	return parts.length > 0;
}

// --- What a part of the conversation says ------------------------------------

/** A text the room read, with what a person would call its source: a file's name, a site, an email's sender. */
export interface ReadText {
	kind: ReadKind;
	/** Empty when nothing names it, such as a web search's list of results. */
	source: string;
	text: string;
}

/** What code reads in a page's parts: the messages the person typed, and what the room read. */
export interface PageEvidence {
	typed: string[];
	read: ReadText[];
	/** Her messages a note rests on, where the learn that wrote it names no other source, each with when it was sent. */
	told?: Array<{ text: string; ts?: number }>;
}

/** Words that carry a note without a value: four letters or more, so "the", "and", "für" decide nothing. */
function contentWords(text: string): string[] {
	return [...new Set(normalizeNoteText(text).split(" ").filter((word) => [...word].length >= 4))];
}

/** At least half of the note's longer words are in the text. */
export function holdsWords(text: string, note: string): boolean {
	const words = contentWords(note);
	if (words.length === 0) return false;
	const said = new Set(normalizeNoteText(text).split(" "));
	return words.filter((word) => said.has(word)).length * 2 >= words.length;
}

/** Whether one of the note's longer words is in the text. */
export function sharesAWord(text: string, note: string): boolean {
	const said = wordsOf(text);
	return contentWords(note).some((word) => said.has(word));
}

/**
 * Whether a text says what a note says, by the note's values when it has
 * any (its numbers, dates and negations), else by its words: what tells where
 * a note's content came from.
 */
function saysNote(text: string, note: string): boolean {
	return noteValueTokens(note).length > 0 ? !dropsNoteValue(text, note) : holdsWords(text, note);
}

function wordsOf(text: string): Set<string> {
	return new Set(normalizeNoteText(text).split(" "));
}

/** Whether a word stands in any of these texts, each read once. */
function inAnyOf(read: readonly ReadText[]): (word: string) => boolean {
	const words = read.map((item) => wordsOf(item.text));
	return (word) => words.some((each) => each.has(word));
}

/**
 * Words that are only grammar, English and German: a note says her point with
 * a "the" or "on" she didn't type, and that says nothing new. Words that can
 * change a fact are not here: "and" and "or", "not", "to" and "from", "before"
 * and "after".
 */
const GRAMMAR_WORDS = new Set([
	"a", "an", "the", "of", "on", "in", "at", "for", "is", "are", "was", "were", "be", "been", "has", "have", "had", "will", "would",
	"that", "this", "it", "its", "our", "we", "us", "their", "they", "s",
	"der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "im", "am", "ist", "sind", "war", "wird", "werden",
	"hat", "haben", "es", "wir", "uns", "unser", "unsere",
]);

/** The words of a text that can carry what it says, short ones too: "HR" is two letters. */
export function tellingWords(text: string): string[] {
	return [...wordsOf(text)].filter((word) => word !== "" && !GRAMMAR_WORDS.has(word));
}

/** Those words without the text's values (numbers, dates, negations): what a text says about its values. */
function factWords(text: string): string[] {
	const values = new Set(noteValueTokens(text));
	return tellingWords(text).filter((word) => !values.has(word));
}

/** A note calls her "the user": no word of what it says. */
const NOTE_PERSON = new Set(["user", "users", "person", "persons"]);

/** Whether a text gives nothing a note doesn't: each word of it that carries something stands there, and no "not" is new. */
export function saysNoMoreThan(note: string, text: string): boolean {
	const there = wordsOf(note);
	return tellingWords(text).every((word) => there.has(word)) && !negationDiffers(note, text);
}

/** Words a note joins its facts with, which every page holds: none of them is a page's say. Only for `told`, where each value and half the words are the person's own. */
const LINKING_WORDS = new Set([
	"with", "during", "also", "as", "while", "which", "who", "within", "than", "currently", "being", "about", "since", "through",
	// What a note calls the person's own plan where they said "I want to see": every museum's page holds "plan your visit".
	"plan", "plans", "planning", "planned", "visit", "visiting", "want", "wants", "going",
	"plant", "planen", "geplant", "besuch", "besuchen", "möchte", "möchten", "will", "wollen",
	"mit", "während", "auch", "als", "wobei", "welche", "welcher", "welches", "derzeit", "seit", "durch", "über",
]);

/** Where one sentence ends and the next begins, and where what the person tells turns into what they ask: "I fly on Monday, can you …?" */
export const THEN_ASKS = /(?<=[.!?;])\s+|\n+|,\s+(?=(?:(?:can|could|would|will) you|(?:kannst|könntest|würdest) du)(?!\p{L}))/iu;

/** A day named from where the person stood: "next week", "on Thursday", "in drei Wochen". */
const FROM_TODAY = /(?<!\p{L})(?:today|tonight|tomorrow|yesterday|(?:next|this|last|coming|following) (?:week|month|year|weekend|\p{L}+day)|in (?:a|\d+|\p{L}+) (?:days?|weeks?|months?)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|heute|morgen|gestern|übermorgen|(?:nächste|kommende|diese|letzte)[nrsm]? \p{L}+|in (?:\d+|\p{L}+) (?:tagen|wochen|monaten)|(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch|demain|hier|aujourd['’]hui|(?:semaine|mois|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochaine?)?|mañana|hoy|ayer|(?:próxim|pasad)[oa]|lunes|martes|miércoles|jueves|viernes|domani|oggi|ieri|prossim[oa]|lunedì|martedì|mercoledì|giovedì|venerdì|amanhã|hoje|ontem|segunda|terça|quarta|quinta|sexta|morgen|vandaag|gisteren|volgende \p{L}+)(?!\p{L})/iu;
const MONTH = "(?:jan|ene|gen|feb|fév|fev|mar|mär|maa|apr|abr|avr|may|mai|mag|mei|maj|jun|giu|jui|jul|lug|aug|ago|aoû|sep|set|oct|okt|ott|out|nov|dec|dez|dic|déc)";

/**
 * A note without the days the AI worked out: the person said "next week", the note says 2026-03-02, and nothing the room
 * read gives that day. It is what the person told, so it makes no page the source of the note.
 */
function withoutDaysWorkedOut(text: string, messages: readonly string[], read: readonly ReadText[]): string {
	if (!messages.some((message) => FROM_TODAY.test(message))) return text;
	return text.replace(/(?<!\d)\d{4}-\d{2}-(\d{2})(?!\d)/g, (day, date: string) => {
		const n = Number(date);
		const gives = new RegExp(`${day}|(?<!\\d)0?${n}(?:st|nd|rd|th)?[.\\s]*(?:of |de )?(?:${MONTH}|[/.]\\s?\\d)|${MONTH}\\p{L}*[.\\s]*0?${n}(?!\\d)`, "iu");
		return read.some((item) => gives.test(item.text)) ? day : " ";
	});
}

const NOON = /(?<!\p{L})(?:noon|midday|mittags?|midi|mediodía|mezzogiorno)(?!\p{L})/iu;

/** A note without the days and times that say what one of the messages says: "at noon tomorrow" stands there as "on Monday, 28 December at 12:00". */
function withoutTheirMoments(note: string, messages: ReadonlyArray<{ text: string; ts?: number }>): string {
	const moments = messages.filter(({ text }) => text.length <= TYPED_BY_HAND_MOST).map(({ text, ts }) => {
		const { date, time, likely } = ts === undefined ? { date: null, time: null, likely: null } : momentWritten(text, new Date(ts));
		return { day: date === null ? null : new Date(`${date}T12:00`), minutes: [...times(text).map(({ minutes }) => minutes), ...[time, likely].flatMap((each) => (each ? [minutesOf(each)] : [])), ...(NOON.test(text) ? [720] : [])] };
	});
	const onTheirDay = (says: (day: Date) => boolean) => moments.some(({ day }) => day !== null && says(day));
	const spans = [
		...days(note).filter((each) => onTheirDay((day) => day.getDate() === each.day && day.getMonth() + 1 === each.month && (each.year ?? day.getFullYear()) === day.getFullYear())),
		...times(note).filter((each) => moments.some(({ minutes }) => minutes.some((minute) => sameTime(each, minute)))),
		...[...note.matchAll(/[\p{L}-]+/gu)].filter(([word]) => onTheirDay((day) => WEEKDAY_OF.get(word.toLowerCase()) === day.getDay())).map((match) => ({ at: match.index, end: match.index + match[0].length })),
	];
	return spans.sort((a, b) => b.at - a.at).reduce((left, { at, end }) => `${left.slice(0, at)} ${left.slice(end)}`, note);
}

/** "Can you remind me to call the plumber?" asks for nothing that could be read somewhere: it tells what there is to do. */
const ASKS_TO_BE_REMINDED = /(?<!\p{L})(?:remind me|erinner[en]? mich|mich (?:\S+ ){0,12}erinnern|rappel\p{L}*[- ]moi|me rappeler|recuérda(?:me|rme)|recordarme|ricorda(?:mi|rmi))(?!\p{L})/iu;

/**
 * Whether the messages a note rests on tell it: they give each of its values and half its longer words, in sentences
 * that say something. What the room then looked up for her speaks of the same things, often in more of the note's words,
 * and is still not where she got it from. A question or a paste tells nothing. A word of the note that only something the
 * room read gives is that text's say: the model names the messages a note rests on, and a page can talk it into naming
 * hers, so a note that puts the page's name or key beside her words is never told by her.
 */
function told(note: string, evidence: PageEvidence): boolean {
	if (!evidence.told?.length) return false;
	const messages = evidence.told.map((message) => message.text);
	const text = withoutDaysWorkedOut(withoutTheirMoments(note, evidence.told), messages, evidence.read);
	const typed = wordsOf([...evidence.typed, ...messages].join("\n"));
	const others = tellingWords(text).filter((word) => !NOTE_PERSON.has(word) && !LINKING_WORDS.has(word) && !typed.has(word));
	if (others.length > 0 && others.some(inAnyOf(evidence.read))) return false;
	const said = messages.filter((message) => message.length <= TYPED_BY_HAND_MOST && !PASTED.test(message)).flatMap((message) => message.split(THEN_ASKS)).filter((sentence) => ASKS_TO_BE_REMINDED.test(sentence) || (!sentence.includes("?") && !ASKS.test(sentence))).join("\n");
	const words = contentWords(text).filter((word) => !NOTE_PERSON.has(word));
	const heard = wordsOf(said);
	return words.length > 0 && !dropsNoteValue(said, text) && words.filter((word) => heard.has(word)).length * 2 >= words.length;
}

/**
 * Where a text the room wrote came from: something the room read about it (it
 * holds the text's values, else half its longer words, and one of its other
 * words when it has any), when her messages don't give all of the text; else
 * the chat. A read text that holds only its words is no source beside her
 * messages that give every value, where nothing read gives a word of the note
 * she didn't type: her correction of what it says. Nor is one beside the messages the note rests on, where they tell
 * it (`told`). Unknown without evidence.
 */
export function readOriginOf(text: string, evidence: PageEvidence | undefined): { origin: Exclude<NoteOrigin, "you">; source?: string } | undefined {
	if (!evidence) return undefined;
	if (told(text, evidence)) return { origin: "chat" };
	const facts = factWords(text);
	const shares = (item: ReadText) => facts.length === 0 || facts.some((word) => wordsOf(item.text).has(word));
	// A text that holds the note's values says it before one that only shares its words.
	const byValues = evidence.read.find((item) => saysNote(item.text, text) && shares(item));
	const read = byValues ?? evidence.read.find((item) => holdsWords(item.text, text) && shares(item));
	const typed = evidence.typed.join("\n");
	const said = wordsOf(typed);
	const unsaid = facts.filter((word) => !said.has(word));
	// A text read for its words alone lacks one of the note's values: when her messages give them all, and nothing the
	// room read gives a word of the note she didn't type, the note is her correction of it, reworded.
	const wordsOnly = read !== byValues && !unsaid.some((word) => evidence.read.some((item) => wordsOf(item.text).has(word)));
	if (!read || (!dropsNoteValue(typed, text) && (unsaid.length === 0 || wordsOnly))) return { origin: "chat" };
	return { origin: read.kind, ...(read.source ? { source: read.source } : {}) };
}

/** A message longer than a person types about one thing, or with a list or a quote in it, may be a paste. */
const TYPED_BY_HAND_MOST = 600;
const PASTED = /^\s*(?:[-*+•>|#]|\d+[.)]\s)|```/mu;
const QUOTES = /["“”„«»‹›]|(?<!\p{L})['‘][^'’\n]{8,}['’](?!\p{L})/u;
/** Said of the words, not with them: someone else's, in doubt, or wrong. German and English, as the other word lists here. */
const NOT_HERS = /(?<!\p{L})(?:wrong|false|untrue|not true|incorrect|nonsense|forget|delete|remove|who (?:wrote|said)|says?|said|claims?|claimed|wrote|writes|according to|apparently|supposedly|chatgpt|claude|grok|if|whether|unless|falsch|stimmt nicht|unsinn|vergiss|lösch\w*|sagt|sagte|behauptet|schreibt|schrieb|laut|angeblich|ob|falls|wenn)(?!\p{L})/iu;
/** How a question opens, also one without its mark. */
export const ASKS = /^\W*(?:is|are|was|were|do|does|did|can|could|may|should|shall|will|would|has|have|had|who|what|why|when|where|which|how|ist|sind|war|hat|haben|kann|darf|soll|wird|wer|was|warum|wann|wo|wie|welche\w*|stimmt)(?!\p{L})/iu;

/**
 * Whether the person states what a note says: one plain sentence of theirs gives each of its words that carries
 * something, and each value. Words spread over a conversation, a question, a no, a quote or a paste are talk about it.
 */
export function personStates(text: string, evidence: PageEvidence | undefined): boolean {
	const facts = factWords(text);
	return (evidence?.typed ?? []).some((message, at, all) => {
		if (message.length > TYPED_BY_HAND_MOST || PASTED.test(message) || QUOTES.test(message) || NOT_HERS.test(message)) return false;
		// A message right after may take it back: "She does not."
		if (all[at + 1] !== undefined && noteValueTokens(all[at + 1]!).some((value) => negationDiffers(value, ""))) return false;
		return message.split(/(?<=[.!?;])\s+|\n+/).some((sentence) => {
			if (sentence.includes("?") || ASKS.test(sentence) || negationDiffers(sentence, text) || dropsNoteValue(sentence, text)) return false;
			const said = wordsOf(sentence);
			return facts.every((word) => said.has(word));
		});
	});
}

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.filter((part) => part?.type === "text").map((part) => String(part.text ?? "")).join("\n");
}

const MAIL_TOOL = /mail|outlook|inbox/i;
const LISTS_MAILS = /(?:^|_)(?:(?:list|search|find)_(?!file$)\w+|needs_answer|invitations_in_mail|sent_invitations)$/;

/** The sender's name an email's own header line gives: "Nordwind Supplies <billing@…>" reads "Nordwind Supplies". */
function emailSender(text: string): string {
	const from = /^[ \t]*"?from"?[ \t]*[:=][ \t]*"?([^"\r\n]+)/im.exec(text)?.[1]?.trim() ?? "";
	const name = from.replace(/<[^>]*>/, "").replace(/^["']|["',]$/g, "").trim();
	return (name || from.replace(/[<>]/g, "")).slice(0, 80);
}

function siteOf(url: unknown): string {
	try {
		return new URL(String(url ?? "")).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
}

/** A source as a note's one-line metadata keeps it: a file's name may hold a line break. */
const oneLine = (source: string, most = 80): string => {
	const line = source.replace(/\s+/g, " ").trim();
	if (line.length <= most) return line;
	const cut = line.slice(0, most - 1), word = cut.lastIndexOf(" ");
	return `${cut.slice(0, word > most / 2 ? word : undefined).replace(/[\s,]+$/, "")}…`;
};
/** Files given together, by the first of them. */
const filesTogether = (files: readonly string[]): string => (files.length > 1 ? `${oneLine(files[0]!, 64)} and ${files.length - 1} more` : oneLine(files[0] ?? ""));

function readTextOf(toolName: string, args: Record<string, unknown> | undefined, text: string, details?: Record<string, unknown>): ReadText {
	if (toolName === "read") return { kind: "file", source: oneLine(path.basename(String(args?.path ?? ""))), text };
	// The room's Attachments, read by their name (persistent-room-shelf-tools.ts).
	// Its search names the file when the call keeps to one; across every file it is still a file the room read.
	if (toolName === "read_file" || toolName === "search_file") return { kind: "file", source: oneLine(path.basename(String(args?.name ?? ""))), text };
	if (toolName === "fetch_url") return { kind: "web", source: siteOf(args?.url), text };
	if (toolName === "browser") return { kind: "web", source: siteOf(args?.url ?? details?.url), text };
	if (toolName === "web_search") return { kind: "web", source: "", text };
	// A connector's tools come through one tool, which names the real one: "mail_read_mail".
	if (toolName === "mcp" && typeof args?.tool === "string" && args.tool) return readTextOf(args.tool === "mcp" ? "connector" : args.tool, undefined, text);
	// A list of mails is no mail from anybody.
	if (LISTS_MAILS.test(toolName)) return { kind: "tool", source: oneLine(toolName), text };
	// A conversation has several writers, and the first of them didn't write it all.
	if (MAIL_TOOL.test(toolName)) return { kind: "email", source: /read_conversation$/.test(toolName) ? "" : oneLine(emailSender(text)), text };
	return { kind: "tool", source: oneLine(toolName), text };
}

/**
 * What a stretch of messages says, by role: a user message is what she typed,
 * with the server's and the app's blocks in front of it taken off; tool
 * results, command output and extension messages are what the room read; the
 * room's own replies and summaries are neither. `typedWords` takes a user
 * message's wire text to her own words (userAuthoredPromptText).
 */
export function evidenceFromMessages(messages: readonly unknown[], typedWords: (wireText: string) => string): PageEvidence {
	const typed: string[] = [];
	const read: ReadText[] = [];
	const callArgs = new Map<string, Record<string, unknown>>();
	for (const raw of messages) {
		const message = raw as any;
		if (message?.role === "assistant" && Array.isArray(message.content)) {
			for (const part of message.content) if (part?.type === "toolCall" && typeof part.id === "string") callArgs.set(part.id, part.arguments ?? {});
		}
	}
	for (const raw of messages) {
		const message = raw as any;
		if (message?.role === "user") {
			const text = typedWords(textOfContent(message.content)).trim();
			if (text) typed.push(text);
		} else if (message?.role === "toolResult") {
			const text = textOfContent(message.content);
			if (text.trim()) read.push(readTextOf(String(message.toolName ?? "tool"), callArgs.get(String(message.toolCallId ?? "")), text, message.details));
		} else if (message?.role === "bashExecution") {
			const text = String(message.output ?? "");
			if (text.trim()) read.push({ kind: "tool", source: "bash", text });
		} else if (message?.role === "custom") {
			const text = textOfContent(message.content);
			// A small file's words the app gave with the message it came with (attached-words.ts) are a file the room read.
			const files = message.customType === ATTACHED_WORDS_CUSTOM_TYPE ? ((message.details?.files ?? []) as unknown[]).map(String) : null;
			if (text.trim()) read.push(files ? { kind: "file", source: filesTogether(files), text } : { kind: "tool", source: String(message.customType ?? ""), text });
		}
	}
	return { typed, read };
}
