// The change log of a room's memory: one row for each note or page a save
// changed, with the note as it was before and after. The rows are computed from
// the file before and after the save (changeRowsOf), so no writer needs code of
// its own for them. They ride the save's commit intent (memory-commit.ts) and are
// written to a file of their own beside the memory's whole-file copies, before
// the save's event record, which names that file by `changesRelPath`: the rows
// land with the memory file or not at all, and an event record never holds a
// note's or a page's words.
//
// A note is followed by its id, a waiting conversation's page by its
// checkpoint id (the RC label is reused once Memorize empties the list). A note
// row keeps the whole note on each side, metadata included, so Undo can put it
// back as it was without reading the whole-file copies.
//
// Pure apart from the change log's files and readChangeSaves, which reads the
// room's event records.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

import { ABSORB_EMPTY_RECENT_CONTEXT_PLACEHOLDER, parseRecentContextBlocks, recentContextSessions } from "./absorb-consolidation.js";
import { cloneDocument, entryBaseId, isTemplateParagraph, parseMemoryDocument, restoreEntry, type ArchiveReason, type MemoryDocument, type MemoryEntry, type MemorySection } from "./memory-entries.js";
import type { PersistentAgentInstance } from "./persistent-agent-store.js";

/** A note in the core, where it sits. */
export interface NoteSide {
	topic: string;
	section: MemorySection;
	entry: MemoryEntry;
	/** Its place among its topic's notes, so an Undo puts a note back where it was; absent on rows from before. */
	at?: number;
}

/** A waiting conversation's page: its label, its title and its whole block. */
export interface PageSide {
	label: string;
	title: string;
	text: string;
}

/** A note of the core: added (no before), taken out (no after) or changed. */
export interface NoteChangeRow {
	what: "note";
	/** The note's id; empty for a note no side gave an id (a file before its migration), which no Undo can name. */
	id: string;
	before: NoteSide | null;
	after: NoteSide | null;
	/** Archive rows this save added holding the note's before text: they go when Undo puts that text back. */
	archived?: string[];
	/** The note came back out of the archive. */
	restored?: true;
	/** A Forget erased the note's words: both sides keep where it was and no words, and no Undo puts it back. */
	forgotten?: true;
}

/**
 * How many of its first characters an archived note deleted for good keeps in the history. Older builds kept them in
 * the delete's record, as its `text`.
 */
export const ARCHIVE_DELETE_KEEP_CHARS = 200;

/** A change to the archive alone: an older value kept as history, or an archived note deleted for good. */
export interface ArchiveChangeRow {
	what: "archive";
	/** The archive row's id. */
	id: string;
	change: "kept" | "deleted";
	note: NoteSide;
	/** A note deleted for good keeps only its first words; set when the rest is gone. Rows written before it have none. */
	cut?: true;
	/** A note deleted for good: the key of its whole words (wordingKeyOf), so an erase knows the row's words exactly. Rows written before it, and a shared server's, have none. */
	wordsKey?: string;
	/** A Forget erased the note's words. */
	forgotten?: true;
}

/** A waiting conversation's page: remembered (no before), folded into notes (no after) or reworded. */
export interface PageChangeRow {
	what: "page";
	/** The checkpoint id, or the label for a page without one. */
	id: string;
	before: PageSide | null;
	after: PageSide | null;
	/** A Forget took the page whole: each side keeps its label only. */
	forgotten?: true;
}

export type MemoryChangeRow = NoteChangeRow | ArchiveChangeRow | PageChangeRow;

/** An archive row a save appends, as the store passes it. */
export interface ArchiveAppendRow {
	entry: MemoryEntry;
	why: ArchiveReason;
	topic: string;
	section: MemorySection;
}

/** A note's text as rows compare it: the "(saved …)" stamps off, whitespace collapsed, as "What changed" pairs notes. */
export function comparableNoteText(text: string): string {
	return text.replace(/ ?\(saved [^)]*\)/g, "").replace(/\s+/g, " ").trim();
}

