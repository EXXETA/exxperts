// Where a room's searchable documents come from (memory v3, the search's
// document layer).
//
// The index next door is pure: it is handed documents and knows nothing about
// rooms, files or history. This module is the other half — it reads one room's
// own storage and turns it into that document list, and it is the only place
// that knows which of a room's words are searchable at all.
//
// Four sources, and the line between them is the line the product already
// draws:
//
//   1. NOTES — the entries of `L1b/current.md`, read through the product's own
//      parser so a note is exactly the note the entries pane shows, less the
//      open items ticked off as done: the room reads those no more until one is
//      reopened (withoutDoneItems), and its search reads them the same. On the
//      desktop the summaries that wait in Recent Context are read with them: a
//      start text cut to fit its model leaves the oldest out. On a shared
//      server they are always in the room's context, so they are no source:
//      searching them would return what the room can already see and rank it
//      against what it cannot.
//   2. ARCHIVE — every row of `L1b/archive/entries.md`, read through the store,
//      with the reason it left carried in the person's words rather than the
//      file's code.
//   3. CONVERSATIONS: the closed transcripts behind the fold. A Remember
//      writes a checkpoint event naming the Recent Context entry it created and
//      the session file of the conversation it closed; a Memorize writes an
//      absorb event saying, entry by entry, which of those it folded into
//      notes and which it dropped, and naming the conversation each one was.
//      EVERY memorized conversation is searchable, the dropped ones included:
//      the fold judges what is worth carrying in front of the room every turn,
//      not what stays findable, and a detail the fold left out of the notes is
//      answered from the transcript a month later or not at all. A dropped
//      conversation says so on its origin line, so a row from it shows that
//      the transcript is all memory kept of it; one kept whole as its approved
//      summary, because the fold could not sort it, says that instead. A
//      conversation remembered but not yet memorized is searchable from its
//      Remember, and says so on a shared server, where Memorize still is: its
//      page is in view, and the transcript holds what the page left out. The
//      desktop has no Memorize, so its row names the day alone. A conversation left out at a Memorize is not
//      indexed; a conversation never Remembered has no checkpoint event and
//      is never indexed, whatever session files the room holds. The transcript itself is read through the session
//      manager, never by parsing the session file by hand, and along the
//      whole session path (the reader Remember uses), so the words before a
//      compaction are findable too.
//   4. CLOSED SEGMENTS: the earlier parts of a conversation a later release
//      wrote as segments (room-segments.ts), each read from its own session
//      file up to where its stretch ends, for every conversation but a
//      forgotten one, Remembered or not: they are the one long chat's past.
//
// No source ever reads an entry the marks beside its session file name (sent
// with Learning off, or forgotten): the session reader leaves them out.
//
// Nothing here writes. Not the memory file, not the settings, not a cache file:
// the caches are in this process's memory: the room's corpus, dropped whenever
// a watched file's mtime moves, one index for each transcript read, kept
// while that file, its marks and where its stretch ends stay as they were, and
// each event record read, while it stays as it was. A closed part never
// changes, so a room with years of chat indexes each part once, and a message
// rebuilds only what is new. A shared server keeps none of them between
// searches but the corpus, and reads no closed part. That matters more than it looks: the search is read on
// every question, and a read that wrote would rewrite a room's memory for
// asking it something. The one write is not this module's: the room is settled
// first (room-settle.ts), and that writes only what a crash left half done.

import fs from "node:fs";
import path from "node:path";

import { localDay, MEMORY_ARCHIVE_ENTRIES_FILE, parseMemoryDocument, type ArchivedEntry, type MemoryEntry } from "./memory-entries.js";
import { readArchive } from "./memory-entries-store.js";
import { recentContextSessions } from "./absorb-consolidation.js";
import { summaryPageWords } from "./absorb-summary.js";
import { settleRoom } from "./room-settle.js";
import { filesOwedByDelete } from "./memory-commit.js";
import { refuseWhileContentSaving } from "./linked-room-turn.js";
import { broughtFrom, broughtMark } from "./memory-brought.js";
import { contentRoomOf } from "./room-content-source.js";
import { buildIndex, joinIndexes, relabelIndex, type SearchDocument, type SearchIndex, type SearchSource } from "./memory-search-index.js";
import { ownWordsOf } from "./recall-own-words.js";
import { readSessionPathEntries, readSessionPathMessages } from "./session-path-reader.js";
import { skillNotesAsLines } from "./skill-pick.js";
import { withoutQuotedWords } from "./reply-quotes.js";
import { withoutMemoryChanged, withoutMessageFromLine } from "./cut-answer-note.js";
import { messagesWithSenderLine } from "./edit-last-message.js";
import { closedSegmentFiles, conversationsWithSegments, marksFileOf, readClosedSegment, roomClaims, segmentsDir, type ClosedSegment, type ClosedSegmentFile, type RoomClaims } from "./room-segments.js";
import { conversationForgotten } from "./forget-erase.js";
import { isSharedServer } from "./server-hooks.js";
import { isScaffoldText } from "./memory-shown-words.js";
import { movedConversations } from "./memory-summaries-to-notes.js";
import { forgottenAt, forgottenByHandFile, forgottenInArchive, placesForgotten, withoutForgottenHere } from "./forgotten-by-hand.js";
import { type ForgottenWords, forgottenInSession } from "./recall-forgotten.js";
// The reason words live with the tool that reads them back to the room: a
// person reading a search result and a room reading a recall are reading one
// archive, and one table is how they keep saying the same thing.
import { MEMORY_RECALL_REASON_WORDS } from "./persistent-room-memory-recall-tool.js";
import {
	createPersistentAgentInstance,
	openPersistentAgentPiSessionManager,
	type AbsorbEventRecord,
	type CheckpointEventRecord,
} from "./persistent-agents.js";
import { withoutPlaces } from "./file-place.js";

/** A file whose mtime decides whether the cached corpus still holds. */
export interface WatchedFile {
	path: string;
	/** 0 when the path does not exist — so its appearance is a change like any other. */
	mtimeMs: number;
}

/** A folded conversation the corpus could not place or read, and the plain reason why. */
export interface SkippedConversation {
	recentContextId: string;
	checkpointId?: string;
	why: string;
}

export interface RoomDocuments {
	docs: SearchDocument[];
	builtFrom: WatchedFile[];
	skipped: SkippedConversation[];
}

/** The room's documents as the parts they were indexed in, in document order. */
interface RoomParts extends RoomDocuments {
	indexes: SearchIndex[];
	own: SearchIndex[];
	forgotten: ForgottenWords[];
}

