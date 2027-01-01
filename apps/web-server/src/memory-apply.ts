// One way to save a run's changes: note by note, by id, onto memory as it
// stands when the save runs. A run (Memorize, Review, a learn) read memory at
// one moment and proposes rows: notes added, changed or taken out, and pages it
// folded. Its save applies each row to the note with that id now, so a note
// she changed meanwhile is never written over: the run's change to it is held
// in `<room>/runtime/memory-held.json` until she picks hers or the run's, and
// every other row saves. The held store sits outside any run's journal, so it
// outlives the run, and it holds note words (the room's places list erases them
// with the note).
//
// Order, so a kill loses nothing: the held changes first, keyed by run and note
// (a retry adds none twice); then memory, through one writeMemoryDocument; then
// the run's line in `<room>/runtime/memory-applied.json` (ids only), which a
// second apply of the same run answers from instead of writing again.
//
// The desktop's only: a shared server keeps today's whole-file save.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { recentContextSessions, recentContextWithout } from "./absorb-consolidation.js";
import { removeLeftCopies } from "./forget-erase.js";
import { refuseWhileForgetWaits, withRoomSaveLock } from "./memory-commit.js";
import { tellMemoryChanged } from "./memory-changed-frame.js";
import { changeRowsOf, noteNow, readChangeSaves, sameNote, type MemoryChangeRow, type NoteChangeRow, type NoteSide, type PageChangeRow } from "./memory-changes.js";
import {
	applyUserEdit,
	cloneDocument,
	entryBaseId,
	findEntryLocation,
	formatEntryId,
	highestEntryNumber,
	parseMemoryDocument,
	restoreEntry,
	type MemoryDocument,
	type MemoryEntry,
} from "./memory-entries.js";
import {
	assertMemoryWriteAllowed,
	findMemoryEditRecord,
	loadMemoryDocument,
	readArchive,
	writeMemoryDocument,
	type BudgetState,
	type MemoryArchiveAppend,
	type MemoryEventRecordPlan,
	type MemoryWriteOptions,
	type MemoryWriteResult,
} from "./memory-entries-store.js";
import { createPersistentAgentInstance } from "./persistent-agents.js";
import { refuseContentWriteOf } from "./room-content-source.js";
import { settleRoom } from "./room-settle.js";
import { isSharedServer } from "./server-hooks.js";

export type ApplyRunKind = "memorize" | "review" | "chat-learn";

export interface RunChanges {
	runKind: ApplyRunKind;
	/** A second apply with the same runId writes nothing and answers as the first did. */
	runId: string;
	/** ISO time the run read memory: her changes after it are held. */
	readAt: string;
	/** The run's rows, note ids kept; a page the run folded or a learn took is a page row. */
	rows: readonly MemoryChangeRow[];
	archiveAppend?: readonly MemoryArchiveAppend[];
	/** Notes whose rows are held whatever readAt says: a learn's change to a note of hers it didn't see change. */
	holdNoteIds?: readonly string[];
	/** Notes whose rows save together or not at all: a Review merge's notes. When one of them waits for her, the others stay as memory holds them. */
	together?: readonly (readonly string[])[];
}

/**
 * What the store hands a save's record builder, and from the apply also the archive rows it writes and the notes whose
 * change waits for her: a held change's rows wait with it, so the record (and an Undo of the save) names only what landed.
 */
export type ApplyEventRecordInput = Parameters<NonNullable<MemoryWriteOptions["eventRecord"]>>[0] & { archiveWrittenIds?: readonly string[]; heldNoteIds?: readonly string[] };

/** The clicked saves' own options, passed through to writeMemoryDocument. A file's notes before ids come from the apply's own load, never from the caller. */
export type ApplyWriteOptions = Pick<MemoryWriteOptions, "why" | "snapshotLabel" | "limitTo" | "stampChronos" | "now"> & { eventRecord?: (input: ApplyEventRecordInput) => MemoryEventRecordPlan };

export interface ApplyOptions extends ApplyWriteOptions {
	/** true: nobody looked at these changes (a learn): its held rows wait in To decide. false: a clicked save: its held rows show on the card she clicked. */
	unseen: boolean;
	/** "land": the guard against writes during an answer is lifted for this write (a learn). "refuse": today's guard; a clicked save waits for the answer first. */
	whileAnswering: "refuse" | "land";
}

export interface ApplyResult {
	/** writeMemoryDocument's own answer; null when nothing was written (every row held). */
	written: MemoryWriteResult | null;
	/** Note ids written, under their final ids. */
	applied: string[];
	/** Held change ids. */
	held: string[];
	/** An added note whose id was taken meanwhile gets a new one: old id to new. */
	renamed: Record<string, string>;
	/** The archive rows written: the run's, less those of a held change. */
	archivedIds: string[];
}