/**
 * A key of a note's whole words: two wordings have one key exactly when they read the same once comparableNoteText has
 * set their stamps aside, a bare "(saved)" too, since a stamp is not words.
 */
export function wordingKeyOf(text: string): string {
	return crypto.createHash("sha256").update(comparableNoteText(text.replace(/ ?\(saved\)/g, ""))).digest("base64url");
}

/**
 * Whether two sides read the same to a person: words, place, pin and whether it is finished. Ranking counts are not a
 * change. Between two notes with ids the words must match exactly, so any edit is a change and an Undo never runs over
 * one; only beside a note with no id yet, which a migration stamps in metadata, are the "(saved …)" stamps set aside.
 */
export function sameNote(a: NoteSide | null, b: NoteSide | null): boolean {
	if (!a || !b) return a === b;
	const wordsOf = a.entry.id && b.entry.id ? (text: string) => text : comparableNoteText;
	return a.topic === b.topic
		&& a.section === b.section
		&& wordsOf(a.entry.text) === wordsOf(b.entry.text)
		&& a.entry.pinned === b.entry.pinned
		&& (a.entry.status === "done") === (b.entry.status === "done");
}

function notesOf(doc: MemoryDocument): NoteSide[] {
	return doc.topics.flatMap((topic) => topic.entries.flatMap((entry, at) => (isTemplateParagraph(topic, entry) ? [] : [{ topic: topic.title, section: topic.section, entry, at }])));
}

/** The note with this id in the core, or null. */
export function noteNow(doc: MemoryDocument, id: string): NoteSide | null {
	for (const topic of doc.topics) {
		const entry = topic.entries.find((candidate) => candidate.id === id);
		if (entry) return { topic: topic.title, section: topic.section, entry };
	}
	return null;
}

/**
 * Both sides' notes under one key each. A note with an id keys by it; one without (a file not yet migrated) is paired
 * with the other side's note that says the same, its own topic first, and keys as that note does, or by a key no id
 * has. So a migration's notes pair with the ones it gave ids to, and an undo that puts back a file from before ids
 * pairs its notes with the ones they had.
 */
function pairNotes(before: NoteSide[], after: NoteSide[]): Array<{ key: string; before: NoteSide | null; after: NoteSide | null }> {
	const keyOf = new Map<NoteSide, string>();
	for (const side of [...before, ...after]) if (side.entry.id) keyOf.set(side, side.entry.id);
	const keysBefore = new Set(before.filter((side) => keyOf.has(side)).map((side) => keyOf.get(side)!));
	const claimed = new Set<NoteSide>();
	let unkeyed = 0;
	for (const side of before.filter((candidate) => !keyOf.has(candidate))) {
		const text = comparableNoteText(side.entry.text);
		const candidates = after.filter((other) => !claimed.has(other) && comparableNoteText(other.entry.text) === text && !(keyOf.has(other) && keysBefore.has(keyOf.get(other)!)));
		const pick = candidates.find((other) => other.topic === side.topic) ?? candidates[0];
		const key = (pick && keyOf.get(pick)) ?? `~${++unkeyed}`;
		if (pick) {
			claimed.add(pick);
			keyOf.set(pick, key);
		}
		keyOf.set(side, key);
	}
	const keysAfter = new Set(after.filter((side) => keyOf.has(side)).map((side) => keyOf.get(side)!));
	for (const side of after.filter((candidate) => !keyOf.has(candidate))) {
		const text = comparableNoteText(side.entry.text);
		const candidates = before.filter((other) => !claimed.has(other) && !keysAfter.has(keyOf.get(other)!) && comparableNoteText(other.entry.text) === text);
		const pick = candidates.find((other) => other.topic === side.topic) ?? candidates[0];
		if (!pick) continue;
		claimed.add(pick);
		keysAfter.add(keyOf.get(pick)!);
		keyOf.set(side, keyOf.get(pick)!);
	}
	for (const side of after) if (!keyOf.has(side)) keyOf.set(side, `~${++unkeyed}`);
	const pairs = new Map<string, { key: string; before: NoteSide | null; after: NoteSide | null }>();
	for (const side of after) {
		const key = keyOf.get(side)!;
		if (!pairs.has(key)) pairs.set(key, { key, before: null, after: side });
	}
	const removed: Array<{ key: string; before: NoteSide | null; after: NoteSide | null }> = [];
	for (const side of before) {
		const key = keyOf.get(side)!;
		const pair = pairs.get(key);
		if (pair) {
			if (!pair.before) pair.before = side;
		} else if (!removed.some((row) => row.key === key)) {
			removed.push({ key, before: side, after: null });
		}
	}
	return [...pairs.values(), ...removed];
}

