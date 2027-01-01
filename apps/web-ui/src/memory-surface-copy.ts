// The sentences of the Memory tab, the chat's forgotten-notes row and Room
// settings → Memory, which keeps only the budget: they live here once instead
// of drifting apart in several components. Pure functions only.
//
// One vocabulary: conversations (never sessions), notes (never entries),
// topics, archive, open items, "memory N% full", "Memory budget". Tokens are
// said in exactly two places — beside the budget slider, and in a tooltip.

import type { NoteOrigin } from "../../web-server/src/memory-entries";
import { ABOUT_SHOWN, isAboutTopic } from "../../web-server/src/about-the-person";
import { isWaysTopic, WAYS_SHOWN } from "../../web-server/src/ways-of-working";
import { clockTime } from "./clock";
import type { MemoryMoveProgress } from "./types";
import { segmenter } from "./reveal-cut";
import { LEARN_SKIPPED_PART } from "../../web-server/src/thread-items-by-id";
import { isScaffoldText, noteInWords } from "../../web-server/src/memory-shown-words";
import { forYou } from "./notes-to-you-here";
import { listOf, plural, said, t } from "./words";

/** What one row of a save did to a note or a conversation, as the history route names it. */
export type MemoryChangeKind = "added" | "restored" | "changed" | "moved" | "pinned" | "unpinned" | "finished" | "reopened" | "archived" | "removed" | "kept" | "deleted" | "remembered" | "folded" | "page-changed";

/** One row of a save: one note or one waiting conversation it changed. */
export interface MemoryChange {
	change: MemoryChangeKind;
	/** the note's id the undo route takes; null on a row Undo does not serve */
	note: string | null;
	/** the words before and after: a note's text, or a conversation's title */
	before?: string;
	after?: string;
	/** the note's topic after the change (before, for one taken out) */
	topic?: string;
	/** a moved note's topic before */
	fromTopic?: string;
	/** the assistant an added note was brought in from */
	from?: string;
	/** a later undo put this row back */
	undone?: true;
	/** On an undone row: the app took it back, since the person said they told it in confidence. */
	inConfidence?: true;
	/** a Forget erased this row's words: it shows none, and has no Undo */
	forgotten?: true;
	/** on a forgotten row: its note still stands, so only earlier words of it went */
	earlierWords?: true;
	/** on an undone row: the undo's own row for the note, which Redo takes back through the same undo route */
	redo?: { saveId: string; note: string };
	/** where one save alone was asked for: a later learn gave this note other words */
	later?: true;
}

/** One memory-changing save, as the room's history route reports it. */
export interface MemorySaveEvent {
	ts: number;
	kind: "checkpoint" | "learn" | "review" | "user_edit" | "migrate" | "undo" | "rename" | "chat-learn" | "forget";
	/** the save's own id, which the undo route takes */
	saveId?: string | null;
	/** chat-learn: the conversation it learned from, and the call it was all said in. */
	conversationId?: string;
	call?: { since: number; seconds: number };
	title?: string | null;
	/** user_edit: what the hand edit did; "archive_delete" is a note deleted for good, and names its topic */
	operation?: string | null;
	topic?: string | null;
	/** learn: how many waiting conversations it folded in */
	sessions?: number | null;
	/** review: how many topics the tidy touched */
	topicsTidied?: number | null;
	/** migrate: how many notes the one-time write gave an id to */
	entriesAssigned?: number | null;
	/** undo: which save was taken back, of which kind, and when it had been saved */
	undoneSaveId?: string | null;
	undoneKind?: "memorize" | "review" | "edit" | "remember" | "rename" | "undo" | "migrate" | "chat-learn" | null;
	undoneAt?: string | null;
	/** undo: the one note whose row was undone; absent when the whole save was */
	undoneNote?: string | null;
	/** this save was taken back by a later undo; the row stays and says so */
	undone?: boolean;
	/** chat-learn: the move rewrote at least one of the room's older notes */
	rewritten?: boolean;
	/** chat-learn: a save of the room's memory update for the new version, listed as the update's one row. */
	upgrade?: boolean;
	/** chat-learn: the update this save is of: its saves are one row, on whichever page of History they come. */
	move?: string;
	/** undo of the move's save: what its line said, so the row names what was taken back */
	undoneMove?: { summaries: number; rewritten: boolean } | null;
	/** every note and conversation this save changed; absent on a save from before the change log */
	changes?: MemoryChange[];
	/** forget: how many notes and waiting conversations went */
	forgottenNotes?: number;
	forgottenPages?: number;
	/** A delete or a kept part asked in the chat: the key of its line under that answer, which the row leads to. */
	askedIn?: string;
}

// --- dates -------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A saved-on day as the rows say it: "12 Sep", and "12 Sep 2025" once that is another year. */
export function fmtMemoryDay(value: string | number | null | undefined, now = new Date()): string {
	const named = (day: number, month: number, year: number) => `${day} ${MONTHS[month]}${year === now.getFullYear() ? "" : ` ${year}`}`;
	if (value === null || value === undefined || value === "") return "";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return "";
		const at = new Date(value);
		return named(at.getDate(), at.getMonth(), at.getFullYear());
	}
	// Stored days are plain YYYY-MM-DD. Reading them as a local date keeps a
	// note saved on the 12th from reading as the 11th west of Greenwich.
	const parts = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (!parts) return value;
	const month = Number(parts[2]);
	if (month < 1 || month > 12) return value;
	return named(Number(parts[3]), month - 1, Number(parts[1]));
}

/** The time of day a change was saved, under its day's head: "14:02". */
export function fmtMemoryTime(ts: number): string {
	if (!Number.isFinite(ts)) return "";
	return clockTime(ts);
}

/** A history row's moment: "13 Sep, 14:02". */
export function fmtMemoryMoment(ts: number): string {
	if (!Number.isFinite(ts)) return "";
	return `${fmtMemoryDay(ts)}, ${clockTime(ts)}`;
}

// --- counted phrases ---------------------------------------------------------

export function notesPhrase(count: number): string {
	return plural(count, "{n} note|{n} notes");
}

// --- how full memory is ------------------------------------------------------

/** How full a room's memory is against its limit, as a whole percent. */
export function memoryPercentFull(tokens: number, limitTokens: number): number {
	if (!(limitTokens > 0)) return 0;
	return Math.round((tokens / limitTokens) * 100);
}

/**
 * Where the room learns from the chat by itself, the desktop in this release:
 * there Remember, Memorize, Review, Maintain and the saving switches are gone.
 * A shared server keeps them all, for the people who have them today.
 */
export function rememberGone(context: { sharedServer: boolean }): boolean {
	return !context.sharedServer;
}