export interface HeldChange {
	id: string;
	runKind: ApplyRunKind;
	runId: string;
	noteId: string;
	readAt: string;
	heldAt: string;
	unseen: boolean;
	/** Her note as it stood when the change was held; null when she had taken it out. */
	hers: NoteSide | null;
	/** The run's version; null when the run took the note out. */
	run: NoteSide | null;
	/** "changed-since": she changed the note after the run read it; "her-note": a change to a note of hers the caller asked to hold. */
	why: "changed-since" | "her-note";
	/** The other notes of its group (RunChanges.together), as she has them and as the run left them: her pick answers them with this note. */
	together?: Array<{ noteId: string; hers: NoteSide | null; run: NoteSide | null }>;
}

// --- the held store -------------------------------------------------------------

const HELD_FILE = "memory-held.json";

function heldPath(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), HELD_FILE);
}

function heldIdOf(runId: string, noteId: string): string {
	return `held_${crypto.createHash("sha256").update(`${runId}\u0000${noteId}`).digest("hex").slice(0, 20)}`;
}

function isHeldChange(value: any): value is HeldChange {
	return value && typeof value === "object" && typeof value.id === "string" && typeof value.noteId === "string" && typeof value.runId === "string" && (value.why === "changed-since" || value.why === "her-note");
}

/** A pick already made, by held id: the same pick sent again after a lost answer gets this answer. Ids only, no words. */
interface AnsweredPick {
	id: string;
	pick: "hers" | "run";
	saveId: string | null;
}

/** The newest answered picks kept: enough for any repeat of a lost answer. */
const ANSWERED_KEPT = 50;

function isAnsweredPick(value: any): value is AnsweredPick {
	return value && typeof value === "object" && typeof value.id === "string" && (value.pick === "hers" || value.pick === "run") && (value.saveId === null || typeof value.saveId === "string");
}

function readHeldFile(agentId: string): { held: HeldChange[]; answered: AnsweredPick[] } {
	const file = heldPath(agentId);
	if (!fs.existsSync(file)) return { held: [], answered: [] };
	const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
	if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.held)) throw new Error("This room's changes waiting for you could not be read.");
	return { held: parsed.held.filter(isHeldChange), answered: Array.isArray(parsed.answered) ? parsed.answered.filter(isAnsweredPick) : [] };
}

/** The held list for a write: a file that is there and can't be read is refused, never written over as empty. */
function readHeldForWrite(agentId: string): HeldChange[] {
	return readHeldFile(agentId).held;
}

/** `answered` stays as the file has it unless given. */
function writeHeld(agentId: string, held: readonly HeldChange[], answered: readonly AnsweredPick[] = readHeldFile(agentId).answered): void {
	const file = heldPath(agentId);
	if (held.length === 0 && answered.length === 0) {
		fs.rmSync(file, { force: true });
		return;
	}
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, JSON.stringify({ schemaVersion: 1, held, answered: answered.slice(-ANSWERED_KEPT) }, null, 2) + "\n");
}

/** No lock. The room's held changes, oldest first; none when the file is missing or can't be read. */
export function readHeldChanges(agentId: string): HeldChange[] {
	try {
		return readHeldForWrite(createPersistentAgentInstance(agentId).agentId);
	} catch {
		return [];
	}
}

/** No lock. The changes of one run still waiting for her pick: what its card shows. */
export function heldChangesOfRun(agentId: string, runId: string): HeldChange[] {
	return readHeldChanges(agentId).filter((change) => change.runId === runId);
}

/**
 * Locked. Takes every held change naming these notes out of the store, words and all, and every copy a killed write
 * left of the store, which may hold them too.
 */
export function eraseHeldChangesOfNotesLocked(agentId: string, notes: readonly { id: string; wordings: readonly string[] }[]): void {
	const room = createPersistentAgentInstance(agentId).agentId;
	const ids = new Set(notes.map((note) => entryBaseId(note.id)));
	const held = readHeldForWrite(room);
	const kept = held.filter((change) => !ids.has(entryBaseId(change.noteId)) && !(change.together ?? []).some((other) => ids.has(entryBaseId(other.noteId))));
	if (kept.length !== held.length) writeHeld(room, kept);
	if (!removeLeftCopies(heldPath(room))) throw new Error("a copy of the changes waiting for her pick a killed write left can't be removed");
}

/**
 * Locked. Takes the held changes of these runs, or with these ids, out of the store, words and all, and every copy a
 * killed write left of the store, which may hold them too; the others stay.
 */
