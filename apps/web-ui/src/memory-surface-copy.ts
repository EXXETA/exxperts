// The sentences of the Memory tab, the chat's forgotten-notes row and Room
// settings → Memory, which keeps only the budget: they live here once instead
// of drifting apart in several components. Pure
// functions only: every string a person reads on these surfaces is checkable
// without a browser (see apps/web-server/scripts/memory-v2-copy-smoke.ts for
// the sibling module's suite).
//
// One vocabulary: conversations (never sessions), notes (never entries),
// topics, archive, open items, "memory N% full", "Memory budget". Tokens are
// said in exactly two places — beside the budget slider, and in a tooltip.

import type { NoteOrigin } from "../../web-server/src/memory-entries";
import type { MemoryMoveProgress } from "./types";
import { segmenter } from "./reveal-cut";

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
	/** a later undo put this row back */
	undone?: true;
	/** a Forget erased this row's words: it shows none, and has no Undo */
	forgotten?: true;
	/** on a forgotten row: its note still stands, so only earlier words of it went */
	earlierWords?: true;
	/** on an undone row: the undo's own row for the note, which Redo takes back through the same undo route */
	redo?: { saveId: string; note: string };
}

/** One memory-changing save, as the room's history route reports it. */
export interface MemorySaveEvent {
	ts: number;
	kind: "checkpoint" | "learn" | "review" | "user_edit" | "migrate" | "undo" | "rename" | "chat-learn" | "forget";
	/** the save's own id, which the undo route takes */
	saveId?: string | null;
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
	/** the stored copies this save replaced are still on disk, so "What changed" can be served */
	diffable?: boolean;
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

/** A saved-on day as the rows say it: "12 Sep". */
export function fmtMemoryDay(value: string | number | null | undefined): string {
	if (value === null || value === undefined || value === "") return "";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return "";
		const at = new Date(value);
		return `${at.getDate()} ${MONTHS[at.getMonth()]}`;
	}
	// Stored days are plain YYYY-MM-DD. Reading them as a local date keeps a
	// note saved on the 12th from reading as the 11th west of Greenwich.
	const parts = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (!parts) return value;
	const month = Number(parts[2]);
	if (month < 1 || month > 12) return value;
	return `${Number(parts[3])} ${MONTHS[month - 1]}`;
}