/** The Memory switch's promise while off, and the chat's line when it goes off. */
export const MEMORY_OFF_LINE = "Nothing said while Learning is off becomes a note. The room still reads the notes it has.";
/** The chat's line when Memory goes on after it was off in this chat, and when it goes on with no off before. */
export const MEMORY_ON_AGAIN_LINE = "Learning is on again.";
export const MEMORY_ON_LINE = "Learning is on.";
/** Why the switch can't move now: the page's hover text and the route's refusal. */
export const MEMORY_SWITCH_WHILE_ANSWERING = "You can switch Learning once the answer has finished.";

/** Paused for a sign-in on a paired phone, where AI setup can't sign in: the way on instead. */
export const MEMORY_SIGN_IN_ON_THE_COMPUTER = "Learning goes on once you sign in on the computer.";

/** The chat's line, once per room and model, where the start text leaves some notes out to fit the model. */
export const FEWER_NOTES_LINE = "This model reads fewer of your notes at once; the others are found when needed.";

/** The chat's line, once per chat, where Memory is off and the room starts to read the older part of a long chat summed up. */
export const OLDER_PART_LINE = "This chat has grown long, so the room now works from a summary of its older part. You still see all of it here.";

/** The refusal where Remember is gone and the room's rules and instructions alone are more than the model reads at once. */
export function rulesDontFitLine(modelName: string): string {
	return `${modelName} can't read this room's rules and instructions at once. Continue on a model that can read more at once.`;
}

/** The Memory model's line in Room settings, General, on a shared server, where a room still runs its own Remember, Memorize and Review. */
export const MEMORY_MODEL_RUNS_LINE = "Runs Remember, Memorize and Review.";
/** MEMORY_OVER_LIMIT_SENTENCE where the room learns from the chat. Draft for the owner. */
export const MEMORY_OVER_LIMIT_LEARNS = "Above its budget.";

export const NOTHING_TO_MAINTAIN_SENTENCE = "Nothing to maintain yet. Talk to this room and use Remember first.";

/**
 * Nothing is waiting and the memory is still exactly what the room was
 * created with, so neither Memorize nor Review has anything to work on. A
 * status without the write stamp (undefined) never blocks.
 */
export function nothingToMaintain(memoryStatus: { recentContextCount: number; lastMemoryWriteAt?: string | null } | null | undefined): boolean {
	return !!memoryStatus && memoryStatus.recentContextCount === 0 && memoryStatus.lastMemoryWriteAt === null;
}
export const ROOM_MEMORY_TOGGLES_FOOTNOTE = "Off by default: seeing what gets saved is how you decide what the room remembers.";
export const AUTOMATIC_APPLY_INFO = "Start on Memorize goes straight to the update, with no first read; Discuss first still reads the conversations with you. A memory update with nothing to weigh is saved as soon as it is ready, instead of being shown to you one last time. Anything you need to weigh always waits for you, for example a note leaving memory or a new note that may disagree with another. You can always see what changed afterwards under Changes, on the Memory tab in the room.";
export const ROOM_MEMORY_TOGGLES_TITLE = "Saving";
export const REMEMBER_WITHOUT_PREVIEW_LABEL = "Remember without the preview";
export const REMEMBER_WITHOUT_PREVIEW_INFO = "Remember normally shows you what it is about to save from the conversation. With this on, the save happens without that preview. If a save looks incomplete, the preview comes back and you decide.";

/** Under the slider of a room whose budget was set to its own size when it came to 0.12: "Set to 75k when this room came to 0.12, so nothing it already had leaves. Lower it whenever you want." */
export function budgetSettledHint(tokens: number): string {
	return `Set to ${Math.round(tokens / 1000)}k when this room came to 0.12, so nothing it already had leaves. Lower it whenever you want.`;
}

// --- The Memory tab, beside the panel's files ----------------------------------

/** The tab's name in the panel's strip. */
export const MEMORY_TAB_LABEL = "Memory";

// The places of memory on the page: the room's own rules name them with these too (persistent-agent-constitution.ts).
/** What the button that opens the panel beside the chat was called: only to tell a conversation begun then (persistent-agent-constitution.ts). */
export const FILES_AND_MEMORY_LABEL = "Files and Memory";
/** The Memory tab's list of every change, behind its clock button. */
export const MEMORY_HISTORY_LABEL = "All changes";
/** That list with one save alone in it, as a line in the chat leads there. */
/** The Memory tab's line where she adds a note of her own, as the rooms are told of it. */
export const ADD_NOTE_LINE_LABEL = "Add a note or open item";
/** The way back after an Undo and out of Archived notes, the same words in the chat, in the panel and in All changes. */
export const REDO_LABEL = "Put back";
/** The Memory tab's fold of the notes that left memory, and its button that puts one back. */
export const ARCHIVED_NOTES_LABEL = "Archived notes";
export const BRING_BACK_LABEL = REDO_LABEL;
/** The switch in the + of the message box, and in a scheduled task's window: one name for it everywhere. */
export const MEMORY_SWITCH_LABEL = "Learning";
/** What the switch means while it is off, and why it can't learn now. */
export const MEMORY_SWITCH_OFF_MEANS = "No new notes until you switch it on.";
export const MEMORY_PAUSED_UNTIL = { "sign-in": "Paused until you sign in.", "choose-model": "Paused until you choose another model." } as const;
export const MEMORY_SWITCH_ON_MEANS = "The room picks up facts and wishes from what is said here, and keeps them as notes. You can undo each one.";
/** The gear button's window, and its page for how much memory holds. */
export const ROOM_SETTINGS_LABEL = "Room settings";
/** The first row of Room settings, and what the room's picture beside the chat opens. */
export const NAME_AND_PICTURE = "Name and picture";
/** Room settings' last page, and the ⋯ of a room without settings. */
export const CLEAR_SCREEN = "Clear screen";
export const CLEAR_SCREEN_LINE = "Your messages are kept, only out of view";
export const ROOM_SETTINGS_MEMORY_PAGE_LABEL = "Memory";
export const NOTES_SEARCH_PLACEHOLDER = "Search the notes";
/** Over the summaries Remember saved, until they become notes (draft). */
export const SAVED_SUMMARIES_HEAD = "Saved summaries";
/** A saved summary's line, as a note's says it: "Saved 12 Sep". */
export const summarySavedLine = (day: string): string => `Saved ${fmtMemoryDay(day)}`;
export function notesNoMatchSentence(words: string): string {
	return `No notes match “${words.trim()}”.`;
}
export const CHANGES_SEARCH_PLACEHOLDER = "Search the changes";
export const CHANGES_EMPTY_SENTENCE = "No changes yet.";
export function changesNoMatchSentence(words: string): string {
	return `No changes match “${words.trim()}”.`;
}
export const CHANGES_LOADING_SENTENCE = "Reading this room's changes…";
export const CHANGES_TODAY_HEAD = "Today";
/** The app's own change to notes a room wrote (notes-put-right.ts): the person's name as it is now, no guessed "he" or "she", and who they are under "About you". */
export const PUT_RIGHT_WORDS = "Put right how notes speak of you";