/** The pages of a Recent Context section, keyed by checkpoint id (the label when a page has none). */
export function pagesOf(recentContext: string): Map<string, PageSide> {
	const pages = new Map<string, PageSide>();
	for (const session of recentContextSessions(recentContext)) {
		const checkpoint = /<!--\s*rc_metadata:[^>]*?checkpoint_id=([^;\s]+)/.exec(session.text)?.[1];
		const key = checkpoint ?? session.id;
		if (!pages.has(key)) pages.set(key, { label: session.id, title: session.title, text: session.text });
	}
	return pages;
}

function parsedOrNull(l1b: string): MemoryDocument | null {
	try {
		return parseMemoryDocument(l1b);
	} catch {
		return null;
	}
}

/**
 * A file from before ids with the ids a save's rows gave its notes: each note without an id takes the id of the row
 * whose before side says the same in the same topic. An undo that puts that file back pairs its notes by them. Null
 * when no note took one.
 */
export function notesWithIdsFrom(l1b: string, rows: readonly MemoryChangeRow[]): MemoryDocument | null {
	const doc = parsedOrNull(l1b);
	if (!doc) return null;
	const sides = rows.filter((row): row is NoteChangeRow => row.what === "note" && row.id !== "" && row.before !== null);
	const taken = new Set<string>();
	let gave = false;
	for (const topic of doc.topics) {
		topic.entries = topic.entries.map((entry) => {
			if (entry.id) return entry;
			const text = comparableNoteText(entry.text);
			const row = sides.find((candidate) => !taken.has(candidate.id) && candidate.before!.topic === topic.title && comparableNoteText(candidate.before!.entry.text) === text);
			if (!row) return entry;
			taken.add(row.id);
			gave = true;
			return { ...entry, id: row.id };
		});
	}
	return gave ? doc : null;
}

/**
 * The rows one save leaves: every note whose words, topic, pin or finished state changed, every note added or taken
 * out, every archive row added beside them, and every page remembered, folded away or reworded. `archiveAppend` and
 * `archiveRemoveIds` are the save's own archive side, so a note taken out names the row that holds it now.
 * `notesBefore`: the notes the save read, with the ids it gave them in memory (a first Memorize or Review on a file
 * from before ids); they stand in for the file's notes, so each note pairs by the id it got and a rewrite is one
 * change. `notesAfter` does the same for the file a save writes (an undo that puts back a file from before ids).
 */