export function eraseHeldChangesLocked(agentId: string, which: { runIds?: ReadonlySet<string>; ids?: ReadonlySet<string> }): void {
	const room = createPersistentAgentInstance(agentId).agentId;
	const held = readHeldForWrite(room);
	const kept = held.filter((change) => !which.runIds?.has(change.runId) && !which.ids?.has(change.id));
	if (kept.length !== held.length) writeHeld(room, kept);
	if (!removeLeftCopies(heldPath(room))) throw new Error("a copy of the changes waiting for her pick a killed write left can't be removed");
}

// --- what a run already applied ------------------------------------------------------

const APPLIED_FILE = "memory-applied.json";
/** The newest applies kept: a second send comes minutes after the first, never hundreds of saves later. */
const APPLIED_KEPT = 50;

/** One apply as its line keeps it: ids, paths inside the room and the budget, never a note's words. A room moved with its folder still finds its save. */
interface AppliedLine {
	runId: string;
	/** "writing": memory's write began, and has landed once its record is on disk; "written": landed; "held-only": nothing was written. */
	state: "writing" | "written" | "held-only";
	at: string;
	applied: string[];
	held: string[];
	renamed: Record<string, string>;
	archivedIds: string[];
	write?: { memoryEditId: string; archivedL1bRelPath: string; updatedL1bRelPath: string; eventRelPath: string; budget: BudgetState };
}

function appliedPath(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), APPLIED_FILE);
}

function readApplied(agentId: string): AppliedLine[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(appliedPath(agentId), "utf-8"));
		return parsed?.schemaVersion === 1 && Array.isArray(parsed.applies) ? parsed.applies : [];
	} catch {
		return [];
	}
}

function keepApplied(agentId: string, line: AppliedLine): void {
	const lines = [...readApplied(agentId).filter((kept) => kept.runId !== line.runId), line].slice(-APPLIED_KEPT);
	const file = appliedPath(agentId);
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, JSON.stringify({ schemaVersion: 1, applies: lines }, null, 2) + "\n");
}

/** The first apply's answer, or null when that apply never landed and this one must write. */
function answerOf(agentId: string, line: AppliedLine): ApplyResult | null {
	const rootDir = createPersistentAgentInstance(agentId).rootDir;
	if (line.state === "writing") {
		if (!line.write || !fs.existsSync(path.join(rootDir, line.write.eventRelPath))) return null;
		keepApplied(agentId, { ...line, state: "written" });
	}
	const ids = new Set(line.archivedIds);
	const write = line.write;
	const written: MemoryWriteResult | null = write
		? {
			agentId,
			memoryEditId: write.memoryEditId,
			archivedL1bPath: path.join(rootDir, write.archivedL1bRelPath),
			updatedL1bPath: path.join(rootDir, write.updatedL1bRelPath),
			eventRecordPath: path.join(rootDir, write.eventRelPath),
			eventRelPath: write.eventRelPath,
			budget: write.budget,
			archived: readArchive(agentId).filter((row) => ids.has(row.id)),
			restored: [],
		}
		: null;
	return { written, applied: [...line.applied], held: [...line.held], renamed: { ...line.renamed }, archivedIds: [...line.archivedIds] };
}

// --- applying rows by note id ---------------------------------------------------------

/** The fields two notes differ in, a person's or the app's own, whatever order their fields are in. */
function changedFields(a: MemoryEntry, b: MemoryEntry): string[] {
	const left = a as unknown as Record<string, unknown>;
	const right = b as unknown as Record<string, unknown>;
	return [...new Set([...Object.keys(left), ...Object.keys(right)])].filter((key) => JSON.stringify(left[key]) !== JSON.stringify(right[key]));
}

function fieldsDiffer(a: MemoryEntry, b: MemoryEntry): boolean {
	return changedFields(a, b).length > 0;
}

/** The app's own marks on a note, about its own work and not about the note: a re-read's `tried`, a kept pair's `disagrees`. */
const APP_MARKS: ReadonlySet<string> = new Set(["tried", "disagrees"]);

/**
 * A run's rows, from the memory it read to the memory it would write: changeRowsOf's, plus a row for each note the run
 * changed only in fields a person does not see (a re-read's `tried` mark, a kept pair's `disagrees`), which
 * changeRowsOf leaves out. The apply moves those fields onto the note as it stands, so a save by note keeps them as
 * the whole-file save does; only the app's own marks (APP_MARKS) are never held, except on a note of a group
 * (RunChanges.together), and any other such field on a note she changed waits with it.
 */