/** Notes the app took out by itself (notes-put-right.ts): one that only says the person's name, and a key or a token read on the way. */
export const NOTHING_SAID_WORDS = "Took out notes that had nothing to tell";

/** The app's own change to notes an earlier version had written the room's new name into (notes-after-rename.ts). */
export const WORDS_BACK_WORDS = "Put back words the room's new name had changed";

/** The notes of no subject of their own, as the Memory panel heads them. */
export const GENERAL_SHOWN = "Other notes";
/** The engine's names for the notes of no subject, the open items, the ways of working and who the person is, in the words a person reads. */
export function memoryTopicName(topic: string): string {
	return topic.trim().toLowerCase() === "active items" ? "Still to do" : isWaysTopic(topic) ? said(WAYS_SHOWN) : isAboutTopic(topic) ? said(ABOUT_SHOWN) : topic.trim().toLowerCase() === "general" ? GENERAL_SHOWN : topic;
}

/** Why a note left memory, in the archive's own words. */
const ARCHIVE_REASONS: Record<string, string> = {
	budget: "to make room",
	superseded: t("replaced"),
	done: t("finished"),
	stale: "no longer holds",
	duplicate: "already said elsewhere",
	user: "removed by you",
	history: "older value",
	sorted: "sorted into topics",
	asked: "removed in the chat",
	update: "left out when this room's memory was updated",
};

export function memoryArchiveReason(why: string): string {
	return ARCHIVE_REASONS[why] ?? why;
}

/**
 * One archived row's meta: "archived 13 Sep · to make room"; an older value says what and when first: "older value from
 * 10 Jun until 2 Aug · archived 6 Oct". An item the room took off the list was removed, never finished: she may have
 * dropped it.
 */
export function archiveRowMeta(archived: string, why: string, dates: { learned?: string; until?: string; kind?: string } = {}): string {
	if (why !== "history") return t("archived {day} · {why}", { day: fmtMemoryDay(archived), why: takenOffTheList({ kind: dates.kind, why }) ? t("removed") : memoryArchiveReason(why) });
	const from = dates.learned && fmtMemoryDay(dates.learned), until = dates.until && fmtMemoryDay(dates.until);
	const held = from && until ? `older value from ${from} until ${until}` : from ? `older value from ${from}` : until ? `older value until ${until}` : "older value";
	return t("{held} · archived {day}", { held, day: fmtMemoryDay(archived) });
}

/** An open item a learn took off the list: archived as no longer needed (memory-learn.ts, a learn's remove). */
function takenOffTheList(note: { kind?: string; why?: string }): boolean {
	return note.kind === "item" && note.why === "stale";
}

/** Why a run of rows under Archived notes left memory, and when: a person's own Forget is named for what she pressed. */
export function archiveRunLine(note: { kind?: string; status?: string; why?: string; undone?: true; archived?: string }): string {
	if (note.status === "done" || takenOffTheList(note)) return archivedNoteTitle(note);
	// Each older value says its own days on its row.
	if (note.why === "history") return "Older values";
	const why = note.undone ? HISTORY_UNDONE_MARK : ARCHIVE_RUNS[note.why ?? ""] ?? "Archived";
	return note.archived ? `${why}, ${lineDay(note.archived)}` : why;
}
const ARCHIVE_RUNS: Record<string, string> = {
	user: "Forgotten",
	asked: "Forgotten in the chat",
	budget: "Moved out to make room",
	superseded: "Replaced by a newer note",
	done: "Finished",
	stale: "No longer holds",
	duplicate: "Said in another note",
	sorted: "Sorted into topics",
	update: "Left out when this room's memory was updated",
};

/** A row under Archived notes, as its title says it: an item she ticked is done, one the room took off the list removed, any other note archived on its day. */
export function archivedNoteTitle(note: { kind?: string; status?: string; why?: string; archived?: string }): string {
	const day = note.archived ? ` ${fmtMemoryDay(note.archived)}` : "";
	return note.status === "done" ? `Done${day}` : takenOffTheList(note) ? `Removed${day}` : `Archived${day}`;
}

/** Where the words came from, in the note's line: "yours", "from the chat" with its day, "per supplier-note.md" with its day. */
function noteOriginWords(origin: NoteOrigin, source: string | undefined): string {
	if (origin === "you") return t("yours");
	if (origin === "chat") return "from the chat";
	if (origin === "email") return source ? t("per {source}'s email", { source }) : "per an email";
	if (origin === "tool") return "per a tool's result";
	if (source) return t("per {source}", { source });
	return origin === "file" ? "per a file" : "per a web page";
}

type NoteMetaInput = { kind: string; saved: string; pinned?: boolean; status?: string; learned?: string; origin?: NoteOrigin; edited?: true; source?: string; pinnedOn?: string };

/**
 * One part of a note's line as the row draws it: `lead` joins it to the part before (" ·" and a no-break space, so the
 * "·" goes down with its part where the line wraps), then its `words`, then `tail` and `at`: the words' last four
 * letters and the day (", 3 Dec"), which the row keeps together on one line even after a file name with nowhere to break.
 * A `whole` part names no source ("fact", "from the chat, 24 Nov", "kept by you, 4 Dec"): short, so the row never breaks
 * inside it; only a part that names a file, a site or a sender may.
 */
export type NoteMetaPart = { lead: string; words: string; tail: string; at: string; whole: boolean };

/**
 * Words split before their last `count` letters, whole letters only (an emoji or an accent made of two marks stays one);
 * a browser that cannot tell letters apart splits by code point.
 */
function splitLastLetters(words: string, count: number): [string, string] {
	const graphemes = segmenter("grapheme");
	const letters = graphemes ? [...graphemes.segment(words)].map((piece) => piece.segment) : [...words];
	return [letters.slice(0, -count).join(""), letters.slice(-count).join("")];
}

/** Pinned by her own Pin: "kept by you". A pin from before has no day, and nobody knows whose it was. */
function keptByHer(note: { pinned?: boolean; pinnedOn?: string }): boolean {
	return note.pinned === true && Boolean(note.pinnedOn);
}

/** A note of hers: she wrote it ("yours") or keeps it ("kept by you"). Notes shows hers first in each topic. */
export function noteIsHers(note: { origin?: NoteOrigin; pinned?: boolean; pinnedOn?: string }): boolean {
	return note.origin === "you" || keptByHer(note);
}

/**
 * One note's line, in parts: where its words came from, then whether she keeps it, then whether it is done. "Kept by you"
 * already says the note is hers, so a note of hers she keeps does not say "Added by you" or "Edited by you" too. A note from before says
 * when it was saved.
 */
