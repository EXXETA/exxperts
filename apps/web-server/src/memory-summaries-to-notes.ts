// The summaries Remember saved before the room learned by itself become notes,
// once per room, with no click: behind the first answer to a message of hers,
// on the model that answered it. Rooms nobody writes in keep theirs and cost
// nothing.
//
// One summary at a time, oldest first. The room's everyday learner reads it as
// it reads a chat (memory-learn.ts learnCallOver): its passages are lines
// marked as the summary's, on its day, read in the parts one call holds, each
// beside the notes closest to it. The learn's own judging writes the notes
// (applyLearnOps): older never replaces newer, a change to a note of hers or a
// pinned one stands beside it, a summary never takes a note away (one exception:
// a step of an old to-do, or of a note a reply asked to remove, that the batch's
// question settles leaves for Archived notes), and a note she deleted is not
// written again. A newer word set beside an older free note
// takes its place, and a sentence a change cut comes back, unless the change, or the batch's one question on such
// sentences (askSettled), names it settled by a later line it quotes: then it goes to Archived notes. What the notes leave of
// the summary goes to Archived notes as it stands: a passage no reply read in
// three paid calls in all (two with her first message, one with the next), one
// no note rests on, and one with a value no live note says. One save per
// summary takes its notes in and that summary out, only while it is still there
// word for word. Then the room's old notes are rewritten, a few a call, each
// rewrite judged against the note it comes from. One line in the chat, put
// there when the move starts and changed once the whole room is done; Undo
// takes the whole move back, and the room never moves them again by itself.
//
// A provider that never took a call is no try: the move stays owed and goes
// on at the next answer, from what is on disk.
//
// File: <room>/runtime/summaries-to-notes.json =
//   { "schemaVersion": 2, "moveId": string, "summaries": { <key>: { "state", "calls", "model", "code", "unreadCalls"? } },
//     "oldDone": [<note id>], "oldCalls"?: number, "oldBack"?: number, "oldNotes"?: "done", "lineOwed"?: true }  or  { "schemaVersion": 2, "done": true }
// Ids, states and counts, never her words. Desktop only.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { recentContextSessions, recentContextWithout, type AbsorbRecentContextSession } from "./absorb-consolidation.js";
import { applyFoldOps, decideFoldOps, readFoldOp } from "./absorb-ops.js";
import { readPageEvidence } from "./absorb-run.js";
import { groupWords, noteWordsOnly, summaryGroups, type SummaryGroup } from "./absorb-summary.js";
import { applyNoteChangesLocked, runChangeRowsOf } from "./memory-apply.js";
import { tellMemoryChanged } from "./memory-changed-frame.js";
import { readChangeSaves, type ChangeSave } from "./memory-changes.js";
import { withRoomSaveLock } from "./memory-commit.js";
import { SAYS_NO } from "./says-no.js";
import { classifyNotePair, noteRepeatValues, noteWordsWithin, sameByWords } from "./memory-duplicates.js";
import { localDay, cloneDocument, findEntryLocation, formatEntryId, listAreas, MEMORY_ACTIVE_ITEMS_TOPIC, MEMORY_GENERAL_TOPIC, parseMemoryDocument, renderMemoryDocument, type MemoryDocument, type MemoryEntry } from "./memory-entries.js";
import { loadMemoryDocument, readArchive, type MemoryArchiveAppend } from "./memory-entries-store.js";
import { applyLearnOps, chatLearnRecord, chatRowTokens, LEARN_PART_TOKENS, oldNotesReadTokens, summaryPartTokens, errorForLog, free, hersOf, learnCallOver, learnPartsOver, learnWaits, lineIdOf, memoryRunWorks, notTaken, queueRoomMemoryRun, withinBudget, withLearnStop, type ChatRow, type JournalOp, type LearnOpsInput } from "./memory-learn.js";
import { DATE_FORMS, LEARN_CLOSEST_NOTES_TOKENS, LEARN_INSTRUCTIONS_TOKENS, LEARN_OUTPUT_LIMIT_TOKENS, monthOf, MOVE_TRIGGER, newerWordsPrompt, NOTE_LIMIT_CHARS, readSettledVerdicts, settledPrompt, SETTLED_TRIGGER, type SettledStep, noteMatcher, notesMatching, oldNotesPrompt, overLimit, sentencesIn, readLearnOps, shortenPrompt, withShorterNotes, type LearnNoteInView, type LearnOp, type WordsOp } from "./memory-learn-prompt.js";
import { holdsSecret, SECRET_MASK } from "./memory-learn-mask.js";
import { placeByCode } from "./memory-placement.js";
import { parseNoteParts } from "./note-provenance.js";
import { memoryOn } from "./memory-switch.js";
import { isSharedServer } from "./server-hooks.js";
import { classifyModelFailure } from "./model-call-causes.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { roomChangeCountAtStart, roomChangeCountMoved } from "./room-change-count.js";
import { insertRoomChangeLine, openConversation, roomChangeLineItem, updateRoomChangeLine } from "./room-change-line.js";
import { settleRoom } from "./room-settle.js";
import { estimateTokens, memoryThinking, PROMPT_OUTPUT_RESERVE_TOKENS, promptRealTokenBudget, promptTokenBudget } from "./token-estimate.js";
import { createRoomModelCatalog } from "./room-models.js";
import { readRoomChange, type RoomChange, type ThreadItem } from "./thread-items-by-id.js";
import { learnStartDay } from "./memory-update-pass.js";

/** Newer-words calls in flight at once; a rate refusal drops the run, which goes on at a later answer. The old notes' reads all go at once, and each rate refusal there takes one away. */
const NEWER_WORDS_IN_FLIGHT = 10;
/** How much the model thinks on a summary's call (memoryThinking). */
const summariesThinking = (model: Ctx["model"]): { thinking?: "low" } => (memoryThinking(model) ? { thinking: "low" } : {});
/** How much the model thinks on an old notes' call: a rewrite in the room's own words needs little. */
const OLD_NOTES_THINKING: "low" | "off" | undefined = "low";
/** The first summaries saved before batches are read side by side: until then each batch waits for the one before, so a model that can read none pays for one batch at a time. */
const TRIAL_SUMMARIES = 2;
/** Today as a note's saved day: the UTC day, the calendar the memory file and learnStartDay keep. */
const savedToday = () => localDay();
/** A summary with no date is older than any note. */
const UNDATED = "0001-01-01";
const EMPTY_REPLY = "the saved summaries worker produced no text";

type Summary = AbsorbRecentContextSession;
/** A summary's key as memory's rows name it (memory-changes.ts pagesOf). */
const keyOf = (summary: Summary) => summary.checkpointId ?? summary.id;

// --- the room's record --------------------------------------------------------------

interface SummaryRecord {
	/** pending: its notes not saved yet; saved: all from the model; split: some split by code; gone: it left memory some other way. */
	state: "pending" | "saved" | "split" | "gone";
	calls: number;
	/** Its bullets a model's reply covered, and the notes split by code. */
	model: number;
	code: number;
	/**
	 * Paid calls of its read that brought back no reply it could read, across her messages and a change of model: at
	 * UNREAD_CALLS its lines are left out to Archived notes. Counted before each call and taken back when the reply reads,
	 * for a stop, or when the provider never took the call, so a kill during a call counts it; kept when its batch is
	 * undone.
	 */
	unreadCalls?: number;
}

/** The most paid calls a summary no reply can read costs: two with her first message, one with the next. */
const UNREAD_CALLS = 3;

interface Progress {
	moveId: string;
	summaries: Record<string, SummaryRecord>;
	/** Old notes sent for a rewrite already, by id: each is sent once. */
	oldDone: string[];
	/** The calls its old notes take, counted as the move starts: moveProgressOf counts against it. */
	oldCalls?: number;
	/** The calls of old notes come back, of oldCalls. */
	oldBack?: number;
	oldNotes?: "done";
	/**
	 * Each note's day as the move started (dayOf), by id: a piece the rewrite splits off a note keeps it, never a day a
	 * save of the move stamped on the note since.
	 */
	daysAtStart?: Record<string, string>;
	/** Every step is done: the line is owed before the record says done. */
	lineOwed?: true;
	/** The first step is done: the app's own starter item is out (starterOut). Named so since it once made the room's open items notes. */
	itemsAsNotes?: true;
}

type Read = { kind: "none" } | { kind: "done" } | { kind: "unreadable" } | { kind: "moving"; progress: Progress };

function progressFile(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "summaries-to-notes.json");
}

const STATES = new Set(["pending", "saved", "split", "gone"]);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isDays = (value: unknown): value is Record<string, string> => typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((day) => typeof day === "string");