export function runChangeRowsOf(sourceL1b: string, candidateL1b: string, options: { archiveAppend?: readonly MemoryArchiveAppend[]; notesBefore?: MemoryDocument } = {}): MemoryChangeRow[] {
	const rows = changeRowsOf(sourceL1b, candidateL1b, options);
	const named = new Set(rows.filter((row): row is NoteChangeRow => row.what === "note").map((row) => row.id));
	const before = options.notesBefore ?? parseMemoryDocument(sourceL1b);
	for (const topic of parseMemoryDocument(candidateL1b).topics) {
		for (const entry of topic.entries) {
			if (!entry.id || named.has(entry.id)) continue;
			const was = noteNow(before, entry.id);
			const is: NoteSide = { topic: topic.title, section: topic.section, entry };
			if (was && sameNote(was, is) && fieldsDiffer(was.entry, entry)) rows.push({ what: "note", id: entry.id, before: was, after: is });
		}
	}
	return rows;
}

/** The notes saves touched after the run read memory, by base id: `hers` and every save's (`saved`). */
interface ChangedSince {
	hers: ReadonlySet<string>;
	/** Each note a save changed since the read, as the newest of those saves left it (null: taken out). */
	saved: ReadonlyMap<string, NoteSide | null>;
}

/**
 * The notes she changed herself after the run read memory (her edit, pin, unpin, move, delete, restore or Undo: a
 * memory-edit save of hers), and those any save changed, as the newest left them. A Remember, a rename, a migration or another run is not
 * hers. A save in the same millisecond as the read counts, so a doubt holds the change rather than writing over hers.
 */
function notesChangedSince(agentId: string, readAt: string): ChangedSince {
	const since = Date.parse(readAt);
	const hers = new Set<string>();
	const saved = new Map<string, NoteSide | null>();
	for (const save of readChangeSaves(createPersistentAgentInstance(agentId), since)) {
		const isHers = save.kind === "memory-edit" && (save.record?.kind === "user_edit" || save.record?.kind === "undo");
		for (const row of save.changes ?? []) {
			if (row.what === "page" || !row.id) continue;
			if (row.what === "note") saved.set(entryBaseId(row.id), row.after);
			if (isHers) hers.add(entryBaseId(row.id));
		}
	}
	return { hers, saved };
}

/** Whether she changed the note since the run read it as `before`: her own save, taken out, or edited in the file by hand. */
function changedByHer(doc: MemoryDocument, since: ChangedSince, id: string, before: NoteSide): boolean {
	const now = noteNow(doc, id);
	// A note that reads otherwise than the run read it and otherwise than the newest save since left it was edited in
	// the file by hand: hers too.
	const lastSaved = since.saved.get(entryBaseId(id));
	const byHand = now !== null && !sameNote(now, before) && !(lastSaved !== undefined && sameNote(now, lastSaved));
	return since.hers.has(entryBaseId(id)) || !now || byHand;
}

/**
 * Locked: the caller holds the room's save lock. The notes of `source`, memory as a run read it at `readAt`, that she
 * changed since: the apply would hold any change to one for her pick, so a learn keeps off them instead.
 */
export function notesChangedByHerLocked(agentId: string, readAt: string, source: MemoryDocument): Set<string> {
	const doc = loadMemoryDocument(agentId, { migrate: "in-memory" }).doc;
	const since = notesChangedSince(agentId, readAt);
	return new Set(source.topics.flatMap((topic) => topic.entries.filter((entry) => entry.id && changedByHer(doc, since, entry.id, { topic: topic.title, section: topic.section, entry })).map((entry) => entry.id)));
}

function withoutNote(doc: MemoryDocument, id: string): MemoryDocument {
	const next = cloneDocument(doc);
	for (const topic of next.topics) topic.entries = topic.entries.filter((entry) => entry.id !== id);
	return next;
}

/** The note at the end of its topic, the topic made at the end of its section when gone; the note whole, as given. */
function withNotePlaced(doc: MemoryDocument, side: NoteSide): MemoryDocument {
	const next = restoreEntry(doc, { ...side.entry, archived: "", why: "user", topic: side.topic, section: side.section });
	const placed = next.topics.find((topic) => topic.entries.some((entry) => entry.id === side.entry.id))!;
	placed.entries[placed.entries.findIndex((entry) => entry.id === side.entry.id)] = structuredClone(side.entry);
	return next;
}

/** The note as it is now with the fields the run changed set as the run left them: fields it left alone stay as they are now. */
function fieldsMoved(now: MemoryEntry, row: NoteChangeRow): MemoryEntry {
	const after = row.after!.entry as unknown as Record<string, unknown>;
	const put = structuredClone(now) as unknown as Record<string, unknown>;
	for (const key of changedFields(row.before!.entry, row.after!.entry)) {
		if (after[key] === undefined) delete put[key];
		else put[key] = structuredClone(after[key]);
	}
	return put as unknown as MemoryEntry;
}