export function noteRowMetaParts(note: NoteMetaInput): NoteMetaPart[] {
	const parts: Array<{ words: string; at: string; named?: true }> = [];
	if (!note.origin) parts.push({ words: t("saved"), at: ` ${fmtMemoryDay(note.saved)}` });
	else if (note.origin === "you") { if (!keptByHer(note)) parts.push({ words: note.edited ? "edited by you" : "added by you", at: "" }); }
	else parts.push({ words: noteOriginWords(note.origin, note.source), at: `, ${fmtMemoryDay(note.learned ?? note.saved)}`, ...(note.source && (note.origin === "email" || note.origin === "file" || note.origin === "web") ? { named: true as const } : {}) });
	if (note.pinned) parts.push(note.pinnedOn ? { words: "kept by you", at: `, ${fmtMemoryDay(note.pinnedOn)}` } : { words: t("pinned"), at: "" });
	if (note.status === "done") parts.push({ words: t("done"), at: "" });
	if (parts[0]) parts[0].words = parts[0].words.charAt(0).toUpperCase() + parts[0].words.slice(1);
	return parts.map((part, index) => {
		const [words, tail] = part.at ? splitLastLetters(part.words, 4) : [part.words, ""];
		return { lead: index === 0 ? "" : " ·\u00a0", words, tail, at: part.at, whole: !part.named };
	});
}

/** A day as a note's or a file's line says it beside today: "today", "yesterday", "3 Dec". */
export function lineDay(day: string, now = new Date()): string {
	const key = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
	const before = new Date(now);
	before.setDate(before.getDate() - 1);
	return day.slice(0, 10) === key(now) ? t("today") : day.slice(0, 10) === key(before) ? t("yesterday") : fmtMemoryDay(day, now);
}

/** The line as one sentence, as the row reads: "Per nordwind.example, 3 Dec · kept by you, 4 Dec", "Saved 12 Sep · pinned". */
export function noteRowMeta(note: NoteMetaInput): string {
	return noteRowMetaParts(note).map((part) => part.lead + part.words + part.tail + part.at).join("").replace(/\u00a0/g, " ");
}

/** A pinned note's keep: "kept by you, 26 Nov" with her Pin's day, or "pinned" for a pin from before, whose author nobody knows. */
export function keptLine(note: { pinnedOn?: string }): string {
	const part = noteRowMetaParts({ kind: "", saved: "", pinned: true, pinnedOn: note.pinnedOn }).at(-1)!;
	return part.words + part.tail + part.at;
}

/** Where a note came from, for the row's title attribute. */
export function noteOriginTitle(note: { from?: string; saved: string }): string | undefined {
	return note.from ? `From a conversation saved ${fmtMemoryDay(note.saved)}.` : undefined;
}

// --- History -----------------------------------------------------------------

export const HISTORY_UNDO_LABEL = "Undo";
/** A save shown alone in History, taken back whole. */
export const HISTORY_UNDO_ALL_LABEL = "Undo all";
/** History's row for a Forget on a note: who and when, never the words (drafts). */
export const FORGOTTEN_NOTE_HISTORY_LINE = "A note was forgotten";

/** History's row for a Forget, counting what went with the note (its ticked repeats), never naming any of it. */
export function forgottenHistoryLine(notes: number, pages: number): string {
	if (notes <= 1 && pages === 0) return FORGOTTEN_NOTE_HISTORY_LINE;
	const gone = plural(notes, "{n} note|{n} notes");
	return pages > 0 ? t("{things} were forgotten", { things: listOf([gone, plural(pages, "{n} waiting conversation|{n} waiting conversations")]) }) : t("{things} were forgotten", { things: gone });
}
export const HISTORY_UNDONE_MARK = "Undone";
export const HISTORY_OLDER_LABEL = "Show older changes";
/** Learn now's step in an answer (persistent-room-learn-now-tool.ts): the room asked to learn; its result says what happens. */
export const LEARN_NOW_STEP = { running: "Asking to learn from this chat", done: "Asked to learn from this chat", failed: "Couldn't ask to learn from this chat" };
/** The chat's one line for a room's memory update for the new version, while it runs and once done, and History's row for it. */
export const UPGRADE_RUNNING_LINE = "Updating memory for the new version. You can keep working.";
export const UPGRADE_DONE_LINE = "Memory updated for the new version";
/** The done line where some of what the update read went to Archived notes. */
export const UPGRADE_LEFT_OUT_LINE = "Memory updated for the new version, some notes archived";
export const UPGRADE_UNDONE_LINE = "Memory update undone";
/** The update's line: under way, done (and whether it left notes out), or undone. No counts and no lists. */
export function upgradeLineWords({ running, leftOut, undone }: { running: boolean; leftOut: boolean; undone: boolean }): string {
	if (undone) return UPGRADE_UNDONE_LINE;
	if (running) return UPGRADE_RUNNING_LINE;
	return leftOut ? UPGRADE_LEFT_OUT_LINE : UPGRADE_DONE_LINE;
}
/** The Memory tab, in place of the notes, while that move is owed or unfinished, Memory on or off. */
export function moveProgressSentence(move: MemoryMoveProgress): string {
	if (move.state === "memory-off") return "This room's memory will be updated for the new version when you turn Learning on and send your next message here.";
	if (move.state === "owed") return "This room's memory will be updated for the new version when you send your next message here.";
	if (move.state === "stopped") return "This room's memory is still being updated. It goes on with your next message here.";
	return `Updating this room's memory for the new version: ${move.done.toLocaleString()} of ${move.of.toLocaleString()} done. You can keep working. Your notes show here when it's ready.`;
}
/**
 * A learn she asked for that kept nothing. The answer above it may have said it will remember, and only silence told her
 * it hadn't. Also said where a note held it already, so it promises neither.
 */
export const LEARNED_NOTHING_LINE = "Nothing new was saved to memory";
/** After "forget everything about …": notes told in the same message that may be on it too, and stayed. */
export function learnedKeptLine(notes: number): string {
	return plural(notes, "Kept {n} note that may be part of what you wanted forgotten|Kept {n} notes that may be part of what you wanted forgotten");
}
export const LEARNED_KEPT_HINT = "Ask here to forget what belongs to it too.";
/** What a learn changed, in notes, as its line in the chat says it; null where it kept nothing, unasked. Once undone, the line
 * names what it took back: "New notes undone" only where the learn added notes and changed nothing else. */