export function changeRowsOf(beforeL1b: string, afterL1b: string, options: { archiveAppend?: readonly ArchiveAppendRow[]; archiveRemoveIds?: readonly string[]; notesBefore?: MemoryDocument; notesAfter?: MemoryDocument } = {}): MemoryChangeRow[] {
	const before = parsedOrNull(beforeL1b);
	const after = parsedOrNull(afterL1b);
	if (!before || !after) return [];
	const appends = [...(options.archiveAppend ?? [])];
	const attached = new Set<ArchiveAppendRow>();
	const rows: MemoryChangeRow[] = [];
	for (const pair of pairNotes(notesOf(options.notesBefore ?? before), notesOf(options.notesAfter ?? after))) {
		if (sameNote(pair.before, pair.after)) continue;
		const id = pair.key.startsWith("~") ? "" : pair.key;
		const row: NoteChangeRow = { what: "note", id, before: pair.before, after: pair.after };
		if (pair.before && id) {
			// The archive rows that hold this note's before text: its own id, or an older version of it.
			const text = comparableNoteText(pair.before.entry.text);
			const holding = appends.filter((append) => !attached.has(append) && entryBaseId(append.entry.id) === entryBaseId(id) && comparableNoteText(append.entry.text) === text);
			for (const append of holding) attached.add(append);
			if (holding.length) row.archived = holding.map((append) => append.entry.id);
		}
		if (!pair.before && id && options.archiveRemoveIds?.includes(id)) row.restored = true;
		rows.push(row);
	}
	for (const append of appends) {
		if (attached.has(append)) continue;
		rows.push({ what: "archive", id: append.entry.id, change: "kept", note: { topic: append.topic, section: append.section, entry: append.entry } });
	}
	const pagesBefore = pagesOf(before.recentContext);
	const pagesAfter = pagesOf(after.recentContext);
	for (const [id, page] of pagesAfter) {
		const was = pagesBefore.get(id);
		if (!was) rows.push({ what: "page", id, before: null, after: page });
		else if (was.text.trim() !== page.text.trim()) rows.push({ what: "page", id, before: was, after: page });
	}
	for (const [id, page] of pagesBefore) if (!pagesAfter.has(id)) rows.push({ what: "page", id, before: page, after: null });
	return rows;
}

// --- putting a note back ------------------------------------------------------

/**
 * The note as it is now with the fields this row changed set back as they were before the save. Fields the save left
 * alone stay as later saves made them, such as a pair kept after a Move. With no note now, the before side whole.
 */
function fieldsPutBack(now: MemoryEntry | null, row: NoteChangeRow): MemoryEntry {
	const before = row.before!.entry as unknown as Record<string, unknown>;
	if (!now) return structuredClone(row.before!.entry);
	const after = (row.after?.entry ?? {}) as unknown as Record<string, unknown>;
	const put: Record<string, unknown> = structuredClone(now) as unknown as Record<string, unknown>;
	for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
		if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
		if (before[key] === undefined) delete put[key];
		else put[key] = structuredClone(before[key]);
	}
	return put as unknown as MemoryEntry;
}

/**
 * The document with this row's note as it was before the save: the fields the save changed set back (fieldsPutBack),
 * in its place when it never left its topic, else where its row says it was in its topic (at the end for a row from
 * before), the topic made again when gone; a note the save added
 * taken out. Returns the note taken out, for the caller to keep in the archive when the save had added it.
 */
export function withNotePutBack(doc: MemoryDocument, row: NoteChangeRow): { doc: MemoryDocument; takenOut: NoteSide | null } {
	let next = cloneDocument(doc);
	const topic = next.topics.find((candidate) => candidate.entries.some((entry) => entry.id === row.id));
	const index = topic ? topic.entries.findIndex((entry) => entry.id === row.id) : -1;
	const takenOut: NoteSide | null = topic ? { topic: topic.title, section: topic.section, entry: topic.entries[index] } : null;
	const put = row.before ? fieldsPutBack(topic ? topic.entries[index] : null, row) : null;
	if (topic && put && topic.title === row.before!.topic && topic.section === row.before!.section) {
		topic.entries[index] = put;
		return { doc: next, takenOut };
	}
	if (topic) topic.entries.splice(index, 1);
	if (put) {
		// restoreEntry puts a note at the end of its topic, the topic made again when gone, and keeps the id counter above
		// it. It leaves out what an archive restore drops, such as a kept pair's `disagrees`, so the note it placed is
		// swapped for the one put back.
		next = restoreEntry(next, { ...put, archived: "", why: "user", topic: row.before!.topic, section: row.before!.section });
		const placed = next.topics.find((candidate) => candidate.entries.some((entry) => entry.id === put.id))!;
		placed.entries.splice(placed.entries.findIndex((entry) => entry.id === put.id), 1);
		// Back in its place among its topic's notes when its row says where that was; else at the end.
		const at = typeof row.before!.at === "number" ? Math.min(row.before!.at, placed.entries.length) : placed.entries.length;
		placed.entries.splice(at, 0, put);
	}
	return { doc: next, takenOut };
}