export interface RoomCorpus {
	docs: SearchDocument[];
	index: SearchIndex;
	/** The person's own words in the chats, message by message, each under its chunk's id (recall-own-words.ts). Empty on a shared server. */
	own: SearchIndex;
	counts: Record<SearchSource, number>;
	builtFrom: WatchedFile[];
	skipped: SkippedConversation[];
	/** What the person had the room forget in the chats read, which recall leaves out of them. */
	forgotten: ForgottenWords[];
}

export interface CollectRoomDocumentsOptions {
	/**
	 * The working directory the session manager resolves a transcript against —
	 * what `buildPersistentAgentCheckpointTranscriptSource` is given for the same
	 * read. The process's own directory is the right default for a server that
	 * runs where the rooms live.
	 */
	runtimeCwd?: string;
}

/** The longest a conversation chunk gets, in characters. */
export const CONVERSATION_CHUNK_CHARS = 1_200;

const ARCHIVE_REASON_FALLBACK = "moved to make room";

// --- watched files -----------------------------------------------------------

function watched(file: string): WatchedFile {
	try {
		return { path: file, mtimeMs: fs.statSync(file).mtimeMs };
	} catch {
		return { path: file, mtimeMs: 0 }; // absent today; its arrival moves the number off zero
	}
}

function watchedStillHolds(files: readonly WatchedFile[]): boolean {
	for (const file of files) {
		if (watched(file.path).mtimeMs !== file.mtimeMs) return false;
	}
	return true;
}

// --- notes -------------------------------------------------------------------

function noteDocuments(l1bPath: string, inRecentContext: Set<string>): SearchDocument[] {
	let raw: string;
	try {
		raw = fs.readFileSync(l1bPath, "utf-8");
	} catch {
		return []; // a room with no memory file yet has no notes to search
	}
	const doc = parseMemoryDocument(raw);
	for (const session of recentContextSessions(doc.recentContext)) if (session.checkpointId) inRecentContext.add(session.checkpointId);
	const docs: SearchDocument[] = [];
	let position = 0;
	for (const topic of doc.topics) {
		for (const entry of topic.entries) {
			position += 1;
			// A new room's placeholder is no note: a search offered it, and its Memory then said "No notes yet".
			if (entry.status !== "done" && !isScaffoldText(entry.text)) docs.push(noteDocument(entry, topic.title, position));
		}
	}
	if (!isSharedServer()) for (const summary of recentContextSessions(doc.recentContext)) docs.push(summaryDocument(summary));
	return docs;
}

function summaryDocument(summary: ReturnType<typeof recentContextSessions>[number]): SearchDocument {
	return {
		id: `summary-${summary.checkpointId ?? summary.id}`,
		source: "note",
		date: summary.date,
		origin: summary.date ? `a conversation's saved summary, ${summary.date}` : "a conversation's saved summary, date unknown",
		text: summaryPageWords(summary),
		meta: { kind: "summary" },
	};
}

/** The room is told where it reads such a note, not only in its start text. */
const broughtWords = (note: { origin?: string; source?: string }): string => {
	const from = broughtFrom(note);
	return from === null ? "" : `, ${broughtMark(from)}`;
};

function noteDocument(entry: MemoryEntry, topic: string, position: number): SearchDocument {
	// A note in a file that has never been migrated carries no date of its own,
	// and none is invented for it: the day a file happens to have been touched
	// is not the day a note was written, and a date the room states is a date it
	// will be believed on. It stays empty, and it says so where it is read.
	//
	// An empty date is therefore a date NOBODY KNOWS, not a date before every
	// range: the index's `since` and `until` let it through, because a row that
	// may well be inside the period asked about cannot honestly be ruled out of
	// it, and a string comparison alone would put every undated row before every
	// day there is.
	const date = String(entry.updated || entry.saved || "").trim();
	const saved = String(entry.saved ?? "").trim();
	return {
		// A file that has never been migrated carries notes with no id of their
		// own. They are still the room's notes, so they are still searchable,
		// under their place in the file — the id the migration will give them
		// replaces it on the next build.
		id: entry.id || `note-${String(position).padStart(4, "0")}`,
		source: "note",
		topic,
		date,
		origin: `${saved ? `in memory, saved ${saved}` : "in memory, date unknown"}${broughtWords(entry)}`,
		text: entry.text,
		meta: { kind: entry.kind, pinned: entry.pinned, ...(entry.from ? { from: entry.from } : {}) },
	};
}

// --- archive -----------------------------------------------------------------

function archiveDocuments(agentId: string): SearchDocument[] {
	let rows: ArchivedEntry[];
	try {
		rows = readArchive(agentId);
	} catch {
		return []; // an unreadable archive costs the archive, never the notes
	}
	const left = withoutForgottenHere(agentId);
	return rows.flatMap((row) => { const text = left(row); return text === null ? [] : [{ ...row, text }]; }).map((row) => ({
		id: row.id,
		source: "archive" as const,
		topic: row.topic,
		date: row.archived,
		origin: `archived ${row.archived}, ${MEMORY_RECALL_REASON_WORDS[row.why] ?? ARCHIVE_REASON_FALLBACK}${row.learned ? `, as of ${row.learned}` : ""}${row.until ? `, held until ${row.until}` : ""}${broughtWords(row)}`,
		text: row.text,
		meta: { why: row.why, saved: row.saved, ...(row.learned ? { learned: row.learned } : {}), section: row.section, ...(row.until ? { until: row.until } : {}) },
	}));
}

// --- event records -----------------------------------------------------------

/**
 * Every record of one kind, oldest approval first. A record whose `approvedAt`
 * cannot be read is dropped rather than guessed at: the whole matching below is
 * an ordering, and a record with no place in it would be matched at random.
 */
/**
 * Each event record read, by file, while its size and mtime hold: a room with years of Remembers reads them once, not
 * at every rebuild. A room's entries go as its transcripts' do (forgetTranscriptsNotRead, invalidateRoomCorpus).
 */
const RECORDS = new Map<string, { size: number; mtimeMs: number; record: unknown }>();

function* readEventRecords<T extends { approvedAt: string }>(dir: string, watchList: WatchedFile[], read: Set<string>, pace: Pace): Generator<void, T[], void> {
	watchList.push(watched(dir));
	let names: string[];
	try {
		names = fs.readdirSync(dir);
	} catch {
		return []; // no events of this kind yet
	}
	const records: T[] = [];
	for (const name of names.sort()) {
		if (!name.endsWith(".json")) continue;
		const file = path.join(dir, name);
		const stat = fs.statSync(file, { throwIfNoEntry: false });
		watchList.push({ path: file, mtimeMs: stat?.mtimeMs ?? 0 });
		const known = stat ? RECORDS.get(file) : undefined;
		let record = known && known.size === stat!.size && known.mtimeMs === stat!.mtimeMs ? known.record : undefined;
		if (record === undefined) {
			try {
				record = JSON.parse(fs.readFileSync(file, "utf-8"));
			} catch {
				record = null; // a partial or unreadable record costs that record, not the room
			}
			// A shared server keeps none between searches, as with the transcripts.
			if (stat && !isSharedServer()) RECORDS.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, record });
		}
		read.add(file);
		if (record) records.push(record as T);
		if (pace(false)) yield;
	}
	return records.filter((record) => Number.isFinite(Date.parse(record.approvedAt))).sort((a, b) => Date.parse(a.approvedAt) - Date.parse(b.approvedAt));
}

