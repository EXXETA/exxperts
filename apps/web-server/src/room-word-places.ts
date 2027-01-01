// Every place a room keeps words, in one list: each with the files it has in the room and, where a note erase
// reaches it, the eraser that takes a note's words out. Forget on a note walks this list (forget-note.ts), and the
// planted-code smoke walks the same files, so a place this list misses is a place the smoke fails on. Later steps
// add their own places here, one line each.
//
// The memory places are erased here. Of the chat places, only a conversation's record and session files are listed,
// with no eraser: words already in a conversation stay there, and forgetting that conversation is what removes them.
// The rest of what a conversation leaves (its segments, a Remember's part notes, held messages, turn pieces, task
// notes and stream traces) is forget-erase.ts's to list and erase.
//
// Order matters for a cut: the erase runs the list top to bottom, and the places that say what a note's words are
// (the whole-file copies, the change files, the archive and the notes) come last, the notes last of all. A run cut
// short runs the whole list again with the scope the first run stored (StoredEraseScope), so every place before the
// cut is erased again with the same words, whatever the cut already took.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

import { parseRecentContextBlocks, recentContextWithout } from "./absorb-consolidation.js";
import { discardAbsorbRunForForget } from "./absorb-run.js";
import { eraseHeldChangesLocked, eraseHeldChangesOfNotesLocked, readHeldChanges } from "./memory-apply.js";
import { dropKeptFirstReadsForForget, keptFirstReadFiles } from "./memorize-discussion-keep.js";
import { ARCHIVE_DELETE_KEEP_CHARS, comparableNoteText, pagesOf, readChangeSaves, wordingKeyOf, type ArchiveChangeRow, type ChangeSave, type MemoryChangeRow, type PageSide } from "./memory-changes.js";
import { namesMidSentence, noteRepeatValues, noteWordsWithin, sameByWords } from "./memory-duplicates.js";
import { isNoteWordsTitle, titleFromNoteWords } from "./memory-placement.js";
import { bootMemoryRenders, entryBaseId, MEMORY_ARCHIVE_ENTRIES_FILE, MEMORY_GENERAL_TOPIC, parseArchive, parseMemoryDocument, removeFromArchive, renderArchive, renderBootMemory, renderMemoryDocument, type MemoryDocument, type MemoryTopic } from "./memory-entries.js";
import { removeLeftCopies, removeLeftCopiesIn } from "./forget-erase.js";
import { isWaysTopic } from "./ways-of-working.js";
import { dropLearnsForForgetLocked, learnFolderFiles } from "./memory-learn.js";
import { invalidateRoomCorpus } from "./memory-search-sources.js";
import { useForRanking } from "./persistent-agent-boot.js";
import { createPersistentAgentInstance, type PersistentAgentInstance } from "./persistent-agent-store.js";
import { isSharedServer } from "./server-hooks.js";
import { memoryInPlaceOf } from "./notes-in-view.js";
import { fingerprintL1bSource } from "./persistent-agent-types.js";
import { discardRememberDraftsForForget } from "./remember-job.js";
import { discardReviewRunForForget } from "./review-run.js";
import type { NoteToErase } from "./forget-note.js";

export type WordPlaceHolds = "memory" | "chat";

export interface RoomWordPlace {
	/** Stable, e.g. "notes", "archive", "held-changes", "learn-journal". */
	id: string;
	holds: WordPlaceHolds;
	/** Every file this place has in the room, for the planted-code smokes and the erase's own walk. No lock. */
	files(roomDir: string): string[];
	/** Locked. Takes these notes' words out of this place; absent where a note erase doesn't reach (chat words: step 7's). */
	eraseNotes?(agentId: string, notes: readonly NoteToErase[]): void;
}

/** A note's id as the notes and the archive give them: `m-0031`, or an older text of it, `m-0031-v1`. Any other id names a waiting conversation's page. */
const NOTE_ID = /^m-\d+(?:-v\d+)?$/;

export function isNoteId(id: string): boolean {
	return NOTE_ID.test(id);
}

// --- what one erase takes ------------------------------------------------------------

/** What an erase takes, worked out once from the notes it was given. */
interface EraseScope {
	/** The words a file we cannot parse is searched for as they stand: a file holding one keeps the erase pending. */
	rawWords: string[];
	/** The notes' ids exactly, and the base ids among them: a base id takes every older text of it too (noteIdIn). */
	noteIds: NoteIds;
	/** The notes' wordings as rows compare them. */
	wordingKeys: Set<string>;
	/** The topic names a note's own words would make (memory-placement.ts): such a topic left empty goes, and the note's own rows lose that name. */
	ownTopics: Set<string>;
	/**
	 * Of those, the ones no other note is in now, or that tell what a note said (topicsLeftEmpty), set by eraseScope: the name goes everywhere. A copy,
	 * the archive and a row or record about another note say General in its place.
	 */
	goneTopics?: Set<string>;
	/** Each line of every wording, as a start text shows it (marks off): a start text whose memory holds one gets the memory as it is now. */
	wordingLines: Set<string>;
	/** The values the notes carry (numbers, names, quoted runs): a sentence of the page they were folded from that holds one goes. */
	values: string[];
	/** The waiting conversations' pages taken whole, by id. */
	pageIds: Set<string>;
	/** Their headings and titles, as a start text and a record show them. */
	pageHeadings: Set<string>;
	pageTitles: Set<string>;
	/** The pages the notes were folded from, by id: each loses its sentences that hold one of the values. */
	sourcePageIds: Set<string>;
	/** Those pages' lines that hold a value, marks off, as a start text shows them. */
	sourcePageLines: Set<string>;
	/** A delete asked in the chat: the other waiting pages' sentences and items that say the same as a note, as written. */
	sameFact: Set<string>;
}

interface NoteIds {
	exact: Set<string>;
	bases: Set<string>;
	/** By base id, the wordings of an older text's id or a base id taken alone: the same note's rows holding one go too. */
	family: Map<string, Set<string>>;
	/** The same wordings as they are written, "(saved …)" stamps and spacing kept. */
	familyAsWritten: Map<string, Set<string>>;
	/** The same wordings' keys (wordingKeyOf), as a history row of an archived note deleted alone names its whole words. */
	familyKeys: Map<string, Set<string>>;
}

/** Whether a row's id is one of the notes': a base id takes every older text of it too; an older text's own id takes only that row. */
function noteIdIn(ids: NoteIds, id: string | undefined | null): boolean {
	return Boolean(id) && (ids.exact.has(id!) || ids.bases.has(entryBaseId(id!)));
}

/** Whether a row of the same note as an older text being erased holds that text's words: the text in use never does (the caller leaves it out). */
function familyWordingIn(ids: NoteIds, id: string | undefined | null, text: string | undefined): boolean {
	return Boolean(id && text) && ids.family.get(entryBaseId(id!))?.has(comparableNoteText(text!)) === true;
}

/** How many of a `cut` row's last characters may differ from a wording it starts: a "(saved …)" stamp the cut split, in any form. */
const CUT_ROW_SLACK = 40;

/**
 * Whether the first words an archived row deleted alone kept, in a row or record written before rows had the key of their
 * whole words (a `cut` row, or a delete's record from before the history had its row), are of the same note as an older
 * text being erased and start that text's words: they, less at most their last 40 characters, start a wording being
 * erased, as it is written or as rows compare them, whatever those last characters are.
 */
function familyWordingStartedIn(ids: NoteIds, id: string, text: string): boolean {
	const base = entryBaseId(id);
	const asWritten = [...(ids.familyAsWritten.get(base) ?? [])];
	const compared = [...(ids.family.get(base) ?? [])];
	for (let end = text.length; end > 0 && end >= text.length - CUT_ROW_SLACK; end--) {
		const start = text.slice(0, end);
		const key = comparableNoteText(start);
		if (asWritten.some((wording) => wording.startsWith(start)) || (key && compared.some((wording) => wording.startsWith(key)))) return true;
	}
	return false;
}

/** Whether the history row of an archived note deleted for good is one of an older text being erased: by the key of its whole words, or, written before the key, by the first words it kept. */
function deletedRowOf(ids: NoteIds, row: ArchiveChangeRow): boolean {
	if (row.wordsKey !== undefined) return ids.familyKeys.get(entryBaseId(row.id))?.has(row.wordsKey) === true;
	return shortenedByDelete(row) && familyWordingStartedIn(ids, row.id, row.note.entry.text);
}

/** Whether a history row keeps only the first words of an archived note deleted for good: marked so, or, written before the mark, as long as such a row is. */
function shortenedByDelete(row: ArchiveChangeRow): boolean {
	return row.cut === true || (row.change === "deleted" && row.note.entry.text.length === ARCHIVE_DELETE_KEEP_CHARS);
}