/** A note's row on the note as it stands: in its place when the run kept its topic, else at the end of the run's topic. */
function withRowApplied(doc: MemoryDocument, row: NoteChangeRow, now: NoteSide): MemoryDocument {
	const entry = fieldsMoved(now.entry, row);
	const sameTopic = row.before!.topic === row.after!.topic && row.before!.section === row.after!.section;
	if (sameTopic) {
		const next = cloneDocument(doc);
		const found = findEntryLocation(next, row.id)!;
		found.topic.entries[found.topic.entries.indexOf(found.entry)] = entry;
		return next;
	}
	return withNotePlaced(withoutNote(doc, row.id), { topic: row.after!.topic, section: row.after!.section, entry });
}

interface ApplyPlan {
	doc: MemoryDocument;
	applied: string[];
	renamed: Record<string, string>;
	held: Array<Pick<HeldChange, "noteId" | "why" | "hers" | "run" | "together">>;
	/** Notes left as memory holds them because a note they save together with waits for her. */
	leftWith: string[];
	archiveAppend: MemoryArchiveAppend[];
	/** Whether anything of the run reaches memory. */
	writes: boolean;
}

function planApply(doc: MemoryDocument, archiveIds: readonly string[], changes: RunChanges, since: ChangedSince): ApplyPlan {
	const hold = new Set(changes.holdNoteIds ?? []);
	const noteRows = changes.rows.filter((row): row is NoteChangeRow => row.what === "note");
	if (noteRows.some((row) => !row.id)) throw new Error("A run's change names a note without an id, so it cannot be saved by note.");
	const pageRows = changes.rows.filter((row): row is PageChangeRow => row.what === "page");
	if (pageRows.some((row) => row.after !== null)) throw new Error("A run's change adds or rewords a page, which a save by note does not do.");

	// Every id memory or its archive holds is taken; a re-minted id goes past the run's own added ids too.
	const taken = new Set([...doc.topics.flatMap((topic) => topic.entries.map((entry) => entryBaseId(entry.id))), ...archiveIds.map(entryBaseId)]);
	const added = noteRows.filter((row) => row.before === null).map((row) => row.id);
	let counter = Math.max(doc.nextEntryNumber, highestEntryNumber([...taken, ...added]) + 1);

	// Whether a row waits for her, and why: a note she changed after the read (or by hand in the file), or one the caller
	// names. The run's words are the words it read: only the app's own marks go quietly onto the note as it stands, never
	// held (except on a note of a group) and not a change she reads. Any other field, where the note came from included,
	// is a change to her note.
	const whyOf = (row: NoteChangeRow): HeldChange["why"] | null => {
		if (row.before === null) return null;
		return hold.has(row.id) ? "her-note" : changedByHer(doc, since, row.id, row.before) ? "changed-since" : null;
	};
	const marksOnly = (row: NoteChangeRow) => row.before !== null && sameNote(row.before, row.after) && changedFields(row.before.entry, row.after!.entry).every((key) => APP_MARKS.has(key));
	// A note of a group waits on her change whatever the run did to it, marks only or nothing at all: its group's other
	// rows hang on it.
	const grouped = new Set((changes.together ?? []).flat());
	const waits = new Set(noteRows.filter((row) => whyOf(row) && (!marksOnly(row) || grouped.has(row.id))).map((row) => row.id));
	// A group with a note that waits saves none of its rows: the rest stay as memory holds them, so a merge never takes
	// its notes out while its merged words wait.
	const waitingGroups = (changes.together ?? []).filter((group) => group.some((id) => waits.has(id)));
	const leftWith = waitingGroups.flat().filter((id) => !waits.has(id));
	const left = new Set(leftWith);
	const rowOf = new Map(noteRows.map((row) => [row.id, row]));
	/** The rest of a waiting note's group, as memory holds each note now and as the run left it. */
	const togetherWith = (id: string): HeldChange["together"] => {
		// A note that already stands as the run leaves it is no change her pick makes: it stays off the card and out of the pick.
		const unchanged = (other: string) => {
			const now = noteNow(doc, other);
			const after = rowOf.get(other)!.after;
			return !waits.has(other) && now !== null && after !== null && sameNote(now, after) && !fieldsDiffer(now.entry, after.entry);
		};
		const others = [...new Set(waitingGroups.filter((group) => group.includes(id)).flat())].filter((other) => other !== id && rowOf.has(other) && !unchanged(other));
		return others.length > 0 ? others.map((other) => ({ noteId: other, hers: structuredClone(noteNow(doc, other)), run: structuredClone(rowOf.get(other)!.after) })) : undefined;
	};

	let next = cloneDocument(doc);
	const applied: string[] = [];
	const renamed: Record<string, string> = {};
	const held: ApplyPlan["held"] = [];
	// Notes the run changed only in fields she does not see: written, though not counted as a change she reads.
	const quiet: string[] = [];
	const topicsBefore = new Set(next.topics.filter((topic) => topic.entries.length > 0).map((topic) => `${topic.section}\u0000${topic.title}`));
	for (const row of noteRows) {
		if (row.before === null) {
			const id = taken.has(entryBaseId(row.id)) ? formatEntryId(counter++) : row.id;
			if (id !== row.id) renamed[row.id] = id;
			taken.add(id);
			next = withNotePlaced(next, { ...row.after!, entry: { ...row.after!.entry, id } });
			applied.push(id);
			continue;
		}
		if (left.has(row.id)) continue;
		const now = noteNow(next, row.id);
		if (waits.has(row.id)) {
			// A note she took out stays out: the run's change to it waits with hers, never brings it back.
			const together = togetherWith(row.id);
			held.push({ noteId: row.id, why: whyOf(row)!, hers: now ? structuredClone(now) : null, run: row.after ? structuredClone(row.after) : null, ...(together ? { together } : {}) });
			continue;
		}
		// Not waiting: a change to a note she left alone, or the app's own marks on one she changed.
		if (sameNote(row.before, row.after)) {
			if (now && fieldsDiffer(now.entry, fieldsMoved(now.entry, row))) {
				next = withRowApplied(next, row, now);
				quiet.push(row.id);
			}
			continue;
		}
		next = row.after === null ? withoutNote(next, row.id) : withRowApplied(next, row, now!);
		applied.push(row.id);
	}
	// A Deep Memory topic the run emptied goes, as the run's own save would have dropped it.
	next.topics = next.topics.filter((topic) => topic.entries.length > 0 || topic.section !== "Deep Memory" || !topicsBefore.has(`${topic.section}\u0000${topic.title}`));
	next.nextEntryNumber = Math.max(next.nextEntryNumber, counter);
	// A kept pair names its notes by the ids the run gave them: a re-minted note goes by its new id on both.
	if (Object.keys(renamed).length > 0) {
		const touched = new Set([...applied, ...quiet]);
		for (const entry of next.topics.flatMap((topic) => topic.entries)) {
			if (touched.has(entry.id) && entry.disagrees) entry.disagrees = entry.disagrees.split(",").map((id) => renamed[id] ?? id).join(",");
		}
	}

	const folded = new Set(pageRows.map((row) => row.id));
	if (folded.size > 0) {
		const labels = new Set(recentContextSessions(next.recentContext).filter((session) => folded.has(session.checkpointId ?? session.id)).map((session) => session.id));
		next.recentContext = recentContextWithout(next.recentContext, labels);
	}

	// A held note keeps its words, so the archive rows of the change the run made to it wait with it, as do those of a
	// note left with it.
	const heldIds = new Set([...held.map((change) => change.noteId), ...leftWith]);
	const heldArchive = new Set(noteRows.filter((row) => heldIds.has(row.id)).flatMap((row) => row.archived ?? []));
	const archiveAppend = (changes.archiveAppend ?? []).filter((append) => !heldIds.has(append.entry.id) && !heldArchive.has(append.entry.id)).map((append) => ({ ...append }));
	const writes = held.length === 0 || applied.length > 0 || quiet.length > 0 || folded.size > 0 || archiveAppend.length > 0;
	return { doc: next, applied, renamed, held, leftWith, archiveAppend, writes };
}