export function learnedLineWords({ counts: { added, changed, movedOut }, skipped, nothing, undone, summaries, rewritten, upgrade, leftOut, kept }: { counts: { added: number; changed: number; movedOut: number }; skipped?: boolean; nothing?: boolean; undone?: boolean; summaries?: number; rewritten?: boolean; upgrade?: "running" | "done"; leftOut?: boolean; kept?: readonly string[] }): string | null {
	// The room's memory update for the new version (memory-summaries-to-notes.ts on the server), an older line of it included.
	if (upgrade || summaries || rewritten) return upgradeLineWords({ running: upgrade === "running", leftOut: leftOut === true, undone: undone === true });
	if (undone && changed === 0 && movedOut === 0) return "New notes undone";
	// The first says what is counted: "2 new notes, 1 changed".
	const parts: string[] = [];
	if (added > 0) parts.push(plural(added, "{n} new note|{n} new notes"));
	if (changed > 0) parts.push(parts.length === 0 ? plural(changed, "{n} note changed|{n} notes changed") : plural(changed, "{n} changed|{n} changed"));
	if (movedOut > 0) parts.push(parts.length === 0 ? plural(movedOut, "{n} note archived|{n} notes archived") : plural(movedOut, "{n} archived|{n} archived"));
	if (parts.length === 0 && kept) return learnedKeptLine(kept.length);
	if (parts.length === 0) return skipped ? said(LEARN_SKIPPED_PART) : nothing ? LEARNED_NOTHING_LINE : null;
	const words = parts.join(", ");
	return undone ? `${words} · Undone` : words;
}

/** The forget's step in an answer (persistent-room-forget-tool.ts): the room took notes out of memory at the person's ask. */
export const FORGET_STEP = { running: "Taking notes out of memory", done: "Took notes out of memory", failed: "Couldn't take notes out of memory" };
/** A forget step's caption once it ended, from its result's outcome: one that took nothing out says so. */
export function forgetStepDone(details: unknown): string {
	const outcome = (details as { outcome?: unknown } | null | undefined)?.outcome;
	return outcome === "deleted" ? FORGET_STEP_DELETED : outcome === "removed" ? FORGET_STEP.done : "Took nothing out of memory";
}
/** Under a line that says a note was deleted: "forget everything about it" leaves what was said, which Search still finds. */
export const DELETED_ROW_CHAT_STAYS = "What you both said about it stays in this chat until you delete those messages.";
/** On the desktop a forget asked in the chat deletes: its step's caption. */
export const FORGET_STEP_DELETED = "Deleted notes from memory";
/** The line under an answer that took notes out of memory (forgotten-notes-row.tsx), while they wait in the archive. */
export const FORGOTTEN_ROW_LEAD = "Taken out of memory:";
/** A shared server's row lists this many of its notes, then "and N more". */
export const FORGOTTEN_ROW_SHOWN = 3;
export function forgottenRowMore(count: number): string {
	return plural(count, "and {n} more|and {n} more");
}
/** A note's words on one line. */
export function oneLineWords(text: string): string {
	return forYou(noteInWords(text));
}

/** A forget's line in the chat, closed (forgotten-notes-row.tsx): what was done, never the notes' words. "taken-out" is to the archive, "back" once Undo put them back. */
export const FORGET_LINE = { deleted: "Deleted from memory", "taken-out": "Taken out of memory", back: "Back in memory" } as const;
/** A note kept shortened, opened: what it says now. */
export function shortenedNowWords(kept: string): string {
	return `Now: ${kept}`;
}
export const FORGOTTEN_DELETE_LABEL = "Delete";
export const FORGOTTEN_KEEP_LABEL = "Keep it";
export function forgottenDeleteQuestion(count: number): string {
	return count === 1 ? "Delete this note?" : `Delete all ${count} notes?`;
}
/** What a delete that takes the archive's row alone leaves: the memory's history keeps the note's earlier versions. */
const EARLIER_VERSIONS_STAY_LINE = "Earlier versions in this memory's history still show it.";
/**
 * Whether deleting these archived rows leaves their earlier versions in the memory's history. A shared server takes the
 * archive's row alone. On the desktop the delete erases every wording, except for one row under the id of a note in
 * use, from an archive that filed two rows under one id, which goes from the archive alone. Deleting several at once
 * on the desktop says nothing of it: the others' earlier versions go.
 */
export function deleteKeepsEarlierVersions(sharedServer: boolean, rows: ReadonlyArray<{ id: string; idInUse?: true }>): boolean {
	return sharedServer || (rows.length === 1 && rows[0]!.idInUse === true);
}
/**
 * Deleting from the archive, the one action nothing brings back: it says so, and what stays when the memory's history
 * keeps earlier versions (deleteKeepsEarlierVersions). The row under a forget (forgotten-notes-row.tsx) asks with it.
 */
export function archivedDeleteBody(count: number, earlierVersionsStay = true): string {
	if (!earlierVersionsStay) return count === 1 ? "It leaves the archive and cannot be brought back." : "They leave the archive and cannot be brought back.";
	return count === 1
		? `It leaves the archive and cannot be brought back. ${EARLIER_VERSIONS_STAY_LINE}`
		: "They leave the archive and cannot be brought back. Earlier versions in this memory's history still show them.";
}
export const FORGOTTEN_BACK_LINE = "Back in memory.";
export const FORGOTTEN_DELETED_LINE = "Deleted from the archive.";
/**
 * The row deletes its notes one by one: when one is refused because it changed after the question (the server's
 * memory_delete_changed, which says nothing was deleted), the notes before it are gone already, and it and the rest stay.
 */
export function forgottenDeletedSome(deleted: number, of: number): string {
	const stayed = of - deleted;
	return `${deleted} of ${of} notes ${deleted === 1 ? "was" : "were"} deleted. ${stayed === 1 ? "The last one changed meanwhile, so it stayed" : `One changed meanwhile, so ${stayed} stayed`}: try Delete again.`;
}
export const FORGET_STEP_NOTHING_LINE = "Nothing was taken out of memory.";
/**
 * A forget step's one line, opened, from its result's outcome: the result itself is written for the model. None when
 * the step has no outcome (an answer cut before its result): what it did is unknown, and the row under the answer shows it.
 */
export function forgetStepLine(details: unknown): string | null {
	const shown = details as { outcome?: unknown; notes?: unknown; changed?: unknown; shown?: unknown } | null | undefined;
	if (typeof shown?.outcome !== "string") return null;
	if (shown.outcome === "removed" && Array.isArray(shown.notes)) return shown.notes.length === 1 ? "Took 1 note out of memory." : `Took ${shown.notes.length} notes out of memory.`;
	const deleted = (details as { deleted?: unknown }).deleted;
	if (shown.outcome === "deleted" && Array.isArray(deleted)) return deleted.length === 1 ? "Deleted 1 note from memory." : `Deleted ${deleted.length} notes from memory.`;
	if (shown.outcome === "none" && Array.isArray((details as { said?: unknown }).said)) return "No note said that. When the room looks through its earlier chat, it leaves it out.";
	if (shown.outcome === "none") return "No note said that, so nothing was taken out.";
	// Worded as an Undo on a note changed since is (memory-undo-refusal.ts): the yes was to words that are no longer there.
	if (shown.outcome === "changed") {
		if (shown.shown === 1) return "This note has changed since, so nothing was taken out.";
		return shown.changed === shown.shown ? "These notes have changed since, so nothing was taken out." : "Some of these notes have changed since, so nothing was taken out.";
	}
	return FORGET_STEP_NOTHING_LINE;
}