/** The time of day a change was saved, under its day's head: "14:02". */
export function fmtMemoryTime(ts: number): string {
	if (!Number.isFinite(ts)) return "";
	const at = new Date(ts);
	return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** A history row's moment: "13 Sep, 14:02". */
export function fmtMemoryMoment(ts: number): string {
	if (!Number.isFinite(ts)) return "";
	const at = new Date(ts);
	const hours = String(at.getHours()).padStart(2, "0");
	const minutes = String(at.getMinutes()).padStart(2, "0");
	return `${fmtMemoryDay(ts)}, ${hours}:${minutes}`;
}

// --- counted phrases ---------------------------------------------------------

export function notesPhrase(count: number): string {
	return `${count.toLocaleString()} ${count === 1 ? "note" : "notes"}`;
}

// --- how full memory is ------------------------------------------------------

/** How full a room's memory is against its limit, as a whole percent. */
export function memoryPercentFull(tokens: number, limitTokens: number): number {
	if (!(limitTokens > 0)) return 0;
	return Math.round((tokens / limitTokens) * 100);
}

/** The same fact where the word "memory" is already on screen: "99% full". */
export function memoryFullShort(percent: number): string {
	return `${percent}% full`;
}

/**
 * The meter's hover: how full the memory is against its budget, in the same
 * percent the line shows — no token count anywhere a person reads.
 */
export function memoryUsageTitle(tokens: number, limitTokens: number): string {
	const percent = memoryPercentFull(tokens, limitTokens);
	return tokens > limitTokens && limitTokens > 0 ? `Memory ${percent}% full, above its budget.` : `Memory ${percent}% full of its budget.`;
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
/** The Memory switch's hover and screen-reader line while on. */
export const MEMORY_ON_HOVER = "The room learns from this chat and keeps notes in Memory.";
/** The chat's line when Memory goes on after it was off in this chat, and when it goes on with no off before. */
export const MEMORY_ON_AGAIN_LINE = "Learning is on again.";
export const MEMORY_ON_LINE = "Learning is on.";
/** Why the switch can't move now: the page's hover text and the route's refusal. */
export const MEMORY_SWITCH_WHILE_ANSWERING = "You can switch Learning once the answer has finished.";
/** The switch on a paired phone that may only view the room (draft for the owner). */
export const MEMORY_SWITCH_VIEW_ONLY = "Learning can be switched on the computer, or on a phone with full access.";

/** The switch while learning can't run now, and the button that fixes it. */
export const MEMORY_PAUSED = "Learning paused";
export const MEMORY_PAUSED_FIX = { "sign-in": "Sign in", "choose-model": "Choose another model" } as const;
/** Paused for a sign-in on a paired phone, where AI setup can't sign in: no button, the way on instead (draft for the owner). */
export const MEMORY_SIGN_IN_ON_THE_COMPUTER = "Learning goes on once you sign in on the computer.";

/** The chat's line, once per room and model, where the start text leaves some notes out to fit the model. */
export const FEWER_NOTES_LINE = "This model reads fewer of your notes at once; the others are found when needed.";

/** The refusal where Remember is gone and the room's rules and instructions alone are more than the model reads at once. */
export function rulesDontFitLine(modelName: string): string {
	return `${modelName} can't read this room's rules and instructions at once. Continue on a model that can read more at once in Room settings, Model.`;
}

/** The Memory model's line in Room settings, Model, on a shared server, where a room still runs its own Remember, Memorize and Review. */
export const MEMORY_MODEL_RUNS_LINE = "Runs Remember, Memorize and Review.";

/** The meter's note, wherever Remember is gone. */
export const METER_NOTE = "This fills as the chat grows.";

/** Room settings, Model's line where the room has one model (rememberGone). Draft for the owner. */
export const ONE_MODEL_LINE = "The model this room answers with, and makes its notes with.";
/** Room settings, Model: the chat model's line where the room is one chat (rememberGone). The room's pick is what a chat with no messages yet starts on (a new room, or after Delete conversation); a chat under way keeps its own model. Draft for the owner. */
export const CHAT_MODEL_STARTS_LINE = "The model a chat starts on, in a new room or after Delete conversation.";
/** The same row's line in the new settings look, where the row is called Model. */
export const CHAT_MODEL_ANSWERS_LINE = "Answers you in this room";
/** The memory budget's line in the new settings look. */
export const MEMORY_BUDGET_LINE = "How much it keeps in mind";

export const MEMORY_OVER_LIMIT_SENTENCE = "Above its budget. Memorize or Review brings it back.";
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

// --- Room settings → Memory --------------------------------------------------

export const ROOM_MEMORY_SUB = "How this room saves new things. Its notes, their changes and Archived notes are on the Memory tab in the room.";
/** Where the room learns from the chat (rememberGone): no saving switches and no waiting conversations to name. Draft for the owner. */
export const ROOM_MEMORY_SUB_LEARNS = "How much this room keeps in view. Its notes, their changes and Archived notes are on the Memory tab in the room.";
export const ROOM_MEMORY_TOGGLES_FOOTNOTE = "Off by default: seeing what gets saved is how you decide what the room remembers.";
export const AUTOMATIC_APPLY_INFO = "Start on Memorize goes straight to the update, with no first read; Discuss first still reads the conversations with you. A memory update with nothing to weigh is saved as soon as it is ready, instead of being shown to you one last time. Anything you need to weigh always waits for you, for example a note leaving memory or a new note that may disagree with another. You can always see what changed afterwards under Changes, on the Memory tab in the room.";
export const ROOM_MEMORY_TOGGLES_TITLE = "Saving";
export const REMEMBER_WITHOUT_PREVIEW_LABEL = "Remember without the preview";
export const REMEMBER_WITHOUT_PREVIEW_INFO = "Remember normally shows you what it is about to save from the conversation. With this on, the save happens without that preview. If a save looks incomplete, the preview comes back and you decide.";

export const MEMORY_LIMIT_LABEL = "Memory budget";
export const MEMORY_LIMIT_HINT = "How much long-term memory the room carries into every conversation. Waiting conversations do not count.";
/** MEMORY_LIMIT_HINT where the room learns from the chat. Draft for the owner. */
export const MEMORY_LIMIT_HINT_LEARNS = "How much long-term memory the room carries into the chat.";

/** Under the slider of a room whose budget was set to its own size when it came to 0.12: "Set to 75k when this room came to 0.12, so nothing it already had leaves. Lower it whenever you want." */
export function budgetSettledHint(tokens: number): string {
	return `Set to ${Math.round(tokens / 1000)}k when this room came to 0.12, so nothing it already had leaves. Lower it whenever you want.`;
}

// --- The Memory tab, beside the panel's files ----------------------------------

/** The tab's name in the panel's strip. */
export const MEMORY_TAB_LABEL = "Memory";

// The places of memory on the page: the room's own rules name them with these too (persistent-agent-constitution.ts).
/** The button at the top of a room that opens the panel beside the chat, with its Memory tab. */
export const FILES_AND_MEMORY_LABEL = "Files and Memory";
/** The Memory tab's list of every change, behind its clock button. */
export const MEMORY_HISTORY_LABEL = "History";
/** The Memory tab's line where she adds a note of her own. */
export const ADD_NOTE_LINE_LABEL = "Add a note or open item";
/** The Memory tab's fold of the notes that left memory, and its button that brings one back. */
export const ARCHIVED_NOTES_LABEL = "Archived notes";
export const BRING_BACK_LABEL = "Bring back";
/** The switch under the message box, and a scheduled task's. */
export const MEMORY_SWITCH_LABEL = "Learning";
/** The same switch's label while off. */
export const MEMORY_SWITCH_OFF_LABEL = "Learning off";
/** The gear button's window, and its page for how much memory holds. */
export const ROOM_SETTINGS_LABEL = "Room settings";
export const ROOM_SETTINGS_MEMORY_PAGE_LABEL = "Memory";
export const NOTES_SEARCH_PLACEHOLDER = "Search the notes";
/** Over the summaries Remember saved, until they become notes (draft). */
export const SAVED_SUMMARIES_HEAD = "Saved summaries";
/** A saved summary's line, as a note's says it: "Saved 12 Sep". */
export const summarySavedLine = (day: string): string => `Saved ${fmtMemoryDay(day)}`;
/** An empty Notes: "add one yourself" only for someone the tab offers Add a note; with Learning off no note appears by itself. */
export function notesEmptySentence(canAdd: boolean, learningOff = false): string {
	if (learningOff) return canAdd ? "Nothing here yet. Learning is off, so add notes yourself." : "Nothing here yet. Learning is off in this room.";
	return canAdd ? "Nothing here yet. Notes appear as the chat grows, or add one yourself." : "Nothing here yet. Notes appear as the chat grows.";
}
export function notesNoMatchSentence(words: string): string {
	return `No notes match “${words.trim()}”.`;
}
export const CHANGES_SEARCH_PLACEHOLDER = "Search the history";
export const CHANGES_EMPTY_SENTENCE = "No changes yet.";
export function changesNoMatchSentence(words: string): string {
	return `No changes match “${words.trim()}”.`;
}
export const CHANGES_LOADING_SENTENCE = "Reading this room's changes…";
export const CHANGES_TODAY_HEAD = "Today";
export const REDO_LABEL = "Redo";

/** The engine's name for the open-items section, in the words a person reads. */
export function memoryTopicName(topic: string): string {
	return topic.trim().toLowerCase() === "active items" ? "Open items" : topic;
}

/** Why a note left memory, in the archive's own words. */
const ARCHIVE_REASONS: Record<string, string> = {
	budget: "to make room",
	superseded: "replaced",
	done: "finished",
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
	if (why !== "history") return `archived ${fmtMemoryDay(archived)} · ${takenOffTheList({ kind: dates.kind, why }) ? "removed" : memoryArchiveReason(why)}`;
	const held = [dates.learned ? `from ${fmtMemoryDay(dates.learned)}` : "", dates.until ? `until ${fmtMemoryDay(dates.until)}` : ""].filter(Boolean);
	return `${[memoryArchiveReason(why), ...held].join(" ")} · archived ${fmtMemoryDay(archived)}`;
}

/** An open item a learn took off the list: archived as no longer needed (memory-learn.ts, a learn's remove). */
function takenOffTheList(note: { kind?: string; why?: string }): boolean {
	return note.kind === "item" && note.why === "stale";
}

/** A row under Archived notes, as its title says it: an item she ticked is done, one the room took off the list removed, any other note archived on its day. */
export function archivedNoteTitle(note: { kind?: string; status?: string; why?: string; archived?: string }): string {
	const day = note.archived ? ` ${fmtMemoryDay(note.archived)}` : "";
	return note.status === "done" ? `Done${day}` : takenOffTheList(note) ? `Removed${day}` : `Archived${day}`;
}

/** Where the words came from, in the note's line: "yours", "from the chat" with its day, "per supplier-note.md" with its day. */
function noteOriginWords(origin: NoteOrigin, source: string | undefined): string {
	if (origin === "you") return "yours";
	if (origin === "chat") return "from the chat";
	if (origin === "email") return source ? `per ${source}'s email` : "per an email";
	if (origin === "tool") return "per a tool's result";
	if (source) return `per ${source}`;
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
	if (!note.origin) parts.push({ words: "saved", at: ` ${fmtMemoryDay(note.saved)}` });
	else if (note.origin === "you") { if (!keptByHer(note)) parts.push({ words: note.edited ? "edited by you" : "added by you", at: "" }); }
	else parts.push({ words: noteOriginWords(note.origin, note.source), at: `, ${fmtMemoryDay(note.learned ?? note.saved)}`, ...(note.source && (note.origin === "email" || note.origin === "file" || note.origin === "web") ? { named: true as const } : {}) });
	if (note.pinned) parts.push(note.pinnedOn ? { words: "kept by you", at: `, ${fmtMemoryDay(note.pinnedOn)}` } : { words: "pinned", at: "" });
	if (note.status === "done") parts.push({ words: "done", at: "" });
	if (parts[0]) parts[0].words = parts[0].words.charAt(0).toUpperCase() + parts[0].words.slice(1);
	return parts.map((part, index) => {
		const [words, tail] = part.at ? splitLastLetters(part.words, 4) : [part.words, ""];
		return { lead: index === 0 ? "" : " ·\u00a0", words, tail, at: part.at, whole: !part.named };
	});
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
	const parts = [`${notes.toLocaleString()} note${notes === 1 ? "" : "s"}`];
	if (pages > 0) parts.push(`${pages.toLocaleString()} waiting conversation${pages === 1 ? "" : "s"}`);
	return `${parts.join(" and ")} were forgotten`;
}
export const HISTORY_UNDONE_MARK = "Undone";
export const HISTORY_OLDER_LABEL = "Show older changes";
/** Learn now's step in an answer (persistent-room-learn-now-tool.ts): the room asked to learn; its result says what happens. */
export const LEARN_NOW_STEP = { running: "Asking to learn from this chat", done: "Asked to learn from this chat", failed: "Couldn't ask to learn from this chat" };
/** The chat's one line for a room's memory update for the new version, while it runs and once done, and History's row for it. */
export const UPGRADE_RUNNING_LINE = "This room's memory is being updated for the new version. You can keep working.";
export const UPGRADE_DONE_LINE = "This room's memory was updated for the new version.";
/** Said after the done line only when some of what the update read went to Archived notes. */
export const UPGRADE_LEFT_OUT_LINE = "Notes that were left out are under Archived notes.";
export const UPGRADE_UNDONE_LINE = "This room's memory update was undone.";
/** The update's line: under way, done (and where what it left out is), or undone. No counts and no lists. */
export function upgradeLineWords({ running, leftOut, undone }: { running: boolean; leftOut: boolean; undone: boolean }): string {
	if (undone) return UPGRADE_UNDONE_LINE;
	if (running) return UPGRADE_RUNNING_LINE;
	return leftOut ? `${UPGRADE_DONE_LINE} ${UPGRADE_LEFT_OUT_LINE}` : UPGRADE_DONE_LINE;
}
/** The Memory tab, in place of the notes, while that move is owed or unfinished, Memory on or off. */
export function moveProgressSentence(move: MemoryMoveProgress): string {
	if (move.state === "memory-off") return "This room's memory will be updated for the new version when you turn Learning on and send your next message here.";
	if (move.state === "owed") return "This room's memory will be updated for the new version when you send your next message here.";
	if (move.state === "stopped") return "This room's memory is still being updated. It goes on with your next message here.";
	return `Updating this room's memory for the new version: ${move.done.toLocaleString()} of ${move.of.toLocaleString()} done. You can keep working. Your notes show here when it's ready.`;
}
/** What a learn changed, in notes, as its line in the chat says it; null where it kept nothing. Once undone, the line
 * names what it took back: "New notes undone" only where the learn added notes and changed nothing else. */
export function learnedLineWords({ counts: { added, changed, movedOut }, skipped, undone, summaries, rewritten, upgrade, leftOut }: { counts: { added: number; changed: number; movedOut: number }; skipped?: boolean; undone?: boolean; summaries?: number; rewritten?: boolean; upgrade?: "running" | "done"; leftOut?: boolean }): string | null {
	const notes = (n: number) => (n === 1 ? "note" : "notes");
	// The room's memory update for the new version (memory-summaries-to-notes.ts on the server), an older line of it included.
	if (upgrade || summaries || rewritten) return upgradeLineWords({ running: upgrade === "running", leftOut: leftOut === true, undone: undone === true });
	if (undone && changed === 0 && movedOut === 0) return "New notes undone";
	const parts = ([[added, "new"], [changed, "changed"], [movedOut, "archived"]] as const).filter(([n]) => n > 0);
	if (parts.length === 0) return skipped ? "Nothing new learned" : null;
	const words = parts.map(([n, word], at) => (at > 0 ? `${n} ${word}` : word === "new" ? `${n} new ${notes(n)}` : `${n} ${notes(n)} ${word}`)).join(", ");
	return undone ? `${words} · Undone` : words;
}

/** The forget's step in an answer (persistent-room-forget-tool.ts): the room took notes out of memory at the person's ask. */
export const FORGET_STEP = { running: "Taking notes out of memory", done: "Took notes out of memory", failed: "Couldn't take notes out of memory" };
/** A forget step's caption once it ended, from its result's outcome: one that took nothing out says so. */
export function forgetStepDone(details: unknown): string {
	const outcome = (details as { outcome?: unknown } | null | undefined)?.outcome;
	return outcome === "deleted" ? FORGET_STEP_DELETED : outcome === "removed" ? FORGET_STEP.done : "Took nothing out of memory";
}
/** On the desktop a forget asked in the chat deletes: its step's caption, and its line under the answer (forgotten-notes-row.tsx). */
export const FORGET_STEP_DELETED = "Deleted notes from memory";
export const DELETED_ROW_LEAD = "Deleted from memory:";
/** The line under an answer that took notes out of memory (forgotten-notes-row.tsx), while they wait in the archive. */
export const FORGOTTEN_ROW_LEAD = "Taken out of memory:";
/** A shared server's row lists this many of its notes, then "and N more". */
export const FORGOTTEN_ROW_SHOWN = 3;
export function forgottenRowMore(count: number): string {
	return `and ${count} more`;
}
/** A note kept shortened: the words taken out of it. */
export const SHORTENED_ROW_LEAD = "Deleted from a note:";
export const BACK_ROW_LEAD = "Back in memory:";
/** A learn's line where it concerned one note (learned-line.tsx). */
export const LEARNED_ONE_ADDED_LEAD = "Saved to memory:";
export const LEARNED_ONE_CHANGED_LEAD = "Changed in memory:";

/** A note's words on one line: a memory action's line, closed, is one line, cut at its width (memory-line.tsx). */
export function oneLineWords(text: string): string {
	return text.replace(/^\s*[-*]\s+/gm, "").replace(/\s+/g, " ").trim();
}

/**
 * A forget's line in the chat, closed (forgotten-notes-row.tsx): the action and the note's words where it concerned one
 * note, else the action and how many. "deleted" on the desktop, "taken-out" to the archive, "back" once Undo put them back.
 */
export function forgetLineWords(kind: "deleted" | "taken-out" | "back", notes: ReadonlyArray<{ readonly text: string; readonly removed?: string }>): string {
	const one = notes.length === 1 ? notes[0]! : undefined;
	const count = notes.length;
	if (kind === "back") return one ? `${BACK_ROW_LEAD} ${oneLineWords(one.text)}` : `${count} notes back in memory`;
	if (kind === "taken-out") return one ? `${FORGOTTEN_ROW_LEAD} ${oneLineWords(one.text)}` : `${count} notes taken out of memory`;
	if (one) return one.removed !== undefined ? `${SHORTENED_ROW_LEAD} ${oneLineWords(one.removed)}` : `${DELETED_ROW_LEAD} ${oneLineWords(one.text)}`;
	if (notes.every((note) => note.removed === undefined)) return `${count} notes deleted from memory`;
	return notes.every((note) => note.removed !== undefined) ? `Deleted words from ${count} notes` : `${count} notes changed in memory`;
}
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
	if (event.kind === "rename") return "The room's new name written into its notes";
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
		const what = event.undoneKind === "review" ? "Review" : "Memorize";
		return `Undone: the ${what} of ${when}`;
	}
	// A note a delete asked for in the chat kept shortened (forget-note.ts saveShortenedLocked).
	if (event.kind === "user_edit" && event.operation === "shorten") return CHAT_SHORTEN_WORDS;
	return "Edited by hand";
}