/** One memorized conversation: which Recent Context entry it was, which Remember closed it, and whether the fold took notes from it or kept it as one note. */
interface MemorizedConversation {
	recentContextId: string;
	checkpoint: CheckpointEventRecord;
	outcome: "folded" | "dropped" | "summarized" | "remembered" | "moved";
}

/**
 * Which closed conversation each memorized Recent Context entry actually was.
 *
 * A Recent Context id is only unique while the entry is in the file: the next
 * Remember numbers itself one above the highest id Recent Context currently
 * holds, so a Memorize that empties the section hands RC-0001 back to the
 * conversation after it. Matching by id alone would therefore hand a fold the
 * transcript of a conversation from two Memorizes ago.
 *
 * The exact answer is in the fold record. A Memorize copies each entry's
 * checkpoint id and conversation id out of the entry it folds, while the entry
 * is still in the file and can be nothing else, so a session that carries the
 * names claims the checkpoint record with that id and no clock is consulted.
 * A later record naming the same Remember is the same conversation memorized
 * again, as after an undo, and the row stands once, as the later record has
 * it. A named Remember whose record is gone is reported for a folded session.
 *
 * A record written before the names were kept falls back to time: absorb
 * events oldest first, each session claiming the OLDEST checkpoint of its id
 * that was approved at or before the absorb and that nothing else has claimed,
 * a named one included. Oldest, because the entry that had sat in Recent
 * Context longest is the one the fold consumed: when two Remembers of one id
 * straddle a Memorize, the earlier of them is the one that Memorize folded. On
 * a clock that only moves forward the newest that qualifies is the same
 * record; on a tie, or on a clock that stepped back between the two Remembers,
 * only the oldest is right, and the newest rule hands the fold the later
 * conversation's transcript and leaves the earlier one out of the index.
 *
 * Dropped entries are matched exactly like folded ones and become
 * conversations too. The fold judged that they left no note worth carrying in
 * front of the room every turn, not that their words are worth nothing, and a
 * question about them a month later is answered from the transcript or not at
 * all. They would have to be claimed either way: they were in the same Recent
 * Context and left with the same save, so letting them go unclaimed would push
 * their transcript onto the next reuse of the id.
 *
 * A folded entry that claims nothing (or one kept as its summary, which has
 * notes behind it too) is a memorized conversation this room
 * cannot search, so it is reported rather than dropped in silence. It happens
 * when the Remember's record is gone, and on a record without names it happens
 * when a clock stepped back and stamped the Remember after the Memorize that
 * folded it; either way the room has a memorized conversation whose words are
 * not in the index, and the only wrong answer is the one that says nothing
 * about it. A dropped entry that claims nothing is passed over: no note stands
 * behind it, and the row would name nothing the room could act on.
 */
function memorizedConversations(absorbEvents: readonly AbsorbEventRecord[], checkpoints: readonly CheckpointEventRecord[], skipped: SkippedConversation[], inRecentContext: ReadonlySet<string>, moved: ReadonlySet<string>): MemorizedConversation[] {
	// By id first, so a room with a long history does not walk its whole
	// checkpoint list once per memorized conversation: a group holds only the
	// times that one id was used, which is the number of Memorizes the room has
	// had. By checkpoint id for the records that name theirs.
	const byRecentContextId = new Map<string, CheckpointEventRecord[]>();
	const byCheckpointId = new Map<string, CheckpointEventRecord>();
	for (const checkpoint of checkpoints) {
		byCheckpointId.set(checkpoint.checkpointId, checkpoint);
		const group = byRecentContextId.get(checkpoint.recentContextId);
		if (group) group.push(checkpoint);
		else byRecentContextId.set(checkpoint.recentContextId, [checkpoint]);
	}
	// A Remember any record names is spoken for before the time rule runs: a
	// name is a fact and the rule is a guess, so a guess may only fill what the
	// facts leave.
	const named = new Set<string>();
	for (const absorb of absorbEvents) {
		for (const session of absorb.run?.sessions ?? []) {
			if (session.checkpointId) named.add(session.checkpointId);
		}
	}
	// Keyed by the claimed checkpoint, so a claim is made once per Remember and
	// a repeat of a named claim replaces the earlier row in place.
	const memorized = new Map<string, MemorizedConversation>();
	// A session the person asked to be left out leaves Recent Context with the
	// same save and is not memorized: it becomes no document, but on a record
	// without names it still takes its Remember out of the running, or the next
	// use of its id would be handed the conversation that was left out.
	const leftOut = new Set<string>();
	for (const absorb of absorbEvents) {
		const at = Date.parse(absorb.approvedAt);
		for (const session of absorb.run?.sessions ?? []) {
			if (session.outcome === "skipped") {
				if (session.checkpointId) continue; // named, so already out of the time rule
				const taken = (byRecentContextId.get(session.id) ?? []).find((checkpoint) => !named.has(checkpoint.checkpointId) && !memorized.has(checkpoint.checkpointId) && !leftOut.has(checkpoint.checkpointId) && Date.parse(checkpoint.approvedAt) <= at);
				if (taken) leftOut.add(taken.checkpointId);
				continue;
			}
			if (session.outcome !== "folded" && session.outcome !== "dropped" && session.outcome !== "summarized") continue;
			if (session.checkpointId) {
				const checkpoint = byCheckpointId.get(session.checkpointId);
				if (!checkpoint) {
					if (session.outcome !== "dropped") {
						skipped.push({ recentContextId: session.id, checkpointId: session.checkpointId, why: "the Remember's record for this memorized conversation is gone, so its transcript cannot be found" });
					}
					continue;
				}
				memorized.set(checkpoint.checkpointId, { recentContextId: session.id, checkpoint, outcome: session.outcome });
				continue;
			}
			// The group is oldest first, so the first one standing is the oldest that qualifies.
			const match = (byRecentContextId.get(session.id) ?? []).find((checkpoint) => !named.has(checkpoint.checkpointId) && !memorized.has(checkpoint.checkpointId) && !leftOut.has(checkpoint.checkpointId) && Date.parse(checkpoint.approvedAt) <= at);
			if (!match) {
				if (session.outcome !== "dropped") {
					skipped.push({ recentContextId: session.id, why: "no Remember of this conversation was recorded before the Memorize that memorized it, so which conversation it was cannot be told from another use of the same id" });
				}
				continue;
			}
			memorized.set(match.checkpointId, { recentContextId: session.id, checkpoint: match, outcome: session.outcome });
		}
	}
	// A Remember whose page is still in Recent Context is remembered and not yet memorized.
	for (const checkpoint of checkpoints) {
		if (inRecentContext.has(checkpoint.checkpointId) && !memorized.has(checkpoint.checkpointId)) memorized.set(checkpoint.checkpointId, { recentContextId: checkpoint.recentContextId, checkpoint, outcome: "remembered" });
	}
	// A Remember whose page the upgrade took into notes: its conversation is a past one of the room, as a memorized one is.
	for (const checkpoint of checkpoints) {
		if (moved.has(checkpoint.checkpointId) && !memorized.has(checkpoint.checkpointId)) memorized.set(checkpoint.checkpointId, { recentContextId: checkpoint.recentContextId, checkpoint, outcome: "moved" });
	}
	return [...memorized.values()];
}