/** A record that is there and can't be read is unreadable, and the update starts over (convert). A first version's record that is not done starts again. */
function readProgress(agentId: string): Read {
	let text: string;
	try {
		text = fs.readFileSync(progressFile(agentId), "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? { kind: "none" } : { kind: "unreadable" };
	}
	try {
		const parsed = JSON.parse(text);
		if (parsed?.schemaVersion === 1 && Number.isInteger(parsed.tries)) return parsed.done === true ? { kind: "done" } : { kind: "none" };
		if (parsed?.schemaVersion !== 2) return { kind: "unreadable" };
		if (parsed.done === true) return { kind: "done" };
		const summaries: Record<string, SummaryRecord> = {};
		for (const [key, value] of Object.entries(parsed.summaries ?? {})) {
			const record = value as Record<string, unknown>;
			if (!STATES.has(String(record?.state)) || ![record.calls, record.model, record.code].every(isCount)) return { kind: "unreadable" };
			summaries[key] = { state: record.state as SummaryRecord["state"], calls: record.calls as number, model: record.model as number, code: record.code as number, ...(isCount(record.unreadCalls) ? { unreadCalls: record.unreadCalls } : {}) };
		}
		if (typeof parsed.moveId !== "string" || !Array.isArray(parsed.oldDone)) return { kind: "unreadable" };
		return { kind: "moving", progress: { moveId: parsed.moveId, summaries, oldDone: parsed.oldDone.filter((id: unknown) => typeof id === "string"), ...(isCount(parsed.oldCalls) ? { oldCalls: parsed.oldCalls } : {}), ...(isCount(parsed.oldBack) ? { oldBack: parsed.oldBack } : {}), ...(parsed.oldNotes === "done" ? { oldNotes: "done" as const } : {}), ...(isDays(parsed.daysAtStart) ? { daysAtStart: parsed.daysAtStart } : {}), ...(parsed.lineOwed === true ? { lineOwed: true as const } : {}), ...(parsed.itemsAsNotes === true ? { itemsAsNotes: true as const } : {}) } };
	} catch {
		return { kind: "unreadable" };
	}
}

function writeProgress(agentId: string, progress: Progress | "done"): void {
	const file = progressFile(agentId);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify(progress === "done" ? { schemaVersion: 2, done: true } : { schemaVersion: 2, ...progress })}\n`);
}

const isConversion = (save: ChangeSave) => save.kind === "chat-learn" && save.record?.trigger === "summaries";
const savesOfMove = (agentId: string, moveId: string) => readChangeSaves(createPersistentAgentInstance(agentId)).filter((save) => isConversion(save) && save.record.lineId === lineIdOf(moveId));
const undoneWhole = (saves: readonly ChangeSave[], save: ChangeSave) => saves.some((candidate) => candidate.record?.kind === "undo" && candidate.record.undoneSaveId === save.saveId && candidate.record.undoneNote === undefined);
/** Her Undo took the move back: it never runs again by itself. */
function moveUndone(agentId: string, moveId: string): boolean {
	const saves = readChangeSaves(createPersistentAgentInstance(agentId));
	return saves.some((save) => isConversion(save) && save.record.lineId === lineIdOf(moveId) && undoneWhole(saves, save));
}

/**
 * The conversations the room's moves took out of Recent Context, by the checkpoint id of their Remember: each summary a
 * save of a move holds, while no Undo took that save back whole. The room's search reads them as past conversations
 * (memory-search-sources.ts).
 */
export function movedConversations(agentId: string): Set<string> {
	const saves = readChangeSaves(createPersistentAgentInstance(agentId));
	const moved = new Set<string>();
	for (const save of saves) {
		if (!isConversion(save) || undoneWhole(saves, save)) continue;
		const run = save.record.run;
		for (const key of Array.isArray(run?.keys) ? run.keys : [run?.summary]) if (typeof key === "string") moved.add(key);
	}
	return moved;
}

// --- what waits -------------------------------------------------------------------------

/** The room's waiting summaries, oldest first; none where two share a key, since a save could not tell them apart. */
function waitingIn(doc: MemoryDocument): Summary[] {
	const summaries = recentContextSessions(doc.recentContext);
	if (new Set(summaries.map(keyOf)).size !== summaries.length) return [];
	return summaries.map((summary, at) => ({ summary, at })).sort((a, b) => a.summary.date.localeCompare(b.summary.date) || a.at - b.at).map(({ summary }) => summary);
}

const readMemory = (agentId: string) => loadMemoryDocument(agentId, { migrate: "in-memory" }).doc;

/** The day a note's text is from, as far as anything says: a note nothing dated is older than every summary. */
const dayOf = (entry: Pick<MemoryEntry, "learned" | "updated" | "from" | "saved">) => entry.learned ?? entry.updated ?? (entry.from ? entry.saved : "");

const grounds = new WeakMap<Summary, ReturnType<typeof readGround>>();
/** Where a summary's words came from: its conversation, as far as it can still be read. Read once a run. */
function groundOf(agentId: string, summary: Summary) {
	const known = grounds.get(summary) ?? readGround(agentId, summary);
	grounds.set(summary, known);
	return known;
}

function readGround(agentId: string, summary: Summary) {
	const evidence = readPageEvidence(agentId, summary);
	const parts = summary.conversationId && summary.parts ? summary.parts.map((part) => ({ conversationId: summary.conversationId!, ...part })) : undefined;
	return { ...(evidence ? { evidence } : {}), ...(parts?.length ? { parts } : {}) };
}

/** Whether words say no more than a note she deleted: nothing writes those again, neither the model's notes nor the split ones. */
function deletedByHer(agentId: string): (words: string) => boolean {
	const deleted = readArchive(agentId).filter((row) => row.why === "user").map((row) => row.text);
	return (words) => /[\p{L}\p{N}]/u.test(words) && deleted.some((text) => sameByWords(words, text) && noteWordsWithin(words, text));
}

// --- the values a note says ----------------------------------------------------------------

type DateValue = { kind: "date"; label: string; y?: number; m: number; d?: number };
type Value = DateValue | { kind: "number"; label: string; key: string; currency?: string } | { kind: "name" | "code"; label: string; key: string } | { kind: "time"; label: string; minutes: number };
type Known = { dates: DateValue[]; times: Set<number>; numbers: Map<string, Set<string | undefined>>; text: string };
// A time of day, on the clock or with am and pm: 7:00, 07:00 and 7am are one time, and so are 19:30 and 7.30 pm.
const CLOCK = /(?<![\d.,:])(\d{1,2}):(\d{2})(?:\s?([ap])\.?\s?m\.?(?![\p{L}]))?(?![\d\p{L}])/giu;
const AM_PM = /(?<![\d.,:])(\d{1,2})(?:\.(\d{2}))?\s?([ap])\.?\s?m\.?(?![\p{L}])/giu;
const minutesOf = (hour: string, minute: string | undefined, half: string | undefined): number | undefined => {
	const [h, m] = [Number(hour), Number(minute ?? 0)];
	if (m > 59 || h > (half ? 12 : 24)) return undefined;
	return ((half ? (h % 12) + (half.toLowerCase() === "p" ? 12 : 0) : h) % 24) * 60 + m;
};
// A number written as a word, as rooms in English and German write small and round ones: it says the number.
const NUMBER_WORDS: Record<string, number> = Object.fromEntries([
	..."one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ").map((word, at) => [word, at + 1]),
	..."thirty forty fifty sixty seventy eighty ninety".split(" ").map((word, at) => [word, (at + 3) * 10]),
	..."eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig".split(" ").map((word, at) => [word, at + 1]),
	..."dreißig vierzig fünfzig sechzig siebzig achtzig neunzig".split(" ").map((word, at) => [word, (at + 3) * 10]),
	["hundred", 100], ["hundert", 100], ["thousand", 1000], ["tausend", 1000],
]);
const NUMBER_WORD = new RegExp(`(?<![\\p{L}])(${Object.keys(NUMBER_WORDS).join("|")})(?![\\p{L}])`, "giu");
// A number with its thousands marks or without, or in thousands: 1,420, 1'420, 1.420, 1420 and 1.42k are one number; 237.60 and 1,5 keep their decimals.
const NUMBER = /(?<![\w])\d{1,3}(?:[,.'’]\d{3})+(?![\d])(?:[.,]\d{1,2}(?!\d))?|(?<![\w])\d+(?:[.,]\d+)?k?(?![\w])/gi;
// A currency beside an amount, before it or after it, in the ways rooms write it; its one name.
const CURRENCY_BEFORE = /(?:^|[^\p{L}])(CHF|SFr\.?|Fr\.|EUR|USD|US\$|GBP|€|\$|£)\s*$/iu;
const CURRENCY_AFTER = /^\s*(CHF|francs?|Fr\.|EUR|euros?|€|USD|dollars?|GBP|£)(?![\p{L}])/iu;
const currencyOf = (word: string | undefined): string | undefined => {
	const name = word?.toLowerCase().replace(/\.$/, "");
	if (!name) return undefined;
	if (["chf", "sfr", "fr", "franc", "francs"].includes(name)) return "CHF";
	if (["eur", "€", "euro", "euros"].includes(name)) return "EUR";
	if (["usd", "us$", "$", "dollar", "dollars"].includes(name)) return "USD";
	if (["gbp", "£"].includes(name)) return "GBP";
	return undefined;
};
const numberKey = (raw: string): string => {
	const thousands = /k$/i.test(raw);
	const digits = raw.replace(/k$/i, "");
	const grouped = /^(\d{1,3}(?:[,.'’]\d{3})+)(?:[.,](\d{1,2}))?$/.exec(digits);
	const value = Number(grouped ? `${grouped[1].replace(/[,.'’]/g, "")}${grouped[2] ? `.${grouped[2]}` : ""}` : digits.replace(",", "."));
	return String(Math.round(value * (thousands ? 1000 : 1) * 100) / 100);
};
// A code: letters and digits together, alone or in groups joined by a dash or a slash (CIM-88-20931, NL-PS-7714,
// AB123456); never an ordinal (31st). Digits alone (a phone number, 60/10/30) are its numbers, each a value.
const CODE = /(?<![\p{L}\p{N}])[\p{L}\p{N}]+(?:[-/][\p{L}\p{N}]+)*(?![\p{L}\p{N}])/gu;
const isCode = (token: string) => /\d/.test(token) && /\p{L}/u.test(token) && !/^\d+(?:st|nd|rd|th|k)$/i.test(token);
/** A name as two texts compare it: no capitals, no possessive. */
const nameKey = (name: string) => name.toLowerCase().replace(/['’]s\b|s['’](?![\p{L}\p{N}])/gu, "").trim();

/**
 * The values a text says, each alone: each date as day, month and year (`31 October 2026`, `31.10.2026`, `Oct 31, 2026`
 * and `2026-10-31` are one date), each number whatever its thousands marks (1.4k, 1,400 and 1400 are one), and each name. The
 * same values in another layout are the same values; a year given to a month, or a digit changed, is a new one. An
 * amount carries its currency (CHF 3,640, 3,640 francs and Fr. 3'640 are one amount; 3,640 euros another); other units
 * are no part of a value: 12 km and 12 miles say the same number. A currency beside a word is no part of a name. A code
 * (a policy, account or customer number) is a value whole, beside the numbers in it.
 */
function valuesIn(text: string): Value[] {
	const values: Value[] = [];
	let rest = text;
	for (const { form, read } of DATE_FORMS) {
		rest = rest.replace(form, (...args) => {
			const match = args.slice(0, -2) as unknown as RegExpExecArray;
			const { y, m, d } = read(match);
			const month = typeof m === "number" ? m : Number(m);
			const day = d === undefined ? undefined : Number(d);
			if (!month || month > 12 || (day !== undefined && (day < 1 || day > 31))) return match[0];
			values.push({ kind: "date", label: match[0].trim(), y: y === undefined ? undefined : Number(y.length === 2 ? `20${y}` : y), m: month, d: day });
			return " ";
		});
	}
	for (const form of [CLOCK, AM_PM]) {
		rest = rest.replace(form, (whole, hour: string, minute: string | undefined, half: string | undefined) => {
			const minutes = minutesOf(hour, minute, half);
			if (minutes === undefined) return whole;
			values.push({ kind: "time", label: whole.trim(), minutes });
			return " ";
		});
	}
	for (const match of rest.matchAll(NUMBER)) {
		const at = match.index ?? 0;
		const currency = currencyOf(CURRENCY_BEFORE.exec(rest.slice(Math.max(0, at - 8), at))?.[1] ?? CURRENCY_AFTER.exec(rest.slice(at + match[0].length, at + match[0].length + 12))?.[1]);
		values.push({ kind: "number", label: match[0], key: numberKey(match[0]), currency });
	}
	for (const [token] of rest.matchAll(CODE)) if (isCode(token)) values.push({ kind: "code", label: token, key: token.toLowerCase() });
	for (const value of noteRepeatValues(text)) {
		if (/\d/.test(value)) continue;
		const name = value.split(/\s+/).filter((word) => currencyOf(word) === undefined).join(" ");
		if (name.length >= 2) values.push({ kind: "name", label: name, key: nameKey(name) });
	}
	return values;
}

function knownIn(text: string): Known {
	const values = valuesIn(text);
	const numbers = new Map<string, Set<string | undefined>>();
	const said = (key: string, currency: string | undefined) => numbers.set(key, (numbers.get(key) ?? new Set()).add(currency));
	for (const value of values) if (value.kind === "number") said(value.key, value.currency);
	for (const match of text.matchAll(NUMBER_WORD)) {
		const end = (match.index ?? 0) + match[0].length;
		said(String(NUMBER_WORDS[match[1].toLowerCase()]), currencyOf(CURRENCY_AFTER.exec(text.slice(end, end + 12))?.[1]));
	}
	const times = new Set(values.flatMap((value) => (value.kind === "time" ? [value.minutes] : [])));
	return { dates: values.filter((value): value is DateValue => value.kind === "date"), times, numbers, text: nameKey(text) };
}

/** `value` among what `known` says: a date that leaves out a part another date says still matches it; a name as a whole word. */
function knows(known: Known, value: Value): boolean {
	if (value.kind === "date") return known.dates.some((date) => date.m === value.m && (value.y === undefined || date.y === value.y) && (value.d === undefined || date.d === value.d));
	// An amount goes with its currency: the same number in another one is a new value, and so is a currency the text
	// never gives it. One that leaves the currency out is not.
	if (value.kind === "number") {
		const said = known.numbers.get(value.key);
		return said !== undefined && (value.currency === undefined || said.has(value.currency));
	}
	if (value.kind === "time") return known.times.has(value.minutes);
	// A code's groups, or a name's words, apart by a space, a dash or a line break in one text and not in the other are
	// the same code or name: CIM-88-20931 and CIM 88 20931, Lunde-Mohr and Lunde Mohr.
	const parts = (value.kind === "code" ? value.key.split(/[-/\s]+|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u) : value.key.split(/[-\s]+/)).filter(Boolean);
	const apart = value.kind === "code" ? "[-/\\s]*" : "[-\\s]+";
	return new RegExp(`(?<![\\p{L}\\p{N}])${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(apart)}(?![\\p{L}\\p{N}])`, "u").test(known.text);
}


/**
 * The values of `text` that `near` does not say: numbers and dates from the passage, names from anywhere in `wide`. A
 * date the summary's passage gives without a year may carry the year of the summary's own day.
 */
function valuesLacking(text: string, near: string, wide: string, day?: { year: number; passage: string }): Value[] {
	const [nearby, anywhere] = [knownIn(near), knownIn(wide)];
	const undated = day ? knownIn(day.passage).dates.filter((date) => date.y === undefined) : [];
	const yearOfDay = (value: Value) => value.kind === "date" && value.y === day?.year && undated.some((date) => date.m === value.m && date.d === value.d);
	return valuesIn(text).filter((value) => !knows(value.kind === "name" ? anywhere : nearby, value) && !yearOfDay(value));
}

// --- a summary's passages ------------------------------------------------------------------

/** Words as a sentence's subject is read: case, spaces, punctuation and bullet marks aside. */
const wordsOf = (text: string) => text.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);

/** Short words that say nothing of a subject. */
const SMALL_WORDS = new Set(["the", "and", "for", "are", "was", "has", "had", "not", "but", "you", "our", "its", "all", "now", "der", "die", "das", "und", "ist", "ein", "mit", "with", "from", "that", "this", "into", "still", "their", "them", "have", "will", "what", "when", "which", "also", "each", "other"]);
/** Words that turn what a sentence says: a negation, a stop or a refusal, "until", "instead". */
const TURNS = /(?<![\p{L}])(?:not|no|never|none|nothing|cannot|unable|kein\p{L}{0,2}|nicht|nie|niemals|paused|stopped|on hold|postponed|blocked|refused|declined|rejected|cancell?ed|ruled out|until|instead of|pausiert|gestoppt|gesperrt|abgelehnt|abgesagt|verschoben|statt|anstatt)(?![\p{L}])|n't(?![\p{L}])/iu;
/** The words a sentence is about: three letters or more, or a number, small words aside. */
const subjectWords = (text: string) => wordsOf(text).filter((word) => (word.length >= 3 || /\d/.test(word)) && !SMALL_WORDS.has(word));

/**
 * `other` says all `text` says: every word it is about, numbers and number words included, and the same turn (a "not",
 * a pause, an "until"). "Answer within one working day" is not all "Answer within two working days" says.
 */
function saysAll(text: string, other: string): boolean {
	const words = subjectWords(text);
	const theirs = new Set(subjectWords(other));
	return words.length >= 3 && words.every((word) => theirs.has(word)) && TURNS.test(text) === TURNS.test(other);
}

/**
 * Sentences joined into notes under the limit, never broken inside one (sentencesOf keeps "incl." and its kind inside a
 * sentence); a sentence longer than the limit is cut at a word and goes on in the next.
 */
function underLimit(sentences: readonly string[]): string[] {
	const out: string[] = [];
	let note = "";
	for (let sentence of sentences) {
		while (sentence.length > NOTE_LIMIT_CHARS) {
			if (note) out.push(note);
			note = "";
			const cut = sentence.lastIndexOf(" ", NOTE_LIMIT_CHARS - 1);
			const at = cut > NOTE_LIMIT_CHARS / 2 ? cut : NOTE_LIMIT_CHARS - 1;
			out.push(sentence.slice(0, at).trim());
			sentence = sentence.slice(at).trim();
		}
		const joined = note ? `${note} ${sentence}` : sentence;
		if (joined.length > NOTE_LIMIT_CHARS) {
			out.push(note);
			note = sentence;
		} else note = joined;
	}
	if (note.trim()) out.push(note.trim());
	return out.filter(Boolean);
}

/**
 * The clauses of `text` that `picked` names (sentencesOf's clauses), as whole sentences again: the picked clauses of one
 * sentence joined as the sentence joins them, so a note written of them never starts in the middle of a sentence.
 */
function wholeSentences(text: string, picked: readonly string[]): string[] {
	const pick = new Set(picked);
	return splitOf(text, SPLITS.sentence).flatMap((sentence) => {
		const clauses = sentencesOf(sentence, false).filter((clause) => pick.has(clause));
		return clauses.length > 0 ? [clauses.join(" ")] : [];
	});
}

/** A passage as Archived notes keep it: a bullet. */
const asNote = (text: string) => noteWordsOnly(/^\s*[-*]\s/.test(text) ? text : `- ${text}`);

/** A part of a summary: a bullet with its lines, or a table; a table right below a bullet is that bullet's, with its `rows`. */
type Part = SummaryGroup & { rows?: string[] };

/**
 * A summary's parts as the update reads them: a table goes with the bullet right above it under the same heading, so its
 * rows are never read apart from what they are about.
 */
function partsOf(text: string): Part[] {
	const out: Part[] = [];
	for (const group of summaryGroups(text)) {
		const last = out[out.length - 1];
		if (group.table && last && !last.table && !last.rows && last.heading === group.heading && last.parked === group.parked) out[out.length - 1] = { ...last, lines: [...last.lines, ...group.lines], rows: group.lines };
		else out.push(group);
	}
	return out;
}

/** A part's words as Archived notes keep them, on one line: its bullet and the lines under it, then a table's rows, each with its month or label. */
function archivedWords(part: Part): string {
	if (!part.rows) return groupWords(part);
	const bullet = groupWords({ ...part, lines: part.lines.slice(0, part.lines.length - part.rows.length) });
	return `${bullet.replace(/[.:;]?\s*$/, ":")} ${groupWords({ lines: part.rows, parked: part.parked, table: true }).replace(/^[^:]*:\s*/, "")}`;
}

/** A summary's passage as the learner reads it, and as Archived notes keep it. */
type Passage = { row: ChatRow; words: string; parked: boolean };

/**
 * A summary as the learner reads it: one line a passage, marked as the summary's, on the summary's own day, its
 * heading before it. A summary with no day is older than any note.
 */
function passagesOf(summary: Summary): Passage[] {
	const ts = summary.date ? new Date(`${summary.date}T12:00:00`).getTime() : 0;
	return partsOf(summary.text).map((part, at) => {
		const words = archivedWords(part);
		const said = `${part.parked ? "Still open: " : ""}${part.heading && !words.startsWith(part.heading) ? `${part.heading}: ` : ""}${words}`;
		return { row: { entryId: `${keyOf(summary)}#${at}`, at, ts: Number.isFinite(ts) ? ts : 0, who: "summary", text: said }, words, parked: part.parked };
	});
}

// --- one summary's notes ------------------------------------------------------------------

/** A summary's notes as the learner wrote them, and what of it no reply read. */
interface Outcome {
	passages: Passage[];
	/** The ops of each part a reply was read from, their sources the passages'. */
	ops: JournalOp[];
	/** Every passage of the summary's batch: an op rests on the passages of each summary of the batch it cites. */
	rows: ChatRow[];
	/** The passages of the batch some op of it cites, this summary's or another's. */
	cited: Set<string>;
	/**
	 * The passages Archived notes may keep that this summary's landing settles: its own, unless a later summary's op
	 * cites them, and an earlier one's its ops cite last. Each with the id of the summary it is of.
	 */
	checks: Array<{ passage: Passage; from: string }>;
	/** Passages a usable reply read. */
	byModel: number;
	/** An add of this batch that brings an older note up to date: that note's words as read, and its new words. */
	newer: Map<JournalOp, { id: string; was: string; text: string }>;
	/** The summaries of the batch, by id, whose conversation the room's search reads once the move took them. */
	searchable: ReadonlySet<string>;
	/** Passages that settle a sentence but give no usable "now" (askSettled): Archived notes keep them though searchable. */
	keepAlways: ReadonlySet<string>;
	/** The batch's: steps of an old to-do or of a note a reply asked to remove that the question settled, by note id (stepsSettledOut). */
	stepsOut: ReadonlyMap<string, readonly SettledStep[]>;
	/** This summary's passages asked again for a value no note said, and how many of them its reply left out still. */
	askedAgain: number;
	stillOut: number;
	/** No reply could read it in UNREAD_CALLS paid calls: its lines are left out whole. */
	unread?: true;
}

interface Ctx {
	agentId: string;
	conversationId: string;
	model: { provider: string; model: string };
	moveId: string;
	signal: AbortSignal;
	/** The room's change count before the summary's first call: a Forget since moved it. */
	changeCount: number;
	/** Her notes (hersOf), read once at the move's start. */
	hers: ReadonlySet<string>;
}

/** The run was stopped, or what it read changed: it saves nothing more, and a later answer goes on. */
class RunDropped extends Error {}
/** A learn of the room waits: the run gives way between two of its parts, and goes on behind that learn. */
class GaveWay extends Error {}
/**
 * A part of a batch no reply could be read from in its tries: the batch is not saved, so nothing of it is lost or
 * kept anywhere but where it was, and the move stops. It goes on with the next message, from that batch.
 */
class NotRead extends Error {}

function assertGoesOn(ctx: Ctx): void {
	if (ctx.signal.aborted || !memoryOn(ctx.agentId) || openConversation(ctx.agentId)?.threadId !== ctx.conversationId) throw new RunDropped();
	// A Forget since the summary's call read memory took words it may hold.
	if (roomChangeCountMoved(ctx.agentId, ctx.changeCount)) throw new RunDropped();
}

/**
 * A reply the model's output limit cut off before its answer's JSON block closed: nothing in it is read. A summaries'
 * part asks again; old notes' read is not, as the same notes would be cut again, and they stay word for word. A reply
 * cut after its block closed and parses is whole, and read as any reply: what ran out was its thinking or what follows.
 */
const CUT = Symbol("cut");

/**
 * One paid call of the update. Null for a reply nothing came back in, CUT for one the model's limit cut off; a provider
 * that never took it, or a stop, throws RunDropped, which costs the summary no try (move).
 */
async function ask(ctx: Ctx, prompt: string, options: { maxTokens?: number; rateRefused?: true; thinking?: "low" | "off"; trigger?: string } = {}): Promise<string | null | typeof CUT> {
	const { resolveAbsorbModel, runIsolatedLifecycleWorker } = await import("./ai-profile-models.js");
	try {
		const result = await runIsolatedLifecycleWorker(prompt, ctx.model, resolveAbsorbModel, "saved summaries worker", options.trigger ?? MOVE_TRIGGER, EMPTY_REPLY, { agent: ctx.agentId, kind: "upkeep" }, { signal: ctx.signal, maxTokens: options.maxTokens ?? LEARN_OUTPUT_LIMIT_TOKENS, callKind: "chat-learn", ...(options.thinking ? { thinkingLevel: options.thinking } : {}) });
		return result.truncated && !wholeAnswer(result.text) ? CUT : result.text;
	} catch (error) {
		if (error instanceof RunDropped || ctx.signal.aborted) throw new RunDropped();
		if (error instanceof Error && error.message === EMPTY_REPLY) return null;
		const failure = classifyModelFailure(error, { signal: ctx.signal, provider: ctx.model.provider });
		// A rate refusal where several calls run at once: one fewer goes on (inFlight).
		if (options.rateRefused && failure.cause === "busy" && (failure.detail === "rate-limit" || failure.detail === "too-many-requests" || failure.detail === "overload")) throw new RateRefused();
		// Never taken, never paid: the move waits for a later answer.
		if (notTaken(failure, error)) throw new RunDropped();
		console.warn(`[summaries-to-notes] a call gave nothing (${failure.cause})`);
		return null;
	}
}

/** A reply whose JSON block closes and parses: its answer is whole, wherever the limit cut what followed. */
function wholeAnswer(text: string): boolean {
	const block = /```json\s*([\s\S]*?)\s*```/.exec(text)?.[1];
	if (!block) return false;
	try {
		JSON.parse(block);
		return true;
	} catch {
		return false;
	}
}

/** One call of the update as tests and the trial see it: the summary, what it asked and what came back. */
export interface MoveCallSeen {
	summary: string;
	prompt: string;
	reply: string | null;
}
let callSeen: ((call: MoveCallSeen) => void) | null = null;

/** Smokes and the trial only: each call of the update is shown to `observer`. The app never sets it. */
export function setMoveCallObserverForTests(observer: ((call: MoveCallSeen) => void) | null): void {
	callSeen = observer;
}

/**
 * A part no usable reply came back for is asked again once with the same message; with her next message it is asked
 * once more, and after three paid calls in all (UNREAD_CALLS) its passages go to Archived notes as they stand.
 */
const PART_TRIES = 2;

/**
 * A note a learn saved from the chat is newer than a waiting summary of its own day, as of a later one: the chat it
 * learned was open after the summary's conversation closed, so the summary's words never take its place.
 */
const learnedFromChat = (note: { from?: string }) => !!note.from?.startsWith("chat-learn_");
/** A note newer than a summary of `day`: one of a later day, or a learn's of that day (learnedFromChat). */
const newerThan = (entry: MemoryEntry, day: string) => dayOf(entry) > day || (dayOf(entry) === day && learnedFromChat(entry));

/**
 * An old note a Memorize saved and nothing touched since holds what the summaries before that Memorize said; the waiting
 * ones came after it, so its saved day is no floor for them.
 */
const noDayFloor = (entry: MemoryEntry) => !entry.learned && !entry.updated && !entry.from?.startsWith("chat-learn_");

/** What the learner's ops of a summary write, by the learn's own judging, with what the update adds to it. */
const opsInput = (ctx: Ctx, summary: Summary, rows: readonly ChatRow[], savedDate: string): LearnOpsInput => ({
	rows: [...rows],
	sessionId: summary.id,
	savedDate,
	hersSince: ctx.hers,
	gone: new Set(),
	ground: groundOf(ctx.agentId, summary),
	noFloor: noDayFloor,
	newerOnItsDay: learnedFromChat,
});

const noRecord = () => ({ archiveAppend: [] as MemoryArchiveAppend[], added: new Set<string>(), changed: new Set<string>(), personal: new Set<string>(), fromRead: new Map(), beside: new Set<string>(), besideOf: new Map<string, string>() });

/**
 * A summary's ops as the update keeps them: a summary never takes a note away, never ticks an open item from before the
 * update (oldItem), and an older one never ticks an item newer than it. A remove only makes the note's steps questions
 * of the batch (askSettled).
 */
function summaryOps(ctx: Ctx, doc: MemoryDocument, summary: Summary, ops: readonly JournalOp[]): JournalOp[] {
	const day = summary.date || UNDATED;
	const isOld = oldItem(learnStartDay(ctx.agentId));
	return ops.filter((op) => {
		const entry = op.op === "done" ? findEntryLocation(doc, op.id)?.entry : undefined;
		return op.op !== "remove" && !(entry && (dayOf(entry) > day || isOld(entry)));
	});
}

/** The summary a passage is of, by its key. */
const keyOfRow = (entryId: string) => entryId.slice(0, entryId.lastIndexOf("#"));

/**
 * Each summary's own ops: an op is of the newest summary it rests on. They land in the order of the summary's lines,
 * by the latest line each rests on, whatever order the replies gave them: the room's judging takes two ops of one
 * summary as of one day, so the later line's value is the one left live.
 */
function opsBySummary(batch: readonly Summary[], ops: readonly JournalOp[]): JournalOp[][] {
	const at = new Map(batch.map((summary, n) => [keyOf(summary), n]));
	const out = batch.map((): Array<{ op: JournalOp; line: number }> => []);
	for (const op of ops) {
		const of = Math.max(-1, ...(op.sources ?? []).map((id) => at.get(keyOfRow(id)) ?? -1));
		const line = Math.max(...(op.sources ?? []).filter((id) => at.get(keyOfRow(id)) === of).map((id) => Number(id.slice(id.lastIndexOf("#") + 1))));
		if (of >= 0) out[of].push({ op, line });
	}
	return out.map((own) => own.sort((a, b) => a.line - b.line).map((each) => each.op));
}

/**
 * Memory as a batch's ops so far leave it, nothing saved: what a later part of the batch is shown. `pending`: each note
 * those ops would write, by the id it is shown under, and where in `ops` the op that writes it is. That id is the read's own: the save
 * hands out ids again, so no op the batch keeps may name one (ownChanges). `changed`: the notes the judging changed, as
 * a save's record names them. `wroteNothing`: each add or change whose own record names no note it made or changed.
 */
function withOps(ctx: Ctx, doc: MemoryDocument, batch: readonly Summary[], passages: readonly Passage[][], ops: readonly JournalOp[]): { doc: MemoryDocument; pending: Map<string, number>; changed: Set<string>; wroteNothing: Set<JournalOp> } {
	const savedDate = savedToday();
	const rows = passages.flat().map((passage) => passage.row);
	const pending = new Map<string, number>();
	const changed = new Set<string>();
	const wroteNothing = new Set<JournalOp>();
	const idsOf = (from: MemoryDocument) => new Set(from.topics.flatMap((topic) => topic.entries.map((entry) => entry.id)));
	opsBySummary(batch, ops).forEach((own, n) => {
		for (const op of summaryOps(ctx, doc, batch[n], own)) {
			const before = idsOf(doc);
			const record = noRecord();
			doc = applyLearnOps(doc, [op], opsInput(ctx, batch[n], rows, savedDate), record).doc;
			for (const id of idsOf(doc)) if (!before.has(id)) pending.set(id, ops.indexOf(op));
			for (const id of record.changed) changed.add(id);
			if ((op.op === "add" || op.op === "change") && record.added.size === 0 && record.changed.size === 0) wroteNothing.add(op);
		}
	});
	return { doc, pending, changed, wroteNothing };
}

/**
 * A part's ops with its changes of notes the batch itself wrote taken into the ops that write them: the change's words
 * and sources are those notes' own. A change whose latest line (`latest`: by summary, then by line) is earlier than the
 * note's own never replaces the later line's words: it is an add of its own words on its own lines, which land in their
 * place by line order (opsBySummary), so the room's judging leaves the later value live. One with no line is such an
 * add, which no summary takes. A change of a note from before the move that comes after a change of it resting on a
 * later line (of an earlier reply, or before it in the same one) is such an add too, in that note's topic of `doc`:
 * landing first, its words would be overwritten by the later line's change, though they may say more. Never one of an
 * item, ticked or open: a change of one writes only what applySummary lets it (itemAfter), never words of its own. A tick of such a note is dropped: a note a summary
 * writes is no open item. So no op names an id the read made up, which the save would give to another note.
 */
function ownChanges(ops: JournalOp[], fresh: readonly JournalOp[], pending: ReadonlyMap<string, number>, latest: (op: JournalOp) => number, doc: MemoryDocument): JournalOp[] {
	const out: JournalOp[] = [];
	for (const [k, op] of fresh.entries()) {
		const at = op.op === "add" ? undefined : pending.get(op.id);
		if (at === undefined) {
			const old = op.op === "change" ? findEntryLocation(doc, op.id) : undefined;
			const over = op.op === "change" && old && old.entry.kind !== "item" ? Math.max(-1, ...[...ops, ...fresh.slice(0, k)].filter((each) => each.op === "change" && each.id === op.id).map(latest)) : -1;
			if (op.op === "change" && latest(op) < over) out.push({ op: "add", topic: old!.topic.title, text: op.text, sources: op.sources, personal: op.personal });
			else out.push(op);
			continue;
		}
		const writer = ops[at];
		if (op.op !== "change" || !writer || !("text" in writer)) continue;
		if (latest(op) < latest(writer)) out.push({ op: "add", topic: writer.op === "add" ? writer.topic : MEMORY_GENERAL_TOPIC, text: op.text, sources: op.sources, personal: op.personal });
		else ops[at] = { ...writer, text: op.text, sources: [...new Set([...(writer.sources ?? []), ...(op.sources ?? [])])] };
	}
	return out;
}

/** The notes the first call of a batch would be shown now, by id: two batches showing none in common may be read at once. */
const shownFor = (ctx: Ctx, batch: readonly Summary[]) => new Set(learnCallOver(learnPartsOver(batch.flatMap(passagesOf).map((passage) => passage.row), ctx.model)[0] ?? [], readMemory(ctx.agentId), ctx.model).shown);

/**
 * A batch of summaries' notes from the room's model, read as a learn reads a chat: oldest first, in the parts one call
 * holds, each part beside the notes that best match it, as memory stands with the parts before it read. A part whose
 * reply can't be read is asked again once; notes over the limit are asked for shorter once. Each summary's call is
 * counted on its record before it is made. Code never writes a live note of a summary.
 */
async function readBatch(ctx: Ctx, batch: readonly Summary[], progress: Progress): Promise<Outcome[]> {
	const passages = batch.map(passagesOf);
	const rows = passages.flat().map((passage) => passage.row);
	const lineAt = new Map(rows.map((row, n) => [row.entryId, n]));
	// The latest line an op rests on, by summary in the batch, then by line; -1 for none.
	const latestLine = (op: JournalOp) => Math.max(-1, ...(op.sources ?? []).map((id) => lineAt.get(id) ?? -1));
	const ops: JournalOp[] = [];
	const recordsOf = (ids: readonly string[]) => {
		const keys = new Set(ids.map(keyOfRow));
		return batch.filter((summary) => keys.has(keyOf(summary))).map((summary) => progress.summaries[keyOf(summary)]);
	};
	// A paid try is counted on each summary it reads, before its call.
	const counted = (ids: readonly string[]) => {
		for (const record of recordsOf(ids)) record.calls += 1;
		writeProgress(ctx.agentId, progress);
	};
	// A read's try is counted unread before its call too, and taken back once its reply reads, or for a stop or a call
	// the provider never took.
	const unread = (ids: readonly string[], by: 1 | -1) => {
		for (const record of recordsOf(ids)) {
			const calls = (record.unreadCalls ?? 0) + by;
			if (calls > 0) record.unreadCalls = calls;
			else delete record.unreadCalls;
		}
		writeProgress(ctx.agentId, progress);
	};
	// A part's reply in two tries, or one for a part asked again: its ops join the batch's. False when none was read.
	const readPart = async (part: ChatRow[], again: boolean): Promise<boolean> => {
		let read: LearnOp[] | null = null;
		let call: ReturnType<typeof learnCallOver> | undefined;
		let pending = new Map<string, number>();
		const ids = part.map((row) => row.entryId);
		for (let tries = 0; tries < (again ? 1 : PART_TRIES) && read === null && (again || unreadOf(batch, progress) < UNREAD_CALLS); tries += 1) {
			assertGoesOn(ctx);
			const shown = withOps(ctx, readMemory(ctx.agentId), batch, passages, ops);
			pending = shown.pending;
			call = learnCallOver(part, shown.doc, ctx.model, again);
			counted(ids);
			if (!again) unread(ids, 1);
			let answer: Awaited<ReturnType<typeof ask>>;
			try {
				answer = await ask(ctx, call.prompt, { maxTokens: call.maxTokens, ...summariesThinking(ctx.model) });
			} catch (error) {
				if (!again && error instanceof RunDropped) unread(ids, -1);
				throw error;
			}
			const reply = answer === CUT ? null : answer;
			read = reply === null ? null : call.read(reply);
			if (!again && read !== null) unread(ids, -1);
			callSeen?.({ summary: batch.map(keyOf).join(" "), prompt: call.prompt, reply });
		}
		if (read === null || !call) return false;
		// An open item's change stands whole past the limit: cut, its tasks would become notes of their own.
		const items = new Set(readMemory(ctx.agentId).topics.flatMap((topic) => topic.entries.filter((entry) => entry.kind === "item" && entry.status !== "done").map((entry) => entry.id)));
		const long = overLimit(read).filter((at) => !(read![at].op === "change" && items.has((read![at] as { id: string }).id)));
		if (long.length > 0) {
			assertGoesOn(ctx);
			counted(part.map((row) => row.entryId));
			const prompt = shortenPrompt(long.map((at) => (read![at] as WordsOp).text));
			const answer = await ask(ctx, prompt, { maxTokens: call.maxTokens });
			const reply = answer === CUT ? null : answer;
			callSeen?.({ summary: batch.map(keyOf).join(" "), prompt, reply });
			// What a shorter one leaves out is asked for again by the summary it came from.
			if (reply !== null) read = withShorterNotes(read, long, reply, call.topicOf, () => false);
		}
		ops.push(...ownChanges(ops, call.sourced(read), pending, latestLine, readMemory(ctx.agentId)));
		return true;
	};
	for (const part of learnPartsOver(rows, ctx.model)) if (!(await readPart(part, false))) throw new NotRead();
	// A passage no op cites that gives a value no note says, with the batch's ops landed, may be a value that still
	// holds: those are asked again once, alone. What the second reply leaves out stays out; the search reads it.
	const landedSoFar = withOps(ctx, readMemory(ctx.agentId), batch, passages, ops);
	const said = knownIn(liveTexts(landedSoFar.doc).join("\n"));
	// An open item's change rests only on the lines its settled steps quote: its own words are never written (itemAfter).
	const openItems = new Set(readMemory(ctx.agentId).topics.flatMap((topic) => topic.entries.filter((entry) => entry.kind === "item" && entry.status !== "done").map((entry) => entry.id)));
	// An add or change the room's judging let write nothing, whose words no live note says, rests on no line: its lines
	// are asked again, or left out, as no op's. A double of a live note rests on its lines still, and so does an op whose
	// words or one of whose lines hold a secret or the mask: such a line's words never go to Archived notes this way.
	const idle = new Set<JournalOp>();
	const lineText = new Map(passages.flat().map(({ row }) => [row.entryId, row.text]));
	const secret = (text: string) => text.includes(SECRET_MASK) || holdsSecret(text);
	const idleIn = (landed: ReturnType<typeof withOps>) => { for (const op of landed.wroteNothing) if ((op.op === "add" || op.op === "change") && !secret(op.text) && !(op.sources ?? []).some((id) => secret(lineText.get(id) ?? "")) && !saidLive(op.text, liveTexts(landed.doc))) idle.add(op); };
	idleIn(landedSoFar);
	const restsOn = (op: JournalOp) => (op.op === "change" && openItems.has(op.id) ? (op.settled ?? []).map((each) => each.source) : idle.has(op) ? [] : (op.sources ?? []));
	const citedFirst = new Set(ops.flatMap(restsOn));
	const again = passages.flat().filter(({ row, words }) => !citedFirst.has(row.entryId) && valuesIn(words).some((value) => !knows(said, value))).map((passage) => passage.row);
	const fromAgain = ops.length;
	if (again.length > 0) for (const part of learnPartsOver(again, ctx.model)) await readPart(part, true);
	const askedAgain = new Set(again.map((row) => row.entryId));
	idleIn(withOps(ctx, readMemory(ctx.agentId), batch, passages, ops));
	const { keep: keepAlways, stepsOut } = await askSettled(ctx, batch, passages, ops, fromAgain, (id) => ops.some((op) => restsOn(op).includes(id)), counted);
	const newer = await newerWordsOf(ctx, batch, ops, counted);
	const searchable = await searchableIn(ctx.agentId, batch);
	const own = opsBySummary(batch, ops);
	// Again after the question, which puts a settled step on a copy of a change.
	idleIn(withOps(ctx, readMemory(ctx.agentId), batch, passages, ops));
	const cited = new Set(ops.flatMap(restsOn));
	// A passage is settled when the last summary whose ops cite it lands, or its own when none later does.
	const settledAt = new Map<string, number>();
	passages.forEach((mine, n) => { for (const passage of mine) settledAt.set(passage.row.entryId, n); });
	own.forEach((mine, n) => { for (const id of mine.flatMap((op) => op.sources ?? [])) if ((settledAt.get(id) ?? n) < n) settledAt.set(id, n); });
	return batch.map((_, n) => {
		const mine = passages[n];
		const checks = passages.flatMap((each, k) => each.filter((passage) => settledAt.get(passage.row.entryId) === n).map((passage) => ({ passage, from: batch[k].id })));
		const asked = mine.filter((passage) => askedAgain.has(passage.row.entryId));
		return { passages: mine, ops: own[n], rows, cited, checks, byModel: mine.length, newer, searchable, keepAlways, stepsOut, askedAgain: asked.length, stillOut: asked.filter((passage) => !cited.has(passage.row.entryId)).length };
	});
}

/**
 * The summaries of `batch` whose conversation the room's search reads, by id: what no note takes of one is found there
 * once the move took it (movedConversations), so Archived notes keep only the passages of the others.
 */
async function searchableIn(agentId: string, batch: readonly Summary[]): Promise<Set<string>> {
	// Imported when asked: the search imports this module for the conversations a move took.
	const { conversationSearchable } = await import("./memory-search-sources.js");
	return new Set(batch.filter((summary) => conversationSearchable(agentId, keyOf(summary))).map((summary) => summary.id));
}

/**
 * A sentence the batch's question shows: a cut sentence of an old note's change, an add a line asked again made, or a
 * step of an old to-do or of a note a reply asked to remove (`whole`), as the batch's ops leave it.
 */
type Candidate = { text: string; day: string; topic: string; sources: readonly string[] } & ({ note: MemoryEntry } | { whole: MemoryEntry } | { add: JournalOp; after: number });

/**
 * The batch's question on this model: what its prompt may hold, in estimated tokens, and its reply, as a learn's call
 * is sized (memory-learn.ts callSizes: change the two together), so the prompt and the reply fit the window.
 */
function questionSizes(model: Ctx["model"]): { prompt: number; reply: number } {
	const contextWindow = Number((createRoomModelCatalog().registry.find(model.provider, model.model) as { contextWindow?: unknown } | undefined)?.contextWindow);
	if (!Number.isFinite(contextWindow) || contextWindow <= 0) return { prompt: LEARN_INSTRUCTIONS_TOKENS + LEARN_PART_TOKENS + LEARN_CLOSEST_NOTES_TOKENS, reply: LEARN_OUTPUT_LIMIT_TOKENS };
	const window = { contextWindow, maxOutputTokens: PROMPT_OUTPUT_RESERVE_TOKENS };
	return { prompt: promptTokenBudget(window, model), reply: Math.min(LEARN_OUTPUT_LIMIT_TOKENS, contextWindow - promptRealTokenBudget(window)) };
}

/** The notes the move's saves wrote from a passage a summary parked (MoveNoteOrigin.parked), by id. */
const parkedMade = (agentId: string, moveId: string) => new Set(savesOfMove(agentId, moveId).flatMap((save) => ((save.record.run?.notes ?? []) as MoveNoteOrigin[]).flatMap((note) => (note.parked ? [note.id] : []))));
/**
 * Whether an op rests only on passages a summary parked (`parked`, by row): a to-do a later line may settle. One that
 * also rests on an ordinary line holds that line's fact too, which a settled to-do would take with it.
 */
const onParked = (op: JournalOp, parked: ReadonlySet<string>) => (op.sources ?? []).length > 0 && (op.sources ?? []).every((id) => parked.has(id));
/** The notes a move begun in an earlier version made of the room's open items, by its saves' rows. */
const itemsMadeNotes = (agentId: string, moveId: string) => new Set(savesOfMove(agentId, moveId).flatMap((save) => (save.changes ?? []).flatMap((row) => (row.what === "note" && row.before?.entry.kind === "item" && row.after?.entry.kind === "fact" ? [row.id] : []))));

/**
 * One question a batch, once its parts are read: whether a later line of the batch shows done or replaced a sentence
 * about to stay live (cutSentences, on memory as the batch's ops would leave it), an add a line asked again made
 * from an older line or one resting only on passages the summary parked, or a step of an old to-do the move made a note, of
 * a note an earlier batch wrote from a parked passage (parkedMade), or of a note a reply asked to remove, whether a
 * change touched it or not: the model leaving those as they are says nothing of whether they hold. Each is asked once
 * a batch, and one that holds again with the next batch's lines; only the note's own words, never what a change of the
 * batch wrote. Never a note of hers, a pinned one, an open item or one newer than the batch. One call a batch, sized to
 * the model's window (questionSizes): what fits is asked, the adds first, then the cut sentences, the removed notes'
 * steps and the old to-dos' steps; the rest stays as without the question, and a batch whose lines leave no room asks
 * nothing. A "settled" with a line and a quote becomes a step of the note's change, which the save checks as any
 * (noteSteps); a step's goes to `stepsOut` under the same check; an add goes when its quote stands in a line later than
 * the one it rests on. Its "now", when the line says every value of it and no live note with the batch's ops landed
 * says it already (saidLive), is an add of its own on that line; without a usable one, Archived notes keep that line
 * though its conversation is searchable (`keep`), unless an op cites it or it holds a secret. A reply that can't be read, or one cut at the
 * limit, changes nothing.
 */
async function askSettled(ctx: Ctx, batch: readonly Summary[], passages: readonly Passage[][], ops: JournalOp[], fromAgain: number, cites: (id: string) => boolean, counted: (ids: readonly string[]) => void): Promise<{ keep: Set<string>; stepsOut: Map<string, SettledStep[]> }> {
	const keep = new Set<string>();
	const stepsOut = new Map<string, SettledStep[]>();
	const rows = passages.flat().map((passage) => passage.row);
	const rowText = new Map(rows.map((row) => [row.entryId, row.text]));
	const dayOfRow = (id: string) => batch.find((one) => keyOf(one) === keyOfRow(id))?.date || UNDATED;
	const newest = batch.reduce((day, summary) => ((summary.date || UNDATED) > day ? summary.date || UNDATED : day), UNDATED);
	const before = readMemory(ctx.agentId);
	const shown = withOps(ctx, readMemory(ctx.agentId), batch, passages, ops);
	const replacing = replacingIn(before, shown.doc);
	// A note's last change of the batch, in the order the ops land (opsBySummary): a settled step goes on it.
	const changeOf = (id: string) => {
		const last = opsBySummary(batch, ops).flat().filter((op) => op.op === "change" && op.id === id).at(-1);
		return last ? ops.indexOf(last) : -1;
	};
	// A note learned from the chat is newer than a summary of its own day (newerThan): only a later line settles it.
	const dayShown = (note: MemoryEntry) => (noDayFloor(note) ? "" : `${learnedFromChat(note) ? "after " : ""}${dayOf(note)}`);
	const at = new Map(rows.map((row, n) => [row.entryId, n]));
	const adds: Candidate[] = [];
	// An add a line asked again made, and one resting only on passages the summary parked (onParked): a to-do a later line may settle.
	const parked = new Set(passages.flat().filter((passage) => passage.parked).map((passage) => passage.row.entryId));
	for (const [k, add] of ops.entries()) {
		if (add.op !== "add" || (k < fromAgain && !onParked(add, parked))) continue;
		const after = Math.max(-1, ...(add.sources ?? []).map((id) => at.get(id) ?? -1));
		if (after >= 0) adds.push({ text: add.text.replace(/^\s*[-*]\s+/, ""), day: dayOfRow(rows[after].entryId), topic: add.topic, sources: add.sources ?? [], add, after });
	}
	const cut: Candidate[] = [];
	for (const topic of before.topics) {
		for (const note of topic.entries) {
			const now = keptChange(note, shown.doc, shown.changed, ctx.hers);
			const change = ops[changeOf(note.id)];
			if (!now || !change || (!noDayFloor(note) && newerThan(note, newest))) continue;
			for (const text of cutSentences(note, now, shown.doc, replacing)) cut.push({ text, day: dayShown(note), topic: topic.title, sources: change.sources ?? [], note });
		}
	}
	// A summary never takes a note away: its remove only makes the note's steps questions.
	const removed = new Map(ops.flatMap((op) => (op.op === "remove" ? [[op.id, op.sources ?? []] as const] : [])));
	const madeNotes = new Set([...itemsMadeNotes(ctx.agentId, ctx.moveId), ...parkedMade(ctx.agentId, ctx.moveId)]);
	const asked = new Set(cut.map((each) => `${(each as { note: MemoryEntry }).note.id} ${plainWords(each.text)}`));
	const [ofRemoved, ofTodos]: Candidate[][] = [[], []];
	for (const topic of before.topics) {
		for (const note of topic.entries) {
			const now = findEntryLocation(shown.doc, note.id)?.entry;
			if (!(madeNotes.has(note.id) || removed.has(note.id)) || !now || note.kind === "item" || now.status === "done" || !free(note, ctx.hers) || (!noDayFloor(note) && newerThan(note, newest))) continue;
			// Only the note's own steps that still stand in it: words a change of this batch wrote are the batch's news.
			const stands = new Set(sentencesOf(now.text, true).map(plainWords));
			for (const text of sentencesOf(note.text, true)) {
				const key = `${note.id} ${plainWords(text)}`;
				if (!stands.has(plainWords(text)) || asked.has(key)) continue;
				asked.add(key);
				(removed.has(note.id) ? ofRemoved : ofTodos).push({ text, day: dayShown(note), topic: topic.title, sources: removed.get(note.id) ?? rows.map((row) => row.entryId), whole: note });
			}
		}
	}
	// One call: the lines, and as many sentences as fit beside them, in that order.
	const lines = rows.map((row, n) => ({ ref: `M${n + 1}`, day: dayOfRow(row.entryId), text: row.text }));
	const sizes = questionSizes(ctx.model);
	let room = Math.min(oldNotesReadTokens(ctx.model), sizes.prompt - estimateTokens(settledPrompt(lines, [])));
	const candidates = [...adds, ...cut, ...ofRemoved, ...ofTodos].filter((each, n) => {
		const cost = estimateTokens(`[S${n + 1} · ${each.day}] ${each.text}\n`);
		if (cost > room) return false;
		room -= cost;
		return true;
	});
	if (candidates.length === 0) return { keep, stepsOut };
	assertGoesOn(ctx);
	counted(candidates.flatMap((each) => each.sources));
	const verdicts = new Map<number, { row: ChatRow; quote: string; now: string }>();
	const prompt = settledPrompt(lines, candidates.map((each, n) => ({ ref: `S${n + 1}`, day: each.day, text: each.text })));
	const answer = await ask(ctx, prompt, { ...summariesThinking(ctx.model), maxTokens: sizes.reply, trigger: SETTLED_TRIGGER });
	const reply = answer === CUT ? null : answer;
	callSeen?.({ summary: batch.map(keyOf).join(" "), prompt, reply });
	for (const verdict of reply === null ? [] : readSettledVerdicts(reply)) {
		const n = Number(verdict.s.slice(1)) - 1;
		const row = rows[Number(verdict.source.slice(1)) - 1];
		if (n >= 0 && n < candidates.length && row && !verdicts.has(n)) verdicts.set(n, { row, quote: verdict.quote, now: verdict.now });
	}
	// The op that writes each note of the batch, by the id it is shown under: an add a verdict drops says nothing.
	const writer = new Map([...shown.pending].map(([id, k]) => [id, ops[k]]));
	const dropped = new Set<JournalOp>();
	const settled: Array<{ row: ChatRow; now: string; topic: string }> = [];
	for (const [n, { row, quote, now }] of [...verdicts].sort(([a], [b]) => a - b)) {
		const candidate = candidates[n];
		const step: SettledStep = { step: candidate.text, source: row.entryId, quote };
		if ("note" in candidate) {
			if (noteSteps(candidate.note, [step], rowText, dayOfRow).size === 0) continue;
			const k = changeOf(candidate.note.id);
			const change = ops[k] as Extract<JournalOp, { op: "change" }>;
			ops[k] = { ...change, settled: [...(change.settled ?? []), step] };
		} else if ("whole" in candidate) {
			if (noteSteps(candidate.whole, [step], rowText, dayOfRow).size === 0) continue;
			stepsOut.set(candidate.whole.id, [...(stepsOut.get(candidate.whole.id) ?? []), step]);
		} else {
			if ((at.get(row.entryId) ?? -1) <= candidate.after || quotedSteps([step], rowText, NOTE_QUOTE_WORDS).size === 0) continue;
			dropped.add(candidate.add);
		}
		settled.push({ row, now, topic: candidate.topic });
	}
	for (const add of dropped) ops.splice(ops.indexOf(add), 1);
	// What the live notes say once the settled steps and dropped adds are out (a step that leaves never says its own
	// "now"; a cut sentence is out of its note already), and each "now" added since.
	const live = shown.doc.topics.flatMap((topic) => topic.entries.flatMap((entry) => {
		const out = stepsOut.get(entry.id);
		const text = out ? stepsAfter(entry.text, new Set(out.map((each) => plainWords(each.step)))).text : entry.text;
		const by = writer.get(entry.id);
		return entry.status === "done" || !text || (by && dropped.has(by)) ? [] : [text];
	}));
	for (const { row, now, topic } of settled) {
		const usable = !!now && now.length <= NOTE_LIMIT_CHARS && valuesLacking(now, row.text, row.text).length === 0;
		if (usable && !saidLive(now, live)) {
			ops.push({ op: "add", topic, text: now, sources: [row.entryId], personal: false });
			live.push(now);
		// A line that holds a secret never goes to Archived notes this way, as idleIn keeps such a line cited.
		} else if (!usable && !cites(row.entryId) && !holdsSecret(row.text) && !row.text.includes(SECRET_MASK)) keep.add(row.entryId);
	}
	return { keep, stepsOut };
}

/** The most older notes a new note is shown beside in the call that brings them up to date. */
const NEWER_CANDIDATES = 3;

/**
 * The words a note's subject is told by: a value's own words aside (its figures, currency and month), "The kiosk's
 * lease costs 410 euros" and "The van's insurance costs 410 euros" share none.
 */
const subjectOf = (text: string) => new Set(subjectWords(text).filter((word) => !/\d/.test(word) && currencyOf(word) === undefined && monthOf(word) === undefined));

/** A new note may give a newer value of an older one: the two share two words of a subject, and the older gives a value. */
function mayUpdate(added: string, older: string): boolean {
	const mine = subjectOf(added);
	return [...subjectOf(older)].filter((word) => mine.has(word)).length >= 2 && valuesIn(older).some((value) => value.kind !== "name");
}

/**
 * Whether `text`, an older note brought up to date by `added`, is taken: it says every value of the new note and
 * nothing neither note says, and each value of the older note it no longer says gives way to a new value of the
 * same kind, one for one (an amount for an amount, a date for a date). A name or a code of the older note it leaves
 * out, with none new beside it, keeps the older note as it is.
 */
function newerValueKept(older: string, added: string, text: string): boolean {
	const both = `${older}\n${added}`;
	if (text.length > NOTE_LIMIT_CHARS || valuesLacking(text, both, both).length > 0) return false;
	const said = knownIn(text);
	if (valuesIn(added).some((value) => !knows(said, value))) return false;
	const known = knownIn(older);
	const fresh = valuesIn(added).filter((value) => !knows(known, value)).map((value) => value.kind);
	for (const value of valuesIn(older).filter((each) => !knows(said, each))) {
		const at = fresh.indexOf(value.kind);
		if (at < 0) return false;
		fresh.splice(at, 1);
	}
	return true;
}

/**
 * A batch's new notes that bring older notes up to date, by one call outside the save: each add beside the free older
 * facts it may give a newer value of (mayUpdate), found by its words among every note of the room, not only those its
 * read was shown. Each older note the reply changes, from one add, with its values kept (newerValueKept), is that add's;
 * the save takes the change in place of the add while the note stands as read. A reply that can't be read, or one cut
 * at the limit, changes nothing.
 */
async function newerWordsOf(ctx: Ctx, batch: readonly Summary[], ops: readonly JournalOp[], counted: (ids: readonly string[]) => void): Promise<Outcome["newer"]> {
	const newer: Outcome["newer"] = new Map();
	const dayOfKey = new Map(batch.map((summary) => [keyOf(summary), summary.date || UNDATED]));
	const dayOfOp = (op: JournalOp) => (op.sources ?? []).map((id) => dayOfKey.get(keyOfRow(id)) ?? UNDATED).reduce((a, b) => (b > a ? b : a), UNDATED);
	const changed = new Set(ops.flatMap((op) => (op.op === "change" ? [op.id] : [])));
	const older = readMemory(ctx.agentId).topics.flatMap((topic) => topic.entries.filter((entry) => entry.kind === "fact" && entry.status !== "done" && free(entry, ctx.hers) && !changed.has(entry.id)));
	const matching = notesMatching(older);
	const shown = ops.flatMap((op, at) => {
		if (op.op !== "add") return [];
		const near = [...new Set(sentencesIn(op.text).flatMap((sentence) => matching(sentence, NEWER_CANDIDATES)))];
		// An older note over the limit is never shown: written again with every value it keeps, it would not fit.
		const candidates = near.filter((entry) => entry.text.length <= NOTE_LIMIT_CHARS && !newerThan(entry, dayOfOp(op)) && mayUpdate(op.text, entry.text)).slice(0, NEWER_CANDIDATES);
		return candidates.length > 0 ? [{ op, id: `M${at + 1}`, older: candidates }] : [];
	});
	if (shown.length === 0) return newer;
	// Sized as an old notes' read, so a reply that writes each older note again fits half the model's reply limit: each
	// new note with the older notes shown for it, in as many calls as that takes, several at once.
	const most = oldNotesReadTokens(ctx.model);
	const reads: Array<typeof shown> = [];
	let size = Infinity;
	for (const each of shown) {
		const cost = estimateTokens(each.op.text) + each.older.reduce((sum, entry) => sum + estimateTokens(entry.text), 0);
		if (size + cost > most) {
			reads.push([]);
			size = 0;
		}
		reads[reads.length - 1].push(each);
		size += cost;
	}
	assertGoesOn(ctx);
	counted(shown.flatMap((each) => each.op.sources ?? []));
	const taken = new Set<string>();
	await inFlight(reads, NEWER_WORDS_IN_FLIGHT, async (read) => {
		const prompt = newerWordsPrompt(read.map((each) => ({ id: each.id, text: each.op.text, older: each.older.map((entry) => ({ id: entry.id, text: entry.text.replace(/^\s*[-*]\s+/, "") })) })));
		const answer = await ask(ctx, prompt, summariesThinking(ctx.model));
		const reply = answer === CUT ? null : answer;
		callSeen?.({ summary: batch.map(keyOf).join(" "), prompt, reply });
		if (reply === null) return;
		for (const op of readLearnOps(reply).ops) {
			if (op.op !== "change" || op.sources.length !== 1 || taken.has(op.id)) continue;
			const from = read.find((each) => each.id === op.sources[0]);
			const was = from?.older.find((entry) => entry.id === op.id);
			if (!from || !was || newer.has(from.op) || !newerValueKept(was.text, from.op.text, op.text)) continue;
			newer.set(from.op, { id: op.id, was: was.text, text: op.text });
			taken.add(op.id);
		}
	});
	return newer;
}

/** Summaries read together, oldest first: as many as one part holds, a summary longer than that alone. */
function batchesOf(summaries: readonly Summary[], model: Ctx["model"]): Summary[][] {
	const most = summaryPartTokens(model);
	const out: Summary[][] = [];
	let tokens = Infinity;
	for (const summary of summaries) {
		const cost = passagesOf(summary).reduce((sum, passage) => sum + chatRowTokens(passage.row), 0);
		if (tokens + cost > most) {
			out.push([]);
			tokens = 0;
		}
		out[out.length - 1].push(summary);
		tokens += cost;
	}
	return out;
}

// --- the save of one summary -----------------------------------------------------------------

/** Where a note's text splits: an item's steps by line or sentence, a fact's by sentence or clause, and its whole sentences. */
const SPLITS = { step: /\n+|(?<=[.!?])(?<!\b(?:incl|approx|ca|e\.g|i\.e)\.)\s+(?=\p{Lu})/u, clause: /\n+|(?<=[.!?;])(?<!\b(?:incl|approx|ca|e\.g|i\.e)\.)\s+/u, sentence: /\n+|(?<=[.!?])(?<!\b(?:incl|approx|ca|e\.g|i\.e)\.)\s+/u };
const splitOf = (text: string, at: RegExp) => text.replace(/^\s*[-*]\s+/gm, "").split(at).map((each) => each.trim()).filter(Boolean);
/** The sentences of a note: an item's steps by line or sentence, a fact's by sentence or clause. */
const sentencesOf = (text: string, task: boolean) => splitOf(text, task ? SPLITS.step : SPLITS.clause);
const asSentence = (sentence: string) => `${sentence[0].toUpperCase()}${sentence.slice(1).replace(/[;,]$/, "").replace(/(?<![.!?])$/, ".")}`;
const liveTexts = (doc: MemoryDocument) => doc.topics.flatMap((topic) => topic.entries.filter((entry) => entry.status !== "done").map((entry) => entry.text));

/**
 * A new note set beside an older free note, or found by its words, is that note's newer word only where the two read as
 * the same words with one value different (classifyNotePair's conflict): one of a single sentence takes its place under
 * its id, and of a longer one only the sentences it conflicts with go, their old words in History. Any other difference
 * leaves the older note as it is, beside the new one: nothing leaves live memory on a likeness. Never a note of hers, a
 * pinned one or one newer than the summary (newerThan).
 */
function newerWordsIn(doc: MemoryDocument, summary: Summary, besideOf: ReadonlyArray<readonly [string, string]>, hers: ReadonlySet<string>): MemoryDocument {
	const day = summary.date || UNDATED;
	for (const [id, of] of besideOf) {
		const added = findEntryLocation(doc, id);
		const old = findEntryLocation(doc, of);
		if (!added || !old || !free(old.entry, hers) || old.entry.status === "done" || newerThan(old.entry, day) || old.entry.kind === "item") continue;
		const differs = (sentence: string) => classifyNotePair(added.entry.text, sentence) === "conflict";
		const sentences = sentencesOf(old.entry.text, false);
		const against = sentences.filter(differs);
		if (against.length === 0 && !differs(old.entry.text)) continue;
		doc = cloneDocument(doc);
		const now = findEntryLocation(doc, of)!;
		const was = findEntryLocation(doc, id)!;
		const left = sentences.filter((sentence) => !against.includes(sentence));
		if (sentences.length <= 1 || left.length === 0) {
			// Its place, under its id: the new words, the day they are from.
			now.entry.text = was.entry.text;
			if (was.entry.learned) now.entry.learned = was.entry.learned;
			was.topic.entries = was.topic.entries.filter((entry) => entry.id !== id);
		} else now.entry.text = `- ${left.map(asSentence).join(" ")}`;
	}
	return doc;
}

/** Words as a quote is matched against a line: case, spaces and punctuation aside. */
const plainWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The sentences of a note's old words with no value (no figure, amount, date, code or name) that no live note of `doc`
 * says, word for word or in words that say all of it (saysAll). A check of values cannot see such a sentence leave, so
 * a change or a rewrite that leaves it out keeps it as a note of its own.
 */
function plainUnsaid(text: string, doc: MemoryDocument): string[] {
	const plain = [...new Set(sentencesOf(text, false).filter((sentence) => /\p{L}/u.test(sentence) && valuesIn(sentence).length === 0))];
	if (plain.length === 0) return [];
	const live = liveTexts(doc);
	return plain.filter((sentence) => !saidLive(sentence, live));
}

/**
 * The sentences of a note's old words that no live note of `doc` says: one with no value as plainUnsaid reads it, one
 * with values unless one live note holds every word it is about and knows every value of it. A check that each value
 * stands somewhere cannot see "The deposit is 900 euros." leave beside "The rent is 900 euros.".
 */
function unsaidIn(text: string, doc: MemoryDocument): string[] {
	const live = liveTexts(doc);
	const holds = (sentence: string, note: string) => { const words = new Set(subjectWords(note)); const known = knownIn(note); return subjectWords(sentence).every((word) => words.has(word)) && valuesIn(sentence).every((value) => knows(known, value)) && !turnedIn(sentence, sentencesOf(note, false)); };
	const valued = [...new Set(sentencesOf(text, false).filter((sentence) => /\p{L}/u.test(sentence) && valuesIn(sentence).length > 0))];
	return [...plainUnsaid(text, doc), ...valued.filter((sentence) => !live.some((note) => holds(sentence, note)))];
}

/**
 * Whether `said` gives a sentence's values with its "not" lost, or with one it never had: "The budget is not 500 euros"
 * against "The budget is 500 euros". Only the sentences that hold all its values and most of its words speak of the
 * same; one of them that says it as it was is enough.
 */
export function turnedIn(sentence: string, said: readonly string[]): boolean {
	const values = valuesIn(sentence);
	if (values.length === 0) return false;
	const words = subjectWords(sentence);
	const same = said.filter((each) => {
		const known = knownIn(each);
		const theirs = new Set(subjectWords(each));
		return values.every((value) => knows(known, value)) && words.filter((word) => theirs.has(word)).length * 2 >= words.length;
	});
	return same.length > 0 && same.every((each) => SAYS_NO.test(each) !== SAYS_NO.test(sentence));
}

/** Whether `texts`, written in place of one note, leave out a figure, an amount, a date, a code or a name of it, or a "not". */
export function rewriteLoses(note: string, texts: readonly string[]): boolean {
	const said = knownIn(texts.join("\n"));
	const sentences = texts.flatMap((text) => sentencesOf(text, false));
	return valuesIn(note).some((value) => !knows(said, value)) || SAYS_NO.test(note) !== texts.some((text) => SAYS_NO.test(text)) || sentencesOf(note, false).some((sentence) => turnedIn(sentence, sentences));
}

/** Whether a note of `live` says `sentence`: word for word, or in words that say all of it (saysAll). */
const saidLive = (sentence: string, live: readonly string[]) => live.some((each) => ` ${plainWords(each)} `.includes(` ${plainWords(sentence)} `) || saysAll(sentence, each));
/** An item's opening words before a colon ("2025 tax return: ..."): no part of a step named without them. */
const LEAD_IN = /^[^:.!?]{1,80}:\s+/;

/**
 * The steps of `settled` whose quote is not empty, has `fewest` words at least, and stands in the line it cites as
 * whole words, in plain words: only those count (SUMMARY_SETTLED_LINE). Words joined by "..." stand in no line as one.
 */
function quotedSteps(settled: readonly SettledStep[], rowText: ReadonlyMap<string, string>, fewest = 1): Set<string> {
	return new Set(settled.filter((each) => {
		const quote = plainWords(each.quote);
		return quote.length > 0 && quote.split(" ").length >= fewest && ` ${plainWords(rowText.get(each.source) ?? "")} `.includes(` ${quote} `);
	}).map((each) => plainWords(each.step)));
}

/** The fewest words a quote that settles a note's sentence has: two words stand in too many lines by chance. */
const NOTE_QUOTE_WORDS = 3;

/**
 * The steps of a change of old note `note` that settle a sentence of it: quoted as quotedSteps reads it, with
 * NOTE_QUOTE_WORDS at least, from a line of a summary the note is not newer than (newerThan; noDayFloor). The save and
 * the batch's question (askSettled) both read them so.
 */
const noteSteps = (note: MemoryEntry, settled: readonly SettledStep[], rowText: ReadonlyMap<string, string>, dayOfRow: (id: string) => string) =>
	quotedSteps(settled.filter((each) => noDayFloor(note) || !newerThan(note, dayOfRow(each.source))), rowText, NOTE_QUOTE_WORDS);

/**
 * The sentences of a note's old words that `quoted` steps name: a step that is one sentence word for word, or a run of
 * whole sentences it gives as one; the first may be named without its opening words, as an item's step is (itemAfter).
 * A part of a sentence named names nothing. A run grows only while it is no longer than the longest step, so a long
 * note costs little.
 */
function settledSentences(sentences: readonly string[], quoted: ReadonlySet<string>): Set<string> {
	const named = new Set<string>();
	if (quoted.size === 0) return named;
	const longest = Math.max(...[...quoted].map((step) => step.length));
	const lead = LEAD_IN.exec(sentences[0] ?? "")?.[0] ?? "";
	// The plain words of a run with one more sentence: the same as plainWords of the run's words joined by a space.
	const joined = (run: string, sentence: string) => [run, plainWords(sentence)].filter(Boolean).join(" ");
	for (let from = 0; from < sentences.length; from += 1) {
		let run = "";
		// The run without the note's opening words, for a run from its first sentence.
		let bare = from === 0 && lead ? "" : undefined;
		for (let to = from; to < sentences.length; to += 1) {
			run = joined(run, sentences[to]);
			if (bare !== undefined) bare = joined(bare, to === 0 ? sentences[0].slice(lead.length) : sentences[to]);
			if (Math.min(run.length, bare?.length ?? Infinity) > longest) break;
			if ([run, bare].some((words) => !!words && quoted.has(words))) for (const sentence of sentences.slice(from, to + 1)) named.add(sentence);
		}
	}
	return named;
}

/**
 * A note's words less each whole step `quoted` names, its steps split as an item's are; the lead-in stays with the
 * steps left. `text` null when every step is named; `taken` the steps named.
 */
function stepsAfter(text: string, quoted: ReadonlySet<string>): { text: string | null; taken: string[] } {
	const steps = sentencesOf(text, true);
	const lead = LEAD_IN.exec(steps[0] ?? "")?.[0] ?? "";
	const named = (step: string, at: number) => (at === 0 && lead ? [step, step.slice(lead.length)] : [step]).some((words) => quoted.has(plainWords(words)));
	const left = steps.filter((step, at) => !named(step, at));
	const taken = steps.filter((step, at) => named(step, at));
	if (left.length === 0) return { text: null, taken };
	if (taken.length === 0) return { text, taken };
	if (lead && left[0] !== steps[0] && !left[0].startsWith(lead)) left[0] = `${lead}${left[0]}`;
	return { text: `- ${left.join(" ")}`, taken };
}

/**
 * An open item after a summary's changes of it: her words, less each whole step a change names settled with a line of
 * the batch and words quoted from that line (SUMMARY_SETTLED_LINE). Code tells only that the step is a sentence of the
 * item and that the quote stands in that line; what a step is about, or whether a line restates it, it cannot tell, so
 * the model's own words for an item are never written and nothing else leaves it. Null when every step is settled: the
 * item is done.
 */
const itemAfter = (item: MemoryEntry, settled: readonly SettledStep[], rowText: ReadonlyMap<string, string>): string | null => stepsAfter(item.text, quotedSteps(settled, rowText)).text;

/** Words of old note `note` as an Archived row of the update, with the note's topic, day and source, under a new id of `doc`. */
function archivedOf(doc: MemoryDocument, note: MemoryEntry, topic: { title: string; section: MemoryArchiveAppend["section"] }, text: string, savedDate: string): { doc: MemoryDocument; row: MemoryArchiveAppend } {
	const entry: MemoryEntry = { id: formatEntryId(doc.nextEntryNumber), kind: "fact", saved: note.saved ?? savedDate, ...(note.from ? { from: note.from } : {}), pinned: false, text, ...(note.learned ? { learned: note.learned } : {}), ...(note.origin ? { origin: note.origin } : {}), ...(note.source ? { source: note.source } : {}) };
	return { doc: { ...doc, nextEntryNumber: doc.nextEntryNumber + 1 }, row: { entry, why: "update", topic: topic.title, section: topic.section } };
}

/**
 * The batch's question settled steps of an old to-do or of a note a reply asked to remove (askSettled `stepsOut`): each
 * step, checked again as noteSteps reads it on the note as the save found it (`found`), from a line of a summary the
 * save lands (`landed`), leaves the note as an item's settled step does (stepsAfter) and goes to `kept` as an Archived
 * row; a note whose every step is settled goes there whole. Never a note of hers, a pinned one or an open item. The
 * note's old words are in the save's History, and Undo of the save brings them back.
 */
function stepsSettledOut(doc: MemoryDocument, found: MemoryDocument, stepsOut: ReadonlyMap<string, readonly SettledStep[]>, landed: (source: string) => boolean, rowText: ReadonlyMap<string, string>, dayOfRow: (id: string) => string, hers: ReadonlySet<string>, savedDate: string, kept: MemoryArchiveAppend[]): MemoryDocument {
	for (const [id, steps] of stepsOut) {
		const was = findEntryLocation(found, id)?.entry;
		const at = findEntryLocation(doc, id);
		if (!was || !at || at.entry.kind === "item" || at.entry.status === "done" || !free(at.entry, hers)) continue;
		const after = stepsAfter(at.entry.text, noteSteps(was, steps.filter((step) => landed(step.source)), rowText, dayOfRow));
		if (after.taken.length === 0) continue;
		doc = cloneDocument(doc);
		const note = findEntryLocation(doc, id)!;
		for (const words of after.text === null ? [note.entry.text] : after.taken.map((step) => `- ${asSentence(step)}`)) {
			const archived = archivedOf(doc, note.entry, note.topic, words, savedDate);
			doc = archived.doc;
			kept.push(archived.row);
		}
		if (after.text === null) note.topic.entries = note.topic.entries.filter((entry) => entry.id !== id);
		else note.entry.text = after.text;
	}
	return doc;
}

/** Every sentence a save writes, from `source` to `doc`: a changed note's new words, its new notes, its other changed notes. */
const replacingIn = (source: MemoryDocument, doc: MemoryDocument): string[] => {
	const was = new Map(source.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry.text] as const)));
	return doc.topics.flatMap((topic) => topic.entries.filter((entry) => entry.status !== "done" && was.get(entry.id) !== entry.text)).flatMap((entry) => sentencesOf(entry.text, false));
};

