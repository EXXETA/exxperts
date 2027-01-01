// Saving a memory brought from another assistant into a room: the notes the person ticked in the review, in one save
// with its own row in History and one Undo. The page read the export and showed what it holds; nothing here trusts
// that. Each note is asked again what the review asked, a wish is put in its quotes again, and a note the room has is
// not saved a second time.
//
// The notes are filed as read, not as the person's own words: they were another assistant's, so a learn may correct
// one, and its line says "per ChatGPT".

import { createHash } from "node:crypto";
import { repairedName } from "./your-name.js";

import { notePairClassifier, noteWordsWithin } from "./memory-duplicates.js";
import { applyUserEdit, entryTokens, findEntryLocation, findStructuralLine, formatEntryId, ISO_DAY, localDay, withoutMustKeepMarkers, type MemoryDocument } from "./memory-entries.js";
import { findMemoryEditRecord, loadMemoryDocument, memoryEditRecordsWhere, writeMemoryDocument, type MemoryArchiveAppend, type MemoryEditEventRecord } from "./memory-entries-store.js";
import { besideNotes } from "./memory-import-beside.js";
import { IMPORT_NOTE_MAX_CHARS, IMPORT_NOTES_MAX, IMPORT_SOURCE_NAMES, IMPORT_SOURCES, importedNote, importedText, importRefusal, type ImportSource, namesSecrets, readsLikeWish } from "./memory-import-check.js";
import type { ImportCheckAnswer, ImportNoteCheck, ImportSaveAnswer, LastImport } from "./memory-import-answers.js";
import { ABOUT_YOU, sameWords } from "./memory-import-read.js";
import { topicNamed } from "./memory-placement.js";
import { moveProgressOf } from "./memory-summaries-to-notes.js";
import { memoryTextHasWords, memoryTopicName, memoryTopicNameProblem } from "./memory-typed-text.js";
import { requestIdOf } from "./page-request-id.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";

export const IMPORT_UPDATING_SENTENCE = "This room's memory is being updated for this version. Bring notes in once that is done.";
export const IMPORT_NOTHING_SENTENCE = "Tick at least one note to save.";
export const IMPORT_CHANGED_SENTENCE = "A note of this room changed in the meantime. Look at the ones it disagrees with again.";
export const IMPORT_NOT_SEEN_SENTENCE = "Not all of these notes are saved yet. Press Save again.";
export const IMPORT_TOO_MANY_SENTENCE = `At most ${IMPORT_NOTES_MAX} notes can be saved at once.`;

function refusal(message: string, code: string, statusCode = 400): Error {
	return Object.assign(new Error(message), { code, statusCode });
}

// --- What the room has ---------------------------------------------------------