/**
 * The Recent Context section with these pages back: each in its place by its number, or, when another page holds its
 * label now, last with the next free one, since a label names one page at a time. The empty list's sentence goes.
 */
export function recentContextWithPages(recentContext: string, pages: readonly PageSide[]): string {
	if (pages.length === 0) return recentContext;
	const parsed = parseRecentContextBlocks(recentContext);
	const taken = new Set(parsed.blocks.map((block) => block.id));
	// The pages whose label is free keep it; they take it before any page is given a new one.
	const keeps = pages.map((page) => {
		if (taken.has(page.label)) return false;
		taken.add(page.label);
		return true;
	});
	let highest = 0;
	for (const id of taken) {
		const n = /^RC-(\d+)$/.exec(id);
		if (n) highest = Math.max(highest, Number(n[1]));
	}
	const numberOf = (label: string) => Number(/^RC-(\d+)$/.exec(label)?.[1] ?? Number.NaN);
	const blocks = parsed.blocks.map((block) => ({ n: numberOf(block.id), text: block.text }));
	pages.forEach((page, i) => {
		if (keeps[i]) {
			// A page that keeps its label goes back where its number puts it, before the first page numbered after it.
			const n = numberOf(page.label);
			const at = blocks.findIndex((block) => block.n > n);
			blocks.splice(at < 0 ? blocks.length : at, 0, { n, text: page.text.trimEnd() });
			return;
		}
		let label: string;
		do label = `RC-${String(++highest).padStart(4, "0")}`; while (taken.has(label));
		taken.add(label);
		blocks.push({ n: numberOf(label), text: page.text.trimEnd().replace(/^(###\s+)[^\s|]+/, `$1${label}`) });
	});
	const head = (parsed.head.replace(ABSORB_EMPTY_RECENT_CONTEXT_PLACEHOLDER, "").trimEnd()) || "## Recent Context";
	return `${head}\n\n${blocks.map((block) => block.text).join("\n\n")}\n`;
}

// --- the change log's files -----------------------------------------------------

/** One save's rows as the change log keeps them. */
export interface ChangeLogFile {
	saveId: string;
	changes: MemoryChangeRow[];
	/** An undo's notes left as they were, each with its words then, which an Undo sent again answers with. */
	leftNow?: Array<{ note: string; now: string | null }>;
}

/** Where a save's rows live: `changes/<saveId>.json` in the memory's archive folder, beside its whole-file copies. */
export function changeLogPath(archiveDir: string, saveId: string): string {
	return path.join(archiveDir, "changes", `${saveId}.json`);
}

/** Writes a save's rows once. A file already whole is this save's, so a finish run twice writes nothing again; one a kill cut short reads as none and is written whole. */
export function writeChangeLog(file: string, log: ChangeLogFile): void {
	try {
		JSON.parse(fs.readFileSync(file, "utf-8"));
		return;
	} catch { /* none yet, or cut short */ }
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, JSON.stringify(log, null, 2) + "\n");
}

/** The rows a save's record names, or null: a save from before the change log, or a file gone or unreadable, has none to offer. */
export function readChangeLog(instance: PersistentAgentInstance, record: any): ChangeLogFile | null {
	const rel = record?.changesRelPath;
	if (typeof rel !== "string" || !rel) return null;
	try {
		const log = JSON.parse(fs.readFileSync(instance.resolveRootRelativePath(rel, "change log path"), "utf-8"));
		return log && Array.isArray(log.changes) ? log as ChangeLogFile : null;
	} catch {
		return null;
	}
}

// --- the room's saves -----------------------------------------------------------

/** Which writer a save's record comes from. */
export type ChangeSaveKind = "memory-edit" | "absorb" | "review" | "chat-learn" | "checkpoint";

/** One save as the change log reads it: its id, when, and its rows (null for a save from before the log). */
export interface ChangeSave {
	saveId: string;
	kind: ChangeSaveKind;
	at: string;
	ts: number;
	changes: MemoryChangeRow[] | null;
	/** An undo's notes left as they were, with their words then. */
	leftNow?: ChangeLogFile["leftNow"];
	/** Where it was written among this server's saves, when its record says. */
	order?: WriteOrder;
	record: any;
}

/**
 * Where a save was written among the saves of one server run. Two saves can share a millisecond, one request's edit
 * and archive for one, so their time can't say which came first; this can. It is kept in the save's record, and a
 * restart or a second server starts a new run, whose saves have no known order with this one's.
 */
export interface WriteOrder {
	run: string;
	n: number;
}

const thisRun = crypto.randomUUID();
let savesWritten = 0;

/** The next save's place in this run, taken when its record is written. */
export function nextWriteOrder(): WriteOrder {
	savesWritten += 1;
	return { run: thisRun, n: savesWritten };
}

function writeOrderOf(record: any): WriteOrder | undefined {
	const order = record?.writeOrder;
	return typeof order?.run === "string" && order.run && Number.isSafeInteger(order.n) ? { run: order.run, n: order.n } : undefined;
}

/** -1 when `a` was written before `b`, 1 after, and 0 when no one can tell: one millisecond, and no order between them. */
export function writtenOrder(a: ChangeSave, b: ChangeSave): -1 | 0 | 1 {
	if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
	if (a.order && b.order && a.order.run === b.order.run && a.order.n !== b.order.n) return a.order.n < b.order.n ? -1 : 1;
	return 0;
}

/** When a record was made, by its name (`<label>_20261216T132303Z_<random>.json`); null for a name that doesn't say. */
export function recordMadeAt(file: string): number | null {
	const at = /_(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z_/.exec(file);
	return at ? Date.UTC(+at[1]!, +at[2]! - 1, +at[3]!, +at[4]!, +at[5]!, +at[6]!) : null;
}

/** With `since`, a record made over a day before it by its name is not opened: a room of years has thousands of them. */
function readRecordsIn(dir: string, since = -Infinity): any[] {
	let files: string[];
	try {
		files = fs.readdirSync(dir);
	} catch {
		return [];
	}
	const records: any[] = [];
	for (const file of files) {
		if (!file.endsWith(".json")) continue;
		try {
			if ((recordMadeAt(file) ?? since) < since - 86_400_000) continue;
			records.push(JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")));
		} catch { /* a record cut short reads as none */ }
	}
	return records;
}

/**
 * Every save of the room that can carry rows, oldest first; with `since`, those saved at or after it alone, so a caller
 * that asks what changed lately reads the rows of those saves, not of every save the room ever made.
 */
export function readChangeSaves(instance: PersistentAgentInstance, since = -Infinity): ChangeSave[] {
	const saves: ChangeSave[] = [];
	const add = (kind: ChangeSaveKind, dir: string, idField: string) => {
		for (const record of readRecordsIn(dir, since)) {
			const saveId = record?.[idField];
			const ts = Date.parse(String(record?.approvedAt ?? ""));
			if (typeof saveId !== "string" || !saveId || !Number.isFinite(ts) || !(ts >= since)) continue;
			const log = readChangeLog(instance, record);
			const order = writeOrderOf(record);
			saves.push({ saveId, kind, at: String(record.approvedAt), ts, changes: log?.changes ?? null, ...(log?.leftNow ? { leftNow: log.leftNow } : {}), ...(order ? { order } : {}), record });
		}
	};
	add("memory-edit", instance.memoryEditEventDir(), "memoryEditId");
	add("absorb", instance.absorbEventDir(), "absorbId");
	add("review", instance.reviewEventDir(), "reviewId");
	add("chat-learn", instance.chatLearnEventDir(), "chatLearnId");
	// The whole-rewrite Review before the note-level one: its saves carry no rows.
	add("review", instance.structuralReviewEventDir(), "structuralReviewId");
	add("checkpoint", instance.checkpointEventDir(), "checkpointId");
	return saves.sort((a, b) => a.ts - b.ts || (a.order?.run ?? "").localeCompare(b.order?.run ?? "") || (a.order?.n ?? 0) - (b.order?.n ?? 0) || a.saveId.localeCompare(b.saveId));
}

/** The room's saves by a rename, and those that put its words back, oldest first: read at every start, so no other save's rows are read for it. */
export const readRenameSaves = (instance: PersistentAgentInstance): ChangeSave[] => readEditSaves(instance, (record) => record?.kind === "rename" || record?.entryOperation === "words_back");

/** The same for what the app put right in the notes, or took out of them, by itself (notes-given-back.ts). */
export const readPutRightSaves = (instance: PersistentAgentInstance): ChangeSave[] => readEditSaves(instance, (record) => record?.entryOperation === "put_right" || record?.entryOperation === "nothing_said");

/** The notes an Undo took out of memory: a whole answer's Undo leaves no row in the archive that says so. */
export function notesAnUndoTookOut(instance: PersistentAgentInstance): Set<string> {
	return new Set(readEditSaves(instance, (record) => record?.kind === "undo").flatMap((save) => (save.changes ?? []).flatMap((row) => (row.what === "note" && row.before && !row.after ? [row.id] : []))));
}

function readEditSaves(instance: PersistentAgentInstance, picks: (record: any) => boolean): ChangeSave[] {
	return readRecordsIn(instance.memoryEditEventDir())
		.filter((record) => picks(record) && typeof record.memoryEditId === "string" && Number.isFinite(Date.parse(String(record.approvedAt ?? ""))))
		.map((record): ChangeSave => ({ saveId: record.memoryEditId, kind: "memory-edit", at: String(record.approvedAt), ts: Date.parse(record.approvedAt), changes: readChangeLog(instance, record)?.changes ?? null, record }))
		.sort((a, b) => a.ts - b.ts);
}

/**
 * The saves of the move of saved summaries `saveId` belongs to (one line in the chat names them all), newest first:
 * `saveId`, and each other one not taken back whole yet. Its Undo takes them all back and its line lists them all. None
 * for another save, which stands alone.
 */
export function savesOfMoveNewestFirst(saves: readonly ChangeSave[], saveId: string): string[] {
	const named = saves.find((save) => save.saveId === saveId);
	const lineId = named?.kind === "chat-learn" && named.record?.trigger === "summaries" ? named.record.lineId : undefined;
	if (typeof lineId !== "string" || !lineId) return [];
	const undone = (save: ChangeSave) => saves.some((candidate) => candidate.kind === "memory-edit" && candidate.record?.kind === "undo" && candidate.record.undoneSaveId === save.saveId && candidate.record.undoneNote === undefined);
	return saves.filter((save) => save.kind === "chat-learn" && save.record?.trigger === "summaries" && save.record.lineId === lineId && (save.saveId === saveId || !undone(save))).sort((a, b) => b.ts - a.ts).map((save) => save.saveId);
}

/**
 * The rows an undo put back, each named `<saveId> <noteId>`, and the saves an undo took back whole with no rows to
 * name (an older undo, or a save from before the change log). Read from the room's memory-edit records, newest
 * first: an undo whose own row for a note was undone (by an undo still in force) no longer holds for that note, so
 * the row it had put back is in force again. `by` names, for each such row, the undo that put it back; `inConfidence` holds
 * those taken back because the person said they told it in confidence.
 */
export function undoneRowsOf(memoryEdits: readonly any[]): { rows: Set<string>; saves: Set<string>; by: Map<string, string>; inConfidence: Set<string> } {
	const inConfidence = new Set<string>();
	const rows = new Set<string>();
	const by = new Map<string, string>();
	const whole = new Set<string>();
	const undos = memoryEdits
		.filter((record) => record?.kind === "undo")
		.sort((a, b) => (Date.parse(String(b.approvedAt)) - Date.parse(String(a.approvedAt))) || String(b.memoryEditId).localeCompare(String(a.memoryEditId)));
	/** Undos, by save and note, that a later undo still in force took back. */
	const takenBack = new Set<string>();
	for (const record of undos) {
		const undid: Array<{ saveId: string; note: string }> = (Array.isArray(record.undid) ? record.undid : []).map((row: any) => ({ saveId: String(row?.saveId ?? ""), note: String(row?.note ?? "") }));
		if (undid.length === 0 && typeof record.undoneSaveId === "string") whole.add(record.undoneSaveId);
		for (const { saveId, note } of undid) {
			if (takenBack.has(undoneRowKey(String(record.memoryEditId), note))) continue;
			rows.add(undoneRowKey(saveId, note));
			by.set(undoneRowKey(saveId, note), String(record.memoryEditId));
			if (record.inConfidence === true) inConfidence.add(undoneRowKey(saveId, note));
			takenBack.add(undoneRowKey(saveId, note));
		}
	}
	return { rows, saves: whole, by, inConfidence };
}

export function undoneRowKey(saveId: string, note: string): string {
	return `${saveId} ${note}`;
}

/**
 * The newest later save, not undone since, that touched this row's note: its id, an archive row the save wrote for
 * it, or another version of it in the notes. An undo's row that took back a change made after `save` counts for
 * nothing, since the two leave the note as `save` left it. An Undo of the row runs only while there is none, and a
 * refusal names it.
 */
export function laterRowOf(saves: readonly ChangeSave[], save: ChangeSave, row: NoteChangeRow, undone: { rows: ReadonlySet<string> }): { save: ChangeSave; row: MemoryChangeRow } | null {
	const base = entryBaseId(row.id);
	const ids = new Set([row.id, ...(row.archived ?? [])]);
	return laterRowTouching(saves, save, (candidate) => candidate.what !== "page" && Boolean(candidate.id) && (ids.has(candidate.id) || (candidate.what === "note" && entryBaseId(candidate.id) === base)), undone);
}

/** The newest later save, not undone since, with a row that `touches` picks; laterRowOf's rule for any row. */
export function laterRowTouching(saves: readonly ChangeSave[], save: ChangeSave, touches: (candidate: MemoryChangeRow) => boolean, undone: { rows: ReadonlySet<string> }): { save: ChangeSave; row: MemoryChangeRow } | null {
	const byId = new Map(saves.map((candidate) => [candidate.saveId, candidate]));
	for (let i = saves.length - 1; i >= 0; i--) {
		const later = saves[i];
		if (later.ts < save.ts) break;
		// A save made in the same millisecond counts as later unless its record says it was written before: its id says nothing.
		if (later.saveId === save.saveId || writtenOrder(later, save) < 0) continue;
		const undid: Array<{ saveId?: unknown; note?: unknown }> = later.record?.kind === "undo" && Array.isArray(later.record.undid) ? later.record.undid : [];
		const takenAfter = (saveId: string) => { const taken = byId.get(saveId); return taken !== undefined && writtenOrder(taken, save) > 0; };
		const cancelled = (candidate: MemoryChangeRow) => undid.some((taken) => entryBaseId(String(taken.note ?? "")) === entryBaseId(candidate.id) && takenAfter(String(taken.saveId ?? "")));
		const touched = (later.changes ?? []).find((candidate) => touches(candidate) && !undone.rows.has(undoneRowKey(later.saveId, candidate.id)) && !cancelled(candidate));
		if (touched) return { save: later, row: touched };
	}
	return null;
}