/** A note of `source` whose change valuesKept weighs: a free fact, not ticked, that the save changed and keeps live. Its words in `doc`. */
function keptChange(note: MemoryEntry, doc: MemoryDocument, changed: ReadonlySet<string>, hers: ReadonlySet<string>): MemoryEntry | undefined {
	if (!changed.has(note.id) || note.kind === "item" || note.status === "done" || !free(note, hers)) return undefined;
	const now = findEntryLocation(doc, note.id)?.entry;
	return now && now.status !== "done" && now.text !== note.text ? now : undefined;
}

/**
 * The sentences of old note `note` that valuesKept writes back after a change to `now`, settled or not: each with a
 * value `now` does not say, or with none that no live note says (plainUnsaid), and none a sentence the save writes
 * replaces (`replacing`): the same words with one value different, where that sentence says every value of it but one.
 * One that leaves two or more of its values unsaid gives no newer word for them, so it comes back. The batch's question
 * asks about these same sentences (askSettled).
 */
function cutSentences(note: MemoryEntry, now: MemoryEntry, doc: MemoryDocument, replacing: readonly string[]): string[] {
	const said = knownIn(now.text);
	const plain = plainUnsaid(note.text, doc);
	return sentencesOf(note.text, false).filter((sentence) => {
		const values = valuesIn(sentence);
		if (values.length === 0 ? !plain.includes(sentence) : values.every((value) => knows(said, value))) return false;
		return !replacing.some((other) => classifyNotePair(sentence, other) === "conflict" && values.filter((value) => !knows(knownIn(other), value)).length <= 1);
	});
}