// --- transcripts -------------------------------------------------------------

/** One turn of a closed conversation, as the search stores it. */
interface TranscriptTurn {
	speaker: "user" | "assistant";
	text: string;
	/** When it was said, in milliseconds; 0 where the message carries no time. */
	at: number;
}

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		const block = part as { type?: unknown; text?: unknown };
		if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
	}
	return parts.join("\n").trim();
}

/**
 * The turns the conversation is searched by: what the person said and what the
 * room answered. Tool results, command output and the summaries a compaction
 * leaves behind are the turn's machinery rather than its words, and a search
 * that returned them would answer a question about a conversation with its
 * plumbing.
 */
function transcriptTurns(messages: readonly unknown[], withSenderLine: ReadonlySet<unknown>): TranscriptTurn[] {
	const turns: TranscriptTurn[] = [];
	for (const raw of messages) {
		const message = raw as { role?: unknown; content?: unknown; timestamp?: unknown };
		if (message?.role !== "user" && message?.role !== "assistant") continue;
		// A skill the person picked is one line here: its text is never found as theirs. The line naming who sent it is not theirs either,
		// nor the line saying what changed in memory, which can hold the words of a note deleted again since.
		// A quoted message is found where it stands, not once more in each reply to it.
		const said = message.role === "user" ? withoutQuotedWords(withoutMemoryChanged(textOfContent(message.content))) : withoutPlaces(textOfContent(message.content));
		const text = message.role === "user" ? skillNotesAsLines(withSenderLine.has(raw) ? withoutMessageFromLine(said) : said) : said;
		if (!text) continue;
		turns.push({ speaker: message.role, text, at: typeof message.timestamp === "number" ? message.timestamp : 0 });
	}
	return turns;
}