/** A note's words without what only says whose they are: "User has a dog" is "Has a dog", and a wish is what it quotes. */
function bare(text: string): string {
	const quoted = /^Told [\w ]+: “([^”]*)”$/.exec(text.trim());
	return (quoted?.[1] ?? text).replace(/^(?:the )?user(?:'s|’s)?\s+/i, "").replace(/\bthe user\b/gi, "").trim();
}

interface RoomNote {
	id: string;
	text: string;
	bare: string;
	words: Set<string>;
}

/** The room's notes, read once for all the imported ones. */
function roomNotes(doc: MemoryDocument): { notes: RoomNote[]; exact: Map<string, RoomNote> } {
	const notes: RoomNote[] = [];
	const exact = new Map<string, RoomNote>();
	for (const topic of doc.topics) for (const entry of topic.entries) {
		const text = entry.text.trim();
		const plain = bare(text);
		const key = sameWords(plain);
		if (!key) continue;
		const note = { id: entry.id, text, bare: plain, words: new Set(key.split(" ")) };
		notes.push(note);
		if (!exact.has(key)) exact.set(key, note);
	}
	return { notes, exact };
}

/** The most of the room's notes read whole beside one imported note: more that share half its words are all alike. */
const READ_WHOLE_MOST = 40;

function besideRoom(text: string, room: ReturnType<typeof roomNotes>, classify: ReturnType<typeof notePairClassifier>): { is?: "here" | "like" | "differs"; note?: RoomNote } {
	const plain = bare(text);
	const key = sameWords(plain);
	const same = room.exact.get(key);
	if (same !== undefined) return { is: "here", note: same };
	const words = new Set(key.split(" "));
	let differs: RoomNote | undefined;
	let like: RoomNote | undefined;
	let whole = 0;
	for (const note of room.notes) {
		// Two notes that share less than half their words are never the same or opposed, and reading each pair whole is
		// slow for a large memory.
		let shared = 0;
		for (const word of words) if (note.words.has(word)) shared += 1;
		if (shared * 2 < Math.min(words.size, note.words.size)) continue;
		if ((whole += 1) > READ_WHOLE_MOST) break;
		const pair = classify(plain, note.bare);
		// Only words the room's note has in the same order say nothing new for sure: "Bern to Porto is 240, Porto to Bern
		// 190" is not what the room has with the two amounts swapped. Any other the person can still tick.
		if (pair === "duplicate" && noteWordsWithin(plain, note.bare)) return { is: "here", note };
		if (pair === "duplicate") like ??= note;
		if (pair === "conflict") differs ??= note;
	}
	return differs ? { is: "differs", note: differs } : like ? { is: "like", note: like } : {};
}

/** The person as this room was told to know them. */
function namesInRoom(id: string): string[] {
	const user = createPersistentAgentInstance(id).readAgentJson()?.user as { displayName?: unknown; preferredAddress?: unknown } | undefined;
	const said = repairedName(user);
	return [user?.displayName, user?.preferredAddress, said?.name, said?.calledBy].filter((name): name is string => typeof name === "string");
}

/**
 * A brought note by its words, as an import's record keeps it: enough to know the same words when they come again, and
 * nothing to read. A note the person deleted for good leaves no words behind here. Null where trying every number would
 * give the words away, as in "The alarm code is 4821": such a note is not remembered.
 */
function pastKey(id: string, text: string): string | null {
	const words = sameWords(bare(text));
	if (NUMBER_TO_TRY.test(text.replace(YEAR_OF_A_DAY, "")) || namesSecrets(text)) return null;
	return createHash("sha256").update(`${id}\0${words}`).digest("hex").slice(0, 32);
}
const NUMBER_TO_TRY = /\p{Nd}(?:[\s.,'’/-]?\p{Nd}){2,}/u;
/** "since 2024", "14 May 2025": a year the words around it make one, not a number that could be a code. */
const YEAR_OF_A_DAY = /(?<=(?<!\p{L})(?:in|since|until|by|seit|bis|ab|jan\p{L}*|feb\p{L}*|m[aä]r\p{L}*|apr\p{L}*|ma[iy]|jun\p{L}*|jul\p{L}*|aug\p{L}*|sep\p{L}*|o[ck]t\p{L}*|nov\p{L}*|de[cz]\p{L}*)\.? )(?:19|20)\d\d(?!\d)/giu;

/** What became of the notes of earlier imports that are not taken back. One the room still has is found before this is asked. */
function pastImports(id: string): Map<string, "gone" | "left"> {
	const takenBack = new Set(memoryEditRecordsWhere(id, (each) => each.kind === "undo" && each.undoneNote === undefined).map((each) => each.undoneSaveId));
	const past = new Map<string, "gone" | "left">();
	for (const record of memoryEditRecordsWhere(id, (each) => each.entryOperation === "import" && !takenBack.has(each.memoryEditId)).sort((a, b) => a.approvedAt.localeCompare(b.approvedAt))) {
		for (const key of record.leftOut ?? []) if (!past.has(key)) past.set(key, "left");
		for (const key of record.brought ?? []) past.set(key, "gone");
	}
	return past;
}

/** What the room has beside each note of a review, and how full its memory is. Reads only. */
export function checkImport(id: string, body: { notes?: unknown }): ImportCheckAnswer {
	const given = Array.isArray(body.notes) ? body.notes : [];
	if (given.length > IMPORT_NOTES_MAX) throw refusal(IMPORT_TOO_MANY_SENTENCE, "memory_import_too_many");
	const load = loadMemoryDocument(id, { migrate: "in-memory" });
	const room = roomNotes(load.doc);
	const classify = notePairClassifier();
	const texts = given.map((raw) => importedText(typeof raw === "string" ? raw.slice(0, IMPORT_NOTE_MAX_CHARS * 2) : ""));
	const guessed = besideNotes(texts.map(bare), room.notes.map((note) => note.bare), namesInRoom(id));
	const past = pastImports(id);
	const shown = (notes: readonly RoomNote[]) => notes.map(({ id: noteId, text }) => ({ ...(noteId ? { id: noteId } : {}), text }));
	const notes = texts.map((text, at): ImportNoteCheck => {
		const tokens = entryTokens({ id: "", kind: "fact", saved: "", pinned: false, text });
		if (!text) return { tokens };
		const near = besideRoom(text, room, classify);
		if (near.is === "here") return { is: "here", notes: shown([near.note!]), tokens };
		const guess = guessed[at]!;
		const differs = [...new Set([...(near.is === "differs" ? [near.note!] : []), ...guess.differs.map((place) => room.notes[place]!)])];
		if (differs.length > 0) return { is: "differs", notes: shown(differs), tokens };
		// What the person threw out or put right comes before a guess about its words.
		const before = past.get(pastKey(id, text) ?? "");
		if (before) return { is: before, tokens };
		// A wish is no fact the room could know in other words.
		if (readsLikeWish(bare(text))) return { tokens };
		const covered = [...new Set([...(near.is === "like" ? [near.note!] : []), ...guess.covered.map((place) => room.notes[place]!)])];
		if (covered.length > 0) return { is: "like", notes: shown(covered), tokens };
		if (guess.twin !== undefined) return { is: "twin", notes: [{ text: texts[guess.twin]! }], tokens };
		return guess.parts.length > 0 ? { is: "part", notes: shown(guess.parts.map((place) => room.notes[place]!)), tokens } : { tokens };
	});
	return { agentId: id, notes, budget: load.budget, ...(moveProgressOf(id) ? { updating: true as const } : {}) };
}

// --- The save --------------------------------------------------------------------

function sourceOf(raw: unknown): ImportSource {
	return IMPORT_SOURCES.find((source) => source === raw) ?? "other";
}

/** The topic a note goes under: the room's own of that name, however it is written, else a new one. */
function topicOf(doc: MemoryDocument, raw: unknown): string {
	const name = memoryTopicName(importedText(typeof raw === "string" ? raw.slice(0, 200) : "")) || ABOUT_YOU;
	// A topic stands in the room's memory as a note does, so it may not say what a note may not.
	return topicNamed(doc, memoryTopicNameProblem(name) || importRefusal(name) || readsLikeWish(name) || namesSecrets(name) ? ABOUT_YOU : name);
}

/** A day it could have been learned on, else today: one still to come is a mistake. */
function dayOf(raw: unknown, today: string): string {
	return typeof raw === "string" && ISO_DAY.test(raw) && Number.isFinite(Date.parse(raw)) && raw <= today ? raw : today;
}

const recordOfRequest = (id: string, requestId: string | undefined) => (requestId ? findMemoryEditRecord(id, (record) => record.entryOperation === "import" && record.requestId === requestId) : null);

/** A note's words as they may be saved, or null: a secret, an order and what is no note are refused. */
function savable(raw: unknown): string | null {
	const text = (raw as { text?: unknown } | null)?.text;
	// A pin is the person's to set, so a mark for one in the imported words does nothing.
	const said = typeof text === "string" && text.length <= IMPORT_NOTE_MAX_CHARS * 2 ? withoutMustKeepMarkers(importedText(text)).trim() : "";
	return !memoryTextHasWords(said) || said.length > IMPORT_NOTE_MAX_CHARS || importRefusal(said) || findStructuralLine(said) !== null ? null : said;
}

/** Whether a save that comes under the id of one that stands holds a note that one never had: "saved" would be untrue of it. */
function bringsMore(id: string, sent: MemoryEditEventRecord, source: ImportSource, given: readonly unknown[]): boolean {
	const has = roomNotes(loadMemoryDocument(id, { migrate: "in-memory" }).doc).exact, brought = new Set(sent.brought);
	return given.some((raw) => {
		const said = savable(raw);
		if (said === null) return false;
		const text = importedNote(source, said);
		return !has.has(sameWords(bare(text))) && !brought.has(pastKey(id, text) ?? "");
	});
}

/** Saves the ticked notes, inside the room's save lock (the caller's). The same save sent again after its answer was lost answers from its record. */
export function saveImport(id: string, body: { source?: unknown; notes?: unknown; left?: unknown; changed?: unknown; requestId?: unknown }, { now = new Date(), beforeReplace }: { now?: Date; /** Called once the save is sure to take a note of the room out. */ beforeReplace?: () => void } = {}): ImportSaveAnswer {
	const source = sourceOf(body.source);
	const requestId = requestIdOf(body.requestId);
	const given = Array.isArray(body.notes) ? body.notes : [];
	const sent = recordOfRequest(id, requestId);
	if (sent && bringsMore(id, sent, source, given)) throw refusal(IMPORT_NOT_SEEN_SENTENCE, "memory_import_not_seen", 409);
	if (sent) return { agentId: id, saveId: sent.memoryEditId, saved: sent.made?.length ?? 0, replaced: sent.archived?.length ?? 0, here: 0, refused: 0, budget: loadMemoryDocument(id, { migrate: "in-memory" }).budget, alreadySaved: true };
	if (given.length === 0) throw refusal(IMPORT_NOTHING_SENTENCE, "memory_import_empty");
	if (given.length > IMPORT_NOTES_MAX) throw refusal(IMPORT_TOO_MANY_SENTENCE, "memory_import_too_many");
	// The update takes the room's notes apart and files them again: notes added in its middle would be in neither copy.
	if (moveProgressOf(id)) throw refusal(IMPORT_UPDATING_SENTENCE, "memory_import_updating", 409);

	const load = loadMemoryDocument(id, { duringTurn: true, now });
	const has = new Set(roomNotes(load.doc).exact.keys());
	const today = localDay(now);
	const made: string[] = [];
	const brought = new Set<string>();
	const remember = (keys: Set<string>, words: string) => { const key = pastKey(id, words); if (key) keys.add(key); };
	const archiveAppend: MemoryArchiveAppend[] = [];
	let doc = load.doc;
	let here = 0;
	let refused = 0;
	for (const raw of given as Array<{ text?: unknown; topic?: unknown; day?: unknown; instead?: unknown } | null>) {
		const said = savable(raw);
		if (said === null) { refused += 1; continue; }
		const text = importedNote(source, said);
		const key = sameWords(bare(text));
		if (has.has(key)) { here += 1; continue; }
		has.add(key);
		const noteId = formatEntryId(doc.nextEntryNumber);
		const topic = topicOf(doc, raw?.topic);
		doc = applyUserEdit(doc, { op: "add", topic, kind: "fact", text, saved: today }).doc;
		const entry = doc.topics.find((each) => each.section === "Deep Memory" && each.title === topic)?.entries.at(-1);
		if (entry?.id !== noteId) throw new Error("an imported note was not found where it was added");
		// Also one the person rewrote in the review: a changed word leaves the rest as the other assistant had it, and no
		// check finds every order in it. It becomes theirs when they change it on the Memory tab.
		Object.assign(entry, { origin: "file" as const, source: IMPORT_SOURCE_NAMES[source], learned: dayOf(raw?.day, today) });
		made.push(noteId);
		remember(brought, text);
		for (const old of (Array.isArray(raw?.instead) ? raw.instead : []) as Array<{ id?: unknown; text?: unknown } | null>) {
			const found = typeof old?.id === "string" && !made.includes(old.id) ? findEntryLocation(doc, old.id) : undefined;
			// Another note of the same save may have taken its place already.
			if (!found && archiveAppend.some((row) => row.entry.id === old?.id)) continue;
			// The person decided over the words they saw, so a note that says something else by now stays, and they look again.
			if (!found || found.entry.text.trim() !== old!.text) throw refusal(IMPORT_CHANGED_SENTENCE, "memory_import_changed", 409);
			const { section, title } = found.topic;
			const applied = applyUserEdit(doc, { op: "delete", id: found.entry.id });
			doc = applied.doc;
			archiveAppend.push({ entry: applied.archived!, why: "user", topic: title, section });
		}
	}
	if (made.length === 0) return { agentId: id, saveId: null, saved: 0, replaced: 0, here, refused, budget: load.budget };
	const keysOf = (texts: unknown) => (Array.isArray(texts) ? texts.slice(0, IMPORT_NOTES_MAX * 4) : []).filter((text): text is string => typeof text === "string" && text.length <= IMPORT_NOTE_MAX_CHARS * 2).flatMap((text) => pastKey(id, importedText(text)) ?? []);
	for (const key of keysOf(body.changed)) brought.add(key);
	const leftOut = [...new Set(keysOf(body.left))].filter((key) => !brought.has(key));
	if (archiveAppend.length > 0) beforeReplace?.();
	const write = writeMemoryDocument(id, doc, {
		why: "user_edit",
		snapshotLabel: "edit",
		operation: "import",
		made,
		...(archiveAppend.length > 0 ? { archiveAppend } : {}),
		...(requestId ? { requestId } : {}),
		duringTurn: true,
		now,
		eventRecord: ({ memoryEditPlan }) => {
			const plan = memoryEditPlan();
			return { ...plan, record: { ...(plan.record as MemoryEditEventRecord), importedFrom: source, brought: [...brought], ...(leftOut.length > 0 ? { leftOut } : {}) } };
		},
	});
	return { agentId: id, saveId: write.memoryEditId, saved: made.length, replaced: archiveAppend.length, here, refused, budget: write.budget };
}

/** The room's newest import, or null. */
export function lastImport(id: string): LastImport | null {
	// By their own times: two in the same second have file names in no order.
	const record = memoryEditRecordsWhere(id, (each) => each.entryOperation === "import").reduce<MemoryEditEventRecord | null>((newest, each) => (newest && newest.approvedAt >= each.approvedAt ? newest : each), null);
	if (!record) return null;
	const undone = findMemoryEditRecord(id, (each) => each.kind === "undo" && each.undoneSaveId === record.memoryEditId && each.undoneNote === undefined) !== null;
	return { saveId: record.memoryEditId, source: sourceOf(record.importedFrom), count: record.made?.length ?? 0, at: record.approvedAt, undone };
}