/**
 * What a summary's change of an old fact did not carry stays: each sentence of the note's old words with a value the
 * note's new words do not say, as a note of its own with the old note's day and source, so an older value never reads as
 * newer than the one that replaced it (its saved and learned days are the old note's). A value said in another note counts for nothing: the same figure there may mean
 * another thing. A sentence with no value stays the same way while no live note says it (plainUnsaid). Code cannot tell
 * a sentence done or replaced from one left out by chance, so two cases leave: the same words with one value different
 * (classifyNotePair "conflict") as a sentence the save writes, the changed note's or another note's, that says every
 * other value of it (cutSentences), and a sentence a
 * change of the note names settled with a line it quotes (`settled`, by note id: noteSteps, settledSentences): it goes to
 * `kept` as an Archived row of its own, with the old note's topic, day and source, where the room can look it up and
 * she can bring it back; its words are in the save's History too. Run once a save's summaries have all landed, on
 * memory as the save found it (`source`). A note of hers or a pinned one, and an open item (itemAfter), bring nothing
 * back. A kept sentence the room's judging takes for an older value of a newer note goes into `kept` as an Archived
 * row instead. A to-do the move itself wrote from a parked passage (`toDos`: parkedMade) that a change of a later day
 * replaced keeps all it cut in `kept`, asked or not: those words are the to-do's older form, and the later line's win.
 */