const BEGINNING_CHARS = 80;
/** A message's first line with words, cut after a word where it is long. */
function beginningOf(text: string): string {
	const line = (text.split("\n").find((each) => /[\p{L}\p{N}]/u.test(each)) ?? "").replace(/["\s]+/g, " ").trim();
	return line.length <= BEGINNING_CHARS ? line : line.slice(0, BEGINNING_CHARS + 1).replace(/\s+\S*$/, "").slice(0, BEGINNING_CHARS);
}

/**
 * A message split at its sentence ends, into pieces that each fit the limit
 * once the speaker is in front of them. Only ever reached by a message that is
 * longer than a whole chunk on its own; a sentence longer than the limit is cut
 * where the limit falls, because there is nothing smaller left to cut at.
 * Every piece after the first says how its message begins: a long list pasted
 * into the chat is named there only, and "Place 345: ..." from its middle was
 * neither found by that name nor told apart from another list's.
 */
function splitOversizedMessage(speaker: string, text: string, limit: number): string[] {
	const begins = beginningOf(text);
	const from = begins ? `[from a long message that begins "${begins}"] ` : "";
	const room = limit - `${speaker}: ${from}`.length;
	const sentences = text.match(/[^.!?\n]*(?:[.!?]+|\n+|$)/g)?.filter((sentence) => sentence.length > 0) ?? [text];
	const pieces: string[] = [];
	let current = "";
	const add = (piece: string) => pieces.push(`${speaker}: ${pieces.length > 0 ? from : ""}${piece}`);
	const flush = () => {
		const trimmed = current.trim();
		if (trimmed) add(trimmed);
		current = "";
	};
	for (const sentence of sentences) {
		let rest = sentence;
		while (rest.length > room) {
			flush();
			add(rest.slice(0, room));
			rest = rest.slice(room);
		}
		if (current.length + rest.length > room) flush();
		current += rest;
	}
	flush();
	return pieces;
}

/** `began`: when its first message was said, which recall sets beside a later forget (recall-forgotten.ts). */
interface TranscriptChunk {
	text: string;
	speakers: string[];
	began: number;
	/** What the person wrote themselves in it (recall-own-words.ts). */
	own: string[];
}

const dayOf = (at: number): string => localDay(new Date(at));
const sameDay = (a: number, b: number): boolean => dayOf(a) === dayOf(b);
/**
 * The day a chunk's words were said, where that is another than the day its conversation or part was set aside. One of a
 * long chat is set aside days or weeks later, and a room told the person that they had said it then.
 */
const daySaid = (chunk: TranscriptChunk, setAside: string): string | null => (chunk.began > 0 && chunk.began < Date.parse(setAside) && !sameDay(chunk.began, Date.parse(setAside)) ? dayOf(chunk.began) : null);

/**
 * The chunks of one conversation. Messages are the seam: a chunk holds whole
 * messages and stops at the last one that fits, because a question is answered
 * by what somebody said and a half-sentence answers nothing. The one exception
 * is a message that is bigger than a chunk by itself, which is split at its
 * sentence ends.
 */
function chunkTurns(turns: readonly TranscriptTurn[], limit = CONVERSATION_CHUNK_CHARS): TranscriptChunk[] {
	const chunks: TranscriptChunk[] = [];
	let lines: string[] = [];
	let speakers: string[] = [];
	let length = 0;
	let began = 0;
	let own: string[] = [];
	const flush = () => {
		if (lines.length === 0) return;
		chunks.push({ text: lines.join("\n"), speakers, began, own });
		own = [];
		lines = [];
		speakers = [];
		length = 0;
	};
	const take = (line: string, { speaker, at }: TranscriptTurn) => {
		// Another day opens a chunk of its own: each says the day its words were said.
		if (lines.length > 0 && (length + 1 + line.length > limit || (at > 0 && began > 0 && !sameDay(at, began)))) flush();
		if (lines.length === 0) began = at;
		length += line.length + (lines.length > 0 ? 1 : 0); // the newline that joins it to the line before
		lines.push(line);
		if (!speakers.includes(speaker)) speakers.push(speaker);
	};
	for (const turn of turns) {
		const line = `${turn.speaker}: ${turn.text}`;
		const wrote = turn.speaker === "user" ? ownWordsOf(turn.text) : [];
		if (line.length > limit) {
			flush();
			for (const piece of splitOversizedMessage(turn.speaker, turn.text, limit)) {
				take(piece, turn);
				// Each sentence with the chunk that holds it; one cut in two stays in the chunks alone.
				own.push(...wrote.filter((words) => piece.includes(words)));
			}
			continue;
		}
		take(line, turn);
		own.push(...wrote);
	}
	flush();
	return chunks;
}

/** What a dropped conversation's origin line says after the day: the transcript is all memory kept of it. */
const NO_NOTES_TAKEN = " (no notes taken)";
/** What a conversation kept whole as its approved summary says after the day: its notes are that summary, not topics. */
const KEPT_AS_ONE_NOTE = " (kept as one note)";
/** What a conversation remembered and not yet memorized says after the day (draft). */
const NOT_YET_MEMORIZED = " (remembered, not yet memorized)";

/** One transcript read: its chunks, and their documents and index once a caller has named them. */
interface TranscriptRead {
	size: number;
	mtimeMs: number;
	marksMtimeMs: number;
	/** Of the places kept of notes deleted for good (forgotten-by-hand.ts). */
	placesMtimeMs: number;
	endsAt?: string;
	chunks: TranscriptChunk[];
	/** What the person had the room forget in it. */
	forgotten: ForgottenWords[];
	/** The documents under the names `label` stands for, and their index. */
	indexed?: { label: string; docs: SearchDocument[]; index: SearchIndex; own: SearchIndex };
}

/**
 * Each transcript read, by file, while its size, mtime, its marks' mtime and where it ends hold: a rebuild reads and
 * indexes only the transcripts that are new. A room's entries go when a build no longer reads them, and all of them
 * when the room's corpus is dropped (invalidateRoomCorpus).
 */
const TRANSCRIPTS = new Map<string, TranscriptRead>();

/**
 * One closed transcript's chunks, without the entries its marks name, up to `endsAt` when given (a closed segment's
 * stretch). The file and its marks join the watch list, and the file joins `read`, the transcripts the cache keeps.
 * `fresh` is told whether the transcript had to be read. Throws when the transcript or its marks can't be read.
 */
function closedTranscript(agentId: string, relPath: string, sessionId: string, runtimeCwd: string, watchList: WatchedFile[], read: Set<string>, endsAt: string | undefined, fresh: { read: boolean }): TranscriptRead {
	const instance = createPersistentAgentInstance(agentId);
	// A file a delete of messages could not rewrite yet still holds the words: left out until a settle rewrites it.
	if (filesOwedByDelete(instance.rootDir).has(relPath)) throw new Error("a delete of messages is still taking words out of this part of the chat");
	let file = "";
	try {
		file = instance.resolveRootRelativePath(relPath, "memory search transcript path");
		watchList.push(watched(file));
		watchList.push(watched(marksFileOf(file)));
	} catch {
		// a path that will not resolve is caught again by the read below
	}
	const stat = file ? fs.statSync(file, { throwIfNoEntry: false }) : undefined;
	if (stat) read.add(file);
	const marksMtimeMs = file ? watched(marksFileOf(file)).mtimeMs : 0;
	const placesMtimeMs = watched(forgottenByHandFile(agentId)).mtimeMs;
	const cached = stat ? TRANSCRIPTS.get(file) : undefined;
	if (cached && stat && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && cached.marksMtimeMs === marksMtimeMs && cached.placesMtimeMs === placesMtimeMs && cached.endsAt === endsAt) return cached;
	fresh.read = true;
	const places = placesForgotten(agentId);
	const session = openPersistentAgentPiSessionManager(agentId, { sessionFileRelPath: relPath, sessionId }, runtimeCwd);
	const chunks = chunkTurns(transcriptTurns(readSessionPathMessages(session, { endsAt }), messagesWithSenderLine(session)));
	const forgotten = [...forgottenInSession(session, { endsAt, over: true }), ...forgottenAt(places, readSessionPathEntries(session, { endsAt, withMarked: true }))];
	const entry: TranscriptRead = { size: stat?.size ?? 0, mtimeMs: stat?.mtimeMs ?? 0, marksMtimeMs, placesMtimeMs, endsAt, chunks, forgotten };
	// A shared server keeps none between searches: what it keeps of a person's words is what a Forget there clears.
	if (stat && !isSharedServer()) TRANSCRIPTS.set(file, entry);
	return entry;
}

/**
 * Whether the room's search can read the conversation a Remember closed, by its checkpoint: the record names a session
 * file, and its transcript holds words of its own. What the upgrade leaves of that conversation's summary is found
 * there (memory-summaries-to-notes.ts); one the search cannot read keeps it in Archived notes.
 */
export function conversationSearchable(agentId: string, checkpointId: string, runtimeCwd = process.cwd()): boolean {
	try {
		const instance = createPersistentAgentInstance(agentId);
		const record = JSON.parse(fs.readFileSync(path.join(instance.checkpointEventDir(), `${checkpointId}.json`), "utf-8")) as CheckpointEventRecord;
		const relPath = record.runtimeBoundary?.oldSessionFileRelPath;
		const sessionId = record.runtimeBoundary?.oldRuntimeSessionId;
		if (record.checkpointId !== checkpointId || !relPath || !sessionId) return false;
		return closedTranscript(agentId, relPath, sessionId, runtimeCwd, [], new Set(), undefined, { read: false }).chunks.length > 0;
	} catch {
		return false;
	}
}

/**
 * A transcript's documents and their index: built once for its chunks, and only renamed when the names change (a
 * Recent Context id handed back, a day another conversation now shares). `label` stands for every name `docsOf` gives.
 */
function indexedTranscript(entry: TranscriptRead, label: string, docsOf: (chunks: TranscriptRead["chunks"]) => SearchDocument[]): { docs: SearchDocument[]; index: SearchIndex; own: SearchIndex } {
	if (entry.indexed?.label === label) return entry.indexed;
	const docs = docsOf(entry.chunks);
	const index = entry.indexed ? relabelIndex(entry.indexed.index, docs) : buildIndex(docs);
	const ownDocs = isSharedServer() ? [] : docs.flatMap((doc, at) => entry.chunks[at]!.own.map((text) => ({ ...doc, text })));
	entry.indexed = { label, docs, index, own: entry.indexed ? relabelIndex(entry.indexed.own, ownDocs) : buildIndex(ownDocs) };
	return entry.indexed;
}

function* conversationParts(
	agentId: string,
	memorized: readonly MemorizedConversation[],
	runtimeCwd: string,
	watchList: WatchedFile[],
	skipped: SkippedConversation[],
	read: Set<string>,
	parts: RoomParts,
	pace: Pace,
): Generator<void, void, void> {
	// First pass: the conversations that can be read. Only these become
	// documents, so only these count when a day is shared further down.
	const readable: { entry: MemorizedConversation; transcript: TranscriptRead }[] = [];
	for (const entry of memorized) {
		const { recentContextId, checkpoint } = entry;
		const boundary = checkpoint.runtimeBoundary;
		const relPath = boundary?.oldSessionFileRelPath;
		const sessionId = boundary?.oldRuntimeSessionId;
		if (!relPath || !sessionId) {
			skipped.push({ recentContextId, checkpointId: checkpoint.checkpointId, why: "the conversation this Remember closed kept no session file" });
			continue;
		}
		const fresh = { read: false };
		let transcript: TranscriptRead;
		try {
			transcript = closedTranscript(agentId, relPath, sessionId, runtimeCwd, watchList, read, undefined, fresh);
		} catch (error) {
			skipped.push({ recentContextId, checkpointId: checkpoint.checkpointId, why: error instanceof Error ? error.message : String(error) });
			continue;
		}
		parts.forgotten.push(...transcript.forgotten);
		if (pace(fresh.read)) yield;
		if (transcript.chunks.length === 0) {
			skipped.push({ recentContextId, checkpointId: checkpoint.checkpointId, why: "the conversation's transcript holds no words of its own" });
			continue;
		}
		readable.push({ entry, transcript });
	}
	// How many indexed conversations share a day, and a minute of that day.
	// approvedAt is an ISO string in UTC (Date.toISOString), read as stored:
	// characters 0 to 10 are the day, 11 to 16 the minute, 11 to 19 the second.
	const onDay = new Map<string, number>();
	const onMinute = new Map<string, number>();
	for (const { entry } of readable) {
		const day = entry.checkpoint.approvedAt.slice(0, 10);
		const minute = entry.checkpoint.approvedAt.slice(0, 16);
		onDay.set(day, (onDay.get(day) ?? 0) + 1);
		onMinute.set(minute, (onMinute.get(minute) ?? 0) + 1);
	}
	for (const { entry, transcript } of readable) {
		const { recentContextId, checkpoint, outcome } = entry;
		const date = checkpoint.approvedAt.slice(0, 10);
		// A Recent Context id is handed back to a later conversation once a
		// Memorize empties the section, so the conversation it was said in is part
		// of a chunk's address: without it two conversations two Memorizes apart
		// would share document ids, and whatever reads a result by id (a rank, a
		// deduplication, a later citation) would read one of them as the other.
		// The Recent Context id stays in the document id and in the meta, for the
		// tools. The origin is what the room reads and repeats, so it names the
		// day, and the time where the day is shared, and never the id.
		const conversation = checkpoint.conversationId || checkpoint.checkpointId;
		// A conversation alone on its day carries no time. Where the day is
		// shared every conversation on it says HH:MM UTC, and HH:MM:SS UTC where
		// the minute is shared too, so two origins of one room can be told apart
		// and a person in another zone is told which clock the time is on.
		const sharedDay = (onDay.get(date) ?? 0) > 1;
		const sharedMinute = (onMinute.get(checkpoint.approvedAt.slice(0, 16)) ?? 0) > 1;
		const time = sharedDay ? ` at ${checkpoint.approvedAt.slice(11, sharedMinute ? 19 : 16)} UTC` : "";
		// A dropped conversation says so where the row is read: the person and
		// the room both see why no note carries the point.
		const origin = `from a conversation on ${date}${time}${outcome === "dropped" ? NO_NOTES_TAKEN : outcome === "summarized" ? KEPT_AS_ONE_NOTE : outcome === "remembered" && isSharedServer() ? NOT_YET_MEMORIZED : ""}`;
		const label = JSON.stringify([recentContextId, conversation, checkpoint.conversationId, outcome, date, origin]);
		const fresh = !transcript.indexed;
		const { docs, index, own } = indexedTranscript(transcript, label, (chunks) =>
			chunks.map((chunk, index) => ({
				id: `${recentContextId}#${index + 1}@${conversation}`,
				source: "conversation" as const,
				date: daySaid(chunk, checkpoint.approvedAt) ?? date,
				origin: daySaid(chunk, checkpoint.approvedAt) ? origin.replace(`${date}${time}`, daySaid(chunk, checkpoint.approvedAt)!) : origin,
				text: chunk.text,
				meta: {
					rcId: recentContextId,
					conversationId: checkpoint.conversationId,
					outcome,
					chunk: index + 1,
					chunks: chunks.length,
					speakers: chunk.speakers,
					began: chunk.began,
				},
			})),
		);
		addPart(parts, docs, index, own);
		if (pace(fresh)) yield;
	}
}

/** One part's documents and index added to the room's. */
function addPart(parts: RoomParts, docs: readonly SearchDocument[], index: SearchIndex, own?: SearchIndex): void {
	if (docs.length === 0) return;
	for (const doc of docs) parts.docs.push(doc);
	parts.indexes.push(index);
	if (own) parts.own.push(own);
}

// --- closed segments ---------------------------------------------------------

/**
 * A closed part of the conversation's own, without its screen items, by its file's size and mtime: what the search
 * reads of it is in the file alone, so a room with years of chat parses each part's record once. An adopted part is
 * read every time, since whether it still holds turns on other records.
 */
const OWN_PARTS = new Map<string, { size: number; mtimeMs: number; segment: Omit<ClosedSegment, "items"> }>();

/** The session file a part's record names, read from the record alone; empty where it names none. */
function sessionFileOfPart(file: ClosedSegmentFile): string {
	try {
		const relPath = JSON.parse(fs.readFileSync(file.file, "utf-8"))?.session?.sessionFileRelPath;
		return typeof relPath === "string" ? relPath : "";
	} catch {
		return "";
	}
}

function closedPartOf(file: ClosedSegmentFile, room: RoomClaims): Omit<ClosedSegment, "items"> | null {
	const stat = fs.statSync(file.file, { throwIfNoEntry: false });
	if (!stat) return null;
	const known = OWN_PARTS.get(file.file);
	if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.segment;
	const read = readClosedSegment(file, room);
	if (!read) return null;
	const { items: _items, ...segment } = read;
	if (!segment.adopted) OWN_PARTS.set(file.file, { size: stat.size, mtimeMs: stat.mtimeMs, segment });
	return segment;
}

/**
 * Every closed segment of the room's conversations, as conversation documents:
 * its session file up to where its stretch ends, without marked entries. A
 * forgotten conversation's segments are never read, even where Forget could
 * not delete them yet. A segment that can't be read costs that segment. An
 * earlier conversation read in place as a part (room-segments.ts) is read here
 * only where the Remembered walk did not read its session file (`readFirst`),
 * so its words are found once.
 */
function* segmentParts(agentId: string, runtimeCwd: string, watchList: WatchedFile[], read: Set<string>, readFirst: ReadonlySet<string>, parts: RoomParts, pace: Pace): Generator<void, void, void> {
	// A shared server writes no closed part, so one found there counts for nothing (room-segments.ts).
	if (isSharedServer()) return;
	const roomDir = createPersistentAgentInstance(agentId).rootDir;
	watchList.push(watched(path.join(roomDir, "runtime", "segments")));
	// Read once for the walk: a record that changes meanwhile moves a watched file, and the next load reads it again.
	const room = roomClaims(roomDir);
	for (const conversationId of conversationsWithSegments(roomDir)) {
		const dir = segmentsDir(roomDir, conversationId)!;
		watchList.push(watched(dir), watched(path.join(roomDir, "runtime", "threads", `${conversationId}.json`)));
		if (conversationForgotten(roomDir, conversationId)) continue;
		for (const file of closedSegmentFiles(roomDir, conversationId)) {
			watchList.push(watched(file.file));
			// An earlier conversation the Remembered walk read is found there: neither its part nor its record is read again.
			const adoptedId = room.adoptedIn.get(file.file)?.adopted;
			if (adoptedId) watchList.push(watched(path.join(roomDir, "runtime", "threads", `${adoptedId}.json`)));
			if (adoptedId && readFirst.has(sessionFileOfPart(file))) {
				if (pace(false)) yield;
				continue;
			}
			const segment = closedPartOf(file, room);
			read.add(file.file);
			if (segment?.adopted && segment.adopted.conversationId !== adoptedId) watchList.push(watched(path.join(roomDir, "runtime", "threads", `${segment.adopted.conversationId}.json`)));
			if (!segment || (segment.adopted && readFirst.has(segment.session.sessionFileRelPath))) continue;
			const fresh = { read: false };
			let transcript: TranscriptRead;
			try {
				transcript = closedTranscript(agentId, segment.session.sessionFileRelPath, segment.session.sessionId, runtimeCwd, watchList, read, segment.session.stretchEndsAt, fresh);
			} catch {
				continue;
			}
			parts.forgotten.push(...transcript.forgotten);
			const date = segment.closedAt.slice(0, 10);
			const owner = segment.adopted?.conversationId ?? conversationId;
			const label = JSON.stringify([segment.seq, conversationId, owner, date]);
			fresh.read ||= !transcript.indexed;
			const { docs, index, own } = indexedTranscript(transcript, label, (chunks) =>
				chunks.map((chunk, index) => ({
					id: `segment-${segment.seq}#${index + 1}@${conversationId}`,
					source: "conversation" as const,
					date: daySaid(chunk, segment.closedAt) ?? date,
					origin: `from a conversation on ${daySaid(chunk, segment.closedAt) ?? date}`,
					text: chunk.text,
					meta: { conversationId: owner, segment: segment.seq, chunk: index + 1, chunks: chunks.length, speakers: chunk.speakers, began: chunk.began },
				})),
			);
			addPart(parts, docs, index, own);
			if (pace(fresh.read)) yield;
		}
	}
}

/** How long a walk runs before it lets other work in, where it read no transcript to stop after. */
const WALK_STEP_MS = 20;

/** A walk's pace: true after a transcript read, and after WALK_STEP_MS of anything else since the last stop. */
type Pace = (readOne: boolean) => boolean;

function pacer(): Pace {
	let since = performance.now();
	return (readOne) => {
		if (!readOne && performance.now() - since < WALK_STEP_MS) return false;
		since = performance.now();
		return true;
	};
}

// --- the collection ----------------------------------------------------------

/**
 * Every document one room can be searched on, as the parts they are indexed in,
 * and every file the answer was built from. Pure as far as the disk is
 * concerned: it reads, and the files it read come back with it so a caller can
 * tell when its answer went stale. It stops after each transcript it had to
 * read, so a caller can let others in between (warmRoomCorpus).
 */
function* roomParts(roomId: string, options: CollectRoomDocumentsOptions): Generator<void, RoomParts, void> {
	const instance = createPersistentAgentInstance(roomId);
	const meta = instance.readAgentJson();
	const l1bPath = instance.l1bCurrentPath(meta);
	const archiveEntriesPath = path.join(instance.l1bArchiveDir(meta), MEMORY_ARCHIVE_ENTRIES_FILE);
	const builtFrom: WatchedFile[] = [watched(l1bPath), watched(archiveEntriesPath), watched(forgottenByHandFile(instance.agentId))];
	const skipped: SkippedConversation[] = [];
	const parts: RoomParts = { docs: [], indexes: [], own: [], builtFrom, skipped, forgotten: [] };

	// The transcripts and records read for this room: the caches keep only these.
	const read = new Set<string>();
	const pace = pacer();
	const checkpoints = yield* readEventRecords<CheckpointEventRecord>(instance.checkpointEventDir(), builtFrom, read, pace);
	const absorbs = yield* readEventRecords<AbsorbEventRecord>(instance.absorbEventDir(), builtFrom, read, pace);
	// The Remembers whose pages are still in Recent Context, read with the notes.
	const inRecentContext = new Set<string>();
	const runtimeCwd = options.runtimeCwd || process.cwd();
	// The notes first: they fill inRecentContext, which the Remembered walk reads.
	const notes = [...noteDocuments(l1bPath, inRecentContext), ...archiveDocuments(instance.agentId)];
	addPart(parts, notes, buildIndex(notes));
	// An archive that can't be read doesn't tell what was forgotten: the search then says that it can't, and finds nothing of it.
	if (meta) parts.forgotten.push(...forgottenInArchive(instance.agentId).map(({ text, at }) => ({ text, at })));
	const memorized = memorizedConversations(absorbs, checkpoints, skipped, inRecentContext, movedConversations(instance.agentId));
	const readFirst = new Set(memorized.flatMap((entry) => entry.checkpoint.runtimeBoundary?.oldSessionFileRelPath ?? []));
	yield* conversationParts(instance.agentId, memorized, runtimeCwd, builtFrom, skipped, read, parts, pace);
	yield* segmentParts(instance.agentId, runtimeCwd, builtFrom, read, readFirst, parts, pace);
	forgetTranscriptsNotRead(instance.rootDir, read);
	return parts;
}

/** Drops the room's transcripts, event records and parts' records a build no longer read. */
function forgetTranscriptsNotRead(roomDir: string, read: ReadonlySet<string>): void {
	const inRoom = (file: string) => file.startsWith(roomDir + path.sep);
	for (const file of TRANSCRIPTS.keys()) if (inRoom(file) && !read.has(file)) TRANSCRIPTS.delete(file);
	for (const file of RECORDS.keys()) if (inRoom(file) && !read.has(file)) RECORDS.delete(file);
	for (const file of OWN_PARTS.keys()) if (inRoom(file) && !read.has(file)) OWN_PARTS.delete(file);
}

function runToEnd<T>(steps: Generator<void, T, void>): T {
	for (;;) {
		const step = steps.next();
		if (step.done) return step.value;
	}
}

/**
 * Every document one room can be searched on, and every file the answer was
 * built from. Pure as far as the disk is concerned: it reads, and the files it
 * read come back with it so a caller can tell when its answer went stale.
 */
export function collectRoomDocuments(roomId: string, options: CollectRoomDocumentsOptions = {}): RoomDocuments {
	const { docs, builtFrom, skipped } = runToEnd(roomParts(roomId, options));
	return { docs, builtFrom, skipped };
}

// --- the cache ---------------------------------------------------------------

/**
 * One corpus per room, for this process. A room is searched many times per
 * turn and its files change a handful of times a day, so the build is done
 * when something moved and not when something asked.
 */
const ROOM_CORPUS = new Map<string, RoomCorpus>();

/** How many times each room's corpus was dropped: a build begun before a drop is never kept. */
const DROPPED = new Map<string, number>();

/** A warm-up running for a room, so a second caller waits on the same one. */
const WARMING = new Map<string, Promise<void>>();

function countBySource(docs: readonly SearchDocument[]): Record<SearchSource, number> {
	const counts: Record<SearchSource, number> = { note: 0, archive: 0, conversation: 0 };
	for (const doc of docs) counts[doc.source] += 1;
	return counts;
}

/** The room whose corpus a room reads, settled first: a linked room searches the room whose content it reads (room-content-source.ts), and never finishes that room's saves. */
function sourceRoomOf(roomId: string): string {
	const source = contentRoomOf(roomId);
	if (source === roomId) settleRoom(roomId);
	else refuseWhileContentSaving(roomId);
	return createPersistentAgentInstance(source).agentId;
}

function corpusOf(parts: RoomParts): RoomCorpus {
	const { docs, indexes, own, builtFrom, skipped, forgotten } = parts;
	return { docs, index: joinIndexes(indexes), own: joinIndexes(own), counts: countBySource(docs), builtFrom, skipped, forgotten };
}

/**
 * The room's corpus, built once and handed back until a file it was built from
 * moves. "Moves" is every file the build read: the memory file, the archive,
 * both event directories AND every record in them, every transcript a
 * memorized conversation or a closed segment was read from and the marks
 * beside it, the segment folders and their files, and the record of each
 * conversation with segments, so a new Remember, a new Memorize, a hand edit,
 * a rewritten transcript, a new mark, a closed segment or a Forget each
 * rebuild it, and nothing else does. A rebuild reads and indexes again only
 * the transcripts that moved.
 */
export function loadRoomCorpus(roomId: string, options: CollectRoomDocumentsOptions = {}): RoomCorpus {
	const agentId = sourceRoomOf(roomId);
	const cached = ROOM_CORPUS.get(agentId);
	if (cached && watchedStillHolds(cached.builtFrom)) return cached;
	const corpus = corpusOf(runToEnd(roomParts(agentId, options)));
	ROOM_CORPUS.set(agentId, corpus);
	return corpus;
}

/**
 * Builds what the room's corpus lacks a transcript at a time, letting other work in between, so a room with years of
 * chat never holds the server up for the whole of it. The next loadRoomCorpus then reads only what changed since.
 * Throws as loadRoomCorpus does.
 */
export function warmRoomCorpus(roomId: string, options: CollectRoomDocumentsOptions = {}): Promise<void> {
	const agentId = sourceRoomOf(roomId);
	const cached = ROOM_CORPUS.get(agentId);
	if (cached && watchedStillHolds(cached.builtFrom)) return Promise.resolve();
	const running = WARMING.get(agentId);
	if (running) return running;
	const dropped = DROPPED.get(agentId) ?? 0;
	const warming = (async () => {
		const steps = roomParts(agentId, options);
		// A room dropped meanwhile (a Forget, a Delete) ends the build where it is: what it read goes with it.
		while ((DROPPED.get(agentId) ?? 0) === dropped) {
			const step = steps.next();
			if (step.done) {
				ROOM_CORPUS.set(agentId, corpusOf(step.value));
				return;
			}
			await new Promise<void>((resolve) => setImmediate(resolve));
		}
	})().finally(() => WARMING.delete(agentId));
	WARMING.set(agentId, warming);
	return warming;
}

/** Drops one room's corpus and the indexes of its transcripts, or every room's. The next read builds them again. */
export function invalidateRoomCorpus(roomId?: string): void {
	if (roomId === undefined) {
		ROOM_CORPUS.clear();
		TRANSCRIPTS.clear();
		RECORDS.clear();
		OWN_PARTS.clear();
		for (const agentId of WARMING.keys()) DROPPED.set(agentId, (DROPPED.get(agentId) ?? 0) + 1);
		return;
	}
	let agentId = roomId;
	let roomDir: string | null = null;
	try {
		const instance = createPersistentAgentInstance(roomId);
		agentId = instance.agentId;
		roomDir = instance.rootDir;
	} catch {
		// an id that will not normalize can still have been cached under its own spelling
	}
	ROOM_CORPUS.delete(agentId);
	DROPPED.set(agentId, (DROPPED.get(agentId) ?? 0) + 1);
	if (roomDir) {
		for (const cache of [TRANSCRIPTS, RECORDS, OWN_PARTS]) for (const file of cache.keys()) if (file.startsWith(roomDir + path.sep)) cache.delete(file);
	}
}

/** Whether this process holds the room's joined index, or a build of it under way: what a Forget or a Delete must leave none of. */
export function searchIndexHeld(roomId: string): boolean {
	const agentId = createPersistentAgentInstance(roomId).agentId;
	return ROOM_CORPUS.has(agentId) || WARMING.has(agentId);
}

/** The files under one room's folder whose words or index this process keeps between searches: what a Forget must leave none of. */
export function searchCopiesOf(roomId: string): string[] {
	const roomDir = createPersistentAgentInstance(roomId).rootDir;
	return [TRANSCRIPTS, RECORDS, OWN_PARTS].flatMap((cache) => [...cache.keys()]).filter((file) => file.startsWith(roomDir + path.sep));
}