const SCOPES = new WeakMap<readonly NoteToErase[], EraseScope>();

/**
 * An erase's scope as one Forget gathered it, before anything was erased: the notes' wordings, and what the room's
 * files said of them (their values, the pages they were folded from and those pages' lines holding a value). Kept in
 * the Forget's intent, so a run that a cut stopped is finished with the same words, never with what the cut left.
 */
export interface StoredEraseScope {
	notes: NoteToErase[];
	values: string[];
	sourcePageIds: string[];
	sourcePageLines: string[];
	sameFact?: string[];
}

/**
 * Locked. The scope of an erase of these notes, read from the room as it is now. A delete asked in the chat also takes,
 * from every other waiting page, the sentences and items that say the same as a note, so the update never writes it again.
 */
export function storedEraseScopeLocked(agentId: string, notesAsked: readonly NoteToErase[], askedInChat = false): StoredEraseScope {
	const notes = withoutWordingsKept(agentId, notesAsked);
	const { values, sourcePageIds, sourcePageTexts } = noteValuesLocked(agentId, notes);
	const sourcePageLines = new Set<string>();
	if (values.length > 0) {
		for (const text of sourcePageTexts) {
			for (const line of text.split(/\r?\n/)) if (holdsValue(line, values)) sourcePageLines.add(startTextLineKey(line));
		}
	}
	const sameFact = askedInChat ? sameFactIn(agentId, wordingsOf(notes.filter((note) => isNoteId(note.id))), sourcePageIds) : [];
	return { notes: withSpellingsHeld(agentId, notes).map((note) => ({ id: note.id, wordings: [...note.wordings], ...(note.exact ? { exact: true as const } : {}) })), values, sourcePageIds: [...sourcePageIds], sourcePageLines: [...sourcePageLines], ...(sameFact.length > 0 ? { sameFact } : {}) };
}

/**
 * A note taken by its own id (an older text, or a note taken alone) also takes, as they are written, the other
 * spellings of its words its note has in the room: the same words with another "(saved …)" stamp or spacing. A row
 * that keeps only the first words of one of them then starts a wording being erased as written, wherever its cut fell.
 */
function withSpellingsHeld(agentId: string, notes: readonly NoteToErase[]): readonly NoteToErase[] {
	const own = notes.filter((note) => isNoteId(note.id) && (note.exact || entryBaseId(note.id) !== note.id));
	if (own.length === 0) return notes;
	const held = wordingsOfNotesLocked(agentId, [...new Set(own.map((note) => entryBaseId(note.id)))]);
	return notes.map((note) => {
		if (!own.includes(note)) return note;
		const keys = wordingKeysOf(note.wordings);
		const more = (held.get(entryBaseId(note.id)) ?? []).filter((text) => keys.has(comparableNoteText(text)) && !note.wordings.includes(text));
		return more.length > 0 ? { ...note, wordings: [...note.wordings, ...more] } : note;
	});
}

/**
 * A note taken alone keeps out of its wordings every text a row of its note that stays still holds: the text in use,
 * and an older text left in the archive. Those rows are not hers to lose, and their words stay with them.
 */