function valuesKept(source: string, doc: MemoryDocument, changed: ReadonlySet<string>, savedDate: string, hers: ReadonlySet<string>, kept: MemoryArchiveAppend[], settled: ReadonlyMap<string, ReadonlySet<string>>, toDos: ReadonlySet<string>): MemoryDocument {
	const replacing = replacingIn(parseMemoryDocument(source), doc);
	for (const topic of parseMemoryDocument(source).topics) {
		for (const note of topic.entries) {
			const now = keptChange(note, doc, changed, hers);
			if (!now) continue;
			const all = cutSentences(note, now, doc, replacing);
			// A to-do the move wrote from a parked passage, changed by a later day's line: what the change cut is its older form.
			const named = toDos.has(note.id) && dayOf(now) > dayOf(note) ? new Set(all) : settledSentences(sentencesOf(note.text, false), settled.get(note.id) ?? new Set());
			for (const sentence of all.filter((each) => named.has(each))) {
				const archived = archivedOf(doc, note, topic, `- ${asSentence(sentence)}`, savedDate);
				doc = archived.doc;
				kept.push(archived.row);
			}
			const cut = wholeSentences(note.text, all.filter((each) => !named.has(each))).map(asSentence);
			for (const words of underLimit(cut)) {
				const before = new Set(doc.topics.flatMap((each) => each.entries.map((entry) => entry.id)));
				const aside = kept.length;
				doc = writtenBack(doc, words, kept, (from, text) => rewritten(from, { op: "add", topic: topic.title, text, sources: [], personal: false }, note.id, savedDate, { entry: note, topic }, undefined, dayOf, kept));
				// As if it had always been the old note's sentence: rewritten gives it the old note's saved day, and its learned
				// day is the old note's too, none where the old note had none, so it reads older than the note that replaced it.
				// So do words the judging set aside.
				for (const entry of [...doc.topics.flatMap((each) => each.entries).filter((entry) => !before.has(entry.id)), ...kept.slice(aside).map((row) => row.entry)]) {
					if (note.learned) entry.learned = note.learned;
					else delete entry.learned;
				}
			}
		}
	}
	return doc;
}

/**
 * The summary's notes onto memory as it stands at the save, by the learn's own judging (memory-learn.ts applyLearnOps):
 * older never replaces newer, a change to a note of hers or a pinned one stands beside it, and nothing she deleted is
 * written again. What the notes leave of the summary goes to Archived notes as it stands: a passage no reply read, one no
 * note rests on, and one with a value no live note says. `made` names each note it adds or changes.
 */