/** A note's words on one line, list marks off. */
function noteInOneLine(text: string | undefined): string {
	return (text ?? "").replace(/^\s*[-*]\s+/gm, "").replace(/\s+/g, " ").trim();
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
function memoryChangeSaid(change: MemoryChange): MemoryChangeSaid | null {
	if (change.forgotten) return null;
	const said = (act: string, words: string | undefined, was?: string): MemoryChangeSaid => ({ act, note: noteInOneLine(words), was: was === undefined ? null : noteInOneLine(was) });
	switch (change.change) {
		case "added": return said("Added", change.after);
		case "restored": return said("Brought back from the archive", change.after);
		case "changed": return said("Changed", change.after, change.before ?? "");
		case "moved": return said(`Moved to ${change.topic ? memoryTopicName(change.topic) : "another topic"}${change.fromTopic ? ` from ${memoryTopicName(change.fromTopic)}` : ""}`, change.after);
		case "pinned": return said("Pinned", change.after);
		case "unpinned": return said("Unpinned", change.after);
		case "finished": return said("Marked done", change.after);
		case "reopened": return said("Open again", change.after);
		case "archived": return said("Moved to the archive", change.before);
		case "removed": return said("Removed", change.before);
		case "kept": return said("Earlier words kept in the archive", change.after);
		case "deleted": return said("Deleted from the archive", change.before);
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
	const said = memoryChangeSaid(change)!;
	return `${said.act}: "${said.note}"${said.was === null ? "" : `, was "${said.was}"`}`;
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
		return shownChanges(event).map(([change, at]) => ({
			key: `${id}-${at}`,
			ts: event.ts,
			words: memoryChangeWords(change, event.kind),
			said: memoryChangeSaid(change),
			undo: change.note && event.saveId && !change.undone ? { saveId: event.saveId, note: change.note } : null,
			redo: change.undone && change.redo ? change.redo : null,
			undone: change.undone === true,
			saveId: event.saveId ?? null,
			...(event.askedIn ? { askedIn: event.askedIn } : {}),
		}));
	});
}