let cutForTests: "after-held" | "after-memory" | null = null;

/** Smokes only: the apply stops as a kill would, right after the held changes are written ("after-held") or right after memory landed, before the run's line says so ("after-memory"). */
export function setMemoryApplyCutForTests(at: "after-held" | "after-memory" | null): void {
	cutForTests = at;
}

/** Tells the room's pages once the save lock is let go: queued behind the save that holds it now. */
function tellOnceUnlocked(agentId: string): void {
	void withRoomSaveLock(agentId, () => undefined).then(() => tellMemoryChanged(agentId));
}

/**
 * Locked. Applies each row by note id to memory as it now stands, through one writeMemoryDocument (one save, its
 * change rows, its Undo). An added note whose id memory now holds is re-minted, never written over the note that holds
 * it. Order: the held changes are written to the held file first, keyed by run id and note id (a repeat adds nothing),
 * then memory; a kill between the two leaves held changes and no save, and the same run's retry finishes the save.
 * A row whose note she changed after readAt is held, never written; a note she deleted never comes back by itself.
 * One save across a kill inside the write too: the run's line names the save's record before the commit.
 * Throws on a shared server.
 */
export function applyNoteChangesLocked(agentIdRaw: string, changes: RunChanges, options: ApplyOptions): ApplyResult {
	if (isSharedServer()) throw new Error("A run's changes are not saved note by note on a shared server.");
	const instance = createPersistentAgentInstance(agentIdRaw);
	const agentId = instance.agentId;
	settleRoom(agentId);
	const before = readApplied(agentId).find((line) => line.runId === changes.runId);
	const already = before ? answerOf(agentId, before) : null;
	if (already) return already;
	// Refused before anything is held: a save that can't land now leaves nothing behind. A Forget that couldn't finish
	// still has words to take, and a change held now could keep them.
	refuseWhileForgetWaits(instance.rootDir);
	if (options.whileAnswering === "refuse") assertMemoryWriteAllowed(agentId);
	else refuseContentWriteOf(agentId);

	const load = loadMemoryDocument(agentId, { migrate: "in-memory", now: options.now });
	const plan = planApply(load.doc, load.archive.map((row) => row.id), changes, notesChangedSince(agentId, changes.readAt));
	const heldAt = (options.now ?? new Date()).toISOString();
	const stored = readHeldForWrite(agentId);
	const heldIds = plan.held.map((change) => heldIdOf(changes.runId, change.noteId));
	const fresh = plan.held
		.map((change, i): HeldChange => ({ id: heldIds[i], runKind: changes.runKind, runId: changes.runId, noteId: change.noteId, readAt: changes.readAt, heldAt, unseen: options.unseen, hers: change.hers, run: change.run, why: change.why, ...(change.together ? { together: change.together } : {}) }))
		.filter((change) => !stored.some((kept) => kept.id === change.id));
	if (fresh.length > 0) writeHeld(agentId, [...stored, ...fresh]);
	if (cutForTests === "after-held") throw new Error("cut after the held changes, for a smoke");

	const line: AppliedLine = { runId: changes.runId, state: "held-only", at: heldAt, applied: plan.applied, held: heldIds, renamed: plan.renamed, archivedIds: plan.archiveAppend.map((append) => append.entry.id) };
	let written: MemoryWriteResult | null = null;
	if (plan.writes) {
		const ownRecord = options.eventRecord;
		written = writeMemoryDocument(agentId, plan.doc, {
			why: options.why,
			snapshotLabel: options.snapshotLabel,
			archiveAppend: plan.archiveAppend,
			...(options.limitTo !== undefined ? { limitTo: options.limitTo } : {}),
			...(options.stampChronos ? { stampChronos: options.stampChronos } : {}),
			...(options.now ? { now: options.now } : {}),
			...(options.whileAnswering === "land" ? { duringTurn: true as const } : {}),
			// A file from before ids: its notes pair by the ids this load gave them, so a rewrite is one change Undo can name.
			...(load.pendingMigration ? { notesBefore: load.doc } : {}),
			// The run's line names the record before the commit, the caller's own or the store's: a kill after the memory
			// landed finds it, and the retry answers instead of writing again.
			eventRecord: (input) => {
				const recordPlan = ownRecord ? ownRecord({ ...input, archiveWrittenIds: plan.archiveAppend.map((append) => append.entry.id), heldNoteIds: [...plan.held.map((change) => change.noteId), ...plan.leftWith] }) : input.memoryEditPlan();
				keepApplied(agentId, { ...line, state: "writing", write: { memoryEditId: input.writeId, archivedL1bRelPath: instance.rootRelativePath(input.archivedL1bPath), updatedL1bRelPath: instance.rootRelativePath(input.updatedL1bPath), eventRelPath: instance.rootRelativePath(recordPlan.eventRecordPath), budget: input.budgetAfter } });
				return recordPlan;
			},
		});
		if (cutForTests === "after-memory") throw new Error("cut after memory landed, for a smoke");
		line.state = "written";
		line.write = { memoryEditId: written.memoryEditId, archivedL1bRelPath: instance.rootRelativePath(written.archivedL1bPath), updatedL1bRelPath: instance.rootRelativePath(written.updatedL1bPath), eventRelPath: written.eventRelPath, budget: written.budget };
	}
	keepApplied(agentId, line);
	tellOnceUnlocked(agentId);
	return { written, applied: [...plan.applied], held: heldIds, renamed: { ...plan.renamed }, archivedIds: [...line.archivedIds] };
}