function applySummary(agentId: string, source: string, summary: Summary, outcome: Outcome, savedDate: string, ctx: Ctx): { doc: MemoryDocument; made: Set<string>; sheDeleted: string[] } {
	const deleted = deletedByHer(agentId);
	const out = noRecord();
	const read = parseMemoryDocument(source);
	// An add that brings an older note up to date changes it in place, while that note stands as the call read it.
	const ops = outcome.ops.map((op): JournalOp => {
		const newer = outcome.newer.get(op);
		const now = newer && findEntryLocation(read, newer.id)?.entry;
		return now && now.text === newer.was && now.status !== "done" && now.kind !== "item" && free(now, ctx.hers) ? { op: "change", id: newer.id, text: newer.text, sources: op.sources, personal: op.op === "add" && op.personal } : op;
	});
	// An open item keeps her words: a change of it only takes out the steps it settles (itemAfter), and every step
	// settled is the learn's own "done". One of hers or a pinned one stays as it is.
	const rowText = new Map(outcome.rows.map((row) => [row.entryId, row.text]));
	const openItem = (id: string) => { const entry = findEntryLocation(read, id)?.entry; return entry?.kind === "item" && entry.status !== "done" ? entry : undefined; };
	const settledOf = new Map<string, SettledStep[]>();
	for (const op of ops) if (op.op === "change" && openItem(op.id)) settledOf.set(op.id, [...(settledOf.get(op.id) ?? []), ...(op.settled ?? [])]);
	const stepsLeft = new Map<string, string>();
	const done: JournalOp[] = [];
	for (const [id, settled] of settledOf) {
		const item = openItem(id)!;
		if (!free(item, ctx.hers) || settled.length === 0) continue;
		const after = itemAfter(item, settled, rowText);
		if (after === null) done.push({ op: "done", id, sources: settled.map((each) => each.source) });
		else if (after !== item.text) stepsLeft.set(id, after);
	}
	let doc = applyLearnOps(read, summaryOps(ctx, read, summary, [...ops.filter((op) => !(op.op === "change" && settledOf.has(op.id))), ...done]), opsInput(ctx, summary, outcome.rows, savedDate), out).doc;
	for (const [id, text] of stepsLeft) {
		const at = findEntryLocation(doc, id);
		if (!at || at.entry.text !== openItem(id)!.text) continue;
		doc = cloneDocument(doc);
		findEntryLocation(doc, id)!.entry.text = text;
	}
	// Never words she deleted. What those notes said counts as said for the passages they rest on: such a passage is
	// not kept in Archived notes either, unless it holds more than they said.
	const sheDeleted: string[] = [];
	for (const topic of doc.topics) topic.entries = topic.entries.filter((entry) => !(out.added.has(entry.id) && deleted(entry.text) && sheDeleted.push(entry.text)));
	// Each new note against the note it was set beside, and the older notes its sentences best match: the fold tags only
	// a pair it reads as one subject with another value, so most newer words would stand beside the old ones untagged.
	// Either way only the same words with one value different take an older sentence's place (newerWordsIn).
	const older = doc.topics.flatMap((topic) => topic.entries.filter((entry) => !out.added.has(entry.id) && entry.status !== "done"));
	const best = noteMatcher(older);
	const pairs: Array<[string, string]> = [...out.besideOf];
	for (const id of out.added) {
		const added = findEntryLocation(doc, id)?.entry;
		for (const match of new Set(sentencesIn(added?.text.replace(/^\s*[-*]\s+/, "") ?? "").flatMap((sentence) => best(sentence) ?? []))) if (!pairs.some(([a, b]) => a === id && b === match.id)) pairs.push([id, match.id]);
	}
	// Never an add of an earlier line of the summary in place of a note it changed on a later one: its ops landed in the
	// order of its lines, so the later line's value stays live. The add is known by its words; one the judging reworded
	// takes a place as before.
	const lineOf = (op: JournalOp) => Math.max(-1, ...(op.sources ?? []).filter((id) => keyOfRow(id) === keyOf(summary)).map((id) => Number(id.slice(id.lastIndexOf("#") + 1))));
	const changedOn = (id: string) => Math.max(-1, ...ops.filter((op) => op.op === "change" && op.id === id).map(lineOf));
	const addedOn = (id: string) => { const words = plainWords(findEntryLocation(doc, id)?.entry.text ?? ""); const op = ops.find((each) => each.op === "add" && plainWords(each.text) === words); return op ? lineOf(op) : Infinity; };
	doc = newerWordsIn(doc, summary, pairs.filter(([added, of]) => !out.changed.has(of) || addedOn(added) >= changedOn(of)), ctx.hers);
	doc = starterOut(doc, ctx.hers);
	const made = new Set([...out.added, ...out.changed].filter((id) => findEntryLocation(doc, id)));
	return { doc, made, sheDeleted };
}

/**
 * The passages Archived notes keep of `checks`, as memory stands once the summary that settles them has landed (a later
 * summary's op may say an earlier one's line): one no op cites, and one with a value no live note says;
 * never words she deleted, nor words a live note says, each word they are about. Only of a summary whose conversation
 * the room's search cannot read, the search finds the others' words there, or a passage that settles a sentence and says
 * nothing a note could take as what holds now (keepAlways). Their count.
 */
function leftOutOf(doc: MemoryDocument, checks: Outcome["checks"], outcome: Outcome, sheDeleted: readonly string[], deleted: (text: string) => boolean, savedDate: string, archiveAppend: MemoryArchiveAppend[]): number {
	let archived = 0;
	for (const { passage: { row, words }, from } of checks) {
		const live = liveTexts(doc);
		const known = knownIn([...live, ...sheDeleted].join("\n"));
		const whole = !outcome.cited.has(row.entryId) || valuesIn(words).some((value) => !knows(known, value));
		if (!whole || (outcome.searchable.has(from) && !outcome.keepAlways.has(row.entryId)) || deleted(asNote(words)) || live.some((text) => saysAll(words, text))) continue;
		const id = formatEntryId(doc.nextEntryNumber);
		doc.nextEntryNumber += 1;
		archiveAppend.push({ entry: { id, kind: "fact", saved: savedDate, from, pinned: false, text: asNote(words) }, why: "update", topic: MEMORY_GENERAL_TOPIC, section: "Deep Memory" });
		archived += 1;
	}
	return archived;
}

/** The words a new room's starter item has (persistent-agent-constitution.ts writes it). */
const STARTER_ITEM = /^\s*-?\s*Get to know .+: current projects, priorities, and how they prefer to work\.?\s*$/;

/**
 * The app's own starter item goes with the update: written from a constant, it was never a task of hers, so nothing of
 * hers is lost. Taken out, not ticked or archived; the save's change rows keep it for Undo. One she typed, edited or
 * pinned stays as it is.
 */
function starterOut(doc: MemoryDocument, hers: ReadonlySet<string>): MemoryDocument {
	if (!doc.topics.some((topic) => topic.entries.some((entry) => STARTER_ITEM.test(entry.text) && free(entry, hers)))) return doc;
	const next = structuredClone(doc);
	for (const topic of next.topics) topic.entries = topic.entries.filter((entry) => !(STARTER_ITEM.test(entry.text) && free(entry, hers)));
	return next;
}

/**
 * An open item from before learning started (`startDay`, learnStartDay), hers or the room's, and one a learn of the chat
 * from before saved since (learnedBefore). The update leaves it open and with its words: hers and a pinned one whatever a
 * summary says, the room's until a summary's own line shows it done (checkedSteps).
 * One saved on that day or after is one she asked for since, and so is one copied from a room where it was not from
 * before (copiedNew). With no start day none is.
 */
const oldItem = (startDay: string) => (entry: MemoryEntry) =>
	Boolean(startDay) && entry.kind === "item" && entry.status !== "done" && !entry.copiedNew && (!entry.saved || entry.saved < startDay || learnedBefore(entry, startDay));

/**
 * A chat learn's item whose newest message is from more than a day before the UTC day learning started. `learned` is
 * that message's local day, at most a day behind its UTC day in any zone, so an item resting on a message she wrote
 * after the update never counts. An item a learn of the chat from before saved on the update's day or the day before
 * is the learn's own to keep off the list (applyLearnOps, fromBefore).
 */
const learnedBefore = (entry: MemoryEntry, startDay: string) =>
	!!entry.from?.startsWith("chat-learn_") && !!entry.learned && entry.learned < new Date(Date.parse(startDay) - 86_400_000).toISOString().slice(0, 10);

/**
 * Whether an open item of the room is one from before its update, which its move leaves as it is, as the room stands: a
 * copy into a new room (room-from-room.ts) keeps that. A room whose move is done tells none apart; one the update has
 * not run in holds no other kind.
 */
export function oldItemIn(agentId: string): (entry: MemoryEntry) => boolean {
	const read = readProgress(agentId);
	if (read.kind === "done" || movedBefore(agentId)) return () => false;
	const startDay = learnStartDay(agentId);
	return startDay ? oldItem(startDay) : (entry) => entry.kind === "item" && entry.status !== "done";
}

/**
 * Sentences of an old note written back as one add (`words`, joined under the limit) through `put` (rewritten). Where
 * the room's judging writes no note of the joined add and changes none (it set the add aside, or dropped it, for one
 * sentence that is another note's double), each sentence is judged on its own: a double drops, an older value of a
 * newer note goes into `kept`, and one no note says is a live note. An add the judging takes stays joined.
 */
function writtenBack(doc: MemoryDocument, words: string, kept: MemoryArchiveAppend[], put: (doc: MemoryDocument, text: string) => MemoryDocument): MemoryDocument {
	const aside = kept.length;
	const next = put(doc, `- ${words}`);
	const notesOf = (of: MemoryDocument) => JSON.stringify(of.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry.text])));
	const sentences = splitOf(words, SPLITS.sentence);
	if (sentences.length < 2 || notesOf(next) !== notesOf(doc)) return next;
	kept.length = aside;
	return sentences.reduce((each, sentence) => put(each, `- ${sentence}`), doc);
}

/**
 * One op of a rewrite of an old note, applied with that note's own provenance: where it came from, its day, its parts,
 * its origin and source. A split's notes are then found by all that finds the note. `newest`: a later day the op's
 * words are from, when they are from a newer note than this one. Words the room's judging sets aside as an older value
 * go into `kept`, as Archived rows of the update in the old note's topic.
 */
function rewritten(doc: MemoryDocument, op: WordsOp, noteId: string, savedDate: string, was = findEntryLocation(doc, noteId), newest?: string, dayBefore: (entry: MemoryEntry) => string = dayOf, kept: MemoryArchiveAppend[] = []): MemoryDocument {
	if (!was) return doc;
	const old = was.entry;
	const day = newest && newest > dayBefore(old) ? newest : dayBefore(old);
	// An open item is her own ask: a rewrite adds none. What it splits off an old note, an item too, is a fact under the
	// topic its words fit.
	const onList = (title: string) => title.trim().toLowerCase() === MEMORY_ACTIVE_ITEMS_TOPIC.toLowerCase() || doc.topics.some((topic) => topic.section === "Active Items" && topic.title.trim().toLowerCase() === title.trim().toLowerCase());
	const offList = op.op === "add" && (onList(op.topic) || (!op.topic.trim() && was.topic.section === "Active Items"));
	const home = offList ? placeByCode(doc, op.text, MEMORY_GENERAL_TOPIC) : was.topic.title;
	const raw = op.op === "change" ? { op: "update", id: op.id, text: op.text } : { op: "add", topic: offList ? home : op.topic, kind: "fact", text: op.text };
	const decided = decideFoldOps([readFoldOp(raw, 0)], listAreas(doc), { text: old.text, ...(day ? { date: day } : {}) }, { homeTopic: () => home });
	if (decided.ops.length === 0) return doc;
	const parts = parseNoteParts(old.parts);
	const applied = applyFoldOps(doc, decided.ops, { sessionId: old.from!, savedDate, nextEntryNumber: doc.nextEntryNumber, ...(day ? { sessionDate: day } : {}), ...(parts.length ? { parts } : {}) });
	const added = new Set(applied.record.added.map((row) => row.id));
	// Words the judging sets aside as an older value of a newer note go to Archived notes as words the update left out,
	// with the old note's place and provenance, as a note split off it would have: the judging can take a sentence about
	// another subject for an older value, so they can be brought back where they were.
	for (const row of applied.record.history) kept.push({ entry: { id: row.id, kind: old.kind, saved: old.saved ?? savedDate, ...(old.from ? { from: old.from } : {}), pinned: false, text: row.text, ...(row.learned ? { learned: row.learned } : {}), ...(row.parts ? { parts: row.parts } : {}), ...(old.origin ? { origin: old.origin } : {}), ...(old.source ? { source: old.source } : {}) }, why: "update", topic: was.topic.title, section: was.topic.section });
	for (const row of [...applied.record.added, ...applied.record.updated, ...applied.record.superseded]) {
		const entry = findEntryLocation(applied.doc, row.id)?.entry;
		if (!entry) continue;
		if (old.origin) entry.origin = old.origin;
		else delete entry.origin;
		if (old.source) entry.source = old.source;
		else delete entry.source;
		// A piece split off is the old note's words: its saved day, never the move's, so it never reads newer than the
		// notes saved between the two.
		if (added.has(row.id)) {
			if (old.saved) entry.saved = old.saved;
			delete entry.updated;
		}
	}
	return applied.doc;
}

/**
 * Locked. Memory as `doc` says, in one save of the move, its line named. Archived notes get only what the size rule
 * moves out and `archiveAppend`: a note's old words are in the save's change rows, which History shows and Undo reads.
 */