function withoutWordingsKept(agentId: string, notes: readonly NoteToErase[]): readonly NoteToErase[] {
	const alone = new Set(notes.filter((note) => note.exact && isNoteId(note.id)).map((note) => entryBaseId(note.id)));
	if (alone.size === 0) return notes;
	const taken = noteIdsOf(notes.filter((note) => isNoteId(note.id)));
	const { current, archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	const rows = [...(safeParse(readText(current) ?? "")?.topics ?? []).flatMap((topic) => topic.entries), ...parseArchive(readText(path.join(archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE)) ?? "")];
	const kept = new Map<string, Set<string>>();
	for (const row of rows) {
		const base = row.id ? entryBaseId(row.id) : "";
		if (!alone.has(base) || noteIdIn(taken, row.id)) continue;
		kept.set(base, new Set([...(kept.get(base) ?? []), comparableNoteText(row.text)]));
	}
	return notes.map((note) => {
		const keep = note.exact ? kept.get(entryBaseId(note.id)) : undefined;
		return keep ? { ...note, wordings: note.wordings.filter((text) => !keep.has(comparableNoteText(text))) } : note;
	});
}

/** The notes of a stored scope, as every eraser takes them: each reads that scope and gathers nothing again. */
export function notesOfStoredScope(stored: StoredEraseScope): readonly NoteToErase[] {
	const notes = stored.notes.map((note) => ({ id: note.id, wordings: [...note.wordings], ...(note.exact ? { exact: true as const } : {}) }));
	SCOPES.set(notes, scopeOf(notes, stored));
	return notes;
}

function scopeOf(notes: readonly NoteToErase[], gathered: Omit<StoredEraseScope, "notes">): EraseScope {
	const noteItems = notes.filter((note) => isNoteId(note.id));
	const pageItems = notes.filter((note) => !isNoteId(note.id));
	const wordings = wordingsOf(noteItems);
	const pageTexts = pageItems.flatMap((page) => page.wordings);
	const pageHeadings = new Set(pageTexts.map((text) => (text.split(/\r?\n/)[0] ?? "").trim()).filter(Boolean));
	return {
		rawWords: [...new Set([...wordings.flatMap((text) => text.split(/\r?\n/)).map((line) => line.replace(/^\s*[-*]\s+/, "").trim()).filter((line) => line.length >= 4), ...gathered.values, ...pageHeadings])],
		noteIds: noteIdsOf(noteItems),
		wordingKeys: wordingKeysOf(wordings),
		ownTopics: new Set(wordings.map(titleFromNoteWords).filter(Boolean)),
		wordingLines: new Set(wordings.flatMap((text) => text.split(/\r?\n/)).map(startTextLineKey).filter(Boolean)),
		values: gathered.values,
		pageIds: new Set(pageItems.map((page) => page.id)),
		pageHeadings,
		pageTitles: new Set(pageTexts.map(pageTitleOf).filter((title) => title.length >= 4)),
		sourcePageIds: new Set(gathered.sourcePageIds),
		sourcePageLines: new Set(gathered.sourcePageLines),
		sameFact: new Set(gathered.sameFact ?? []),
	};
}

/** The scope a stored one primed for these notes, else gathered from the room now (an eraser run on its own). */
function eraseScope(agentId: string, notes: readonly NoteToErase[]): EraseScope {
	const known = SCOPES.get(notes);
	const scope = known ?? scopeOf(notes, storedEraseScopeLocked(agentId, notes));
	if (!known) SCOPES.set(notes, scope);
	scope.goneTopics ??= topicsLeftEmpty(agentId, scope);
	return scope;
}

function noteIdsOf(notes: readonly NoteToErase[]): NoteIds {
	const family = new Map<string, Set<string>>();
	const familyAsWritten = new Map<string, Set<string>>();
	const familyKeys = new Map<string, Set<string>>();
	for (const note of notes) {
		const base = entryBaseId(note.id);
		if (base === note.id && !note.exact) continue;
		family.set(base, new Set([...(family.get(base) ?? []), ...wordingKeysOf(note.wordings)]));
		familyAsWritten.set(base, new Set([...(familyAsWritten.get(base) ?? []), ...note.wordings.filter((text) => text.trim())]));
		familyKeys.set(base, new Set([...(familyKeys.get(base) ?? []), ...note.wordings.filter((text) => comparableNoteText(text)).map(wordingKeyOf)]));
	}
	return { exact: new Set(notes.map((note) => note.id)), bases: new Set(notes.filter((note) => entryBaseId(note.id) === note.id && !note.exact).map((note) => note.id)), family, familyAsWritten, familyKeys };
}

function wordingsOf(notes: readonly NoteToErase[]): string[] {
	return notes.flatMap((note) => note.wordings).filter((text) => text.trim());
}

function wordingKeysOf(wordings: readonly string[]): Set<string> {
	return new Set(wordings.map(comparableNoteText).filter(Boolean));
}

export interface NoteValues {
	/** The numbers, codes, quoted words and names the notes' sentences hold. */
	values: string[];
	/** The waiting conversations' pages the notes were folded from, and every text those pages have had. */
	sourcePageIds: Set<string>;
	sourcePageTexts: string[];
}

/**
 * Locked. The notes' values: the one rule the Forget sheet lists repeats by and the erase takes words by. A name counts
 * where some text of the room writes it after a lowercase word: a note, an archived note, a waiting page, a wording of
 * the notes, or a page they were folded from.
 */
export function noteValuesLocked(agentId: string, notes: readonly NoteToErase[]): NoteValues {
	const noteItems = notes.filter((note) => isNoteId(note.id));
	const wordings = wordingsOf(noteItems);
	const sourcePageIds = sourcePagesOf(agentId, noteItems);
	const sourcePageTexts = pageTextsByIds(agentId, sourcePageIds);
	const knownNames = namesMidSentence([...wordings, ...sourcePageTexts, ...roomNameTexts(agentId)]);
	const values = [...new Set(wordings.flatMap((wording) => noteRepeatValues(wording, knownNames)))];
	return { values, sourcePageIds, sourcePageTexts };
}

/** Every note, archived note and waiting page the room holds now. */
function roomNameTexts(agentId: string): string[] {
	const { current, archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	const doc = safeParse(readText(current) ?? "");
	const texts = (doc?.topics ?? []).flatMap((topic) => topic.entries.map((entry) => entry.text));
	for (const [, page] of pagesOf(doc?.recentContext ?? "")) texts.push(page.text);
	for (const entry of parseArchive(readText(path.join(archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE)) ?? "")) texts.push(entry.text);
	return texts;
}

function pageTitleOf(text: string): string {
	const cells = (text.split(/\r?\n/)[0] ?? "").replace(/^#+\s*/, "").split("|").map((cell) => cell.trim()).filter(Boolean);
	return cells.length >= 4 ? cells.slice(3).join(" | ") : "";
}

/**
 * A row with an id is the notes' by its id, or, for an older text's words, by those words in a row of the same note:
 * another note with the same words stays. A row from before ids, by its words.
 */
function entryMatches(scope: EraseScope, entry: { id?: string; text: string }): boolean {
	return entry.id ? noteIdIn(scope.noteIds, entry.id) || familyWordingIn(scope.noteIds, entry.id, entry.text) : scope.wordingKeys.has(comparableNoteText(entry.text));
}

/** A change row about a note: by its id or an older text's words in a row of the same note, or by its words where it has none. */
function noteRowMatches(noteIds: NoteIds, wordingKeys: Set<string>, row: MemoryChangeRow & { what: "note" }): boolean {
	if (row.id) return noteIdIn(noteIds, row.id) || [row.before, row.after].some((side) => side && familyWordingIn(noteIds, row.id, side.entry.text));
	return [row.before, row.after].some((side) => side && wordingKeys.has(comparableNoteText(side.entry.text)));
}

// --- reading the room ----------------------------------------------------------------

function roomOf(roomDir: string): PersistentAgentInstance {
	return createPersistentAgentInstance(path.basename(roomDir));
}

interface MemoryPaths {
	instance: PersistentAgentInstance;
	current: string;
	archiveDir: string;
}

function memoryPaths(instance: PersistentAgentInstance): MemoryPaths {
	const meta = instance.readAgentJson();
	return { instance, current: instance.l1bCurrentPath(meta), archiveDir: instance.l1bArchiveDir(meta) };
}

/**
 * A file or folder that is not there holds nothing. Any other failure to read one (no permission, a disk error) is
 * unknown, never empty: it throws, so the erase stays pending and Forget says it did not finish.
 */
function missing(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException)?.code;
	return code === "ENOENT" || code === "ENOTDIR";
}

function filesIn(dir: string, keep: (name: string) => boolean): string[] {
	try {
		return fs.readdirSync(dir).filter(keep).map((name) => path.join(dir, name)).sort();
	} catch (error) {
		if (missing(error)) return [];
		throw error;
	}
}

function filesUnder(dir: string, keep: (name: string) => boolean): string[] {
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch (error) {
		if (missing(error)) return [];
		throw error;
	}
	const here = entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name).filter(keep).map((name) => path.join(dir, name));
	const below = entries.filter((entry) => entry.isDirectory()).flatMap((entry) => filesUnder(path.join(dir, entry.name), keep));
	return [...here, ...below].sort();
}

function readText(file: string): string | null {
	try {
		return fs.readFileSync(file, "utf-8");
	} catch (error) {
		if (missing(error)) return null;
		throw error;
	}
}

/** Whether text we cannot parse holds any of the notes' words, as written or escaped as JSON writes them. */
function holdsRawWords(text: string, scope: EraseScope): boolean {
	return scope.rawWords.some((word) => text.includes(word) || text.includes(JSON.stringify(word).slice(1, -1)));
}

/**
 * A JSON file, or null when it is not there or is not JSON. With a scope, one that is not JSON but holds the notes'
 * words throws: they can't be taken out of it, so the erase stays pending.
 */
function readJsonFile(file: string, scope?: EraseScope): any {
	const text = readText(file);
	if (text === null) return null;
	try {
		return JSON.parse(text);
	} catch {
		if (scope && holdsRawWords(text, scope)) throw new Error(`a file holding the note's words can't be read: ${path.basename(file)}`);
		return null;
	}
}

function writeJsonFile(file: string, value: unknown): void {
	writeFileAtomic(file, JSON.stringify(value, null, 2) + "\n");
}

function copyFiles(archiveDir: string): string[] {
	return filesIn(archiveDir, (name) => name.endsWith(".md") && name !== MEMORY_ARCHIVE_ENTRIES_FILE);
}

function changeFiles(archiveDir: string): string[] {
	return filesIn(path.join(archiveDir, "changes"), (name) => name.endsWith(".json"));
}

/** The pages the notes were folded from: every page a save folded away in the same save that changed one of the notes. */
function sourcePagesOf(agentId: string, notes: readonly NoteToErase[]): Set<string> {
	const pages = new Set<string>();
	if (notes.length === 0) return pages;
	const noteIds = noteIdsOf(notes);
	const wordingKeys = wordingKeysOf(wordingsOf(notes));
	// Each note on its own: a save that brought in one of them counts even when another of them was there before it.
	const each = notes.map((note) => ({ ids: noteIdsOf([note]), keys: wordingKeysOf(wordingsOf([note])) }));
	const { instance, current, archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	for (const file of changeFiles(archiveDir)) {
		const rows: MemoryChangeRow[] = readJsonFile(file)?.changes ?? [];
		if (!Array.isArray(rows)) continue;
		const touched = rows.some((row) => row?.what === "note" && noteRowMatches(noteIds, wordingKeys, row));
		if (!touched) continue;
		for (const row of rows) if (row?.what === "page" && row.before && !row.after) pages.add(row.id);
	}
	// A Memorize saved before the change log has no rows: the note is its own when the copy before it lacks the note
	// and the file after it (the next save's copy before, or the notes file) holds it, and its pages are those that
	// left the recent pages between the two.
	const saves = readChangeSaves(instance);
	const fileBefore = (save: ChangeSave): string | null => {
		const copy = save.record?.paths?.archivedL1bRelPath ?? save.record?.archivedL1bPath;
		if (typeof copy !== "string" || !copy) return null;
		let file: string;
		try {
			file = instance.resolveRootRelativePath(copy, "archived memory path");
		} catch {
			return null; // a path outside the room is no copy of it
		}
		return readText(file);
	};
	const holdsNote = (doc: MemoryDocument | null, note: { ids: NoteIds; keys: Set<string> }) => Boolean(doc?.topics.some((topic) => topic.entries.some((entry) => entry.id ? noteIdIn(note.ids, entry.id) : note.keys.has(comparableNoteText(entry.text)))));
	saves.forEach((save, at) => {
		if (save.kind !== "absorb" || save.changes !== null) return;
		const beforeText = fileBefore(save);
		if (beforeText === null) return;
		let next: string | null = null;
		for (const later of saves.slice(at + 1)) {
			next = fileBefore(later);
			if (next !== null) break;
		}
		const before = safeParse(beforeText);
		const after = safeParse(next ?? readText(current) ?? "");
		if (!before || !after || !each.some((note) => !holdsNote(before, note) && holdsNote(after, note))) return;
		const left = pagesOf(after.recentContext);
		for (const id of pagesOf(before.recentContext).keys()) if (!left.has(id)) pages.add(id);
	});
	return pages;
}

/** Every text these pages have had: in the notes file, every copy and every change row. */
function pageTextsByIds(agentId: string, ids: ReadonlySet<string>): string[] {
	return pageTextsWithIds(agentId, ids).map(([, text]) => text);
}

/** pageTextsByIds, each text with its page's id. */
function pageTextsWithIds(agentId: string, ids: ReadonlySet<string>): Array<[string, string]> {
	if (ids.size === 0) return [];
	const { current, archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	const texts: Array<[string, string]> = [];
	for (const file of [current, ...copyFiles(archiveDir)]) {
		const text = readText(file);
		if (text === null) continue;
		for (const [id, page] of pagesOf(safeParse(text)?.recentContext ?? "")) if (ids.has(id)) texts.push([id, page.text]);
	}
	for (const file of changeFiles(archiveDir)) {
		const rows: MemoryChangeRow[] = readJsonFile(file)?.changes ?? [];
		if (!Array.isArray(rows)) continue;
		for (const row of rows) if (row?.what === "page" && ids.has(row.id)) for (const side of [row.before, row.after]) if (side?.text) texts.push([row.id, side.text]);
	}
	return texts;
}

function safeParse(l1b: string): MemoryDocument | null {
	try {
		return parseMemoryDocument(l1b);
	} catch {
		return null;
	}
}

// --- taking words out of text --------------------------------------------------------

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether the text holds one of the values as a whole: "12" is not found in "2012". */
export function holdsValue(text: string, values: readonly string[]): boolean {
	return values.some((value) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`, "u").test(text));
}

function withoutValues(text: string, values: readonly string[]): string {
	let out = text;
	for (const value of values) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`, "gu"), "");
	return out.replace(/[ \t]{2,}/g, " ");
}

/** A line as a start text and the files compare it: no bullet, no id mark, no saved or learned stamp, spaces collapsed. */
function startTextLineKey(line: string): string {
	return line
		.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
		.replace(/\[[A-Za-z][\w-]*(?:\s*·\s*pinned)?\]\s*/g, "")
		.replace(/\s*\((?:saved|learned) [^)]*\)/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

const LIST_OR_TABLE_LINE = /^\s*(?:[-*+]|\d+[.)]|\|)/;

/**
 * A page without the sentences that hold one of the values: a list item or a table row counts as one sentence, a
 * heading loses only the value, and the page's own metadata line stays. A sentence that says the same without a value stays.
 */
export function pageWithoutValueSentences(text: string, values: readonly string[]): string {
	if (values.length === 0 || !holdsValue(text, values)) return text;
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const out: string[] = [];
	for (const line of text.split(/\r?\n/)) {
		if (!holdsValue(line, values) || /^\s*<!--/.test(line)) out.push(line);
		else if (/^\s*#/.test(line)) out.push(withoutValues(line, values).trimEnd());
		else if (LIST_OR_TABLE_LINE.test(line)) continue;
		else {
			const kept = line.split(/(?<=[.!?])\s+/).filter((sentence) => !holdsValue(sentence, values)).join(" ");
			if (kept.trim()) out.push(kept);
		}
	}
	return out.join(eol);
}

/** A summary's bold label in front of its prose ("**Session arc:** "): no word of a sentence behind it. */
const PAGE_LABEL = /^\s*\*\*[^*\n]+?:\*\*\s*/;

/** A page's sentences, behind a label, and its list items and table rows taken whole, as written; headings and its metadata line are none. */
function sentencesOf(line: string): string[] {
	if (/^\s*(?:#|<!--)/.test(line)) return [];
	return LIST_OR_TABLE_LINE.test(line) && !PAGE_LABEL.test(line) ? [line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim()] : line.replace(PAGE_LABEL, "").split(/(?<=[.!?])\s+/).map((sentence) => sentence.trim());
}

/**
 * The sentences and items of the waiting pages the notes were not folded from that say the same as a note, by the check
 * the update's own guard uses: the classifier's duplicate, with no word the note lacks. One that says more stays whole.
 */
function sameFactIn(agentId: string, wordings: readonly string[], sourcePageIds: ReadonlySet<string>): string[] {
	const { current } = memoryPaths(createPersistentAgentInstance(agentId));
	const found = new Set<string>();
	for (const block of parseRecentContextBlocks(safeParse(readText(current) ?? "")?.recentContext ?? "").blocks) {
		if (block.stub || sourcePageIds.has(pageKeyOf(block.text, block.id))) continue;
		for (const sentence of block.text.split(/\r?\n/).flatMap(sentencesOf)) {
			if (/[\p{L}\p{N}]/u.test(sentence) && wordings.some((text) => sameByWords(sentence, text) && noteWordsWithin(sentence, text))) found.add(sentence);
		}
	}
	return [...found];
}

/** A page without the sentences and items given, as written: a line left with nothing goes. */
function pageWithout(text: string, sentences: ReadonlySet<string>): string {
	if (sentences.size === 0) return text;
	const out: string[] = [];
	for (const line of text.split(/\r?\n/)) {
		const own = sentencesOf(line);
		if (!own.some((sentence) => sentences.has(sentence))) out.push(line);
		else if (PAGE_LABEL.test(line) || !LIST_OR_TABLE_LINE.test(line)) {
			const label = PAGE_LABEL.exec(line)?.[0] ?? "";
			const kept = line.slice(label.length).split(/(?<=[.!?])\s+/).filter((sentence) => !sentences.has(sentence.trim())).join(" ");
			if (kept.trim()) out.push(`${label}${kept}`);
		}
	}
	return out.join(text.includes("\r\n") ? "\r\n" : "\n");
}

const pageKeyOf = (text: string, label: string) => /<!--\s*rc_metadata:[^>]*?checkpoint_id=([^;\s]+)/.exec(text)?.[1] ?? label;

/** A Recent Context section without the pages taken whole and with the folded-from pages' value sentences out. */
function recentContextScrubbed(recentContext: string, scope: EraseScope): string {
	if (!recentContext) return recentContext;
	const parsed = parseRecentContextBlocks(recentContext);
	const dropped = new Set(parsed.blocks.filter((block) => !block.stub && scope.pageIds.has(pageKeyOf(block.text, block.id))).map((block) => block.id));
	let changed = dropped.size > 0;
	const blocks = parsed.blocks.map((block) => {
		const text = scope.sourcePageIds.has(pageKeyOf(block.text, block.id)) ? pageWithoutValueSentences(block.text, scope.values) : pageWithout(block.text, scope.sameFact);
		if (text !== block.text) changed = true;
		return text;
	});
	if (!changed) return recentContext;
	const rebuilt = parsed.blocks.length === 0 ? recentContext : `${parsed.head.trimEnd() || "## Recent Context"}\n\n${blocks.join("\n\n")}\n`;
	return dropped.size > 0 ? recentContextWithout(rebuilt, dropped) : rebuilt;
}

/** A memory file without the notes and pages: null when nothing in it changed. */
function memoryFileScrubbed(l1b: string, scope: EraseScope): string | null {
	const doc = safeParse(l1b);
	if (!doc) return null;
	let changed = false;
	// A topic the erase leaves with nothing in it goes with its last note, whatever it is called: "Pergola Imfeld" stood
	// empty over a new chat's memory after "forget everything about Kaspar Imfeld". An Undo makes it again (topicFor).
	const emptied = new Set<MemoryTopic>();
	for (const topic of doc.topics) {
		const kept = topic.entries.filter((entry) => !entryMatches(scope, entry));
		if (kept.length !== topic.entries.length) changed = true;
		if (kept.length === 0 && topic.entries.length > 0 && !topic.intro.trim() && topic.section === "Deep Memory" && topic.title !== MEMORY_GENERAL_TOPIC && !isWaysTopic(topic.title)) emptied.add(topic);
		topic.entries = kept;
	}
	// A topic named after a note's own words goes once nothing is left in it. The notes left in one stand under General,
	// also in a copy; only a short name, which may be the person's own, stays over a note that is in it now.
	for (const topic of doc.topics) {
		if (topic.entries.length === 0 || !scope.goneTopics?.has(topic.title)) continue;
		const general = doc.topics.find((other) => other !== topic && other.section === topic.section && other.title === MEMORY_GENERAL_TOPIC && !scope.goneTopics?.has(other.title));
		if (general) {
			general.entries.push(...topic.entries);
			topic.entries = [];
		} else {
			topic.title = MEMORY_GENERAL_TOPIC;
			topic.heading = topic.heading ? `${/^#+\s*/.exec(topic.heading)?.[0] ?? "### "}${MEMORY_GENERAL_TOPIC}` : null;
		}
		changed = true;
	}
	const topics = doc.topics.filter((topic) => topic.entries.length > 0 || !(emptied.has(topic) || scope.ownTopics.has(topic.title) || scope.goneTopics?.has(topic.title)));
	if (topics.length !== doc.topics.length) changed = true;
	doc.topics = topics;
	const recentContext = recentContextScrubbed(doc.recentContext, scope);
	if (recentContext !== doc.recentContext) changed = true;
	if (!changed) return null;
	return renderMemoryDocument({ ...doc, recentContext }, "storage");
}

/** How the boot joins its layers, and the join before the one after the memory on a shared server and in older conversations: the runtime envelope. On a desktop the memory is the last layer (buildPersistentAgentBootContext, persistent-agent-boot.ts). */
const START_TEXT_LAYER_JOIN = "\n\n---\n\n";
const START_TEXT_ENVELOPE_JOIN = `${START_TEXT_LAYER_JOIN}# Persistent Agent Runtime Envelope`;
/** What the boot's trim of a layer may have taken from the memory's two ends: the fingerprint is of the memory before it. */
const TRIMMED_HEADS = ["", "\n", "\r\n", "\n\n", "\uFEFF"];
const TRIMMED_TAILS = ["", "\n", "\r\n", "\n\n", "\r\n\r\n"];

function sha256(text: string): string {
	return crypto.createHash("sha256").update(text, "utf-8").digest("hex");
}

/**
 * Each memory a conversation may have started on, as the boot rendered it: today's, then each copy the room keeps
 * of its memory from before a write. Each is rendered with today's archive, so a copy whose render held a different
 * archive count is not recognised. Read once per Forget, and only when a start text needs it.
 */
function bootMemoriesKept(agentId: string): string[] {
	const { current, archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	const archive = readText(path.join(archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE)) ?? "";
	const memories: string[] = [];
	for (const file of [current, ...copyFiles(archiveDir)]) {
		const text = readText(file);
		if (text !== null) memories.push(...bootMemoryRenders(text, archive));
	}
	return memories;
}

/** What one Forget reads once for every start text: the memories kept, and the memory after the erase (the same on every run of one erase, so a settle finds what a cut-short run wrote). */
interface StartTextMemories {
	memories?: string[];
	after?: { l1b: string; archive: string };
}

/**
 * Where a start text's memory is: the stretch between a layer join and the envelope, or the end where no envelope follows, that is, byte for byte, the memory
 * its conversation started on, as the boot trimmed it. That memory is the one whose fingerprint the conversation's
 * record keeps: first a stretch that is it with the commonest trimmed ends put back, then one of the memories the room
 * still has, or the memory once the notes are gone, which a Forget cut short already wrote into the start text before
 * the memory file itself. Never guessed from headings, which the layers before it and the memory itself may repeat.
 * Null when none of them is it.
 */
function memoryPartOf(agentId: string, text: string, fingerprint: string, scope: EraseScope, kept: StartTextMemories): { start: number; end: number } | null {
	if (!fingerprint) return null;
	const envelope = text.lastIndexOf(START_TEXT_ENVELOPE_JOIN);
	// The words of the envelope's heading may stand in a note, so where the memory isn't found before them, it is looked for up to the end.
	return (envelope === -1 ? null : memoryPartUpTo(envelope, agentId, text, fingerprint, scope, kept)) ?? memoryPartUpTo(text.trimEnd().length, agentId, text, fingerprint, scope, kept);
}

function memoryPartUpTo(end: number, agentId: string, text: string, fingerprint: string, scope: EraseScope, kept: StartTextMemories): { start: number; end: number } | null {
	for (let join = text.indexOf(START_TEXT_LAYER_JOIN); join !== -1 && join < end; join = text.indexOf(START_TEXT_LAYER_JOIN, join + 1)) {
		const start = join + START_TEXT_LAYER_JOIN.length;
		const part = text.slice(start, end);
		if (TRIMMED_HEADS.some((head) => TRIMMED_TAILS.some((tail) => sha256(`${head}${part}${tail}`) === fingerprint))) return { start, end };
	}
	kept.memories ??= bootMemoriesKept(agentId);
	kept.after ??= memoryAfterErase(agentId, scope);
	for (const memory of [...kept.memories, ...bootMemoryRenders(kept.after.l1b, kept.after.archive)]) {
		if (sha256(memory) !== fingerprint) continue;
		const trimmed = memory.trim();
		const start = end - trimmed.length;
		if (start >= START_TEXT_LAYER_JOIN.length && text.slice(start, end) === trimmed && text.slice(start - START_TEXT_LAYER_JOIN.length, start) === START_TEXT_LAYER_JOIN) return { start, end };
	}
	return null;
}

/**
 * Whether a start text's memory says something of the notes: one of their lines, an id mark, a page taken whole, a
 * folded-from page's value line, or the heading of a topic named after a note that no note is in now.
 */
function memoryHoldsNotes(memory: string, scope: EraseScope): boolean {
	return memory.split(/\r?\n/).some((line) => {
		const marked = /\[([A-Za-z][\w-]*)(?:\s*·\s*pinned)?\]/.exec(line)?.[1];
		const key = startTextLineKey(line);
		const heading = /^#{2,6}\s+(.+?)\s*$/.exec(line)?.[1];
		return (marked !== undefined && noteIdIn(scope.noteIds, marked)) || scope.pageHeadings.has(line.trim()) || scope.wordingLines.has(key) || scope.sourcePageLines.has(key) || [...scope.sameFact].some((sentence) => key.includes(startTextLineKey(sentence))) || (heading !== undefined && !!scope.goneTopics?.has(heading));
	});
}

/**
 * A conversation's start text with the room's memory as it is once the notes are gone, and that memory, when its own
 * memory said something of them; otherwise null. A start text's memory can't be cut into notes from its text (a note's
 * own blank line reads like the gap between two), so it is never edited line by line: the whole memory part is the
 * boot's own, on the desktop with notes cut where it would take more than the one it replaces. One whose memory can't be
 * found while it holds the notes throws, so the erase stays pending.
 */
function startTextRefreshed(agentId: string, start: NamedStartText, scope: EraseScope, kept: StartTextMemories): { text: string; memory: string } | null {
	const { text, fingerprint } = start;
	const part = memoryPartOf(agentId, text, fingerprint, scope, kept);
	if (!part) {
		// Forget refuses this before it erases anything (startTextsForgetCantChange); a settle that meets it waits.
		if (memoryHoldsNotes(text, scope)) throw new Error("a conversation's start text holds the note, and its memory can't be told from the rest");
		return null;
	}
	const before = text.slice(part.start, part.end);
	if (!memoryHoldsNotes(before, scope)) return null;
	// Read once per erase, and only when a start text is looked for past its trimmed ends or needs it.
	kept.after ??= memoryAfterErase(agentId, scope);
	const { l1b, archive } = kept.after;
	const memory = isSharedServer() ? renderBootMemory(l1b, archive) : memoryInPlaceOf(before, l1b, archive, useForRanking(agentId));
	return { text: `${text.slice(0, part.start)}${memory.trim()}${text.slice(part.end)}`, memory };
}

/**
 * The room's memory and archive once the notes are gone, for its start texts: they are erased before the memory
 * file. A memory file that can't be read throws, so a start text that holds the notes keeps the erase pending.
 */
function memoryAfterErase(agentId: string, scope: EraseScope): { l1b: string; archive: string } {
	const { current, archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	const text = readText(current);
	if (text === null || !safeParse(text)) throw new Error("the room's memory can't be read, so a start text holding the note can't be written again");
	const archive = readText(path.join(archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE)) ?? "";
	const archived = parseArchive(archive);
	const kept = archived.filter((entry) => !entryMatches(scope, entry));
	const archiveNow = kept.length === archived.length ? archive : renderArchive(kept, archive.includes("\r\n") ? "\r\n" : "\n");
	return { l1b: memoryFileScrubbed(text, scope) ?? text, archive: archiveNow };
}

/** Whether a stored string says something of the notes: one of their values, one of their lines, or a page taken whole's title. */
function holdsNoteWords(text: string, scope: EraseScope): boolean {
	if (holdsValue(text, scope.values)) return true;
	if (scope.pageTitles.has(text.trim())) return true;
	if ([...scope.sameFact].some((sentence) => text.includes(sentence))) return true;
	const key = startTextLineKey(text);
	// A line this short says too little to be the note's in a record.
	for (const line of scope.wordingLines) if (line.length >= 12 ? key.includes(line) : line.length >= 4 && key === line) return true;
	return false;
}

/** The fields of a record or an intent that hold words a person or the model wrote; any other field is ids, times and counts. */
const FREE_TEXT_KEYS = new Set(["reason", "text", "title", "summary", "words", "now", "error"]);

/** Takes the notes' words out of a record or an intent, in place; true when anything went. */
function scrubStored(value: unknown, scope: EraseScope): boolean {
	if (Array.isArray(value)) {
		let changed = false;
		for (const item of value) changed = scrubStored(item, scope) || changed;
		return changed;
	}
	if (!value || typeof value !== "object") return false;
	const object = value as Record<string, unknown>;
	let changed = false;
	// A row about one of the notes keeps its id and kind, never its reason.
	if (typeof object.id === "string" && noteIdIn(scope.noteIds, object.id)) {
		for (const key of ["reason", "text"]) if (key in object && typeof object[key] === "string") {
			delete object[key];
			changed = true;
		}
		changed = withoutOwnTopic(object, scope) || changed;
	} else if (object.op === "archive_delete" && typeof object.id === "string" && typeof object.text === "string" && (familyWordingIn(scope.noteIds, object.id, object.text) || (object.text.length === ARCHIVE_DELETE_KEEP_CHARS && familyWordingStartedIn(scope.noteIds, object.id, object.text)))) {
		// A delete's record from an older build kept the note's first characters as its `text`.
		delete object.text;
		changed = withoutOwnTopic(object, scope) || true;
	}
	for (const [key, field] of Object.entries(object)) {
		if ((key === "topics" || key === "titles") && Array.isArray(field) && field.some((name) => typeof name === "string" && scope.goneTopics?.has(name))) {
			// A Review's topic lists: a topic named after a note, gone with it.
			object[key] = field.filter((name) => !(typeof name === "string" && scope.goneTopics?.has(name)));
			changed = true;
		} else if ((key === "topic" || key === "fromTopic") && typeof field === "string" && scope.goneTopics?.has(field)) {
			object[key] = MEMORY_GENERAL_TOPIC;
			changed = true;
		} else if (key === "changes" && Array.isArray(field) && field.some((row) => row && typeof row === "object" && "what" in row)) {
			changed = rowsScrubbed(field as MemoryChangeRow[], scope) || changed;
		} else if (key === "archiveAppend" && Array.isArray(field)) {
			const kept = field.filter((append) => !(append?.entry && entryMatches(scope, append.entry)));
			if (kept.length !== field.length) {
				object[key] = kept;
				changed = true;
			}
		} else if (key === "warnings" && Array.isArray(field)) {
			const kept = field.filter((line) => !(typeof line === "string" && holdsNoteWords(line, scope)));
			if (kept.length !== field.length) {
				object[key] = kept;
				changed = true;
			}
		} else if (typeof field === "string" && FREE_TEXT_KEYS.has(key) && holdsNoteWords(field, scope)) {
			delete object[key];
			changed = true;
		} else if (field && typeof field === "object") {
			changed = scrubStored(field, scope) || changed;
		}
	}
	return changed;
}

/** A row or record about one of the notes loses a topic name made from the note's own words; true when it did. */
function withoutOwnTopic(about: { topic?: unknown }, scope: EraseScope): boolean {
	if (typeof about.topic !== "string" || !scope.ownTopics.has(about.topic)) return false;
	about.topic = "";
	return true;
}

function blankPage(side: PageSide | null): PageSide | null {
	return side ? { label: side.label, title: "", text: "" } : null;
}

/**
 * A note's entry with none of its words: no text, no source (a file's name, a site, an email's sender) and none of the
 * metadata we don't know; its id, kind, dates and the conversation parts it came from (ids) stay.
 */
function wordless<T extends { text: string; source?: string; extra?: Record<string, string> }>(entry: T): T {
	const { source: _source, extra: _extra, ...rest } = entry;
	return { ...rest, text: "" } as T;
}

function holdsWords(entry: { text?: string; source?: string; extra?: Record<string, string> } | undefined): boolean {
	return Boolean(entry && (entry.text || entry.source || (entry.extra && Object.keys(entry.extra).length > 0)));
}

/**
 * A save's rows without the notes' words: a row about a note keeps its id, its kind of change, topic and place, with
 * no words, and says it was forgotten; a page taken whole keeps only its label; a page a note was folded from loses its
 * value sentences. In place; true when anything went.
 */
function rowsScrubbed(rows: MemoryChangeRow[], scope: EraseScope): boolean {
	let changed = false;
	for (const row of rows) {
		if (!row || typeof row !== "object") continue;
		// Another note's row says General for a topic named after a note that no note is in now, as the copies do: an
		// Undo of that row puts the note there.
		if (row.what === "note") for (const side of [row.before, row.after]) if (side && scope.goneTopics?.has(side.topic)) {
			side.topic = MEMORY_GENERAL_TOPIC;
			changed = true;
		}
		if (row.what === "archive" && scope.goneTopics?.has(row.note.topic)) {
			row.note = { ...row.note, topic: MEMORY_GENERAL_TOPIC };
			changed = true;
		}
		if (row.what === "note") {
			const about = noteRowMatches(scope.noteIds, scope.wordingKeys, row);
			if (!about || (row.forgotten && !holdsWords(row.before?.entry) && !holdsWords(row.after?.entry))) continue;
			// A row that is the notes' only by an older text's words loses those words alone: its side with the text in
			// use keeps its words and topic.
			const whole = !row.id || noteIdIn(scope.noteIds, row.id);
			for (const side of [row.before, row.after]) if (side && (whole || familyWordingIn(scope.noteIds, row.id, side.entry.text))) {
				side.entry = wordless(side.entry);
				withoutOwnTopic(side, scope);
			}
			row.forgotten = true;
			changed = true;
		} else if (row.what === "archive") {
			const about = entryMatches(scope, row.note.entry) || deletedRowOf(scope.noteIds, row);
			if (!about || (row.forgotten && !holdsWords(row.note.entry) && row.wordsKey === undefined)) continue;
			row.note = { ...row.note, entry: wordless(row.note.entry) };
			delete row.wordsKey;
			withoutOwnTopic(row.note, scope);
			row.forgotten = true;
			changed = true;
		} else if (row.what === "page") {
			if (scope.pageIds.has(row.id)) {
				if (row.forgotten && !row.before?.text && !row.after?.text) continue;
				row.before = blankPage(row.before);
				row.after = blankPage(row.after);
				row.forgotten = true;
				changed = true;
			} else if (scope.sourcePageIds.has(row.id) || scope.sameFact.size > 0) {
				for (const side of [row.before, row.after]) {
					if (!side) continue;
					if (!scope.sourcePageIds.has(row.id)) {
						const text = pageWithout(side.text, scope.sameFact);
						if (text !== side.text) [side.text, changed] = [text, true];
						continue;
					}
					const text = pageWithoutValueSentences(side.text, scope.values);
					const title = holdsValue(side.title, scope.values) ? withoutValues(side.title, scope.values).trim() : side.title;
					if (text !== side.text || title !== side.title) {
						side.text = text;
						side.title = title;
						changed = true;
					}
				}
			}
		}
	}
	return changed;
}

// --- the erasers ----------------------------------------------------------------------

function eraseSearchCache(agentId: string): void {
	invalidateRoomCorpus(agentId);
}

/**
 * The changes waiting for her pick. A note taken whole takes every one naming it; one taken alone (an older text, or
 * a note whose older text is in use) takes those naming its own id, and those of its note one of whose sides holds its
 * words, so a run's change to the text in use still waits. A list that can't be read and holds none of the notes'
 * words has nothing to take; one that holds them keeps the erase pending.
 */
function eraseHeldChanges(agentId: string, notes: readonly NoteToErase[]): void {
	const file = path.join(createPersistentAgentInstance(agentId).runtimeDir(), "memory-held.json");
	try {
		eraseHeldChangesOfNotesLocked(agentId, notes.filter((note) => !note.exact));
		// Read leniently only after the line above read the list strictly, in the same lock.
		const ids = eraseScope(agentId, notes).noteIds;
		const holding = readHeldChanges(agentId).filter((change) => [change, ...(change.together ?? [])].some((side) => ids.exact.has(side.noteId) || [side.hers, side.run].some((note) => familyWordingIn(ids, side.noteId, note?.entry.text))));
		if (holding.length > 0) eraseHeldChangesLocked(agentId, { ids: new Set(holding.map((change) => change.id)) });
	} catch (error) {
		if (holdsRawWords(readText(file) ?? "", eraseScope(agentId, notes)) || !removeLeftCopies(file)) throw error;
	}
}

function threadRecordFiles(instance: PersistentAgentInstance): string[] {
	return filesIn(instance.runtimeThreadsDir(), (name) => name.endsWith(".json"));
}

function startTextFiles(roomDir: string): string[] {
	return filesIn(path.join(roomDir, "runtime", "pi-sessions"), (name) => name.endsWith(".boot-prompt.txt"));
}

/**
 * An empty conversation's start text is rebuilt into `<start text>.<pid>.<stamp>.tmp` and renamed in one synchronous
 * call (persistent-agent-conversation-model.ts refreshBootSnapshot), so any such copy seen is one a kill left.
 */
const START_TEXT_REBUILD_COPY = /\.boot-prompt\.txt\.\d+\.[0-9a-z]+\.tmp$/;

/** The copies killed writes left of the start texts, in either writer's shape; true when none is left. */
function removeStartTextCopies(sessionsDir: string): boolean {
	let done = removeLeftCopiesIn(sessionsDir, ".boot-prompt.txt");
	for (const file of filesIn(sessionsDir, (name) => START_TEXT_REBUILD_COPY.test(name))) {
		try {
			fs.rmSync(file, { force: true });
		} catch {
			done = false;
		}
	}
	return done;
}

/**
 * Every start text, the open conversation's and each closed one's. A start text a conversation's record names is
 * written again under a new name first, then the record names it by its hash, then the old file goes: a cut between
 * any two leaves a whole pair, and the record's fingerprint of the memory it holds is the new memory's. One no record
 * names is a creation a kill cut short: nothing reads it, and the creation's retry writes it again, so it goes if it
 * holds the notes. A creation writes its start text and its record in one call, and the erase runs in one too, so
 * no creation is half way while it runs. The copies a killed write left are never read, and go first.
 */
function eraseStartTexts(agentId: string, notes: readonly NoteToErase[]): void {
	const scope = eraseScope(agentId, notes);
	const kept: StartTextMemories = {};
	const instance = createPersistentAgentInstance(agentId);
	dropLeftCopies(removeStartTextCopies(path.join(instance.rootDir, "runtime", "pi-sessions")));
	const { texts, named } = namedStartTexts(instance);
	for (const start of texts) {
		const { recordFile, record, file } = start;
		const scrubbed = startTextRefreshed(agentId, start, scope, kept);
		if (!scrubbed || scrubbed.text === start.text) continue;
		const sha = sha256(scrubbed.text);
		const threadId = path.basename(recordFile, ".json");
		const next = path.join(path.dirname(file), `${threadId}.${sha.slice(0, 12)}.boot-prompt.txt`);
		writeFileAtomic(next, scrubbed.text);
		// Its time stays the old one's: a Memory switch moved since that one was written still owes a rebuild (refreshPersistentAgentThreadForMemorySwitch).
		const written = fs.statSync(file);
		fs.utimesSync(next, written.atime, written.mtime);
		named.add(next);
		writeJsonFile(recordFile, { ...record, runtime: { ...record.runtime, bootPromptSnapshotRelPath: instance.rootRelativePath(next), bootPromptSha256: sha, l1bFingerprint: fingerprintL1bSource(scrubbed.memory) } });
		if (next !== file) fs.rmSync(file, { force: true });
	}
	for (const file of startTextFiles(instance.rootDir)) {
		if (named.has(file)) continue;
		const text = readText(file);
		if (text === null) continue;
		if (memoryHoldsNotes(text, scope)) fs.rmSync(file, { force: true });
	}
}

/** A start text a conversation's record names, with the fingerprint the record keeps of the memory it began on. */
interface NamedStartText {
	recordFile: string;
	record: any;
	file: string;
	text: string;
	fingerprint: string;
}

/** Every start text a conversation's record names, and every file so named, there or not. */
function namedStartTexts(instance: PersistentAgentInstance): { texts: NamedStartText[]; named: Set<string> } {
	const texts: NamedStartText[] = [];
	const named = new Set<string>();
	for (const recordFile of threadRecordFiles(instance)) {
		const record = readJsonFile(recordFile);
		const runtime = record?.runtime;
		if (runtime?.kind !== "pi-session-jsonl" || typeof runtime.bootPromptSnapshotRelPath !== "string") continue;
		let file: string;
		try {
			file = instance.resolveRootRelativePath(runtime.bootPromptSnapshotRelPath, "start text path");
		} catch {
			continue;
		}
		named.add(file);
		const text = readText(file);
		if (text === null) continue;
		texts.push({ recordFile, record, file, text, fingerprint: typeof runtime.l1bFingerprint?.value === "string" ? runtime.l1bFingerprint.value : "" });
	}
	return { texts, named };
}

/**
 * Locked. How many conversations hold the notes in a start text whose memory Forget can't find: their memory is none
 * the room still has, as rendered with today's archive. Forget refuses before it erases anything while there is one,
 * so nothing is left half done.
 */
export function startTextsForgetCantChange(agentId: string, notes: readonly NoteToErase[]): number {
	const scope = eraseScope(agentId, notes);
	const kept: StartTextMemories = {};
	return namedStartTexts(createPersistentAgentInstance(agentId)).texts.filter(({ text, fingerprint }) => memoryHoldsNotes(text, scope) && !memoryPartOf(agentId, text, fingerprint, scope, kept)).length;
}

function eventRecordFiles(roomDir: string): string[] {
	return filesUnder(path.join(roomDir, "events"), (name) => name.endsWith(".json"));
}

/** A folder and every folder under it; none when it is missing. */
function foldersUnder(dir: string): string[] {
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch (error) {
		if (missing(error)) return [];
		throw error;
	}
	return [dir, ...entries.filter((entry) => entry.isDirectory()).flatMap((entry) => foldersUnder(path.join(dir, entry.name)))];
}

/**
 * The topics named after the notes that hold no other note in the notes now, and those whose name is so long that it
 * tells what a note said and none of the notes left says it: whether the notes file was erased first or not, the notes being erased don't count. A file that
 * can't be read keeps none of them.
 */
function topicsLeftEmpty(agentId: string, scope: EraseScope): Set<string> {
	if (scope.ownTopics.size === 0) return scope.ownTopics;
	const doc = safeParse(readText(memoryPaths(createPersistentAgentInstance(agentId)).current) ?? "");
	const held = new Set((doc?.topics ?? []).flatMap((topic) => {
		const left = topic.entries.filter((entry) => !entryMatches(scope, entry));
		return left.length > 0 && (!isNoteWordsTitle(topic.title) || left.some((entry) => titleFromNoteWords(entry.text) === topic.title)) ? [topic.title] : [];
	}));
	return new Set([...scope.ownTopics].filter((name) => !held.has(name)));
}

function eraseEventRecords(agentId: string, notes: readonly NoteToErase[]): void {
	const scope = eraseScope(agentId, notes);
	const instance = createPersistentAgentInstance(agentId);
	const events = path.join(instance.rootDir, "events");
	let copiesGone = true;
	for (const folder of foldersUnder(events)) if (!removeLeftCopiesIn(folder, ".json")) copiesGone = false;
	dropLeftCopies(copiesGone);
	for (const file of eventRecordFiles(instance.rootDir)) {
		const record = readJsonFile(file, scope);
		if (!record || typeof record !== "object") continue;
		let changed = scrubStored(record, scope);
		// A Remember's record names its page by its checkpoint: a page taken whole loses its title there.
		const checkpointId = record.checkpointId;
		if (typeof checkpointId === "string" && scope.pageIds.has(checkpointId) && record.checkpoint?.approvedEntry?.title !== undefined) {
			delete record.checkpoint.approvedEntry.title;
			changed = true;
		}
		if (changed) writeJsonFile(file, record);
	}
}

function commitIntentFiles(roomDir: string): string[] {
	// The note erase's own intent holds the erase's scope: the erase reads it, and clears it last (forget-note.ts).
	return filesIn(path.join(roomDir, "runtime", "commit"), (name) => name.endsWith(".json") && name !== "forget-note.json");
}

function eraseCommitIntents(agentId: string, notes: readonly NoteToErase[]): void {
	const scope = eraseScope(agentId, notes);
	for (const file of commitIntentFiles(createPersistentAgentInstance(agentId).rootDir)) {
		const intent = readJsonFile(file, scope);
		if (intent && typeof intent === "object" && scrubStored(intent, scope)) writeJsonFile(file, intent);
	}
}

/** A copy a killed write left of a memory file holds what that file held: it goes, or the erase stays unfinished. */
function dropLeftCopies(done: boolean): void {
	if (!done) throw new Error("a copy of a memory file a killed write left can't be removed");
}

function eraseCopies(agentId: string, notes: readonly NoteToErase[]): void {
	const scope = eraseScope(agentId, notes);
	const { archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	// The whole-file copies' and the archive's: every memory file in this folder is Markdown.
	dropLeftCopies(removeLeftCopiesIn(archiveDir, ".md"));
	for (const file of copyFiles(archiveDir)) {
		const text = readText(file);
		if (text === null) continue;
		const scrubbed = memoryFileScrubbed(text, scope);
		if (scrubbed !== null) writeFileAtomic(file, scrubbed);
	}
}

function eraseChangeFiles(agentId: string, notes: readonly NoteToErase[]): void {
	const scope = eraseScope(agentId, notes);
	const { archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	dropLeftCopies(removeLeftCopiesIn(path.join(archiveDir, "changes"), ".json"));
	for (const file of changeFiles(archiveDir)) {
		const log = readJsonFile(file, scope);
		if (!log || !Array.isArray(log.changes)) continue;
		let changed = rowsScrubbed(log.changes, scope);
		if (Array.isArray(log.leftNow)) {
			for (const left of log.leftNow) {
				if (left && left.now !== null && (noteIdIn(scope.noteIds, left.note) || familyWordingIn(scope.noteIds, left.note, left.now))) {
					left.now = null;
					changed = true;
				}
			}
		}
		if (changed) writeJsonFile(file, log);
	}
}

function eraseArchive(agentId: string, notes: readonly NoteToErase[]): void {
	const scope = eraseScope(agentId, notes);
	const { archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	const file = path.join(archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE);
	const before = readText(file);
	if (before === null) return;
	const entries = parseArchive(before);
	const doomed = new Set(entries.filter((entry) => entryMatches(scope, entry)).map((entry) => entry.id));
	// Another archived note from a topic named after a note no note is in now goes back to General if brought back.
	const renamed = entries.filter((entry) => !entryMatches(scope, entry) && scope.goneTopics?.has(entry.topic));
	if (doomed.size === 0 && renamed.length === 0) return;
	for (const entry of renamed) entry.topic = MEMORY_GENERAL_TOPIC;
	let text = before;
	if (renamed.length > 0 || [...doomed].some((id) => entries.some((entry) => entry.id === id && !entryMatches(scope, entry)))) {
		// An id shared by a row that goes and one that stays: the archive is written again from the rows that stay.
		text = renderArchive(entries.filter((entry) => !entryMatches(scope, entry)), before.includes("\r\n") ? "\r\n" : "\n");
	} else {
		// Row by row, so the rows that stay keep their bytes; every row with one of the ids goes, duplicates included.
		for (const id of doomed) for (let removal = removeFromArchive(text, id); removal.entry; removal = removeFromArchive(text, id)) text = removal.text;
	}
	if (text !== before) writeFileAtomic(file, text);
}

function eraseNotesFile(agentId: string, notes: readonly NoteToErase[]): void {
	const scope = eraseScope(agentId, notes);
	const { current } = memoryPaths(createPersistentAgentInstance(agentId));
	dropLeftCopies(removeLeftCopies(current));
	const text = readText(current);
	if (text === null) return;
	const scrubbed = memoryFileScrubbed(text, scope);
	if (scrubbed !== null) writeFileAtomic(current, scrubbed);
}

// --- the list ---------------------------------------------------------------------------

function memoryFiles(roomDir: string, pick: (paths: MemoryPaths) => string[]): string[] {
	try {
		return pick(memoryPaths(roomOf(roomDir))).filter((file) => fs.existsSync(file));
	} catch {
		return [];
	}
}

const CONVERSATION_FILE = /\.(?:jsonl|marks\.json)$/;

export const ROOM_WORD_PLACES: readonly RoomWordPlace[] = [
	// Chat words: a conversation's own files. Forgetting the conversation removes them (forget-erase.ts).
	{
		id: "conversations",
		holds: "chat",
		files: (roomDir) => [
			...filesUnder(path.join(roomDir, "runtime", "threads"), (name) => name.endsWith(".json")),
			...filesIn(path.join(roomDir, "runtime", "pi-sessions"), (name) => CONVERSATION_FILE.test(name)),
		],
	},
	// What a running or waiting Memorize, Review or Remember read: discarded whole, its card saying why.
	{ id: "memorize-run", holds: "memory", files: (roomDir) => filesIn(path.join(roomDir, "runtime"), (name) => name === "memorize-run.json"), eraseNotes: (agentId) => discardAbsorbRunForForget(agentId) },
	{ id: "review-run", holds: "memory", files: (roomDir) => filesIn(path.join(roomDir, "runtime"), (name) => name === "review-run.json"), eraseNotes: (agentId) => discardReviewRunForForget(agentId) },
	// The Memorize and Review first reads and the person's turns about them, kept until a run starts.
	{ id: "first-reads", holds: "memory", files: keptFirstReadFiles, eraseNotes: (agentId) => dropKeptFirstReadsForForget(createPersistentAgentInstance(agentId).rootDir) },
	// A chat learn that read memory: its journal, and the changes it left waiting for her pick.
	{ id: "learn-journal", holds: "memory", files: learnFolderFiles, eraseNotes: (agentId) => dropLearnsForForgetLocked(agentId) },
	{ id: "held-changes", holds: "memory", files: (roomDir) => filesIn(path.join(roomDir, "runtime"), (name) => name === "memory-held.json" || name.startsWith("memory-held.json.tmp-")), eraseNotes: eraseHeldChanges },
	{ id: "remember-drafts", holds: "memory", files: (roomDir) => filesUnder(path.join(roomDir, "runtime", "remember"), (name) => name === "proposal.json"), eraseNotes: (agentId) => discardRememberDraftsForForget(agentId) },
	// The search over the room's memory: kept in this process only, built again from the files.
	{ id: "search-cache", holds: "memory", files: () => [], eraseNotes: (agentId) => eraseSearchCache(agentId) },
	{ id: "start-texts", holds: "memory", files: startTextFiles, eraseNotes: eraseStartTexts },
	{ id: "event-records", holds: "memory", files: eventRecordFiles, eraseNotes: eraseEventRecords },
	{ id: "commit-intents", holds: "memory", files: commitIntentFiles, eraseNotes: eraseCommitIntents },
	// The places that say what a note's words are, the notes themselves last.
	{ id: "whole-file-copies", holds: "memory", files: (roomDir) => memoryFiles(roomDir, (paths) => copyFiles(paths.archiveDir)), eraseNotes: eraseCopies },
	{ id: "change-files", holds: "memory", files: (roomDir) => memoryFiles(roomDir, (paths) => changeFiles(paths.archiveDir)), eraseNotes: eraseChangeFiles },
	{ id: "archive", holds: "memory", files: (roomDir) => memoryFiles(roomDir, (paths) => [path.join(paths.archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE)]), eraseNotes: eraseArchive },
	{ id: "notes", holds: "memory", files: (roomDir) => memoryFiles(roomDir, (paths) => [paths.current]), eraseNotes: eraseNotesFile },
];

/** Every wording one note id has had in the places that keep them: the notes, the archive, the copies and the change rows. */
export function wordingsOfNoteLocked(agentId: string, id: string): string[] {
	return wordingsOfNotesLocked(agentId, [id]).get(id) ?? [];
}

/**
 * Every wording each of these note ids has had, each file read once for all of them. A base id takes its older
 * texts too (m-0031 takes m-0031-v1).
 */
export function wordingsOfNotesLocked(agentId: string, ids: readonly string[]): Map<string, string[]> {
	const { current, archiveDir } = memoryPaths(createPersistentAgentInstance(agentId));
	const found = new Map<string, string[]>(ids.map((id) => [id, []]));
	const add = (other: string | undefined, text: string | undefined) => {
		if (!other || !text?.trim()) return;
		for (const id of ids) if (other === id || (entryBaseId(id) === id && entryBaseId(other) === id)) found.get(id)!.push(text);
	};
	const fromDoc = (l1b: string | null) => {
		const doc = l1b === null ? null : safeParse(l1b);
		for (const topic of doc?.topics ?? []) for (const entry of topic.entries) add(entry.id, entry.text);
	};
	fromDoc(readText(current));
	for (const entry of parseArchive(readText(path.join(archiveDir, MEMORY_ARCHIVE_ENTRIES_FILE)) ?? "")) add(entry.id, entry.text);
	for (const file of copyFiles(archiveDir)) fromDoc(readText(file));
	for (const file of changeFiles(archiveDir)) {
		const rows: MemoryChangeRow[] = readJsonFile(file)?.changes ?? [];
		if (!Array.isArray(rows)) continue;
		for (const row of rows) {
			if (row?.what === "note") for (const side of [row.before, row.after]) add(row.id, side?.entry.text);
			if (row?.what === "archive") add(row.id, row.note.entry.text);
		}
	}
	for (const [id, texts] of found) found.set(id, [...new Set(texts)]);
	return found;
}

/** Every text each of these waiting conversations' pages has had, by id, each file read once for all of them. */
export function wordingsOfPagesLocked(agentId: string, ids: readonly string[]): Map<string, string[]> {
	const found = new Map<string, string[]>(ids.map((id) => [id, []]));
	for (const [id, text] of pageTextsWithIds(agentId, new Set(ids))) if (text.trim()) found.get(id)!.push(text);
	for (const [id, texts] of found) found.set(id, [...new Set(texts)]);
	return found;
}