// --- her answer ---------------------------------------------------------------------

function heldUnknownError(): Error {
	return Object.assign(new Error("This change is no longer waiting for you."), { statusCode: 404, code: "memory_held_unknown" });
}

/**
 * The run's version written as her own edit, one save for the picked note and the notes of its group: each put as the
 * run left it, taken out to the archive, or brought back. Its record names the picked held change, so a cut before the
 * change leaves the store finds the save. Null when nothing differs from memory.
 */
function writeRunSides(agentId: string, change: HeldChange): string | null {
	const load = loadMemoryDocument(agentId);
	let doc = load.doc;
	const archiveAppend: MemoryArchiveAppend[] = [];
	const archiveRemoveIds: string[] = [];
	let writes = false;
	for (const side of [{ noteId: change.noteId, run: change.run }, ...(change.together ?? [])]) {
		const now = noteNow(doc, side.noteId);
		const run = side.run;
		if (!run) {
			if (!now) continue;
			const taken = applyUserEdit(doc, { op: "delete", id: side.noteId });
			doc = taken.doc;
			archiveAppend.push({ entry: taken.archived!, why: "user", topic: now.topic, section: now.section });
			writes = true;
			continue;
		}
		if (!now && load.archive.some((row) => row.id === side.noteId)) archiveRemoveIds.push(side.noteId);
		if (now && now.topic === run.topic && now.section === run.section) {
			doc = cloneDocument(doc);
			const found = findEntryLocation(doc, side.noteId)!;
			found.topic.entries[found.topic.entries.indexOf(found.entry)] = structuredClone(run.entry);
		} else {
			doc = withNotePlaced(withoutNote(doc, side.noteId), run);
		}
		writes = true;
	}
	if (!writes) return null;
	const picked = noteNow(load.doc, change.noteId);
	const operation = !change.run ? "delete" : picked ? "edit" : "restore";
	return writeMemoryDocument(agentId, doc, { why: "user_edit", snapshotLabel: "edit", operation, entryId: change.noteId, requestId: change.id, ...(archiveAppend.length > 0 ? { archiveAppend } : {}), ...(archiveRemoveIds.length > 0 ? { archiveRemoveIds } : {}) }).memoryEditId;
}