function saveRowsLocked(ctx: Ctx, source: string, doc: MemoryDocument, archiveAppend: MemoryArchiveAppend[], run: { summaries: number; summary: string; keys: string[]; byModel: number; split: number; leftOut: number; unsearchable: number; unread: number; askedAgain: number; stillOut: number; notes: MoveNoteOrigin[] } | { rewritten: number; refused: number }): void {
	const fitted = withinBudget(ctx.agentId, source, doc);
	const appends = [...archiveAppend, ...fitted.movedOut];
	const rows = runChangeRowsOf(source, renderMemoryDocument(fitted.doc, "storage"), { archiveAppend: appends });
	if (rows.length === 0) return;
	// Counts only, for the trials: the values of the old words this save changed or took out, still said by a live note
	// or not: those are in the save's History, and some also in Archived notes (rewritten).
	const live = knownIn(liveTexts(fitted.doc).join("\n"));
	const old = rows.flatMap((row) => (row.what === "note" && row.before ? valuesIn(row.before.entry.text) : []));
	const stillLive = old.filter((value) => knows(live, value)).length;
	if (old.length > 0) console.warn(`[summaries-to-notes] old values: ${stillLive} live, ${old.length - stillLive} only in History`);
	const runId = `summaries_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
	applyNoteChangesLocked(ctx.agentId, { runKind: "chat-learn", runId, readAt: new Date().toISOString(), rows, archiveAppend: appends }, {
		why: "chat-learn",
		snapshotLabel: "chat-learn",
		unseen: true,
		whileAnswering: "land",
		// No conversation is named: Forget of the chat leaves these notes, as it leaves the summaries they came from.
		eventRecord: (input) => chatLearnRecord(ctx.agentId, { runId, trigger: "summaries", lineId: lineIdOf(ctx.moveId), model: ctx.model, archiveAppend: appends, run: () => run }, input),
	});
}

/** A note a summary's save wrote, read by no screen: the summary it came from, and whether the model's reply or code's split wrote it. A save from before the list has none. */
interface MoveNoteOrigin {
	id: string;
	title: string;
	date: string;
	by: "model" | "split";
	/** Written from a passage the summary parked: a later batch's question asks whether a later line settles it. */
	parked?: true;
}

/**
 * A batch's notes in and its summaries out, in one save, each summary only while it is still there word for word. A
 * summary changed or gone since stays out of the save; true when one did.
 */
async function saveBatch(ctx: Ctx, batch: readonly Summary[], outcomes: readonly Outcome[], progress: Progress): Promise<boolean> {
	return withRoomSaveLock(ctx.agentId, () => {
		// A Forget waiting to finish finishes first.
		settleRoom(ctx.agentId);
		assertGoesOn(ctx);
		if (moveUndone(ctx.agentId, ctx.moveId)) {
			writeProgress(ctx.agentId, "done");
			throw new RunDropped();
		}
		const now = readMemory(ctx.agentId);
		const waiting = waitingIn(now);
		const source = renderMemoryDocument(now, "storage");
		const savedDate = savedToday();
		let doc = now;
		const archiveAppend: MemoryArchiveAppend[] = [];
		const notes: MoveNoteOrigin[] = [];
		const taken: Array<{ summary: Summary; outcome: Outcome; archived: number }> = [];
		const sheDeleted: string[] = [];
		const changedIds = new Set<string>();
		// The steps of old notes the landed summaries' changes name settled, by note id (valuesKept, noteSteps).
		const settled = new Map<string, Set<string>>();
		const dayOfRow = (id: string) => batch.find((one) => keyOf(one) === keyOfRow(id))?.date || UNDATED;
		const deleted = deletedByHer(ctx.agentId);
		const parkedRows = new Set(outcomes.flatMap((each) => each.passages).filter((passage) => passage.parked).map((passage) => passage.row.entryId));
		// The checks a summary left out of the save would have settled: made once the rest have landed, for passages of a summary that leaves.
		const unsettled: Array<{ checks: Outcome["checks"]; outcome: Outcome }> = [];
		let left = false;
		// A summary changed or gone since stays out, and so does one whose ops rest on a passage of one out: its notes
		// would carry the words that left. It waits, and the next run reads it without them.
		const out = new Set(batch.filter((summary) => waiting.find((each) => keyOf(each) === keyOf(summary))?.text !== summary.text).map(keyOf));
		for (let grew = out.size > 0; grew; ) {
			const gone = new Set(batch.flatMap((summary, n) => (out.has(keyOf(summary)) ? outcomes[n].passages.map((passage) => passage.row.entryId) : [])));
			const more = batch.filter((summary, n) => !out.has(keyOf(summary)) && outcomes[n].ops.some((op) => [...(op.sources ?? []), ...(op.op === "change" ? (op.settled ?? []).map((each) => each.source) : [])].some((id) => gone.has(id))));
			for (const summary of more) out.add(keyOf(summary));
			grew = more.length > 0;
		}
		batch.forEach((summary, n) => {
			if (out.has(keyOf(summary))) {
				left = true;
				unsettled.push({ checks: outcomes[n].checks, outcome: outcomes[n] });
				return;
			}
			// Oldest first: each summary's notes land on memory as the ones before it left it.
			const applied = applySummary(ctx.agentId, renderMemoryDocument(doc, "storage"), summary, outcomes[n], savedDate, ctx);
			doc = applied.doc;
			for (const id of applied.made) changedIds.add(id);
			// Its notes by where they came from stay with its save: the move's own record goes when the move is done.
			// A note an add resting only on parked passages wrote, known by its words, is marked: a later batch asks about it (parkedMade).
			const fromParked = new Set(outcomes[n].ops.flatMap((op) => (op.op === "add" && onParked(op, parkedRows) ? [plainWords(op.text)] : [])));
			notes.push(...[...applied.made].map((id) => ({ id, title: summary.title, date: summary.date, by: "model" as const, ...(fromParked.has(plainWords(findEntryLocation(doc, id)?.entry.text ?? "")) ? { parked: true as const } : {}) })));
			sheDeleted.push(...applied.sheDeleted);
			const rowText = new Map(outcomes[n].rows.map((row) => [row.entryId, row.text]));
			for (const op of outcomes[n].ops) {
				const note = op.op === "change" ? findEntryLocation(now, op.id)?.entry : undefined;
				if (op.op !== "change" || !note) continue;
				for (const step of noteSteps(note, op.settled ?? [], rowText, dayOfRow)) settled.set(op.id, (settled.get(op.id) ?? new Set()).add(step));
			}
			taken.push({ summary, outcome: outcomes[n], archived: leftOutOf(doc, outcomes[n].checks, outcomes[n], sheDeleted, deleted, savedDate, archiveAppend) });
		});
		if (taken.length === 0) return left;
		doc = valuesKept(source, doc, changedIds, savedDate, ctx.hers, archiveAppend, settled, parkedMade(ctx.agentId, ctx.moveId));
		// After valuesKept, which reads a changed note's words as its change left them.
		const landed = new Set(taken.map((each) => keyOf(each.summary)));
		doc = stepsSettledOut(doc, now, outcomes[0].stepsOut, (id) => landed.has(keyOfRow(id)), new Map(outcomes.flatMap((each) => each.rows.map((row) => [row.entryId, row.text] as const))), dayOfRow, ctx.hers, savedDate, archiveAppend);
		const leaving = new Set(taken.map((each) => each.summary.id));
		for (const { checks, outcome } of unsettled) taken[taken.length - 1].archived += leftOutOf(doc, checks.filter((check) => leaving.has(check.from)), outcome, sheDeleted, deleted, savedDate, archiveAppend);
		doc = { ...doc, recentContext: recentContextWithout(doc.recentContext, new Set(taken.map((each) => each.summary.id))) };
		const kept = notes.filter((note) => findEntryLocation(doc, note.id));
		const sum = (of: (each: (typeof taken)[number]) => number) => taken.reduce((total, each) => total + of(each), 0);
		saveRowsLocked(ctx, source, doc, archiveAppend, { summaries: taken.length, summary: keyOf(taken[0].summary), keys: taken.map((each) => keyOf(each.summary)), byModel: sum((each) => each.outcome.byModel), split: 0, leftOut: sum((each) => each.archived), unsearchable: taken.filter((each) => !each.outcome.unread && !each.outcome.searchable.has(each.summary.id)).length, unread: taken.filter((each) => each.outcome.unread).length, askedAgain: sum((each) => each.outcome.askedAgain), stillOut: sum((each) => each.outcome.stillOut), notes: kept });
		for (const each of taken) Object.assign(progress.summaries[keyOf(each.summary)], { state: "saved", model: each.outcome.byModel, code: each.archived });
		writeProgress(ctx.agentId, progress);
		return left;
	});
}

// --- the old notes ------------------------------------------------------------------------

/**
 * A note the room kept before its update, which the move may rewrite: saved before the day learning started (one with no
 * day is from before), never one a learn, Memorize or anything else wrote since. Notes keep a day, not a time, so a note
 * saved on the update's own day is not old. Never hers, a pinned one or an open item. A note with no mark of where it
 * came from is one the file held before notes had records: the room's, as far as anything can tell.
 */
const oldNote = (startDay: string, hers: ReadonlySet<string>) => (entry: MemoryEntry) =>
	(!entry.saved || entry.saved < startDay) && !entry.from?.startsWith("chat-learn_") && !entry.copiedNew && free(entry, hers) && entry.kind !== "item";

/**
 * Whether a note of the room is one from before the update its move still owes a rewrite, as the room stands: a copy
 * into a new room (room-from-room.ts) keeps that, so the new room rewrites only those. A room whose move is done owes
 * none; one the update has not run in yet holds no other kind.
 */
export function oldNoteIn(agentId: string): (entry: MemoryEntry) => boolean {
	const read = readProgress(agentId);
	if (read.kind === "done" || (read.kind === "moving" && read.progress.oldNotes === "done") || movedBefore(agentId)) return () => false;
	const sent = new Set(read.kind === "moving" ? read.progress.oldDone : []);
	const startDay = learnStartDay(agentId);
	const hers = hersOf(agentId);
	const old = startDay ? oldNote(startDay, hers) : (entry: MemoryEntry) => free(entry, hers) && entry.kind !== "item";
	return (entry) => !sent.has(entry.id) && old(entry);
}

/** An old note as a call reads it. */
type OldNote = LearnNoteInView;

/**
 * The old notes a move sends, not sent already. An open item is never sent: its tasks stay as she has them until a
 * summary or a learn speaks of them. A note's day is not shown: a rewrite drops no value as outdated, and a day shown
 * beside a note is copied into its words as a date the note never said.
 */
function oldNotesToSend(doc: MemoryDocument, isOld: (entry: MemoryEntry) => boolean, sent: readonly string[]): OldNote[] {
	return doc.topics.flatMap((topic) => topic.entries.filter((entry) => isOld(entry) && entry.kind !== "item" && !sent.includes(entry.id)).map((entry): OldNote => ({ id: entry.id, topic: topic.title, text: entry.text })));
}

/** The old notes in reads: whole topics together up to the size of a read, a topic larger than that cut along its notes. */
function oldNoteReads(notes: readonly OldNote[], most: number): OldNote[][] {
	const reads: OldNote[][] = [];
	let read: OldNote[] = [];
	let size = 0;
	const flush = () => {
		if (read.length > 0) reads.push(read);
		read = [];
		size = 0;
	};
	const topics = new Map<string, OldNote[]>();
	for (const note of notes) topics.set(note.topic, [...(topics.get(note.topic) ?? []), note]);
	for (const members of topics.values()) {
		const whole = members.reduce((sum, note) => sum + estimateTokens(note.text), 0);
		if (size + whole > most) flush();
		for (const note of members) {
			const tokens = estimateTokens(note.text);
			if (size + tokens > most) flush();
			read.push(note);
			size += tokens;
		}
	}
	flush();
	return reads;
}

/** A rewrite of some old notes of one read: the notes its ops come from, and the ops. */
type Rewrite = { notes: string[]; ops: WordsOp[] };

/**
 * A read's reply as rewrites. Each op is judged on the notes it names as sources: it is refused alone when it is over the
 * limit, names no note of the read, or gives a figure, a name or a date those notes do not hold. A note named by the ops
 * taken goes only when they say every figure, amount with its currency, date, code and name of it, and no sentence of it
 * with its "not" lost (turnedIn): an old note's values
 * leave live memory only for a newer note, never for a tidier one. Otherwise the ops naming it are refused too and it
 * stays word for word, until every note named is said whole. The ops left, joined by a note they share, are the
 * rewrites. A refusal names only the notes no op taken names: those are asked again. `nameOnly`: refused for names alone.
 */
function rewritesOf(read: readonly OldNote[], ops: readonly WordsOp[]): { taken: Rewrite[]; refused: Array<{ notes: string[]; why: string; nameOnly: boolean }> } {
	const inRead = new Map(read.map((note) => [note.id, note]));
	// A source that is no note of the read says nothing of where the op comes from.
	const sourcesOf = (op: WordsOp) => [...new Set([...(op.op === "change" ? [op.id] : []), ...op.sources])].filter((id) => inRead.has(id));
	const refused: Array<{ notes: string[]; why: string; nameOnly: boolean }> = [];
	// A change of a note outside the read is left out alone: that note was never read here.
	let live = ops.filter((op) => op.op !== "change" || inRead.has(op.id)).filter((op) => {
		const sources = sourcesOf(op);
		const source = sources.map((id) => inRead.get(id)!.text).join("\n");
		const lacking = sources.length > 0 && op.text.length <= NOTE_LIMIT_CHARS ? valuesLacking(op.text, source, source) : [];
		const why = sources.length === 0 ? "it names no note of this read as its source"
			: op.text.length > NOTE_LIMIT_CHARS ? `longer than ${NOTE_LIMIT_CHARS} characters: write it shorter, or as two notes`
			: lacking.length > 0 ? `the notes it comes from do not say ${lacking.map((value) => value.label).join(", ")}` : undefined;
		if (why) refused.push({ notes: sources, why, nameOnly: false });
		return !why;
	});
	for (;;) {
		const short = read.flatMap((note) => {
			const carriers = live.filter((op) => sourcesOf(op).includes(note.id));
			if (carriers.length === 0) return [];
			const said = knownIn(carriers.map((op) => op.text).join("\n"));
			const lost = valuesIn(note.text).filter((value) => !knows(said, value));
			const sentences = carriers.flatMap((op) => sentencesOf(op.text, false));
			const turned = lost.length > 0 ? undefined : sentencesOf(note.text, false).find((sentence) => turnedIn(sentence, sentences));
			return lost.length > 0 || turned ? [{ id: note.id, lost, turned }] : [];
		});
		if (short.length === 0) break;
		for (const { id, lost, turned } of short) refused.push({ notes: [id], why: turned ? `it says the opposite of "${turned}": keep a "not" where the note has one, and add none` : `it leaves out ${[...new Set(lost.map((value) => value.label))].join(", ")}: keep each of them`, nameOnly: !turned && lost.every((value) => value.kind === "name") });
		const out = new Set(short.map((each) => each.id));
		live = live.filter((op) => !sourcesOf(op).some((id) => out.has(id)));
	}
	// Ops joined by a note they share, each group in the order of its ops.
	const groupOf = new Map<string, number>();
	const groups: Array<{ notes: Set<string>; ops: WordsOp[] }> = [];
	for (const op of live) {
		const sources = sourcesOf(op);
		const group = { notes: new Set(sources), ops: [op] };
		for (const at of new Set(sources.map((id) => groupOf.get(id)).filter((at): at is number => at !== undefined))) {
			for (const id of groups[at].notes) group.notes.add(id);
			group.ops.unshift(...groups[at].ops);
			groups[at] = { notes: new Set(), ops: [] };
		}
		groups.push(group);
		for (const id of group.notes) groupOf.set(id, groups.length - 1);
	}
	const taken = groups.filter((each) => each.ops.length > 0).map((each) => ({ notes: read.filter((note) => each.notes.has(note.id)).map((note) => note.id), ops: each.ops }));
	const named = new Set(taken.flatMap((each) => each.notes));
	return { taken, refused: refused.map((each) => ({ ...each, notes: each.notes.filter((id) => !named.has(id)) })).filter((each) => each.notes.length > 0) };
}

/**
 * One rewrite onto memory, only while each of its notes is still as the call read it and still an old one. Its first op
 * takes the place and the provenance of the note it changes (or its first note); its other ops are notes beside it,
 * each with the provenance of the newest note it takes words from. No op is older than the newest note it takes words
 * from, so none reads as an older value of that note. A note it merges away leaves: rewritesOf took the rewrite only
 * because its ops say every value of it, and its old words are in the save's change rows. A sentence of its notes that
 * check cannot see leave (one with no value, or one whose values stand in another sentence) stays as a note of its own
 * beside them, word for word, with its note's day and source, when no live note says it (unsaidIn). Words the room's judging (decideFoldOps) takes for an older value
 * of a note learned later go into `kept`, Archived rows a person can bring back; History shows them in the save's
 * change rows too. Should the notes it leaves live not say every value of its notes after all (an op that lands as no
 * note), it is not applied, and `kept` gets nothing of it.
 */
function rewriteApplied(doc: MemoryDocument, rewrite: Rewrite, read: readonly OldNote[], isOld: (entry: MemoryEntry) => boolean, savedDate: string, dayBefore: (entry: MemoryEntry) => string, kept: MemoryArchiveAppend[]): MemoryDocument | null {
	const aside: MemoryArchiveAppend[] = [];
	const was = new Map(read.map((note) => [note.id, note.text]));
	const found = rewrite.notes.map((id) => findEntryLocation(doc, id));
	if (found.some((each, at) => !each || each.entry.text !== was.get(rewrite.notes[at]) || !isOld(each.entry))) return null;
	const dayOfNote = new Map(found.map((each) => [each!.entry.id, dayBefore(each!.entry)]));
	// The newest of the rewrite's notes an op takes words from, by day.
	const newestOf = (op: WordsOp, keep: string) => [...new Set([...(op.op === "change" ? [op.id] : []), ...op.sources, keep])].filter((id) => dayOfNote.has(id)).reduce((best, id) => (dayOfNote.get(id)! > dayOfNote.get(best)! ? id : best), keep);
	const change = rewrite.ops.find((op) => op.op === "change" && rewrite.notes.includes(op.id));
	const keep = change?.op === "change" ? change.id : rewrite.notes[0];
	const [first, ...rest] = change ? [change, ...rewrite.ops.filter((op) => op !== change)] : rewrite.ops;
	let next = rewritten(doc, { op: "change", id: keep, text: first.text, sources: first.sources, personal: first.personal }, keep, savedDate, undefined, dayOfNote.get(newestOf(first, keep)), dayBefore, aside);
	for (const op of rest) {
		const from = newestOf(op, keep);
		next = rewritten(next, { op: "add", topic: op.op === "add" ? op.topic : "", text: op.text, sources: op.sources, personal: op.personal }, from, savedDate, findEntryLocation(next, from), undefined, dayBefore, aside);
	}
	for (const id of rewrite.notes.filter((each) => each !== keep)) {
		const at = findEntryLocation(next, id);
		if (!at) continue;
		next = structuredClone(next);
		const topic = next.topics.find((each) => each.title === at.topic.title && each.section === at.topic.section)!;
		topic.entries = topic.entries.filter((entry) => entry.id !== id);
	}
	for (const at of found) {
		const cut = wholeSentences(at!.entry.text, unsaidIn(at!.entry.text, next)).map(asSentence);
		for (const words of underLimit(cut)) next = writtenBack(next, words, aside, (from, text) => rewritten(from, { op: "add", topic: at!.topic.title, text, sources: [], personal: false }, at!.entry.id, savedDate, at!, undefined, dayBefore, aside));
	}
	const before = new Set(doc.topics.flatMap((topic) => topic.entries.map((entry) => entry.id)));
	const left = knownIn(next.topics.flatMap((topic) => topic.entries.filter((entry) => !before.has(entry.id) || rewrite.notes.includes(entry.id)).map((entry) => entry.text)).join("\n"));
	if (valuesIn(rewrite.notes.map((id) => was.get(id)!).join("\n")).some((value) => !knows(left, value))) return null;
	kept.push(...aside);
	return next;
}

/** A rate refusal of one old notes' call: the pass takes one call fewer in flight and asks it again, at no cost. */
class RateRefused extends Error {}

/**
 * Runs `jobs`, `start` at once. A RateRefused job is asked again with one fewer in flight; at one, it stops the run as a
 * provider that never took a call does. Any other failure lets the jobs in flight land, then ends the run with it.
 */
/** Runs `jobs`, `start` at once; while `pause` says so it starts no more. Whether every job ran. */
async function inFlight<T>(jobs: readonly T[], start: number, run: (job: T) => Promise<void>, pause: () => boolean = () => false): Promise<boolean> {
	const queue = [...jobs];
	const live = new Set<Promise<void>>();
	let limit = start;
	let stop: unknown;
	while (queue.length > 0 || live.size > 0) {
		while (stop === undefined && live.size < limit && queue.length > 0 && !pause()) {
			const job = queue.shift()!;
			const call: Promise<void> = run(job).catch((error) => {
				if (error instanceof RateRefused && limit > 1) {
					limit -= 1;
					queue.unshift(job);
				} else stop ??= error instanceof RateRefused ? new RunDropped() : error;
			}).finally(() => live.delete(call));
			live.add(call);
		}
		if (live.size === 0) break;
		await Promise.race(live);
	}
	if (stop !== undefined) throw stop;
	return queue.length === 0;
}

/**
 * The room's old notes rewritten into compact topics: whole topics a call, every call at once, each landing in its
 * own save as it comes back. A call that gives nothing usable, and the rewrites a reply had refused, are asked once more;
 * then their notes stay word for word.
 */
async function rewriteOldNotes(ctx: Ctx, progress: Progress): Promise<void> {
	const startDay = learnStartDay(ctx.agentId);
	if (!startDay) return;
	const doc = readMemory(ctx.agentId);
	const topics = [...new Set(doc.topics.map((topic) => topic.title))];
	const refusals = { groups: 0, forNames: 0, cut: 0 };
	const reads = oldNoteReads(oldNotesToSend(doc, oldNote(startDay, ctx.hers), progress.oldDone), oldNotesReadTokens(ctx.model));
	// Every read at once: a rate refusal takes one fewer in flight.
	const all = await inFlight(reads, reads.length, async (read) => {
		const ids = read.map((note) => note.id);
		const own: Ctx = { ...ctx, changeCount: roomChangeCountAtStart(ctx.agentId) };
		assertGoesOn(own);
		// Sent once: a stop after this costs no second payment for them.
		progress.oldDone.push(...ids);
		writeProgress(ctx.agentId, progress);
		try {
			let asked = read;
			let refusedBefore: string[] = [];
			for (let tries = 0; tries < 2 && asked.length > 0; tries += 1) {
				const reply = await ask(own, oldNotesPrompt(asked, topics, refusedBefore), { rateRefused: true, ...(OLD_NOTES_THINKING ? { thinking: OLD_NOTES_THINKING } : {}) });
				if (reply === CUT) {
					refusals.cut += 1;
					break;
				}
				const ops = reply === null ? null : readLearnOps(reply);
				if (!ops || ops.unreadable) continue;
				const { taken, refused } = rewritesOf(asked, ops.ops.filter((op): op is WordsOp => "text" in op));
				// Refused on the second try, they stay word for word: counted on the save, and in the pass's total.
				const last = tries === 1 ? refused : [];
				refusals.groups += last.length;
				refusals.forNames += last.filter((each) => each.nameOnly).length;
				await saveOldNotes(own, asked, taken, last.length, progress.daysAtStart);
				asked = asked.filter((note) => refused.some((each) => each.notes.includes(note.id)));
				refusedBefore = refused.map((each) => each.why);
			}
			progress.oldBack = (progress.oldBack ?? 0) + 1;
			writeProgress(ctx.agentId, progress);
		} catch (error) {
			progress.oldDone = progress.oldDone.filter((id) => !ids.includes(id));
			writeProgress(ctx.agentId, progress);
			throw error;
		}
	}, () => learnWaits(ctx.agentId));
	// Counts only, for the trials: how many refusals left notes word for word, how many for a name alone, and how many
	// replies the model's limit cut, whose notes stay as they are.
	if (refusals.groups > 0 || refusals.cut > 0) console.warn(`[summaries-to-notes] old notes: ${refusals.groups} rewrites refused, ${refusals.forNames} for a name alone, ${refusals.cut} replies cut`);
	// The reads not sent yet go on behind the learn that waits.
	if (!all) throw new GaveWay();
	progress.oldNotes = "done";
	writeProgress(ctx.agentId, progress);
}

/** A read's rewrites in one save, each only while its notes are as the call read them. */
async function saveOldNotes(ctx: Ctx, read: readonly OldNote[], taken: readonly Rewrite[], refused: number, daysAtStart: Progress["daysAtStart"]): Promise<void> {
	if (taken.length === 0) return;
	await withRoomSaveLock(ctx.agentId, () => {
		settleRoom(ctx.agentId);
		assertGoesOn(ctx);
		if (moveUndone(ctx.agentId, ctx.moveId)) {
			writeProgress(ctx.agentId, "done");
			throw new RunDropped();
		}
		const isOld = oldNote(learnStartDay(ctx.agentId), ctx.hers);
		const source = renderMemoryDocument(readMemory(ctx.agentId), "storage");
		let next = parseMemoryDocument(source);
		let count = 0;
		const kept: MemoryArchiveAppend[] = [];
		for (const rewrite of taken) {
			const applied = rewriteApplied(next, rewrite, read, isOld, savedToday(), (entry) => daysAtStart?.[entry.id] ?? dayOf(entry), kept);
			if (!applied) continue;
			next = applied;
			count += 1;
		}
		next = starterOut(next, ctx.hers);
		saveRowsLocked(ctx, source, next, kept, { rewritten: count, refused });
	});
}

// --- the line -----------------------------------------------------------------------------

type LearnedChange = Extract<RoomChange, { kind: "learned" }>;
/** The update's line while it runs: no save yet, nothing to undo. */
const runningLine = (upTo: string): LearnedChange => ({ kind: "learned", saveId: null, upTo, counts: { added: 0, changed: 0, movedOut: 0, fromRead: 0, personal: 0 }, upgrade: "running" });

/**
 * Locked. The update's one line says it is done: the line it wrote at its start, or a new one before her first message
 * since its last save when that line is gone with its conversation. It names the update's last save, whose Undo takes the
 * whole update back, and whether some of what it read went to Archived notes. An update undone since gets no new line.
 */
function settleLineLocked(agentId: string): void {
	const read = readProgress(agentId);
	if (read.kind !== "moving" || !read.progress.lineOwed) return;
	const all = readChangeSaves(createPersistentAgentInstance(agentId));
	const saves = savesOfMove(agentId, read.progress.moveId);
	const id = lineIdOf(read.progress.moveId);
	const thread = openConversation(agentId);
	const shown = (thread?.items as ThreadItem[] | undefined)?.find((item) => item.id === id);
	const change = readRoomChange((shown as { roomChange?: unknown } | undefined)?.roomChange);
	const upTo = change?.kind === "learned" ? change.upTo : "";
	if (saves.length === 0) {
		// Nothing to save: the update is done all the same, with nothing to undo.
		if (shown) updateRoomChangeLine(agentId, id, { ...runningLine(upTo), upgrade: "done" });
		return writeProgress(agentId, "done");
	}
	if (!thread) return;
	const last = saves.reduce((a, b) => (b.ts > a.ts ? b : a));
	const undone = saves.some((save) => undoneWhole(all, save));
	const summaries = saves.reduce((sum, save) => sum + (Number(save.record.run?.summaries) || 0), 0);
	const rewritten = saves.some((save) => Number(save.record.run?.rewritten) > 0);
	// What its saves left out: a summary's passage, or words the judging set aside (rewritten), each an Archived row of the update.
	const leftOut = saves.some((save) => Number(save.record.run?.leftOut) > 0 || (save.record.run?.archived ?? []).some((row: { why?: string }) => row.why === "update"));
	const movedOut = saves.reduce((sum, save) => sum + (save.record.run?.archived ?? []).filter((row: { why?: string }) => row.why === "budget").length, 0);
	const done = (at: string): RoomChange => ({ kind: "learned", saveId: last.saveId, upTo: at, counts: { added: 0, changed: 0, movedOut, fromRead: 0, personal: 0 }, summaries, ...(rewritten ? { rewritten: true as const } : {}), upgrade: "done", ...(leftOut ? { leftOut: true as const } : {}), ...(undone ? { undone: true as const } : {}) });
	if (shown) updateRoomChangeLine(agentId, id, done(upTo));
	else if (!undone) {
		const items = thread.items as ThreadItem[];
		const next = items.findIndex((item) => item.kind === "user" && typeof item.ts === "number" && item.ts > last.ts);
		insertRoomChangeLine(agentId, thread.threadId, next > 0 ? String(items[next - 1].id ?? "") : "", (at) => roomChangeLineItem(done(at), Date.now(), id));
	}
	writeProgress(agentId, "done");
}

// --- a move ---------------------------------------------------------------------------------

/**
 * What a move of the room would go through: its waiting summaries, whether it holds old notes, and the calls
 * its old notes take on `model` (before a move starts, on the reply limit most models have).
 */
function toMove(agentId: string, model: { provider: string; model: string } = { provider: "", model: "" }): { waiting: Summary[]; anyOld: boolean; oldCalls: number } {
	const doc = readMemory(agentId);
	const day = learnStartDay(agentId);
	// Which notes are hers is read from the room's history: only where a note could be old at all, since the Memory tab asks at each read.
	const maybe = day && doc.topics.some((topic) => topic.entries.some(oldNote(day, new Set())));
	const isOld = maybe ? oldNote(day, hersOf(agentId)) : () => false;
	return { waiting: waitingIn(doc), anyOld: doc.topics.some((topic) => topic.entries.some(isOld)), oldCalls: oldNoteReads(oldNotesToSend(doc, isOld, []), oldNotesReadTokens(model)).length };
}

/** The room's history says it was moved before, by a record since lost: it never moves again by itself. */
const movedBefore = (agentId: string) => readChangeSaves(createPersistentAgentInstance(agentId)).some(isConversion);

/** The move the room's history saw last, by its saves' line; null where its Undo took it back, or none was. */
function moveUnderWay(agentId: string): string | null {
	const last = readChangeSaves(createPersistentAgentInstance(agentId)).filter(isConversion).sort((a, b) => b.ts - a.ts)[0]?.record.lineId;
	const moveId = typeof last === "string" && last.startsWith(lineIdOf("")) ? last.slice(lineIdOf("").length) : "";
	return moveId && !moveUndone(agentId, moveId) ? moveId : null;
}

/**
 * A move's record, new: every waiting summary owed. Null for a room with nothing to move, one moved before, and one whose
 * update has not ended: with no day learning started nothing reads as from before, so the move waits for the update's
 * next run (its next open or start, memory-update-pass.ts) and writes nothing meanwhile.
 */
function startMove(agentId: string, model: { provider: string; model: string }, damaged = false): Progress | null {
	if (!learnStartDay(agentId)) return null;
	const { waiting, anyOld, oldCalls } = toMove(agentId, model);
	if (waiting.length === 0 && !anyOld) return null;
	// A record that is there and damaged is of a move under way: it goes on under its own name, so its one line and its
	// Undo hold all of it, unless that Undo was pressed.
	const underWay = damaged ? moveUnderWay(agentId) : null;
	if (!underWay && movedBefore(agentId)) {
		writeProgress(agentId, "done");
		return null;
	}
	const progress: Progress = { moveId: underWay ?? `move_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`, summaries: {}, oldDone: [] };
	for (const summary of waiting) progress.summaries[keyOf(summary)] = { state: "pending", calls: 0, model: 0, code: 0 };
	progress.oldCalls = oldCalls;
	progress.daysAtStart = Object.fromEntries(readMemory(agentId).topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, dayOf(entry)])));
	writeProgress(agentId, progress);
	return progress;
}

/** The paid calls a batch's read has had with no reply it could read: its summaries' most. */
const unreadOf = (batch: readonly Summary[], progress: Progress) => Math.max(0, ...batch.map((summary) => progress.summaries[keyOf(summary)]?.unreadCalls ?? 0));

/** A summary of a batch no reply could read in UNREAD_CALLS paid calls: each line left out, to Archived notes. */
const leftOutWhole = (summary: Summary): Outcome => {
	const passages = passagesOf(summary);
	return { passages, ops: [], rows: passages.map((passage) => passage.row), cited: new Set(), checks: passages.map((passage) => ({ passage, from: summary.id })), byModel: 0, newer: new Map(), searchable: new Set(), keepAlways: new Set(), stepsOut: new Map(), askedAgain: 0, stillOut: 0, unread: true };
};

/**
 * The waiting summaries read in batches and saved in order, oldest first. A batch may be read while the one before it
 * is still read only once the room's first summaries are saved, and only where the notes it is shown are none the other
 * one is shown. A stop or a call the provider never took costs no try: a batch not saved is asked again from its first
 * call, on memory as it is then. True when a summary she changed while its call ran waits for a later answer.
 */
async function moveSummaries(ctx: Ctx, pending: readonly Summary[], progress: Progress): Promise<boolean> {
	let left = false;
	let failed: unknown;
	let saves: Promise<void> = Promise.resolve();
	const flying: Array<{ shown: ReadonlySet<string>; saved: Promise<void> }> = [];
	const trialSaved = () => Object.values(progress.summaries).filter((record) => record.state === "saved").length >= TRIAL_SUMMARIES;
	const recordOf = (summary: Summary) => progress.summaries[keyOf(summary)];
	for (const batch of batchesOf(pending, ctx.model)) {
		// Until the first summaries are saved, a batch waits for the one before: they tell whether the model can read them.
		if (!trialSaved()) await saves;
		if (failed) break;
		if (learnWaits(ctx.agentId)) {
			failed = new GaveWay();
			break;
		}
		let shown = shownFor(ctx, batch);
		const clash = flying.filter((one) => [...shown].some((id) => one.shown.has(id)));
		if (clash.length > 0) {
			await Promise.allSettled(clash.map((one) => one.saved));
			if (failed) break;
			shown = shownFor(ctx, batch);
		}
		const own: Ctx = { ...ctx, changeCount: roomChangeCountAtStart(ctx.agentId) };
		const before = batch.map((summary) => ({ ...progress.summaries[keyOf(summary)] }));
		// What its unread calls cost stays counted.
		const undo = () => {
			batch.forEach((summary, n) => {
				const record = recordOf(summary);
				const unreadCalls = record.unreadCalls;
				Object.assign(record, before[n]);
				if (unreadCalls) record.unreadCalls = unreadCalls;
				else delete record.unreadCalls;
			});
			writeProgress(ctx.agentId, progress);
		};
		const read = (async () => {
			assertGoesOn(own);
			return await readBatch(own, batch, progress);
		})();
		const saved = saves.then(async () => {
			let outcomes: Outcome[];
			try {
				outcomes = await read;
			} catch (error) {
				// Its last paid call: no more is paid for it, and its lines are left out whole, as they stand.
				if (!(error instanceof NotRead) || failed || unreadOf(batch, progress) < UNREAD_CALLS) throw error;
				outcomes = batch.map(leftOutWhole);
			}
			// A batch read after one that failed is not saved before it: it is asked again later, uncounted.
			if (failed) return undo();
			if (await saveBatch(own, batch, outcomes, progress)) left = true;
		}).catch((error) => {
			if (error instanceof RunDropped || error instanceof NotRead) undo();
			failed ??= error;
		});
		read.catch(() => {});
		saves = saved;
		flying.push({ shown, saved });
	}
	await saves;
	await Promise.allSettled(flying.map((one) => one.saved));
	if (failed) throw failed;
	return left;
}

async function move(agentId: string, conversationId: string, model: { provider: string; model: string }, progress: Progress, signal: AbortSignal): Promise<void> {
	if (moveUndone(agentId, progress.moveId)) return writeProgress(agentId, "done");
	const waiting = waitingIn(readMemory(agentId));
	const keys = new Set(waiting.map(keyOf));
	// What is on disk decides: a summary no longer waiting left with a save of the move, or some other way.
	const saved = new Set(savesOfMove(agentId, progress.moveId).flatMap((save) => (Array.isArray(save.record.run?.keys) ? save.record.run.keys : [save.record.run?.summary])));
	for (const [key, record] of Object.entries(progress.summaries)) if (record.state === "pending" && !keys.has(key)) record.state = saved.has(key) ? "saved" : "gone";
	for (const summary of waiting) progress.summaries[keyOf(summary)] ??= { state: "pending", calls: 0, model: 0, code: 0 };
	writeProgress(agentId, progress);
	const ctx: Ctx = { agentId, conversationId, model, moveId: progress.moveId, signal, changeCount: roomChangeCountAtStart(agentId), hers: hersOf(agentId) };
	if (!progress.itemsAsNotes) {
		await withRoomSaveLock(agentId, () => {
			assertGoesOn(ctx);
			const source = renderMemoryDocument(readMemory(agentId), "storage");
			const made = starterOut(parseMemoryDocument(source), hersOf(agentId));
			if (renderMemoryDocument(made, "storage") !== source) saveRowsLocked(ctx, source, made, [], { rewritten: 0, refused: 0 });
		});
		Object.assign(progress, { itemsAsNotes: true, oldCalls: toMove(agentId, model).oldCalls });
		writeProgress(agentId, progress);
	}
	const left = await moveSummaries(ctx, waiting.filter((summary) => progress.summaries[keyOf(summary)].state === "pending"), progress);
	if (left) return;
	if (progress.oldNotes !== "done") await rewriteOldNotes(ctx, progress);
	progress.lineOwed = true;
	writeProgress(agentId, progress);
	await withRoomSaveLock(agentId, () => settleLineLocked(agentId));
}

async function convert(agentId: string, conversationId: string, model: { provider: string; model: string }): Promise<void> {
	if (!memoryOn(agentId) || memoryRunWorks(agentId, conversationId)) return;
	let read = readProgress(agentId);
	if (read.kind === "moving" && read.progress.lineOwed) {
		await withRoomSaveLock(agentId, () => settleLineLocked(agentId));
		read = readProgress(agentId);
	}
	if (read.kind === "done") return;
	// A record that can't be read starts the update over: what it saved before has left the waiting summaries, so
	// nothing is moved twice, and no mark left behind keeps a room's update from running.
	const progress = read.kind === "moving" ? read.progress : startMove(agentId, model, read.kind === "unreadable");
	if (!progress) return;
	// The update's one line, behind the answer that started it; a run that goes on finds it there.
	await withRoomSaveLock(agentId, () => insertRoomChangeLine(agentId, conversationId, "", (upTo) => roomChangeLineItem(runningLine(upTo), Date.now(), lineIdOf(progress.moveId))));
	let gaveWay = false;
	// An open Memory tab is told as the move goes to work and as it stops, however it stops.
	atWork.add(agentId);
	tellMemoryChanged(agentId);
	try {
		await withLearnStop(agentId, conversationId, async (signal) => {
			try {
				await move(agentId, conversationId, model, progress, signal);
			} catch (error) {
				if (error instanceof GaveWay) gaveWay = true;
				else if (!(error instanceof NotRead)) throw error;
			}
		}, () => convertSummariesAfterAnswer(agentId, conversationId, model));
	} finally {
		atWork.delete(agentId);
		tellMemoryChanged(agentId);
	}
	// Behind the learn it gave way to, from its record.
	if (gaveWay) convertSummariesAfterAnswer(agentId, conversationId, model);
}

// --- what starts it --------------------------------------------------------------------------

const working = new Set<Promise<void>>();

/**
 * Returns at once. The answer to a message she sent herself has ended, on `model`: the room's waiting summaries become
 * notes behind her next message. Nothing with Memory off, on a shared server, or in a room that did it already.
 */
export function convertSummariesAfterAnswer(agentIdRaw: string, conversationId: string, model: { provider: string; model: string }): void {
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	if (!memoryOn(agentId)) return;
	const run = queueRoomMemoryRun(agentId, () => convert(agentId, conversationId, model)).catch((error) => {
		if (!(error instanceof RunDropped)) console.warn(`[summaries-to-notes] a run ended early: ${errorForLog(error)}`);
	});
	working.add(run);
	void run.finally(() => working.delete(run));
}

/** Smokes only: resolves once every run asked so far has ended. */
export async function summariesSettledForTests(): Promise<void> {
	while (working.size > 0) await Promise.all(working);
}

// --- how far, for the Memory tab ------------------------------------------------------------

/** The rooms whose move is at work in this process right now. */
const atWork = new Set<string>();

/** How far a room's move stands; "memory-off" whatever it would be with Memory on. */
export type MoveProgress = { state: "owed" | "at-work" | "stopped" | "memory-off"; done: number; of: number };

/**
 * Where the room's move stands, for the Memory tab (memory-entries-api.ts): owed while the room has something a move
 * would go through and none has started, at work in this process right now, or stopped half way; with its steps done
 * of them all, a step being one summary or one call of old notes. With Memory off nothing starts or goes on, so it says
 * that instead, with the same counts. Counts only, and nothing is written. Null on a shared server, where no move runs,
 * and for a room with nothing to move, one moved before, and a move whose every step is done.
 */
export function moveProgressOf(agentId: string): MoveProgress | null {
	if (isSharedServer()) return null;
	const where = moveStandsAt(agentId);
	return where && !memoryOn(agentId) ? { ...where, state: "memory-off" } : where;
}

function moveStandsAt(agentId: string): MoveProgress | null {
	const read = readProgress(agentId);
	if (read.kind === "none") {
		const { waiting, oldCalls } = toMove(agentId);
		const of = waiting.length + oldCalls;
		return of > 0 && !movedBefore(agentId) ? { state: "owed", done: 0, of } : null;
	}
	if (read.kind !== "moving" || read.progress.lineOwed) return null;
	const { summaries, oldCalls = 0, oldBack = 0, oldNotes } = read.progress;
	const records = Object.values(summaries);
	const of = records.length + oldCalls;
	// A move with no step to count (old items only) ends at once: nothing to show.
	if (of === 0) return null;
	// A call of old notes counts once it is back; one cut by a stop is sent again in other reads, so the count stays under its total.
	const back = oldNotes === "done" ? oldCalls : Math.min(oldCalls, oldBack);
	return { state: atWork.has(agentId) ? "at-work" : "stopped", done: records.filter((record) => record.state !== "pending").length + back, of };
}

/** Whether summaries of an earlier version still wait to become notes in this room. */
export const summariesWait = (agentId: string): boolean => moveProgressOf(agentId) !== null && waitingIn(readMemory(agentId)).length > 0;