function saveWords(event: MemorySaveEvent): string {
	if (event.kind === "checkpoint") return "Remembered a conversation";
	if (event.kind === "learn") {
		const count = event.sessions ?? 0;
		return count > 0 ? `Memorized ${count} conversation${count === 1 ? "" : "s"}` : "Memorized the waiting conversations";
	}
	if (event.kind === "review") {
		const topics = event.topicsTidied ?? 0;
		return topics > 0 ? `Tidied ${topics} topic${topics === 1 ? "" : "s"}` : "Tidied the notes";
	}
	if (event.kind === "chat-learn") {
		// The memory update's one row; an older row of its save says the same.
		const summaries = (event.changes ?? []).filter((change) => change.change === "folded").length;
		return event.upgrade || summaries > 0 || event.rewritten ? UPGRADE_DONE_LINE : "Learned from the chat";
	}
	if (event.kind === "migrate") return "Notes given their ids";
	// A new name leaves every note alone; a rename that lists notes is one an earlier version made.
	if (event.kind === "rename") return event.changes?.length ? "The room's new name written into its notes" : "The room got a new name";
	// The archive's Delete erases as Forget does, and its row says what the person did.
	if (event.kind === "forget") {
		if (event.operation === "archive_delete") return archiveDeleteWords(event.forgottenNotes ?? 1, event.topic);
		// A delete she asked for in the chat (forget-note.ts deleteNotesAskedInChat).
		if (event.operation === "delete") return chatDeleteWords(event.forgottenNotes ?? 1);
		return forgottenHistoryLine(event.forgottenNotes ?? 1, event.forgottenPages ?? 0);
	}
	if (event.kind === "undo") {
		// The date named is the save that was taken back, not the moment of the
		// undo: the row beside it carries that one.
		const undoneAt = event.undoneAt ? Date.parse(event.undoneAt) : NaN;
		const when = fmtMemoryDay(Number.isFinite(undoneAt) ? undoneAt : event.ts);
		if (event.undoneNote) return `Undone: a change of ${when}`;
		if (event.undoneKind === "chat-learn" && event.undoneMove) return `Undone: the update for the new version (${when})`;
		if (event.undoneKind === "chat-learn") return `Undone: what was learned on ${when}`;
		// Of the changes by hand, only notes brought in are taken back whole.
		if (event.undoneKind === "edit") return `Undone: the notes brought in on ${when}`;
		return event.undoneKind === "review" ? `Undone: the Review of ${when}` : `Undone: the Memorize of ${when}`;
	}
	// A note a delete asked for in the chat kept shortened (forget-note.ts saveShortenedLocked).
	if (event.kind === "user_edit" && event.operation === "shorten") return CHAT_SHORTEN_WORDS;
	if (event.kind === "user_edit" && event.operation === "import") return "Brought in from another assistant";
	if (event.kind === "user_edit" && event.operation === "put_right") return PUT_RIGHT_WORDS;
	if (event.kind === "user_edit" && event.operation === "nothing_said") return NOTHING_SAID_WORDS;
	if (event.kind === "user_edit" && event.operation === "words_back") return WORDS_BACK_WORDS;
	return "Edited by hand";
}

/** A note's words on one line, list marks and Markdown's marks off. */
function noteInOneLine(text: string | undefined): string {
	return forYou(noteInWords(text ?? ""));
}

/** A note's words as a change line quotes them. */
function quotedNote(text: string | undefined): string {
	return `"${noteInOneLine(text)}"`;
}

/** A note's change in parts: what happened, the note's words, and the words it had before a change. */
export interface MemoryChangeSaid {
	act: string;
	note: string;
	was: string | null;
}

/** A note's change in parts; null for a conversation's, and for a note later deleted. */
function memoryChangeSaid(change: MemoryChange, kind?: MemorySaveEvent["kind"]): MemoryChangeSaid | null {
	if (change.forgotten) return null;
	const says = (act: string, words: string | undefined, was?: string): MemoryChangeSaid => ({ act, note: noteInOneLine(words), was: was === undefined ? null : noteInOneLine(was) });
	switch (change.change) {
		case "added": return says(change.from ? t("Added from {source}", { source: change.from }) : t("Added"), change.after);
		case "restored": return says(REDO_LABEL, change.after);
		case "changed": return says(t("Changed"), change.after, change.before ?? "");
		case "moved": {
			const topic = change.topic && memoryTopicName(change.topic), from = change.fromTopic && memoryTopicName(change.fromTopic);
			return says(topic ? (from ? t("Moved to {topic} from {from}", { topic, from }) : t("Moved to {topic}", { topic })) : from ? t("Moved to another topic from {from}", { from }) : t("Moved to another topic"), change.after);
		}
		case "pinned": return says(t("Pinned"), change.after);
		case "unpinned": return says(t("Unpinned"), change.after);
		case "finished": return says(t("Marked done"), change.after);
		case "reopened": return says(t("Open again"), change.after);
		// A person pressed Forget; what moves by itself, to make room, says where it went.
		case "archived": return says(kind === "user_edit" ? t("Forgotten") : t("Moved to the archive"), change.before);
		case "removed": return says(t("Removed"), change.before);
		case "kept": return says(t("Earlier words kept in the archive"), change.after);
		case "deleted": return says(t("Deleted from the archive"), change.before);
		default: return null;
	}
}

/** A history row's change about a note a Forget or the archive's Delete erased later: no words, one word for both. */
export const NOTE_LATER_DELETED_LINE = "A note, later deleted";

/** The same about a note that is still there, when only earlier words of it were deleted. */
export const EARLIER_WORDS_DELETED_LINE = "Earlier words of a note, later deleted";

/** One change under a history row: "Changed: "…", was "…"" (drafts). `kind` is its save's: an undo's conversation is one waiting again. */
export function memoryChangeWords(change: MemoryChange, kind?: MemorySaveEvent["kind"]): string {
	if (change.forgotten) return change.change === "remembered" || change.change === "folded" || change.change === "page-changed" ? "A conversation, later forgotten" : change.earlierWords ? EARLIER_WORDS_DELETED_LINE : NOTE_LATER_DELETED_LINE;
	switch (change.change) {
		case "moved": return `Moved to "${change.topic ? memoryTopicName(change.topic) : ""}"${change.fromTopic ? ` from "${memoryTopicName(change.fromTopic)}"` : ""}: ${quotedNote(change.after)}`;
		case "remembered": return kind === "undo" ? `Waiting again: the conversation "${change.after ?? ""}"` : `Remembered the conversation "${change.after ?? ""}"`;
		case "folded": return kind === "chat-learn" ? `Became notes: "${change.before ?? ""}"` : `Memorized the conversation "${change.before ?? ""}"`;
		case "page-changed": return kind === "rename" ? `The room's new name written into the conversation "${change.after ?? ""}"` : `Reworded the conversation "${change.after ?? ""}"`;
	}
	const said = memoryChangeSaid(change, kind)!;
	return said.was === null ? `${said.act}: "${said.note}"` : t("{act}: \"{note}\", was \"{was}\"", { act: said.act, note: said.note, was: said.was });
}