/** A changes row's day head: "Today", or the day as the rows say it. */
export function changesDayHead(ts: number, now = Date.now()): string {
	return new Date(ts).toDateString() === new Date(now).toDateString() ? CHANGES_TODAY_HEAD : fmtMemoryDay(ts);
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
	if (leftCount <= 0) return `This ${what} of ${roomName}'s memory is undone.`;
	return `This ${what} of ${roomName}'s memory is undone, except for ${leftCount === 1 ? "one note" : `${leftCount.toLocaleString()} notes`} changed again since.`;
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
	return event.kind === "user_edit" && event.operation !== "shorten";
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
	if (count === 1) return "1 open item is kept; close it to free room.";
	return `${count.toLocaleString()} open items are kept; close them to free room.`;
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
export const ASK_CLEAR_FAILED_LINE = "This chat couldn't be cleared. Try again.";
/** The box while the person's picked rooms have all gone. */
export const ASK_PICK_A_ROOM = "Pick a room to ask.";
/** After "Delete <room> forever?": what goes, and what Ask your rooms keeps until Clear chat. */
export const DELETE_FOREVER_WHAT_GOES = "The room and everything in it are removed from this machine. Answers in Ask your rooms that used its notes can stay until you choose Clear chat.";
/** Under the box, once a question nears the most it can hold. */
export const askCharsLeftLine = (left: number): string => `${left} character${left === 1 ? "" : "s"} left`;
/** Under the box after a paste the box couldn't hold whole, until her next edit. */
export const askPasteCutLine = (most: number): string => `A question holds up to ${most.toLocaleString("en-US")} characters, so the end of your paste didn't fit.`;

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