/** Takes withRoomSaveLock. "run" writes the run's version as one memory write with its change row and Undo; "hers" writes nothing to memory. Either way the held change goes, and the re-read frame is sent. The same pick sent again after a lost answer gets the first answer. `stillAllowed` throws where the asker lost the right to change the room while this waited for the lock. */
export async function answerHeldChange(agentIdRaw: string, heldId: string, pick: "hers" | "run", stillAllowed: () => void = () => {}): Promise<{ saveId: string | null }> {
	if (isSharedServer()) throw new Error("Changes waiting for you are not offered on a shared server.");
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	const answer = await withRoomSaveLock(agentId, () => {
		stillAllowed();
		settleRoom(agentId);
		const { held, answered } = readHeldFile(agentId);
		const change = held.find((candidate) => candidate.id === heldId);
		if (!change) {
			// The same pick sent again after its answer was lost: answered as the first time, nothing written again.
			const first = answered.find((candidate) => candidate.id === heldId);
			if (first && first.pick === pick) return { saveId: first.saveId };
			throw heldUnknownError();
		}
		// Her pick answers the change and every held change of its group: a merge saves whole or not at all.
		const groupNotes = new Set([change.noteId, ...(change.together ?? []).map((other) => other.noteId)]);
		const answeredIds = new Set(held.filter((candidate) => candidate.runId === change.runId && groupNotes.has(candidate.noteId)).map((candidate) => candidate.id));
		const rest = held.filter((candidate) => !answeredIds.has(candidate.id));
		const answeredBut = answered.filter((candidate) => !answeredIds.has(candidate.id));
		const answers = (pickMade: "hers" | "run", saveId: string | null) => [...answeredBut, ...[...answeredIds].map((id) => ({ id, pick: pickMade, saveId }))];
		// The run's version landed before a cut kept the change here: that save is the answer, and nothing is written again.
		const landed = findMemoryEditRecord(agentId, (record) => record.requestId !== undefined && answeredIds.has(record.requestId));
		if (landed) {
			writeHeld(agentId, rest, answers("run", landed.memoryEditId));
			if (pick !== "run") throw heldUnknownError();
			return { saveId: landed.memoryEditId };
		}
		if (pick === "run") assertMemoryWriteAllowed(agentId);
		// Memory first: a kill before the held change goes leaves her pick to be made again, never lost.
		const saveId = pick === "run" ? writeRunSides(agentId, change) : null;
		writeHeld(agentId, rest, answers(pick, saveId));
		return { saveId };
	});
	tellMemoryChanged(agentId);
	return answer;
}