/**
 * A save's changes in the order they are shown, each with its place in the save. The summaries a conversion turned into
 * notes are stored oldest first; they are shown newest first, as the Memory tab listed them.
 */
function shownChanges(event: MemorySaveEvent): Array<[MemoryChange, number]> {
	const all = (event.changes ?? []).map((change, at): [MemoryChange, number] => [change, at]);
	if (event.kind !== "chat-learn") return all;
	const summaries = all.filter(([change]) => change.change === "folded").reverse();
	return all.map((pair) => (pair[0].change === "folded" ? summaries.shift() ?? pair : pair));
}

/** One change in the Memory tab's Changes: one row of one save, in the words a person reads, with its Undo or Redo. */
export interface MemoryChangeListRow {
	key: string;
	ts: number;
	words: string;
	/** the words in parts, as the row shows them; null on a row that is no note's */
	said: MemoryChangeSaid | null;
	/** what Undo on this row sends; null when the row has none */
	undo: { saveId: string; note: string } | null;
	/** what Redo on an undone row sends: the undo's own row for the note; null when there is none */
	redo: { saveId: string; note: string } | null;
	undone: boolean;
	/** the save the row is one of; null for a save with no id */
	saveId: string | null;
	/** A delete or a kept part asked in the chat: the key of its line, which the row leads to while it is in the chat. */
	askedIn?: string;
}

/**
 * Changes as one list of changes, not of saves: each row of each save is its own row, newest save first. A save
 * from before the change log has no rows, so it is one row in its own words, without Undo.
 */
export function memoryChangeListRows(events: readonly MemorySaveEvent[]): MemoryChangeListRow[] {
	const update = (event: MemorySaveEvent | undefined) => event?.kind === "chat-learn" && event.upgrade === true;
	const updatesShown = new Set<string>();
	return events.flatMap((event, index) => {
		const id = event.saveId ?? `${event.ts}-${index}`;
		// The memory update for the new version is one row in its chat line's words, at its newest save's time, with no Undo
		// and no note's words: its saves are that one row, by the update they are of, or side by side where none says.
		if (update(event)) {
			if (event.move ? updatesShown.has(event.move) : update(events[index - 1])) return [];
			if (event.move) updatesShown.add(event.move);
			return [{ key: id, ts: event.ts, words: UPGRADE_DONE_LINE, said: null, undo: null, redo: null, undone: event.undone === true, saveId: event.saveId ?? null }];
		}
		if (!event.changes?.length) {
			const words = isArchiveDelete(event) ? archiveDeleteWords(1, event.topic) : isHandEdit(event) ? "Edited by hand" : saveWords(event);
			return [{ key: id, ts: event.ts, words, said: null, undo: null, redo: null, undone: event.undone === true, saveId: event.saveId ?? null, ...(event.askedIn ? { askedIn: event.askedIn } : {}) }];
		}
		// The paragraph a new room's memory starts with is no note, whatever a save did with it.
		return shownChanges(event).filter(([change]) => !isScaffoldText(change.after ?? change.before ?? "")).map(([change, at]) => ({
			key: `${id}-${at}`,
			ts: event.ts,
			words: memoryChangeWords(change, event.kind),
			said: memoryChangeSaid(change, event.kind),
			undo: change.note && event.saveId && !change.undone ? { saveId: event.saveId, note: change.note } : null,
			redo: change.undone && change.redo ? change.redo : null,
			undone: change.undone === true,
			saveId: event.saveId ?? null,
			...(event.askedIn ? { askedIn: event.askedIn } : {}),
		}));
	});
}

/** What a group of changes came from, as its head in All changes says it. */
export function changeCameFrom(event: MemorySaveEvent | undefined): string {
	if (event?.kind === "chat-learn") return event.upgrade ? "New version" : event.call ? "From your call" : "From your chat";
	if (event?.kind === "user_edit") return event.operation === "import" ? "Brought in" : event.operation === "put_right" ? "How notes speak of you" : event.operation === "nothing_said" ? "Notes with nothing to tell" : "By you";
	return event?.askedIn || event?.kind === "forget" ? "Asked in the chat" : event?.kind === "undo" ? "Taken back" : "Memory";
}

/** A changes row's day head: "Today", or the day as the rows say it. */
export function changesDayHead(ts: number, now = Date.now()): string {
	return new Date(ts).toDateString() === new Date(now).toDateString() ? CHANGES_TODAY_HEAD : fmtMemoryDay(ts, new Date(now));
}

/** A note a whole save's Undo left as it is, as the undo route names it. */
export interface MemoryUndoLeftNote {
	note: string;
	/** the words the save left */
	words: string;
	/** the words that stay; null when the note is no longer among the notes */
	now: string | null;
	laterAt: string | null;
	laterDeletedForGood?: true;
}

/** After a whole save's Undo that left notes changed since as they are, above their words (drafts). */
export function undoLeftSentence(count: number): string {
	return count === 1 ? "One note changed again since, so it stays as it is:" : `${count.toLocaleString()} notes changed again since, so they stay as they are:`;
}

/** The words that stay of each note an Undo left, quoted as the change lines quote them. */
export function undoLeftLines(left: readonly MemoryUndoLeftNote[]): string[] {
	return left.map((row) => quotedNote(row.now ?? row.words));
}

/** The question before a saved screen's Undo (drafts). */
export const UNDO_SAVE_CONFIRM_BODY = "Each note goes back to how it was before these changes were saved. A note changed again since stays as it is.";

/** A saved screen once its Undo went through: the whole save back, or all of it but the notes changed since (drafts). */
export function undoneSavedSentence(roomName: string, what: "update" | "tidy", leftCount: number): string {
	if (leftCount <= 0) return `This ${what === "tidy" ? "tidy" : "update"} of ${roomName}'s memory is undone.`;
	return `This ${what === "tidy" ? "tidy" : "update"} of ${roomName}'s memory is undone, except for ${leftCount === 1 ? "one note" : `${leftCount.toLocaleString()} notes`} changed again since.`;
}

/** History's row for the note a delete asked for in the chat kept shortened. */
export const CHAT_SHORTEN_WORDS = "Kept part of a note, as you asked in the chat";

/** History's row for a delete she asked for in the chat: who and when are beside it, the words never. */
export function chatDeleteWords(count: number): string {
	return count === 1 ? "Deleted a note, as you asked in the chat" : `Deleted ${count} notes, as you asked in the chat`;
}

/** A note deleted from the archive for good: its own row, never folded into "edits by hand". */
export function archiveDeleteWords(count: number, topic: string | null | undefined): string {
	if (count > 1) return `Deleted ${count} archived notes`;
	return topic ? `Deleted an archived note from "${memoryTopicName(topic)}"` : "Deleted an archived note";
}

/** A change by hand, folded with its neighbours; a kept part asked in the chat is its own row. */
function isHandEdit(event: MemorySaveEvent): boolean {
	return event.kind === "user_edit" && event.operation !== "shorten" && event.operation !== "import" && event.operation !== "put_right" && event.operation !== "nothing_said" && event.operation !== "words_back";
}

function isArchiveDelete(event: MemorySaveEvent): boolean {
	return event.kind === "user_edit" && event.operation === "archive_delete";
}

// --- What changed --------------------------------------------------------------
// One fold under a history row, on both surfaces: the notes before and after
// that one save, topic by topic, note by note — added, updated, moved,
// archived. A stored copy that does not read as notes falls back to its lines.


/** On the card's archive section, when open items were left in place while the limit was still not met. */
export function protectedOpenItemsSentence(count: number): string {
	if (count <= 0) return "";
	if (count === 1) return "1 thing still to do is kept; tick it off to free room.";
	return `${count.toLocaleString()} things still to do are kept; tick them off to free room.`;
}

// --- Memory tab --------------------------------------------------------------


// --- Memorized conversations -------------------------------------------------
// Under the waiting list: the conversations the room already turned into
// notes, each still readable as it was stored while its file exists.


// --- Memory as of a moment ---------------------------------------------------
// The growth graph is the control: a click on one of its points reads the
// room's memory as it was then, from the stored copy that save left behind.


// --- Ask your rooms: the kept chat ----------------------------------------

/** A question refused because the chat holds as many as it can. */
export const ASK_CHAT_FULL_LINE = "This chat is full. Choose Clear chat to ask more.";
/** The kept chat is there but can't be read; Clear chat replaces it. */
export const ASK_CHAT_UNREADABLE_LINE = "Your earlier questions couldn't be loaded. Choose Clear chat to start over.";
/** Clear chat failed, and the chat is still kept as it was. */
export const ASK_CLEARED_LINE = "Chat cleared.";
export const ASK_UNDO_LATE_LINE = "This chat can't be brought back any more.";
export const ASK_CLEAR_FAILED_LINE = "This chat couldn't be cleared. Try again.";
/** The box while the person's picked rooms have all gone. */
export const ASK_PICK_A_ROOM = "Pick a room to ask.";
/** Under the box: how the rooms asked answer. */
export const ASK_READS = "Reads your rooms' notes and what is still to do, not messages or files.";
export const ASK_LOOKED_IN = "Looked in your rooms' notes and what is still to do, not in messages or files.";
/** The same, once the finder looked there by itself: on this computer, with no AI. */
export const askFoundElsewhereLine = (places: number, words: string): string => plural(places, "Looked only in notes and what is still to do. {n} message or file has “{words}”.|Looked only in notes and what is still to do. {n} messages or files have “{words}”.", { words });
/** Over a box that asks more rooms side by side than can be asked at once. */
export const askFewerRoomsLine = (most: number): string => `Side by side asks up to ${most} rooms at once. Pick which.`;
/** Under what a deleted room takes along: the answers its notes went into. On a shared server each person's chat is their own. */
export const DELETE_FOREVER_WHAT_GOES = "Answers in Ask your rooms that used its notes go too.";
export const DELETE_FOREVER_ANSWERS_STAY = "Answers in Ask your rooms that used its notes can stay until you choose Clear chat.";
export const DELETE_SEVERAL_FOREVER_WHAT_GOES = "Answers in Ask your rooms that used their notes go too.";
export const DELETE_SEVERAL_FOREVER_ANSWERS_STAY = "Answers in Ask your rooms that used their notes can stay until you choose Clear chat.";
/** Under the box, once a question nears the most that can be asked, and past it. */
export const askCharsLeftLine = (left: number): string => left < 0 ? plural(-left, "{n} character too many|{n} characters too many") : plural(left, "{n} character left|{n} characters left");

// --- Taking a note out for good ------------------------------------------------

/** The word a note's row never offers: a shared server's smoke checks no note has it. */
export const FORGET_NOTE_LABEL = "Forget";
/**
 * The archive's Delete and the question before the rows it deletes. On the desktop it erases every wording the note
 * had, so the words promise it is gone, but for a row that goes from the archive alone (deleteKeepsEarlierVersions); a
 * shared server takes the archive's row alone, so its words say what stays.
 */
export function archiveDeleteCopy(sharedServer: boolean): { label: string; question: (rows: ReadonlyArray<{ id: string; idInUse?: true }>) => string } {
	if (!sharedServer) {
		return {
			label: "Delete for good",
			question: (rows) => (rows.length !== 1 ? `Delete all ${rows.length} notes? You can't bring them back.`
				: deleteKeepsEarlierVersions(false, rows) ? `Delete this note? You can't bring it back. ${EARLIER_VERSIONS_STAY_LINE}` : "Delete this note? You can't bring it back."),
		};
	}
	return {
		label: "Delete",
		question: ({ length: count }) => (count === 1
			? "Delete this note? You can't bring it back, but earlier versions in this memory's history still show it."
			: `Delete all ${count} notes? You can't bring them back, but earlier versions in this memory's history still show them.`),
	};
}
/** A Delete pressed while the room answers: nothing was deleted, and it works once the answer is over. */
export const ARCHIVE_DELETE_WAITS_LINE = "You can delete notes once the room finishes its answer.";
/** A press in the panel's archive that the server answered with no sentence of its own, or not at all. */
export const ARCHIVE_PRESS_FAILED_LINE = "That didn't work. Try again.";
/** Archived notes read again after a change and the read failed: the rows shown may hold a note deleted since. */
export const ARCHIVE_READ_FAILED_LINE = "Archived notes can't be shown right now.";
/** Under a note that disagrees with a pinned one: the learn keeps a newer fact beside the pinned note, never over it. Draft for the owner. */
export const DISAGREES_WITH_PINNED = "Disagrees with a pinned note.";

/** Over the notes on how the person wants things done, and under one there that the room doesn't follow. */
export const WAYS_LEAD = "The room follows these.";
export const WAYS_LEAD_LEARNING_OFF = "The room follows these. Learning is off, so only what you add here joins them.";
export const NOT_FOLLOWED = "The room knows this but doesn't follow it. Put it in your own words to have it followed.";
