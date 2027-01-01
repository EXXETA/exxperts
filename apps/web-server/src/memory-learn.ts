// The room learns by itself: notes from the open conversation, in parts, with
// no click. A learn reads the chat not yet learned (never what the room's start
// point or a switch-on puts before it, but for what the assistant still read at
// the update, once she has written since; never an entry the marks name, never a
// failed attempt, a scheduled run's answer but not its inner steps), masks
// secrets, and asks the conversation's own chat model one part at a time for
// note changes (memory-learn-prompt.ts). Code turns each change into the fold's
// op and applies it with the fold's checks and the provenance of the part
// (absorb-ops.ts, note-provenance.ts): a learn never writes a pinned note, and
// changes one she wrote only on her own messages; any other change to one of
// those stands as its own note beside it, and nothing waits for her pick.
//
// One save per learn, in one hold of the save lock: the apply, the learned ids
// (room-learned-mark.ts) and the line right after the last message read, so
// learned means saved, and Undo takes the whole learn back.
//
// The journal, <room>/runtime/learn/<conversation id>.json, keeps each finished
// part's changes as ops with the entries they came from, so a restart goes on
// from the next part and never pays for a finished one, and a save replays the
// parts still readable onto memory as the learn read it. It holds note words:
// Forget of the conversation erases it by name.
//
// One learn at a time across rooms, and one memory run at a time in a room.
// The queue lives in this process: the desktop runs one, the journal is what a
// restart goes on from, and a shared server never learns (memoryOn is off there).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { APP_PROMPT_MARK, buildSessionContext, ROOM_STATE_CUSTOM_TYPE, type SessionEntry, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { hasActiveAbsorbRun, memoryUseForRanking } from "./absorb-run.js";
import { applyFoldOps, decideFoldOps, readFoldOp, type AreaRow, type FoldOp } from "./absorb-ops.js";
import { noteWordsOnly } from "./absorb-summary.js";
import { withoutAllRoomsLead } from "./all-rooms-ask.js";
import { answeredSinceUpdate } from "./answered-since-update.js";
import { applyNoteChangesLocked, eraseHeldChangesLocked, notesChangedByHerLocked, readHeldChanges, runChangeRowsOf, type ApplyEventRecordInput } from "./memory-apply.js";
import { tellMemoryChanged } from "./memory-changed-frame.js";
import { readChangeSaves, undoneRowKey, undoneRowsOf } from "./memory-changes.js";
import { removeLeftCopies } from "./forget-erase.js";
import { commitIntentPath, refuseWhileForgetWaits, withRoomSaveLock } from "./memory-commit.js";
import { undoMemorySave } from "./memory-undo.js";
import { broughtFrom } from "./memory-brought.js";
import { applyUserEdit, cloneDocument, demoteToBudget, doneMarked, entryBaseId, findEntryLocation, formatEntryId, listAreas, MEMORY_ACTIVE_ITEMS_TOPIC, MEMORY_GENERAL_TOPIC, nextVersionedEntryId, parseMemoryDocument, renderMemoryContext, renderMemoryDocument, type MemoryDocument, type MemoryEntry, type NoteOrigin, type ReadKind } from "./memory-entries.js";
import { noteRepeatValues, saysValue } from "./memory-duplicates.js";
import { placeByCode } from "./memory-placement.js";
import { loadMemoryDocument, memoryBudgetState, memoryEditRecordsWhere, readArchive, type MemoryArchiveAppend, type MemoryEventRecordPlan } from "./memory-entries-store.js";
import { holdsSecret, maskSecrets, SECRET_MASK } from "./memory-learn-mask.js";
import { learnModelOf } from "./memory-learn-model.js";
import { isSmallModel, notesModelRefused, SMALL_MODEL_NOTES_TOKENS } from "./memory-learn-small-model.js";
import { estimateTokens } from "./token-estimate.js";
import { isWay, isWaysTopic, wayMark, WAYS_MOST } from "./ways-of-working.js";
import { askedBefore, askedBeforeText, outgrownDoubts, outgrownOps, passedOverOps, plainWishes, toldOfThemselves, waysJudged, waysPassedOver, waysTouched, waysUnsettled, withoutOutgrown } from "./ways-judged.js";
import { type DoubtedWay, WAY_NOW_TRIGGER, WAY_RIGHT_TRIGGER, WAYS_OUTGROWN_TRIGGER, wayNowPrompt, wayRightPrompt, waysNow, waysOutgrown, waysOutgrownPrompt, waysRight } from "./way-now.js";
import { listedWays } from "./ways-listed.js";
import { CHAT_LEARN_RULES, CHAT_LEARN_RULES_SENSITIVE } from "./note-taking-rules.js";
import { chatLearnNotes, LEARN_CLOSEST_NOTES_TOKENS, LEARN_RULES, matchedNotes, LEARN_INSTRUCTIONS_TOKENS, LEARN_OUTPUT_LIMIT_TOKENS, inAnotherLanguage, LANGUAGE_TRIGGER, languagePrompt, learnItemTokens, learnPrompt, roomLine, learnTrigger, overLimit, readLearnOps, SHORTEN_TRIGGER, shortenPrompt, SUMMARY_AGAIN_LINE, withoutForeign, withRightLanguage, withSameNotes, withShorterNotes, withoutYearsNotGiven, type LearnChatItem, type LearnNoteInView, type LearnOp, type WordsOp } from "./memory-learn-prompt.js";
import { justBeforeText, readByLearn, wasReadByLearn } from "./learn-just-before.js";
import { withoutAsides } from "./note-asides.js";
import { bringsBackOldValue } from "./old-value-quoted.js";
import { placesForgotten } from "./forgotten-by-hand.js";
import { takenOutSince, takenOutText, toldOfForgotten, withoutTakenOut } from "./notes-taken-out.js";
import { readTaskOffer, TASK_OFFER_TOOL } from "./room-jobs/task-offer.js";
import { quotesForNotes, repliesIn, repliesTo, withoutQuotedWords, withReplyBlockOf } from "./reply-quotes.js";
import { askedForNow, asksToKeep, asksToKeepTheOneBefore, CONFIDENCE_MARK, confidencesIn, inConfidence, meansTheOneBefore, meantBy, tellsConfidence } from "./told-in-confidence.js";
import { withoutWrongTotal } from "./note-totals.js";
import { askedAsSaidText } from "./asked-as-said.js";
import { mayAskToKeep, notesSensitiveSince, statesSensitive, withoutSensitive } from "./sensitive-notes.js";
import { bringsBackTheForgotten, onlyOnAnAskMet } from "./ask-met-in-chat.js";
import { ownAnswer } from "./own-answer-noted.js";
import { askedGone, newId, notesLeft, toldAfterGone, toldWithIt, withoutAskedGone } from "./asked-gone.js";
import { settledVerdicts } from "./somebody-elses-part.js";
import { wordsTakenOut } from "./words-taken-out.js";
import { TOLD_WITH_IT_TRIGGER, toldWithItPrompt, toldWithItVerdicts } from "./told-with-it.js";
import { asksToForget, asksToForgetTold } from "./forget-unmet.js";
import { askedToForget } from "./forget-ask-found.js";
import { goesOnTheNameAlone } from "./only-the-name.js";
import { withWhoTheyAre } from "./who-they-are.js";
import { whenRoomIsDeleted } from "./room-deleted.js";
import { offerFate, scheduledTasks } from "./room-offer-created.js";
import { itemsNowScheduled, withoutSetClaims } from "./reminder-waits.js";
import { doneOnNotes, maybeDone, STILL_TO_DO_TRIGGER, stillToDoPrompt, withDoneTakenOut } from "./still-to-do.js";
import { halfNoted, promiseUnkept, TOLD_TRIGGER, toldNotNoted, toldOps, toldPrompt, toldUnderAPaste, withoutHalves, withoutPutRight } from "./told-not-noted.js";
import { saysOnlyTheName } from "./about-the-person.js";
import { isPassingDetail, takesUp } from "./passing-details.js";
import { GENDER_TRIGGER, genderPrompt, mayGuessGender, withoutGuessAtStart, withoutGuessedGender } from "./guessed-gender.js";
import { theOneCall, type CallSpan } from "./call-span.js";
import { withNameNow } from "./name-in-notes.js";
import { personNames, roomNameOf } from "./your-name.js";
import { mainLanguage } from "./written-language.js";
import { withoutWrongTotals } from "./wrong-totals.js";
import type { BranchEntry } from "./room-web-reader.js";
import { deedsLeftUndone, withoutDeedsNeverDone } from "./deeds-noted.js";
import { fileIsKnown, type FileWitness, withoutFilesNeverMade, withoutRemindersNoted } from "./room-claims.js";
import { withoutWrongSumsOfATable } from "./table-totals.js";
import { caught } from "./learn-catches.js";
import { withTheDayCome, withValueUntilThen } from "./until-then.js";
import { withWhatItIsFrom } from "./said-in-passing.js";
import { ofTheSame, onTheirWord, saidOfThemselves, speaksAgainst, tells, withWriterNamed, worthNoNote } from "./whose-word.js";
import { withDayBack, withYearsAhead, withYearsGiven } from "./years-in-notes.js";
import { OLDER_NOTES_TRIGGER, olderNotesFor, olderNotesPrompt, withOlderNotesChanged, withOldValueLeft, withSameButOne, withWhatWasSaid } from "./memory-learn-older.js";
import { chatFromBeforeLearnedLocked, keepSummaryFromBeforeLocked, learnsFrom, summaryFromBeforeKept } from "./memory-update-pass.js";
import { registerStartupResume } from "./memory-resume.js";
import type { MemoryUse } from "./memory-use.js";
import { memoryOn, memoryOnByUpdate, memoryOnSince } from "./memory-switch.js";
import { classifyModelFailure, connectionNeverOpened, failureWords, type ModelFailure } from "./model-call-causes.js";
import { nothingFoundIn } from "./nothing-found.js";
import { evidenceFromMessages, holdsWords, parseNoteParts, personStates, readOriginOf, saysNoMoreThan, type NotePart, type PageEvidence } from "./note-provenance.js";
import { persistentAgentModelLocksEqual, type PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { openPersistentAgentPiSessionManager, readPersistentAgentBootPromptSnapshot } from "./persistent-agent-conversation-model.js";
import { l1bStateMetrics } from "./persistent-agent-memory-files.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { transcriptItemsOfSession } from "./persistent-agent-transcript.js";
import { getRememberGeneration } from "./persistent-agent-turns.js";
import type { PersistentAgentThreadRecord } from "./persistent-agent-types.js";
import { isPlainQuestion } from "./plain-question.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { hasActiveReviewRun } from "./review-run.js";
import { insertRoomChangeLine, openConversation, roomChangeLineItem } from "./room-change-line.js";
import { SCHEDULED_PROMPT_MARK } from "./memory-off-marks.js";
import { roomChangeCountAtStart, roomChangeCountMoved } from "./room-change-count.js";
import { settleRoom } from "./room-settle.js";
import { addLearnedEntries, addSkippedEntries, addTypedEntries, readLearnedEntries, readTypedEntries, removeLearnedEntriesLocked } from "./room-learned-mark.js";
import { forgottenRowKey, forgottenRowKeyOfSave, PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_MEMORY_TOOL_NAMES } from "./persistent-room-tool-policy.js";
import { persistentRoomLiveSessions } from "./room-live-sessions.js";
import { createRoomModelCatalog } from "./room-models.js";
import { adoptedIdIn, type ClosedSegmentSession, closedSegmentFiles, readClosedSegment, readOffTurn } from "./room-segments.js";
import { nextCut } from "./room-next-cut.js";
import { atNet, chatInView, chatMeasured, lastAnswerRead, roomNumbers, type RoomNumbers, RUNTIME_KEPT_TAIL, startTextTokens } from "./room-shortening-numbers.js";
import { isSharedServer } from "./server-hooks.js";
import { wasSpoken } from "./spoken-message.js";
import { memoryThinking, PROMPT_OUTPUT_RESERVE_TOKENS, promptRealTokenBudget, promptTokenBudget } from "./token-estimate.js";
import { LEARNED_KEPT_MOST, type LearnedCounts, type LearnedReadKind, type ThreadItem } from "./thread-items-by-id.js";

export type LearnTrigger = "mark" | "quiet" | "now" | "edit" | "pause" | "resume";

/** A spell this long with nothing said learns what is left. */
export const QUIET_SPELL_MS = 3 * 60 * 60 * 1000;
/** A quiet spell learns only this much or more, in estimated tokens. */
export const QUIET_MIN_TOKENS = 3_000;
/** One call reads at most this much of the chat, in estimated tokens. */
export const LEARN_PART_TOKENS = 20_000;
/** The notes closest to what was told, beside the small call for it, at most, in estimated tokens. */
const TOLD_NOTES_TOKENS = 600;
/** Paid tries of a whole part before its halves get one each. */
const WHOLE_PART_TRIES = 2;
/** A tool's output, cut as Remember cuts it (checkpoint-compression.ts CHECKPOINT_PROMPT_TOOL_RESULT_TEXT_CAP). */
const READ_TEXT_CHARS = 4_000;
/** One message no part holds whole is first cut near what a part holds, then to it exactly by `fitPart`. */
const ROW_TEXT_CHARS = LEARN_PART_TOKENS * 4;
/**
 * Where a read came from, as learning shows it: the note's own metadata keeps no more (note-provenance.ts oneLine). Bounded,
 * a message's own line stays far under a part on any model learning runs on (LEARN_MIN_WINDOW), so a piece always moves on.
 */
const READ_SOURCE_CHARS = 80;

export interface LearnSaved {
	agentId: string;
	conversationId: string;
	trigger: LearnTrigger;
	/** Null when the learn kept nothing. */
	saveId: string | null;
	learnedEntryIds: string[];
	/** Topics this save created. */
	newTopics: Array<{ topic: string; noteIds: string[]; origins: NoteOrigin[] }>;
}

// --- reading the chat ---------------------------------------------------------

/** One message learning may read, as a call shows it, with what code tells of it. */
export interface ChatRow {
	entryId: string;
	/** Its place on the session path. */
	at: number;
	ts: number;
	who: LearnChatItem["who"];
	what?: string;
	/** Read text: what kind of thing it came from, and its source. */
	read?: { kind: ReadKind; source: string };
	/** The room only looked in its own memory. */
	lookedUp?: true;
	/** Secrets masked; read text cut first. */
	text: string;
	/** Longer than the most a learn takes of one message: `text` is its start. */
	cut?: true;
	/** A person's message: her own words, secrets masked. */
	typed?: string;
	/** Said in a call. */
	spoken?: true;
	/** Her message in a turn where the forget tool ran: the calls' ids, each the key of what that forget did (forgottenRowKey). */
	asksToForget?: string[];
	/** The tool ran for it and took nothing, "No note in memory says that": the ask is still open. */
	forgotNothing?: boolean;
	forgotSome?: true;
	forgot?: string[];
	/** The notes, by id, its forget showed and the person said no to: they stay. */
	saidNoTo?: string[];
	/** What her message replies to that a learn is not shown (keepQuotesOut). */
	quotesOut?: Array<{ words: string; inConfidence: boolean }>;
	/** The scheduled tasks the room filled in for her in answer to it. `set`: a plain reminder, set without her press. */
	tasks?: Array<{ step: string; name: string; instructions: string; set?: true }>;
}

interface ChatRead {
	/** The session files the rows are in, each marked with what is learned: the live one, and the closed part the chat from before is in. */
	sessionFiles: string[];
	/**
	 * What learning may read, in chat order: after the start point and the switch-on, and not learned yet. Once she has
	 * sent a message since the update, what the assistant still read of the chat at the update too.
	 */
	rows: ChatRow[];
	/** The rows from before the update; null while she has sent no message since. */
	fromBefore: ChatRow[] | null;
	/** The summary an older release had shortened the chat to, once she has sent a message since the update. */
	summaryFromBefore: string | null;
	/** The live session's path. */
	branch: SessionEntry[];
	/** Each message of hers on the path, by its place, learned or not: where a line goes. */
	personAt: number[];
	/** Her messages learned already, oldest first, since her last ask to forget: a wish that comes back shows there (ways-of-working.ts). */
	learnedAsks: ChatRow[];
	/** What the last learn read of this chat, oldest first, since her last ask to forget (learn-just-before.ts). */
	readBefore: ChatRow[];
}

const pad = (value: number) => String(value).padStart(2, "0");
const localDay = (ts: number) => {
	const date = new Date(ts);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const localMinute = (ts: number) => `${localDay(ts)} ${pad(new Date(ts).getHours())}:${pad(new Date(ts).getMinutes())}`;

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	return Array.isArray(content) ? content.filter((part) => part?.type === "text").map((part) => String(part.text ?? "")).join("\n") : "";
}

/** Her message as a learn reads it as she typed it: without the blocks and notes the room put in front of it. */
const typedWordsOf = (content: unknown): string => userAuthoredPromptText(textOfContent(content));

function whatOf(read: { kind: ReadKind; source: string }): string {
	const named = (words: string) => (read.source ? `${words} ${read.source}` : words);
	if (read.kind === "file") return named("file");
	if (read.kind === "web") return named("web page");
	if (read.kind === "email") return read.source ? `email from ${read.source}` : "email";
	return named("tool");
}

/** The first of the conversation's own closed parts whose session file holds the entry: a part after it may carry the entry on. */
function closedPartWith(agentId: string, conversationId: string, entryId: string): ClosedSegmentSession | null {
	const instance = createPersistentAgentInstance(agentId);
	for (const segment of closedSegmentFiles(instance.rootDir, conversationId)) {
		const closed = adoptedIdIn(segment) ? null : readClosedSegment(segment);
		if (!closed) continue;
		try {
			const file = instance.resolveRootRelativePath(closed.session.sessionFileRelPath, "closed part session path");
			const holds = fs.readFileSync(file, "utf-8").split(/\r?\n/).some((line) => line.includes(entryId) && (() => {
				try {
					return JSON.parse(line)?.id === entryId;
				} catch {
					return false;
				}
			})());
			if (holds) return closed.session;
		} catch {}
	}
	return null;
}

type ChatSession = ReturnType<typeof openPersistentAgentPiSessionManager>;

/** Where learning starts in a conversation. */
interface ChatStart {
	before: ReadonlySet<string>;
	/** What the assistant still read of the chat at the update, and the summary that stood for the rest. */
	atUpdate?: { read: ReadonlySet<string>; summary: string | null };
	/** Where a close set the chat from before aside before it was learned: that part's session file, and its rows still unlearned. */
	closedPart?: { file: string; rows: ChatRow[] };
}

/** What the assistant read of a chat up to its last entry here: from the newest summary's kept part on, or all of it. */
function readAt(chain: readonly { id: string; type: string; firstKeptEntryId?: string; summary?: unknown }[]): NonNullable<ChatStart["atUpdate"]> {
	const at = chain.map((entry) => entry.type).lastIndexOf("compaction");
	if (at < 0) return { read: new Set(chain.map((entry) => entry.id)), summary: null };
	const kept = chain.findIndex((entry) => entry.id === chain[at]!.firstKeptEntryId);
	const summary = String(chain[at]!.summary ?? "").trim();
	return { read: new Set(chain.slice(kept < 0 ? at + 1 : kept).map((entry) => entry.id)), summary: summary || null };
}

/**
 * The entries the room's start point puts before learning in this conversation: that entry and every one its parent
 * chain reaches. None for a conversation the record doesn't name that is newer than the one it names; null when it
 * can't be told (no record, an entry in no file, a conversation record that can't be read) or the conversation is
 * older: nothing is learned.
 */
function beforeStart(agentId: string, conversationId: string, thread: PersistentAgentThreadRecord, live: ChatSession): ChatStart | null {
	let from: ReturnType<typeof learnsFrom>;
	try {
		from = learnsFrom(agentId);
	} catch {
		return null;
	}
	if (from === null) return { before: new Set() };
	if (from.conversationId === conversationId) {
		const chainIn = (session: ChatSession) => (session.getEntry(from.entryId) ? session.getBranch(from.entryId) : null);
		const chain = chainIn(live);
		const idsOf = (entries: readonly { id: string }[]) => new Set(entries.map((entry) => entry.id));
		// Learned already: what a close has carried on since stands under a later summary, which is not the one from then.
		if (from.learned) return chain ? { before: idsOf(chain), atUpdate: { ...readAt(chain), summary: null } } : { before: new Set() };
		// With the switch moved by her since, nothing from before is read: no closed part need be found.
		if (chain && !memoryOnByUpdate(agentId)) return { before: idsOf(chain) };
		const closed = closedPartWith(agentId, conversationId, from.entryId);
		// A close a cut left half done names the live file itself.
		if (!closed || (thread.runtime.kind === "pi-session-jsonl" && closed.sessionFileRelPath === thread.runtime.sessionFileRelPath)) return chain ? { before: idsOf(chain), atUpdate: readAt(chain) } : null;
		try {
			const part = openPersistentAgentPiSessionManager(agentId, closed, process.cwd());
			const file = part.getSessionFile()!;
			const then = chainIn(part)!;
			const before = idsOf(then);
			const learned = readLearnedEntries(file);
			// They stand before all of the live part.
			const rows = rowsIn(part).all.filter((row) => before.has(row.entryId) && !learned.has(row.entryId)).map((row) => ({ ...row, at: row.at - then.length }));
			return { before, atUpdate: readAt(then), closedPart: { file, rows } };
		} catch {
			return { before: idsOf(chain ?? []) };
		}
	}
	let named: PersistentAgentThreadRecord | null;
	try {
		named = getPersistentAgentThread(agentId, from.conversationId);
	} catch {
		return null;
	}
	return named && Number.isFinite(thread.createdAt) && thread.createdAt > named.createdAt ? { before: new Set() } : null;
}

/**
 * The conversation as learning reads it. Null when it can't be told what learning may read: then nothing is read,
 * counted or marked. Throws only on what nothing here can tell from "unknown".
 */
/** A mark that the prompt after it is the app's: a request the server sends by itself, or a scheduled run. */
const isRunMark = (customType: string | undefined) => customType === APP_PROMPT_MARK || customType === SCHEDULED_PROMPT_MARK;

/** A session entry as leftOutOfLearning reads it. */
type PathEntry = { id: string; type: string; customType?: string; message?: unknown };

/**
 * The entries on a session path a learn never reads, so never marks learned: a Try again's failed attempt, the room's
 * own state copy, a command kept out of the chat, and a scheduled run's prompt and inner steps (the run's last answer is
 * read). readChat below and the transcript (persistent-agent-transcript.ts) leave out the same ones; the room's cut
 * (room-shortening.ts) counts a cut learned without them, so none keeps a summary from being dropped.
 */
export function leftOutOfLearning(branch: readonly PathEntry[]): Set<string> {
	const out = new Set<string>();
	let markSeen = false;
	let run: string[] | null = null;
	let runAnswer: string | null = null;
	const endRun = () => {
		for (const id of run ?? []) if (id !== runAnswer) out.add(id);
		run = null;
		runAnswer = null;
	};
	for (const entry of branch) {
		if (entry.type === "custom" && isRunMark(entry.customType)) {
			markSeen = true;
			continue;
		}
		if (entry.type === "custom_message") {
			if (entry.customType === ROOM_STATE_CUSTOM_TYPE || run) out.add(entry.id);
			continue;
		}
		if (entry.type !== "message") continue;
		const message = entry.message as { role?: string; stopReason?: string; excludeFromContext?: boolean; content?: unknown };
		if (message?.role === "user") {
			endRun();
			if (markSeen) run = [entry.id];
			markSeen = false;
			continue;
		}
		markSeen = false;
		if (message?.role === "assistant" && message.stopReason === "error") out.add(entry.id);
		else if (message?.role === "bashExecution" && message.excludeFromContext) out.add(entry.id);
		else if (run) {
			run.push(entry.id);
			if (message?.role === "assistant" && Array.isArray(message.content) && message.content.some((part: { type?: string; text?: unknown }) => part?.type === "text" && String(part.text ?? "").trim())) runAnswer = entry.id;
		}
	}
	endRun();
	return out;
}

const holdsNoSecret = nothingFoundIn(holdsSecret);
/** A message of the chat with its secrets masked, as maskSecrets does it. */
const maskedInChat = (text: string): string => (holdsNoSecret(text) ? text : maskSecrets(text));
const asksNothingForgotten = nothingFoundIn(asksToForget);

/** The ids of the forget tool's calls in a message's content. */
const forgetCallsIn = (content: unknown): string[] => (Array.isArray(content) ? content : []).flatMap((part: { type?: string; id?: unknown; name?: unknown }) => (part?.type === "toolCall" && part.name === PERSISTENT_ROOM_FORGET_TOOL_NAME && typeof part.id === "string" ? [part.id] : []));

/** The scheduled tasks a message fills in for her; one that can't run draws no card and is none. */
const taskOffersIn = (content: unknown): NonNullable<ChatRow["tasks"]> => (Array.isArray(content) ? content : []).flatMap((part: { type?: string; id?: unknown; name?: unknown; arguments?: unknown }) => {
	const offer = part?.type === "toolCall" && part.name === TASK_OFFER_TOOL ? readTaskOffer(part.arguments) : undefined;
	return offer && !("problem" in offer) ? [{ step: String(part.id ?? ""), name: offer.name, instructions: offer.instructions }] : [];
});

/** A session path's rows in order, learned or not, and the place of each message of hers. */
function rowsIn(manager: ChatSession, items = transcriptItemsOfSession(manager)): { all: ChatRow[]; personAt: number[] } {
	// A prompt the app sent (a request of its own, a scheduled run) follows its mark: the run's prompt and steps are not hers, its answer is.
	const branch = manager.getBranch();
	const place = new Map(branch.map((entry, index) => [entry.id, index]));
	const appPrompted = new Set<string>();
	// Her messages whose turn ran a forget, read from the whole path: the step keeps its answer out of learning, its
	// call too, so the rows read below never show it.
	const forgetAsked = new Map<string, string[]>();
	// What those forgets came to. Their results are kept out of learning as well: read from the rows below, a No on the
	// question was never seen here, and the learn took out the note they had just kept.
	const cameTo = new Map<string, Pick<ChatRow, "forgotNothing" | "forgotSome" | "forgot" | "saidNoTo">>();
	let markSeen = false;
	let hersLast: string | undefined;
	for (const entry of branch) {
		if (entry.type === "custom" && isRunMark((entry as { customType?: string }).customType)) markSeen = true;
		else if (entry.type === "message") {
			const message = entry.message as { role?: string; content?: unknown };
			if (message.role === "user") hersLast = entry.id;
			if (message.role === "user" && markSeen) appPrompted.add(entry.id);
			const forgets = message.role === "assistant" ? forgetCallsIn(message.content) : [];
			if (hersLast && forgets.length) forgetAsked.set(hersLast, [...(forgetAsked.get(hersLast) ?? []), ...forgets]);
			if (hersLast && message.role === "toolResult" && (message as { toolName?: unknown }).toolName === PERSISTENT_ROOM_FORGET_TOOL_NAME) {
				const { outcome, deleted, stay } = ((message as { details?: unknown }).details ?? {}) as { outcome?: unknown; deleted?: unknown; stay?: unknown };
				const came = cameTo.get(hersLast) ?? {};
				if (outcome === "deleted" || outcome === "removed") {
					came.forgotSome = true;
					if (Array.isArray(deleted)) came.forgot = [...(came.forgot ?? []), ...deleted.map((note: { text?: unknown; removed?: unknown } | null) => String(note?.removed ?? note?.text ?? ""))];
				} else if (typeof outcome === "string") came.forgotNothing = outcome === "none";
				if (Array.isArray(stay)) came.saidNoTo = [...(came.saidNoTo ?? []), ...stay.map(String)];
				cameTo.set(hersLast, came);
			}
			markSeen = false;
		}
	}

	const all: ChatRow[] = [];
	const personAt: number[] = [];
	const calls = new Map<string, unknown>();
	// Each row's turn, counted by her messages: the assistant's and the read rows of a turn that ran a forget stay out of
	// learning, whatever its marks say, so the notes it deleted are never learned back from its result or its answer.
	const turnOf = new Map<ChatRow, number>();
	const forgetTurns = new Map<number, string[]>();
	const hersIn = new Map<number, ChatRow>();
	let turn = 0;
	let inAppRun = false;
	let appAnswer: ChatRow | undefined;
	const endAppRun = () => {
		if (appAnswer) all.push(appAnswer);
		inAppRun = false;
		appAnswer = undefined;
	};
	for (const { entryId, message, item } of items) {
		const raw = message as { role?: string; stopReason?: string; content?: unknown; timestamp?: unknown; toolCallId?: unknown; command?: unknown; output?: unknown };
		const at = place.get(entryId) ?? -1;
		const ts = Number(raw.timestamp) || 0;
		if (raw.role === "assistant" && Array.isArray(raw.content)) {
			for (const part of raw.content as Array<{ type?: string; id?: unknown; name?: unknown }>) {
				if (part?.type === "toolCall" && typeof part.id === "string") calls.set(part.id, message);
			}
			for (const task of taskOffersIn(raw.content)) {
				const hers = hersIn.get(turn);
				if (hers && !inAppRun) hers.tasks = [...(hers.tasks ?? []), task];
			}
			const forgets = forgetCallsIn(raw.content);
			if (forgets.length) forgetTurns.set(turn, [...(forgetTurns.get(turn) ?? []), ...forgets]);
		}
		if (item.kind === "user" && raw.role === "user") {
			if (appPrompted.has(entryId)) {
				endAppRun();
				inAppRun = true;
				continue;
			}
			endAppRun();
			turn += 1;
			personAt.push(at);
			const text = maskedInChat(item.text ?? "");
			const typed = typedWordsOf(raw.content);
			const row = fitPart({ entryId, at, ts, who: "person", text, typed: typed === item.text ? text : maskedInChat(typed), ...(wasSpoken(textOfContent(raw.content)) ? { spoken: true as const } : {}) });
			hersIn.set(turn, row);
			all.push(row);
			continue;
		}
		if (raw.role === "assistant") {
			// What Try again left behind is no answer: a failed attempt.
			if (raw.stopReason === "error" || !item.text) continue;
			const row = fitPart({ entryId, at, ts, who: "assistant", text: maskedInChat(item.text) });
			turnOf.set(row, turn);
			if (inAppRun) appAnswer = row;
			else all.push(row);
			continue;
		}
		if (raw.role === "toolResult" && (raw as { details?: { set?: unknown } }).details?.set) {
			const task = hersIn.get(turn)?.tasks?.find((each) => each.step === raw.toolCallId);
			if (task) task.set = true;
		}
		if (inAppRun || !item.text) continue;
		if (item.kind === "toolResult" || raw.role === "custom") {
			const said = evidenceFromMessages([...(typeof raw.toolCallId === "string" && calls.has(raw.toolCallId) ? [calls.get(raw.toolCallId)] : []), message], () => "").read[0];
			// Where it came from is kept on the note: one that holds a secret (a sender line, a file's name) is left out.
			const read = said ? { kind: said.kind, source: holdsSecret(said.source) ? "" : said.source.slice(0, READ_SOURCE_CHARS) } : { kind: "tool" as const, source: "" };
			// The result's own text, masked before any cut: the transcript item is bounded already, and a bound could split a secret.
			const own = raw.role === "toolResult" ? textOfContent(raw.content) : raw.role === "bashExecution" ? `Ran command: ${String(raw.command ?? "").trim()}\n${String(raw.output ?? "").trim() ? `Output:\n${String(raw.output).trim()}` : "(no output)"}` : item.text;
			const row: ChatRow = { entryId, at, ts, who: "read", read, what: whatOf(read), ...((raw as { toolName?: unknown }).toolName === PERSISTENT_ROOM_MEMORY_TOOL_NAMES[0] ? { lookedUp: true as const } : {}), text: maskedInChat(own.replace(/\r\n/g, "\n").trim()).slice(0, READ_TEXT_CHARS) };
			turnOf.set(row, turn);
			all.push(row);
		}
	}
	endAppRun();
	const asks = (row: ChatRow | undefined, calls: readonly string[] | undefined) => {
		if (row && calls?.length) row.asksToForget = [...new Set([...(row.asksToForget ?? []), ...calls])];
	};
	for (const [turn, calls] of forgetTurns) asks(hersIn.get(turn), calls);
	for (const row of all) if (row.who === "person") {
		asks(row, forgetAsked.get(row.entryId));
		Object.assign(row, cameTo.get(row.entryId));
	}
	keepQuotesOut(all);
	return { all: all.filter((row) => !forgetTurns.has(turnOf.get(row) ?? -1)), personAt };
}

function readChat(agentId: string, conversationId: string): ChatRead | null {
	const since = memoryOnSince(agentId);
	if (!since) return null;
	let thread: PersistentAgentThreadRecord | null;
	try {
		thread = getPersistentAgentThread(agentId, conversationId);
	} catch {
		return null;
	}
	// Only an open conversation is learned: a forgotten one is closed first.
	if (!thread || thread.state === "closed" || thread.runtime.kind !== "pi-session-jsonl") return null;
	let manager: ReturnType<typeof openPersistentAgentPiSessionManager>;
	let learned: ReadonlySet<string>;
	let typedOnly: Set<string>;
	let items: ReturnType<typeof transcriptItemsOfSession>;
	try {
		manager = openPersistentAgentPiSessionManager(agentId, thread.runtime, process.cwd());
		const sessionFile = manager.getSessionFile();
		if (!sessionFile) return null;
		learned = readLearnedEntries(sessionFile);
		typedOnly = new Set(readTypedEntries(sessionFile));
		// Her message whose turn was kept out only for the answer it brought is read too, as she typed it (asTyped).
		items = transcriptItemsOfSession(manager, { typed: typedOnly });
	} catch {
		return null;
	}
	const sessionFile = manager.getSessionFile()!;
	const start = beforeStart(agentId, conversationId, thread, manager);
	if (!start) return null;
	const { all, personAt } = rowsIn(manager, items);
	const justRead = wasReadByLearn(conversationId);
	const sinceOn = (row: ChatRow) => row.ts >= since.getTime();
	// Her first own message since the update begins the chat from before: never a scheduled run's prompt, a start or an
	// opening. A switch she moved herself since starts it from there instead.
	const begun = !!start.atUpdate && all.some((row) => row.who === "person" && !start.before.has(row.entryId) && sinceOn(row));
	const byUpdate = begun && memoryOnByUpdate(agentId);
	const fromBefore = (row: ChatRow) => byUpdate && start.atUpdate!.read.has(row.entryId);
	// What a close carried on of the chat from before is read once, where it stood.
	if (start.closedPart) {
		try {
			for (const id of readTypedEntries(start.closedPart.file)) typedOnly.add(id);
		} catch {
			return null;
		}
	}
	// Her message from before a removal is read only as she typed it: what stood in front of it (a colleague's notes, a
	// handoff) may hold the note she took out. So is one that brought an answer learning keeps out (learnAsTyped).
	const asTyped = (row: ChatRow): ChatRow | null => (row.who !== "person" || !typedOnly.has(row.entryId) ? row : row.typed ? fitPart({ ...row, text: row.typed }) : null);
	const rows = [...(start.closedPart?.rows ?? []), ...(start.closedPart ? all.filter((row) => !start.before.has(row.entryId)) : all)]
		.filter((row) => !learned.has(row.entryId) && (start.before.has(row.entryId) ? fromBefore(row) : sinceOn(row)))
		.map(asTyped)
		.filter((row): row is ChatRow => row !== null);
	return {
		sessionFiles: [sessionFile, ...(start.closedPart ? [start.closedPart.file] : [])],
		rows,
		fromBefore: byUpdate ? rows.filter((row) => start.before.has(row.entryId)) : null,
		summaryFromBefore: byUpdate ? start.atUpdate!.summary : null,
		branch: manager.getBranch(),
		personAt,
		learnedAsks: learnedAsksIn(all.filter((row) => row.who === "person" && sinceOn(row)), learned),
		readBefore: sinceForgotten(all, justRead).filter((row) => learned.has(row.entryId) && !typedOnly.has(row.entryId) && justRead.has(row.entryId)),
	};
}

/** The person's own words that a note of this very chat rests on; none for a note of another chat. `placeOf`: where each entry of the chat stands, read once for all notes. */
function learnedWordsOf(conversationId: string, read: ChatRead, placeOf: ReadonlyMap<string, number>, parts: string | undefined): string {
	const ranges = parseNoteParts(parts).filter((part) => part.conversationId === conversationId).flatMap((part) => { const first = placeOf.get(part.first), last = placeOf.get(part.last); return first === undefined || last === undefined ? [] : [{ first, last }]; });
	if (ranges.length === 0) return "";
	return [...read.learnedAsks, ...read.rows].filter((row) => { const at = placeOf.get(row.entryId); return row.who === "person" && at !== undefined && ranges.some(({ first, last }) => first <= at && at <= last); }).map((row) => row.typed ?? "").join("\n");
}

const forgets = (row: ChatRow): boolean => row.who === "person" && (!!row.asksToForget || !asksNothingForgotten(row.typed ?? ""));

/** The rows after the last ask to forget, from the first of `wanted` on: looking for an ask in all of a year's chat held the app up at every learn. */
function sinceForgotten(all: readonly ChatRow[], wanted: ReadonlySet<string>): readonly ChatRow[] {
	const first = all.findIndex((row) => wanted.has(row.entryId));
	const from = first < 0 ? [] : all.slice(first);
	return from.slice(from.reduce((last, row, at) => (forgets(row) ? at : last), -1) + 1);
}

/** None from before an ask to forget: one of them may name what she asked to forget. */
function learnedAsksIn(hers: readonly ChatRow[], learned: ReadonlySet<string>): ChatRow[] {
	const forgot = hers.reduce((last, row, at) => (row.asksToForget ? at : last), -1);
	return hers.slice(forgot + 1).filter((row) => learned.has(row.entryId));
}

/**
 * Only those from after the person last took something out of memory: an earlier one may say what they took out, and a
 * learn never reads that again.
 */
function sinceTakenOut(agentId: string, asks: readonly ChatRow[]): readonly ChatRow[] {
	if (asks.length === 0) return asks;
	const edits = memoryEditRecordsWhere(agentId, (record) => record.kind === "undo" || record.kind === "forget" || record.entryOperation === "archive_delete" || !!record.archived?.length).map((record) => Date.parse(record.approvedAt) || 0);
	// A way the person took back in the chat, too.
	const learns = readChangeSaves(createPersistentAgentInstance(agentId), asks[0]!.ts).filter((save) => save.kind === "chat-learn" && save.changes?.some((row) => row.what === "note" && !!row.before && isWaysTopic(row.before.topic) && row.after?.entry.text !== row.before.entry.text)).map((save) => save.ts);
	const last = Math.max(0, ...edits, ...learns);
	return asks.filter((row) => row.ts > last);
}

// A summary is from a day, not a minute.
/**
 * Marks the quotes a learn is not shown, as they would bring back what it was not to note: words told in confidence, and
 * the room's answer to them, however far back. Nor any where the message is a plain question: it tells nothing about them.
 * One from a part that is no longer here, where nobody can say how it was told, is shown when they ask to note it.
 */
function keepQuotesOut(rows: readonly ChatRow[]): void {
	const quoting = rows.filter((row) => row.who === "person" && repliesIn(row.text).length > 0);
	if (quoting.length === 0) return;
	const { shown } = confidencesIn(rows.map((row) => ({ ref: row.entryId, who: row.who, text: row.text, ...(row.typed === undefined ? {} : { typed: row.typed }) })));
	const wordsOf = (some: readonly ChatRow[]) => some.map((row) => row.typed ?? row.text);
	const told = wordsOf(rows.filter((row) => shown.has(row.entryId))), here = wordsOf(rows);
	for (const row of quoting) {
		const typed = row.typed ?? "", asked = asksToKeep(typed) || asksToKeepTheOneBefore(typed);
		const hidden = repliesIn(row.text).flatMap((replied) => {
			const isOf = (words: string) => repliesTo(replied, words);
			const secret = inConfidence(replied.words).length > 0 || told.some(isOf) || (!!replied.earlier && !asked && !here.some(isOf));
			return secret || isPlainQuestion(typed) ? [{ words: replied.words, inConfidence: secret }] : [];
		});
		if (hidden.length > 0) row.quotesOut = hidden;
	}
}

/** The words told in confidence that these messages quote: the room's answer may say them again. */
const quotedInConfidence = (rows: readonly ChatRow[]): string[] => rows.flatMap((row) => (row.quotesOut ?? []).filter((quote) => quote.inConfidence).map((quote) => quote.words));

/** The words of her message `row` as a learn reads them: each quote says that it is old, and those it is not shown are left out. */
const quotesRead = (text: string, row: ChatRow): string => quotesForNotes(text, (replied) => row.quotesOut?.some((quote) => quote.words === replied.words) ?? false);

const itemOf = (row: ChatRow, ref: string): LearnChatItem => ({ ref, at: row.ts ? (row.who === "summary" ? localDay(row.ts) : localMinute(row.ts)) : "", who: row.who, ...(row.what ? { what: row.what } : {}), text: row.text, ...(row.spoken ? { spoken: true as const } : {}) });
const rowTokens = (row: ChatRow) => learnItemTokens(itemOf(row, "M000"));
/** A message as learning reads it: at most LEARN_PART_TOKENS of it, its line's own words included, marked where it was cut. */
function fitPart(row: ChatRow): ChatRow {
	// Far below the limit whatever its line says: every message of a year's chat comes by here at each learn.
	if (row.text.length < ROW_TEXT_CHARS / 2) return row;
	const text = row.text.slice(0, ROW_TEXT_CHARS);
	const over = rowTokens({ ...row, text }) - LEARN_PART_TOKENS;
	const kept = over > 0 ? text.slice(0, Math.max(0, text.length - over * 4)) : text;
	return kept.length < row.text.length ? { ...row, text: kept, cut: true } : row;
}

/**
 * Her message whose turn learning keeps out only for the answer it brings (sentAsWhileOff, room-socket.ts), once the
 * session holds it: a learn reads it as she typed it, never what stood in front of it, and its marks keep it whole out
 * of everything else. Only when those words are the ones she typed (`typed`): anything else left in front of them (an
 * edit's note, a restored chat) keeps it out, as nothing typed does. Locks; safe to repeat. Whether it went on the list.
 */
export async function learnAsTyped(agentId: string, sessionFile: string, entry: { id: string; content: unknown }, typed: string): Promise<boolean> {
	const own = typedWordsOf(entry.content).trim();
	if (!own || own !== typed.trim()) return false;
	await withRoomSaveLock(agentId, () => addTypedEntries(sessionFile, [entry.id]));
	return true;
}

/** No lock. The chat not yet learned, as learning counts it: never chat from before the room's start point, and 0 where that point is unknown. */
export function unlearnedTokens(agentId: string, conversationId: string): number {
	if (isSharedServer()) return 0;
	try {
		return readChat(agentId, conversationId)?.rows.reduce((sum, row) => sum + rowTokens(row), 0) ?? 0;
	} catch {
		return 0;
	}
}

/** No lock. Whether the chat not yet learned holds nothing but plain questions of hers and their answers: nothing told, and nothing read but the room's own memory. */
export function onlyQuestionsNew(agentId: string, conversationId: string): boolean {
	try {
		const rows = readChat(agentId, conversationId)?.rows ?? [];
		return rows.some((row) => row.typed !== undefined) && rows.every((row) => (!row.read || row.lookedUp) && row.who !== "summary" && (row.typed === undefined || isPlainQuestion(row.typed)));
	} catch {
		return false;
	}
}

/**
 * No lock. What a learn asked for now would meet: "ready" with chat not yet learned, "nothing-left" when all of it is
 * learned, "cant-run" where Memory is off, a Remember, Memorize or Review of the room works, a Forget waits to finish,
 * what learning may read can't be told (the start point unknown, the conversation closed or unreadable), or nothing is
 * read while a turn kept out of learning runs: its words are not learned, which is no "nothing left".
 */
export function learnNowState(agentId: string, conversationId: string): "ready" | "nothing-left" | "cant-run" {
	if (isSharedServer() || !memoryOn(agentId) || memoryRunWorks(agentId, conversationId)) return "cant-run";
	const roomDir = createPersistentAgentInstance(agentId).rootDir;
	if ((["forget", "forget-note", "forget-messages"] as const).some((kind) => fs.existsSync(commitIntentPath(roomDir, kind)))) return "cant-run";
	try {
		const read = readChat(agentId, conversationId);
		if (!read) return "cant-run";
		if (read.rows.length > 0) return "ready";
		return read.sessionFiles.some((file) => readOffTurn(file)) ? "cant-run" : "nothing-left";
	} catch {
		return "cant-run";
	}
}

// --- what a learn reads ---------------------------------------------------------

/**
 * The room's numbers for the conversation's own chat model: its start text as stored, and the
 * live session's tools when one is bound. The mark and the kept tail are the chat's.
 */
function markOf(agentId: string, conversationId: string) {
	const thread = getPersistentAgentThread(agentId, conversationId);
	if (!thread || thread.runtime.kind !== "pi-session-jsonl" || !thread.model?.provider || !thread.model.model) return null;
	const contextWindow = Number((createRoomModelCatalog().registry.find(thread.model.provider, thread.model.model) as { contextWindow?: unknown } | undefined)?.contextWindow);
	if (!Number.isFinite(contextWindow) || contextWindow <= 0) return null;
	const model = { lock: { provider: thread.model.provider, model: thread.model.model }, contextWindow };
	const live = persistentRoomLiveSessions.get(createPersistentAgentInstance(agentId).agentId);
	const tools = live?.conversationId === conversationId ? (live.toolDefinitionTokens() ?? 0) : 0;
	const systemPrompt = readPersistentAgentBootPromptSnapshot(agentId, thread.runtime);
	return roomNumbers({ provider: model.lock.provider, model: model.lock.model, contextWindow: model.contextWindow }, startTextTokens(systemPrompt, tools));
}

/** What a learn takes: at the mark everything before the kept tail, up to the start of one of her messages; else all. */
function rowsToRead(rows: readonly ChatRow[], trigger: LearnTrigger, keptTail: number): ChatRow[] {
	if (trigger !== "mark") return [...rows];
	let tail = 0;
	let cut = rows.length;
	while (cut > 0 && tail < keptTail) tail += rowTokens(rows[--cut]);
	while (cut > 0 && rows[cut]?.who !== "person") cut -= 1;
	return rows.slice(0, cut);
}

/**
 * What the next cut of a chat at the net still waits for (room-shortening.ts), whatever the mark: the rows before its kept
 * tail, up to the start of one of her messages. Learning reads a long result only in part, so by its own count such a chat
 * may never reach the mark, nor may the few messages said since the last learn, and the cut would wait for the next pause.
 */
function rowsTheCutWaitsFor(read: ChatRead, numbers: RoomNumbers): ChatRow[] {
	const view = chatInView(buildSessionContext(read.branch).messages);
	if (!atNet(view, numbers, chatMeasured(view, numbers.startText, lastAnswerRead(read.branch)))) return [];
	const cut = nextCut(read.branch, numbers.roomGivesTail ? numbers.keptTail : RUNTIME_KEPT_TAIL);
	if (!cut) return [];
	const goes = new Set(cut.entries.map((entry) => entry.id));
	let end = read.rows.length;
	while (end > 0 && !goes.has(read.rows[end - 1]!.entryId)) end -= 1;
	while (end > 0 && end < read.rows.length && read.rows[end]!.who !== "person") end -= 1;
	return read.rows.slice(0, end);
}

/** What one call on this model holds of the chat and of the notes, in estimated tokens, and its reply's ceiling: together they fit its window. */
function callSizes(lock: PersistentAgentModelLock): { part: number; notes: number; reply: number } {
	const contextWindow = Number((createRoomModelCatalog().registry.find(lock.provider, lock.model) as { contextWindow?: unknown } | undefined)?.contextWindow);
	if (!Number.isFinite(contextWindow) || contextWindow <= 0) return { part: LEARN_PART_TOKENS, notes: LEARN_CLOSEST_NOTES_TOKENS, reply: LEARN_OUTPUT_LIMIT_TOKENS };
	const window = { contextWindow, maxOutputTokens: PROMPT_OUTPUT_RESERVE_TOKENS };
	const room = promptTokenBudget(window, lock) - LEARN_INSTRUCTIONS_TOKENS;
	const notes = Math.min(isSmallModel(lock) ? SMALL_MODEL_NOTES_TOKENS : LEARN_CLOSEST_NOTES_TOKENS, Math.floor(room / 4));
	return { part: Math.min(LEARN_PART_TOKENS, room - notes), notes, reply: Math.min(LEARN_OUTPUT_LIMIT_TOKENS, contextWindow - promptRealTokenBudget(window)) };
}

/** Where a piece of at most `chars` ends: after its last sentence or line, else after a word, so a fact reaches one call whole. */
function pieceEnd(text: string, from: number, chars: number): number {
	const end = from + chars;
	if (end >= text.length) return text.length;
	const breaks = [Math.max(text.lastIndexOf("\n", end - 1), text.lastIndexOf(". ", end - 2)), text.lastIndexOf(" ", end - 1)].map((at) => at + 1);
	return breaks.find((at) => at > from + chars / 2) ?? end;
}

/**
 * In chat order, each part at most `partTokens`. A message longer than that is read in pieces, each a part of its own.
 * `since`: a part begins with the first message the person wrote then or later, so no part holds messages of both sides.
 */
function partsOf(rows: readonly ChatRow[], partTokens: number, since: number | null = null): Array<Pick<JournalPart, "entryIds" | "piece">> {
	const parts: Array<Pick<JournalPart, "entryIds" | "piece">> = [];
	let tokens = Infinity;
	const firstSince = since === null || rows[0] === undefined || rows[0].ts >= since ? undefined : rows.find((row) => row.who === "person" && row.ts >= since);
	for (const row of rows) {
		if (row === firstSince) tokens = Infinity;
		const cost = rowTokens(row);
		if (cost > partTokens) {
			const chars = row.text.length - (cost - partTokens) * 4;
			for (let from = 0, to = 0; from < row.text.length; from = to) {
				to = pieceEnd(row.text, from, chars);
				parts.push({ entryIds: [row.entryId], piece: [from, to] });
			}
			tokens = Infinity;
			continue;
		}
		if (tokens + cost > partTokens) {
			parts.push({ entryIds: [] });
			tokens = 0;
		}
		parts[parts.length - 1].entryIds.push(row.entryId);
		tokens += cost;
	}
	return parts;
}

// --- the journal ------------------------------------------------------------------

/** An op of a finished part, its sources by session entry. */
export type JournalOp = (LearnOp & { sources?: string[] });

interface JournalPart {
	entryIds: string[];
	/** Of a message one call can't hold whole, the characters this part reads, from and to. */
	piece?: [number, number];
	state: "waiting" | "done" | "skipped";
	/** Paid tries of the whole part, counted before each call. */
	tries: number;
	/** Paid tries of each half, once the whole part's tries ran out. */
	halfTries: [number, number];
	/** What each half's answered try found, kept so a learn paused on the other half never pays for it again. */
	halfOps?: [JournalOp[] | null, JournalOp[] | null];
	/** Of a part done in halves, the entries of a half whose one try failed: skipped, while the other half's are learned. */
	skippedIds?: string[];
	ops?: JournalOp[];
	/** The part's one ask for notes over the limit was made, counted before it was: it is never made again. */
	shortened?: true;
	/** The part's one ask whether its new notes replace older ones it was not shown was made, counted the same way. */
	olderAsked?: true;
	/** Its one ask for notes in another language than the person's, as `shortened`. */
	languageAsked?: true;
	/** Its one ask for notes that may guess who is a man or a woman, as `shortened`. */
	genderAsked?: true;
	/** What the person told and no note held was asked for once more (told-not-noted.ts). */
	toldAsked?: true;
	/** Its one ask whether what a note calls still to do was just told as done (still-to-do.ts). */
	doneAsked?: true;
	/** Its one ask which notes go with a matter they don't name (told-with-it.ts). */
	withItAsked?: true;
	/** Asked how the ways of working it touches read now (way-now.ts). */
	waysAsked?: true;
	/** Asked which of the others no longer fit what the person told (way-now.ts). */
	waysOutgrown?: true;
	/** And whether that is right, where code can't tell. */
	waysChecked?: true;
	/** The notes of which that couldn't be told: they stay, and the line says so. */
	keptBeside?: string[];
	/** The room said that it noted something, and no note came of it. */
	unkept?: true;
}

interface LearnJournal {
	learnId: string;
	trigger: LearnTrigger;
	startedAt: string;
	/** When the learn read memory: a note she changed after it is kept from the learn's save, as a pinned one is. */
	readAt: string;
	/** The room's change count before the learn read memory: a Forget since moves it, and the learn is then dropped whole. */
	changeCount?: number;
	model: PersistentAgentModelLock;
	/** Memory as the learn read it, ids given. */
	sourceL1b: string;
	parts: JournalPart[];
	/** Begun by a version that lets a chat from before the update wait for the person: one cut short without it may be an older version's. */
	waitsForPerson?: true;
}

interface JournalFile {
	schemaVersion: 1;
	learn?: LearnJournal;
	/** The last entry a quiet spell's learn was asked for: once per spell. */
	quietAfter?: string;
	/** Entries an edit unmarked, to learn again. */
	relearn?: string[];
	/** The entries of a learn her removal of a note stopped, learned again at once under its trigger (keepAnswersSoFarOutOfLearningLocked). */
	again?: { trigger: LearnTrigger; entryIds: string[] };
	/** Learns of this conversation that left changes waiting for her pick, as learns once did: Forget takes those changes too. No learn adds to it now. */
	learnIds?: string[];
	/** Each such change still waiting for her pick, with the entries of the part it rests on: an edit of one withdraws it. */
	heldFrom?: HeldFrom[];
}

interface HeldFrom {
	runId: string;
	noteId: string;
	entryIds: string[];
}

function journalDir(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "learn");
}

function journalPath(agentId: string, conversationId: string): string {
	return path.join(journalDir(agentId), `${conversationId}.json`);
}

/** No lock. None for a missing file; throws for one that is there and can't be read, so nothing is paid twice on a guess. */
function readJournal(agentId: string, conversationId: string): JournalFile {
	let text: string;
	try {
		text = fs.readFileSync(journalPath(agentId, conversationId), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { schemaVersion: 1 };
		throw error;
	}
	// The parser's own error quotes the file, which holds her words: a failed read is said in ours alone.
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		parsed = null;
	}
	if ((parsed as { schemaVersion?: unknown } | null)?.schemaVersion !== 1) throw new Error("this conversation's learning record could not be read");
	return parsed as JournalFile;
}

function writeJournal(agentId: string, conversationId: string, file: JournalFile): void {
	fs.mkdirSync(journalDir(agentId), { recursive: true });
	writeFileAtomic(journalPath(agentId, conversationId), `${JSON.stringify(file)}\n`);
}

// --- one learn at a time --------------------------------------------------------

/** The one learn working across rooms, and what waits behind it. */
let learnSlot: Promise<void> = Promise.resolve();
/** Each room's memory runs and learns, in order. */
const roomQueues = new Map<string, Promise<unknown>>();
/**
 * Conversations whose learn works or waits: a second ask adds nothing, but a pause asked meanwhile keeps its check
 * here and is asked once that learn ends.
 */
const asked = new Map<string, { pauseDue?: () => boolean; nowDue?: true; again?: true; started?: true }>();
/** Conversations she asked to learn from while an answer ran: that answer's own ask is hers then, and takes everything. */
const pressed = new Set<string>();
/** A working learn's stop, by conversation. */
const stops = new Map<string, AbortController>();
const savedListeners = new Set<(saved: LearnSaved) => void>();

const keyOf = (agentId: string, conversationId: string) => `${agentId}\u0000${conversationId}`;

// Every learn of the room stops, and so does the move of its old summaries (withLearnStop): a stopped one writes nothing more.
whenRoomIsDeleted((agentId) => {
	const room = `${agentId}\u0000`;
	for (const [key, stop] of stops) if (key.startsWith(room)) stop.abort();
	for (const key of pressed) if (key.startsWith(room)) pressed.delete(key);
});

function inRoomQueue<T>(agentId: string, run: () => Promise<T>): Promise<T> {
	const before = roomQueues.get(agentId) ?? Promise.resolve();
	const mine = before.then(run, run);
	const settled = mine.then(() => undefined, () => undefined);
	roomQueues.set(agentId, settled);
	void settled.then(() => {
		if (roomQueues.get(agentId) === settled) roomQueues.delete(agentId);
	});
	return mine;
}

function inLearnSlot(run: () => Promise<void>): Promise<void> {
	const mine = learnSlot.then(run, run);
	learnSlot = mine.then(() => undefined, () => undefined);
	return mine;
}

/**
 * One memory run at a time in a room: runs `run` once no learn of the room works, holds the room's learns until it
 * ends, and gives two such runs of one room their turns in order; other rooms' learns go on. Throws on a shared server.
 */
export function queueRoomMemoryRun<T>(agentId: string, run: () => Promise<T>): Promise<T> {
	if (isSharedServer()) throw new Error("Memory runs are not queued on a shared server.");
	return inRoomQueue(createPersistentAgentInstance(agentId).agentId, run);
}

/**
 * A learn of the room waits for its turn behind a memory run: a long run (the update of old memory) gives way to it
 * between two of its parts, so what she asks to keep is never held back until the run ends.
 */
export function learnWaits(agentIdRaw: string): boolean {
	const room = `${createPersistentAgentInstance(agentIdRaw).agentId}\u0000`;
	for (const [key, entry] of asked) if (key.startsWith(room) && !entry.started) return true;
	return false;
}

/**
 * Where the conversation's learn stands: "now" while one works or waits for its turn; "paused" where one stopped part way,
 * as when the AI could not be reached, and goes on with its next trigger; null where there is none. No lock.
 */
export function learnStands(agentIdRaw: string, conversationId: string): "now" | "paused" | null {
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	if (asked.has(keyOf(agentId, conversationId))) return "now";
	try {
		return readJournal(agentId, conversationId).learn ? "paused" : null;
	} catch {
		return null;
	}
}

/** After each learn's save lands (outside the lock). */
export function onLearnSaved(listener: (saved: LearnSaved) => void): () => void {
	savedListeners.add(listener);
	return () => savedListeners.delete(listener);
}

/** An error named by its name and code only: its message can quote the words a learn read, or a record holding them. */
export function errorForLog(error: unknown): string {
	if (!(error instanceof Error)) return typeof error;
	const code = (error as { code?: unknown }).code;
	return typeof code === "string" ? `${error.name} (${code})` : error.name;
}

/** Queues one learn and resolves once it has ended, whatever became of it. */
function queueLearn(agentIdRaw: string, conversationId: string, trigger: LearnTrigger, stillDue?: () => boolean): Promise<void> {
	if (isSharedServer()) return Promise.resolve();
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	if (!memoryOn(agentId)) return Promise.resolve();
	const key = keyOf(agentId, conversationId);
	const waiting = asked.get(key);
	if (waiting) {
		if (trigger === "pause") waiting.pauseDue = stillDue ?? (() => true);
		// Her ask while one works or waits: that one may have taken its messages before she wrote the newest, or leave the
		// newest for the pause, so what it leaves is learned next. With nothing left, that reads and pays for nothing.
		else if (trigger === "now") waiting.nowDue = true;
		return Promise.resolve();
	}
	asked.set(key, {});
	return inRoomQueue(agentId, () => {
		const entry = asked.get(key);
		if (entry) entry.started = true;
		return inLearnSlot(() => learnOnce(agentId, conversationId, trigger, stillDue));
	})
		.catch((error) => console.warn(`[memory-learn] a learn ended early: ${errorForLog(error)}`))
		.finally(() => {
			const { pauseDue, nowDue, again } = asked.get(key) ?? {};
			asked.delete(key);
			// Her removal stopped this learn: what it read of hers is learned again now (the journal's `again`).
			if (again || nowDue) {
				void queueLearn(agentId, conversationId, "now");
				const next = asked.get(key);
				if (next && pauseDue) next.pauseDue = pauseDue;
				return;
			}
			if (pauseDue) return void queueLearn(agentId, conversationId, "pause", pauseDue);
			// An edit asked while this learn worked found it taken: the part it left to learn again is asked for now. An
			// edit's own learn never asks again, so this can't loop.
			if (trigger !== "edit" && relearnWaits(agentId, conversationId)) void queueLearn(agentId, conversationId, "edit");
		});
}

/** No lock. Whether an edit left entries to learn again that no learn has taken yet. */
function relearnWaits(agentId: string, conversationId: string): boolean {
	try {
		return (readJournal(agentId, conversationId).relearn?.length ?? 0) > 0;
	} catch {
		return false;
	}
}

/**
 * Returns at once. Queues one learn of the conversation's chat not yet learned; one learn at a time across rooms.
 * Nothing when Memory is off, on a shared server, or when nothing is unlearned; a second ask for a conversation whose
 * learn works or waits adds nothing, but a pause's, and hers while one works, is asked again once that learn ends. `stillDue`: checked as the
 * learn's turn comes; false, and it reads and pays for nothing.
 */
export function requestLearn(agentId: string, conversationId: string, trigger: LearnTrigger, options: { stillDue?: () => boolean } = {}): void {
	if (!isSharedServer() && (trigger === "mark" || trigger === "now")) watchQuiet(createPersistentAgentInstance(agentId).agentId, conversationId);
	const hers = trigger === "mark" && pressed.delete(keyOf(createPersistentAgentInstance(agentId).agentId, conversationId));
	void queueLearn(agentId, conversationId, hers ? "now" : trigger, options.stillDue);
}

/** Her ask to learn now while an answer runs: kept, and done as that answer ends. */
export function learnOnceAnswered(agentId: string, conversationId: string): void {
	pressed.add(keyOf(createPersistentAgentInstance(agentId).agentId, conversationId));
}

/** No lock. Whether she asked to learn now and the answer that ran has not ended yet. */
export function learnsOnceAnswered(agentId: string, conversationId: string): boolean {
	return pressed.has(keyOf(createPersistentAgentInstance(agentId).agentId, conversationId));
}

/**
 * The learns an answer asks for, asked now by a pick the chat must be shortened for (room-socket.ts, shortenForPick):
 * the one at the mark, then the one as the pause begins, which takes what is left. Resolves once they, and any learn or
 * memory run of the room already under way, have ended, whatever became of them. Nothing where those learns do nothing;
 * none asked once `stillDue` turns false.
 */
export async function learnBeforePick(agentIdRaw: string, conversationId: string, stillDue: () => boolean): Promise<void> {
	if (isSharedServer()) return;
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	await inRoomQueue(agentId, async () => undefined);
	for (const trigger of ["mark", "pause"] as const) {
		if (!stillDue()) return;
		await queueLearn(agentId, conversationId, trigger, stillDue);
		await inRoomQueue(agentId, async () => undefined);
	}
}

/** Why a stop came, when it was her removal of a note: the work it stopped goes on at once. */
const HER_REMOVAL = "her-removal";

/**
 * Runs memory work that Forget of the conversation stops (stopLearn). One at a time per conversation: the caller is in
 * the room's queue. `again` is called once it has ended, when her removal of a note stopped it.
 */
export async function withLearnStop(agentId: string, conversationId: string, run: (signal: AbortSignal) => Promise<void>, again?: () => void): Promise<void> {
	const stop = new AbortController();
	const key = keyOf(agentId, conversationId);
	stops.set(key, stop);
	try {
		await run(stop.signal);
	} finally {
		if (stops.get(key) === stop) stops.delete(key);
		if (stop.signal.aborted && stop.signal.reason === HER_REMOVAL) again?.();
	}
}

/** Stops the conversation's working learn: it pays for nothing more and saves nothing. Its journal stays for the caller to drop. */
export function stopLearn(agentId: string, conversationId: string): void {
	stops.get(keyOf(createPersistentAgentInstance(agentId).agentId, conversationId))?.abort();
}

/**
 * Locked: the caller holds withRoomSaveLock, and calls it right before it saves the removal of a note she took out (a
 * forget in the chat, the panel's archive or delete, her Undo of a whole learn). Of the chat no learn has read yet, in
 * these conversations and the open one, the assistant's answers and what the room read (files, pages, tool results,
 * handoffs, colleagues' notes) are marked as a learn marks a part it gave up on (saveLearn): learned, so no learn and no
 * Remember reads them again and the note is never learned back from them; skipped, so a shortening still summarises
 * them. Her own messages stay to be learned, read only as she typed them (the `typed` list); Remember leaves them out.
 * A learn already working on the conversation stops and saves nothing, its rows left for the next learn. Written before
 * the removal: a kill between the two loses no words of hers and never puts a note back. Nothing on a shared server,
 * where chat is never learned.
 */
export function keepAnswersSoFarOutOfLearningLocked(agentIdRaw: string, conversationIds: readonly string[]): void {
	if (isSharedServer()) return;
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	const open = openConversation(agentId)?.threadId;
	for (const conversationId of new Set([...conversationIds, ...(open ? [open] : [])].filter(Boolean))) {
		// A learn reading now would save what it read before the removal: it stops, and its journal keeps none of it. What
		// it read of hers is learned again at once, as she typed it; the move of old summaries goes on at once too.
		stops.get(keyOf(agentId, conversationId))?.abort(HER_REMOVAL);
		try {
			const running = readJournal(agentId, conversationId).learn;
			if (running) {
				dropLearnFromJournal(agentId, conversationId, running.learnId);
				const file = readJournal(agentId, conversationId);
				writeJournal(agentId, conversationId, { ...file, again: { trigger: running.trigger, entryIds: [...new Set([...(file.again?.entryIds ?? []), ...running.parts.flatMap((part) => part.entryIds)])] } });
				const waiting = asked.get(keyOf(agentId, conversationId));
				if (waiting) waiting.again = true;
				else if (running.waitsForPerson || backSinceUpdate(agentId, conversationId)) void queueLearn(agentId, conversationId, "now");
			}
		} catch { /* a journal that can't be read is read again before any learn pays (learnOnce) */ }
		readByLearn(conversationId, []);
		const answers = new Map<string, Set<string>>();
		const hers = new Map<string, Set<string>>();
		const mark = (to: Map<string, Set<string>>, file: string, ids: readonly string[]) => {
			const set = to.get(file) ?? new Set<string>();
			for (const id of ids) set.add(id);
			to.set(file, set);
		};
		// What a learn would read, a closed part the conversation carries on included.
		const read = readChat(agentId, conversationId);
		if (read) for (const file of read.sessionFiles) {
			mark(answers, file, read.rows.filter((row) => row.who !== "person").map((row) => row.entryId));
			mark(hers, file, read.rows.filter((row) => row.who === "person").map((row) => row.entryId));
		}
		// What a Remember would read: every entry of the session not marked learned, from before Memory was on too.
		const thread = getPersistentAgentThread(agentId, conversationId);
		if (thread && thread.runtime.kind === "pi-session-jsonl") {
			const manager = openPersistentAgentPiSessionManager(agentId, thread.runtime, process.cwd());
			const sessionFile = manager.getSessionFile();
			if (sessionFile) {
				const learned = readLearnedEntries(sessionFile);
				const unlearned = transcriptItemsOfSession(manager).filter((row) => !learned.has(row.entryId));
				mark(answers, sessionFile, unlearned.filter((row) => row.item.kind !== "user").map((row) => row.entryId));
				mark(hers, sessionFile, unlearned.filter((row) => row.item.kind === "user").map((row) => row.entryId));
			}
		}
		for (const [file, ids] of hers) if (ids.size > 0) addTypedEntries(file, [...ids]);
		// Skipped first, as saveLearn writes them: a stop between the two never reads as learned and not skipped.
		for (const [file, ids] of answers) {
			if (ids.size === 0) continue;
			addSkippedEntries(file, [...ids]);
			addLearnedEntries(file, [...ids]);
		}
	}
}

/**
 * Locked: the caller holds withRoomSaveLock (Delete conversation, on the desktop). Of the conversation and its earlier
 * conversations (`taken`), a working learn stops and saves nothing, and the journal goes, so nothing more is learned from
 * the deleted words. No note, archive row, History row or change waiting for her pick is touched: notes are removed only
 * in Memory. Safe to repeat.
 */
export function stopLearnsOfDeletedLocked(agentIdRaw: string, conversationId: string, taken: readonly string[]): void {
	if (isSharedServer()) return;
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	for (const id of [conversationId, ...taken]) {
		stopLearn(agentId, id);
		fs.rmSync(journalPath(agentId, id), { force: true });
	}
}

/**
 * Her message a learn read was edited away: the notes that learn wrote or took out from the part holding it are undone,
 * row by row, the changes from that part still waiting for her pick are withdrawn, the part's entries are unmarked, and
 * what is left of it is learned again by a paid learn with no line. A message no learn read, one whose learn her Undo
 * took back, or one whose part left nothing that can come out now starts nothing. Resolves once the learn again has
 * been asked for.
 */
export async function learnAgainAfterEdit(agentIdRaw: string, conversationId: string, entryId: string): Promise<void> {
	if (isSharedServer()) return;
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	const save = readChangeSaves(createPersistentAgentInstance(agentId)).reverse().find((candidate) => candidate.kind === "chat-learn" && candidate.record?.conversationId === conversationId && partHolding(candidate.record, entryId));
	const heldHere = (readJournal(agentId, conversationId).heldFrom ?? []).filter((held) => held.entryIds.includes(entryId));
	if (!save && heldHere.length === 0) return;
	const holding = save ? partHolding(save.record, entryId)! : { entryIds: [], removed: [] };
	const part = [...new Set([...holding.entryIds, ...heldHere.flatMap((held) => held.entryIds)])];
	const inPart = new Set(holding.entryIds);
	const removedHere = new Set(holding.removed);
	const asked = await withRoomSaveLock(agentId, () => {
		const thread = getPersistentAgentThread(agentId, conversationId);
		if (!thread || thread.state === "closed" || thread.runtime.kind !== "pi-session-jsonl") return false;
		const instance = createPersistentAgentInstance(agentId);
		const sessionFile = instance.resolveRootRelativePath(thread.runtime.sessionFileRelPath, "persistent-agent Pi session path");
		const edits = readChangeSaves(instance).filter((candidate) => candidate.kind === "memory-edit").map((candidate) => candidate.record);
		// Her Undo took the whole learn back, and that stretch is never learned again.
		if (save && edits.some((record) => record?.kind === "undo" && record.undoneSaveId === save.saveId && record.undoneNote === undefined)) return false;
		const undone = undoneRowsOf(edits);
		const rows = (save?.changes ?? []).filter((row) => row.what === "note" && (removedHere.has(row.id) || (row.after !== null && parseNoteParts(row.after.entry.parts).some((range) => range.conversationId === conversationId && (inPart.has(range.first) || inPart.has(range.last))))));
		let undoneNow = 0;
		for (const row of rows) {
			if (undone.rows.has(undoneRowKey(save!.saveId, row.id))) continue;
			try {
				undoMemorySave(agentId, save!.saveId, new Date(), { note: row.id, relearn: true });
				undoneNow += 1;
			} catch { /* a note she changed since stays as it is now; a Memorize or Review at work refuses every row */ }
		}
		// What still waits for her pick from the part rested on her old words.
		const waiting = readHeldChanges(agentId).filter((change) => heldHere.some((held) => held.runId === change.runId && held.noteId === change.noteId));
		if (waiting.length > 0) eraseHeldChangesLocked(agentId, { ids: new Set(waiting.map((change) => change.id)) });
		// Nothing the part left came out now (taken back or picked before, changed by her, or refused while a Memorize or
		// Review works): the part stays learned once, and nothing of it is learned again.
		if (waiting.length === 0 && (rows.length > 0 ? undoneNow === 0 : !save)) return false;
		removeLearnedEntriesLocked(sessionFile, part);
		const file = readJournal(agentId, conversationId);
		writeJournal(agentId, conversationId, { ...file, relearn: [...new Set([...(file.relearn ?? []), ...part])] });
		return true;
	});
	if (asked) requestLearn(agentId, conversationId, "edit");
}

/**
 * A call the provider never took, so nothing was paid: out of reach, or refused as busy, or a connection that never
 * opened. A stall, a timeout or a connection dropped during the answer may have been paid for, and counts.
 */
export function notTaken(failure: ModelFailure, error: unknown): boolean {
	if (failure.cause === "unreachable") return true;
	if (failure.cause !== "busy") return false;
	if (failure.detail === "connection") return connectionNeverOpened(failureWords(error));
	return failure.detail !== "stalled" && failure.detail !== "timed-out";
}

/** Refusals of the model named, not of the sign-in or the provider. */
const NOT_THIS_MODEL: ReadonlySet<string> = new Set(["not-offered", "not-on-account", "region-or-plan"]);

/** The parts of a learn's record that held the entry: their entries, and the notes they took out or ticked off. */
function partHolding(record: any, entryId: string): { entryIds: string[]; removed: string[] } | undefined {
	const parts: unknown = record?.run?.parts;
	if (!Array.isArray(parts)) return undefined;
	// A long message is read in several parts.
	const found = parts.filter((part) => Array.isArray(part?.entryIds) && part.entryIds.includes(entryId));
	const ids = (list: unknown) => (Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : []);
	return found.length > 0 ? { entryIds: [...new Set(found.flatMap((part) => ids(part.entryIds)))], removed: found.flatMap((part) => ids(part.removed)) } : undefined;
}

/** Smokes only: resolves once every learn asked so far has ended. */
export async function learnsSettledForTests(): Promise<void> {
	while (asked.size > 0) await learnSlot.then(() => new Promise((resolve) => setImmediate(resolve)));
}

export function memoryRunWorks(agentId: string, conversationId: string): boolean {
	return hasActiveAbsorbRun(agentId) || hasActiveReviewRun(agentId) || getRememberGeneration(agentId, conversationId) !== null;
}

// --- a learn ---------------------------------------------------------------------

/** A learn ended where nothing more is paid or saved: Memory went off, the model can't be reached, or it was stopped. */
class LearnPaused extends Error {}
/** The chat's model is now another than the learn's, or none that can run: nothing more of the learn goes to its model. */
class LearnModelMoved extends LearnPaused {}

/**
 * Moves a learn to the chat's model as it is now: the parts its old model answered stay, so none is paid for twice,
 * and only what still waits goes to the new one, a waiting part its window can't hold cut again to fit. False when
 * what learning may read can't be told now: the learn then waits as it is.
 */
function moveLearn(agentId: string, conversationId: string, learn: LearnJournal, lock: PersistentAgentModelLock): boolean {
	const read = readChat(agentId, conversationId);
	if (!read) return false;
	const most = callSizes(lock).part;
	learn.parts = learn.parts.flatMap((part) => partsThatFit(part, read, most));
	learn.model = lock;
	return true;
}

/** Whether the person wrote in the room since the update, in this conversation or in the one open now. */
function backSinceUpdate(agentId: string, conversationId: string): boolean {
	const open = openConversation(agentId)?.threadId;
	return answeredSinceUpdate(agentId, conversationId) || (!!open && open !== conversationId && answeredSinceUpdate(agentId, open));
}

async function learnOnce(agentId: string, conversationId: string, trigger: LearnTrigger, stillDue?: () => boolean): Promise<void> {
	// Checked again once its turn comes: the chat may have moved on while it waited.
	if (!memoryOn(agentId) || memoryRunWorks(agentId, conversationId) || (stillDue && !stillDue())) return;
	// Its save would be refused while a note's Forget waits, so it stops before anything is paid. A chat's delete that
	// waits, or a delete of messages, goes first too: its words may still be in the room's files. The journal stays for a
	// later learn. A note's Forget raises the room's change count, and so does each try of a delete of messages that still
	// owes more than a copy; one that owes only a copy raises it no more, but stops the learn here all the same.
	const roomDir = createPersistentAgentInstance(agentId).rootDir;
	settleRoom(agentId);
	refuseWhileForgetWaits(roomDir);
	if ((["forget", "forget-messages"] as const).some((kind) => fs.existsSync(commitIntentPath(roomDir, kind)))) return;
	let file = readJournal(agentId, conversationId);
	let learn = file.learn;
	// One an older version left half done goes on only once the person wrote in the room again, or asked for it.
	if (learn && !learn.waitsForPerson && (trigger === "resume" || trigger === "mark" || trigger === "quiet") && !backSinceUpdate(agentId, conversationId)) return;
	// A cut learn, too, runs on the chat's model as it is now.
	const model = learnModelOf(agentId, conversationId);
	if (!model.lock) return;
	if (learn && learn.parts.some((part) => part.state === "waiting") && !persistentAgentModelLocksEqual(learn.model, model.lock)) {
		// What still waits never goes to the model it started on once the chat runs on another.
		if (!moveLearn(agentId, conversationId, learn, model.lock)) return;
		file = { ...file, learn };
		writeJournal(agentId, conversationId, file);
	}
	if (!learn) {
		if (trigger === "resume") return;
		// A scheduled run's answer asks for this learn as well, and it is no word of the person's: what only an older version
		// answered still waits for that.
		if (trigger === "mark" && !answeredSinceUpdate(agentId, conversationId)) return;
		const read = readChat(agentId, conversationId);
		if (!read) return;
		await takeBackConfidence(agentId, conversationId, read);
		if (read.summaryFromBefore && !summaryFromBeforeKept(agentId, conversationId)) {
			const lock = model.lock;
			await withRoomSaveLock(agentId, () => {
				// A Forget may have come first: the summary is the one the chat holds now, if it is still there.
				settleRoom(agentId);
				refuseWhileForgetWaits(roomDir);
				const summary = fs.existsSync(commitIntentPath(roomDir, "forget")) ? null : readChat(agentId, conversationId)?.summaryFromBefore;
				if (summary) keepSummaryFromBeforeLocked(agentId, conversationId, lock, summary);
			});
			// Nothing read before the wait is used after it, and a learn no longer due (a stopped pick's) starts no call.
			return learnOnce(agentId, conversationId, trigger, stillDue);
		}
		let rows: ChatRow[];
		const again = file.again && Array.isArray(file.again.entryIds) ? new Set(file.again.entryIds) : null;
		if (again) rows = read.rows.filter((row) => again.has(row.entryId));
		else if (trigger === "edit") {
			const again = new Set(file.relearn ?? []);
			rows = read.rows.filter((row) => again.has(row.entryId));
		} else if (trigger === "mark" && read.fromBefore?.length) {
			// The chat from before goes by itself and waits for no mark: what she says now is learned as always.
			rows = read.fromBefore;
		} else if (trigger === "mark") {
			const numbers = markOf(agentId, conversationId);
			if (!numbers) return;
			rows = read.rows.reduce((sum, row) => sum + rowTokens(row), 0) < numbers.mark ? [] : rowsToRead(read.rows, trigger, numbers.keptTail);
			const owed = rowsTheCutWaitsFor(read, numbers);
			if (owed.length > rows.length) rows = owed;
		} else rows = rowsToRead(read.rows, trigger, 0);
		if (rows.length === 0) {
			// What an edit or her removal left to learn again was learned meanwhile by another learn: nothing waits any more.
			if (again) writeJournal(agentId, conversationId, { ...file, again: undefined });
			else if (trigger === "edit" && file.relearn?.length) writeJournal(agentId, conversationId, { ...file, relearn: [] });
			return;
		}
		// Read before memory is: a Forget between the two moves the count past what the learn holds.
		const changeCount = roomChangeCountAtStart(agentId);
		const load = loadMemoryDocument(agentId, { migrate: "in-memory" });
		const now = new Date();
		learn = {
			learnId: `chat-learn_${now.getTime().toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
			trigger: again ? file.again!.trigger : trigger,
			startedAt: now.toISOString(),
			readAt: now.toISOString(),
			changeCount,
			model: model.lock,
			sourceL1b: renderMemoryDocument(load.doc, "storage"),
			parts: partsOf(rows, callSizes(model.lock).part, notesSensitiveSince(agentId)).map((part) => ({ ...part, state: "waiting", tries: 0, halfTries: [0, 0] })),
			waitsForPerson: true,
		};
		writeJournal(agentId, conversationId, { ...file, learn, ...(again ? { again: undefined } : trigger === "edit" ? { relearn: [] } : {}) });
	}

	const working = learn;
	let moved = false;
	try {
		await withLearnStop(agentId, conversationId, async (signal) => {
			for (const [index, part] of working.parts.entries()) {
				if (part.state !== "waiting") continue;
				await learnPart(agentId, conversationId, working, index, signal);
			}
			await saveLearn(agentId, conversationId, working, signal);
		});
	} catch (error) {
		if (!(error instanceof LearnPaused)) throw error;
		moved = error instanceof LearnModelMoved;
	}
	// The chat moved to another model while it worked: it goes on with that one, its parts answered so far kept.
	if (moved) await learnOnce(agentId, conversationId, "resume", stillDue);
}

/**
 * "That stays between us" may come once the message it means is noted. Its notes then go back, each as with Undo on it:
 * one it added goes to the bin, one it changed says what it said before, and the chat's line says so. A note the person
 * changed since stays. Where notes can't be changed now the learn waits, so the message is read again.
 */
async function takeBackConfidence(agentId: string, conversationId: string, read: ChatRead): Promise<void> {
	const [says, next] = read.rows.filter((row) => row.who === "person");
	// Written as a reply, it means the message it replies to, however far back.
	const replies = says ? repliesIn(says.text) : [];
	const told = replies.length > 0 ? read.learnedAsks.filter((row) => meantBy(replies, row.typed ?? "")).at(-1) : read.learnedAsks.at(-1);
	if (!says || !told || !meansTheOneBefore(says.typed ?? "") || asksToKeep(told.typed ?? "") || asksToKeepTheOneBefore(next?.typed ?? "")) return;
	if (replies.length === 0 && read.personAt.filter((at) => at < says.at).at(-1) !== told.at) return;
	let tookBack = false;
	await withRoomSaveLock(agentId, () => {
		const saves = readChangeSaves(createPersistentAgentInstance(agentId), told.ts);
		const undone = undoneRowsOf(saves.filter((save) => save.kind === "memory-edit").map((save) => save.record));
		const others = read.learnedAsks.filter((row) => row !== told).map((row) => row.typed ?? "");
		for (const save of [...saves].reverse()) {
			if (save.kind !== "chat-learn" || save.record?.conversationId !== conversationId || !partHolding(save.record, told.entryId)) continue;
			for (const row of save.changes ?? []) {
				if (row.what !== "note" || !row.after || undone.rows.has(undoneRowKey(save.saveId, row.id))) continue;
				const onIt = parseNoteParts(row.after.entry.parts).some((range) => range.conversationId === conversationId && range.first === told.entryId);
				if (!onIt && !tellsConfidence(row.after.entry.text, [told.typed ?? ""], others)) continue;
				try {
					undoMemorySave(agentId, save.saveId, new Date(), { note: row.id, inConfidence: true });
					tookBack = true;
				} catch (error) {
					if (!["memory_undo_changed_since", "memory_undo_done", "memory_undo_row", "memory_undo_forgotten"].includes((error as { code?: string })?.code ?? "")) throw error;
				}
			}
		}
	});
	if (tookBack) tellMemoryChanged(agentId);
}

/** Memory on and the learn not stopped, before anything is paid or saved. */
function stillOn(agentId: string, signal: AbortSignal): void {
	if (signal.aborted || !memoryOn(agentId)) throw new LearnPaused("learning paused");
}

/** The part's rows as the chat now holds them: a message forgotten or marked since is gone from it. */
function partRows(read: ChatRead, part: JournalPart): ChatRow[] {
	const wanted = new Set(part.entryIds);
	const rows = read.rows.filter((row) => wanted.has(row.entryId));
	const piece = part.piece;
	return piece ? rows.map((row) => ({ ...row, text: row.text.slice(...piece) })) : rows;
}

/** A waiting part cut for a larger window, cut again to fit; its paid tries count on. One whose half tries have begun is never cut again: it would buy more. */
function partsThatFit(part: JournalPart, read: ChatRead, most: number): JournalPart[] {
	const rows = partRows(read, part);
	if (part.state !== "waiting" || part.halfTries.some(Boolean) || rows.reduce((sum, row) => sum + rowTokens(row), 0) <= most) return [part];
	// A piece's own pieces count from where it began in the message.
	const from = part.piece?.[0] ?? 0;
	return partsOf(rows, most).map(({ entryIds, piece }) => ({
		entryIds,
		...(piece ? { piece: [piece[0] + from, piece[1] + from] as [number, number] } : part.piece ? { piece: part.piece } : {}),
		state: "waiting",
		tries: part.tries,
		halfTries: [0, 0],
	}));
}

/** Memory as this learn has left it so far: its finished parts replayed onto memory as it read it. */
function workingDoc(agentId: string, conversationId: string, learn: LearnJournal, read: ChatRead, upTo = learn.parts.length, hersSince?: ReadonlySet<string>, gone?: ReadonlySet<string>): ReturnType<typeof replayParts> {
	return replayParts(agentId, conversationId, learn, read, learn.parts.slice(0, upTo), hersSince, gone);
}

async function learnPart(agentId: string, conversationId: string, learn: LearnJournal, index: number, signal: AbortSignal): Promise<void> {
	const part = learn.parts[index];
	const read = readChat(agentId, conversationId);
	if (!read) throw new LearnPaused("what learning may read can't be told now");
	const rows = partRows(read, part);
	if (rows.length === 0) {
		part.state = "done";
		part.ops = [];
		keepLearn(agentId, conversationId, learn, signal);
		return;
	}
	const working = workingDoc(agentId, conversationId, learn, read, index).doc;
	const notes: LearnNoteInView[] = working.topics.flatMap((topic) => topic.entries.map((entry) => ({ id: entry.id, topic: topic.title, text: entry.status === "done" ? doneMarked(entry.text) : entry.text, ...(broughtFrom(entry) ? { broughtFrom: broughtFrom(entry)! } : {}) })));
	const topics = [...new Set(notes.map((note) => note.topic))];
	// Her open items are shown in every call, so the one a part shows done is ticked. So are her ways of working: one is
	// changed in its place, and only here, where the reply's words for it are judged.
	const ways = new Map(working.topics.flatMap((topic) => topic.entries.filter((entry) => isWay(topic.title, entry)).map((entry) => [entry.id, entry.text] as const)));
	const openIds = new Set(working.topics.flatMap((topic) => topic.entries.filter((entry) => ways.has(entry.id) || (entry.kind === "item" && entry.status !== "done")).map((entry) => entry.id)));
	const open = notes.filter((note) => openIds.has(note.id));

	const sizes = callSizes(learn.model);
	// A part asked again once a try of it failed thinks low where the model's default thinking may have spent the reply
	// limit (memoryThinking); its first try keeps the default, which holds to-dos to her own asks better.
	const thinkingAgain = (again: boolean) => (again ? memoryThinking(learn.model) : undefined);
	const call = async (slice: ChatRow[], again: boolean): Promise<JournalOp[]> => {
		const items = slice.map((row, i) => itemOf(row, `M${i + 1}`));
		// A call is one sitting: with a minute between each two sentences, "No, that was my daughter" no longer took back the one before.
		let callAt = "";
		slice.forEach((row, i) => {
			if (row.who === "person") callAt = !row.spoken ? "" : callAt.slice(0, 10) === items[i].at.slice(0, 10) ? callAt : items[i].at;
			if (callAt) items[i].at = callAt;
		});
		// "Please note that" may ask for what was told in confidence just before, which the learn at that answer passed over.
		const firstHers = slice.findIndex((row) => row.who === "person");
		const now = read.rows[0]?.entryId === slice[0]?.entryId && firstHers >= 0 ? askedForNow(slice[firstHers].typed ?? "", read.learnedAsks.map((row) => row.typed ?? ""), repliesIn(slice[firstHers].text)) : null;
		const typedOf = (row: ChatRow, i: number) => (now !== null && i === firstHers ? now : row.typed);
		if (now !== null) items[firstHers].text = now;
		// What was told in confidence never reaches the call, nor what the room answered to it.
		const confidences = confidencesIn(slice.map((row, i) => ({ ref: `M${i + 1}`, who: row.who, text: items[i].text, typed: typedOf(row, i) })), writtenAfter(read, slice));
		items.forEach((item, i) => {
			item.text = confidences.shown.get(item.ref)?.text ?? item.text;
			if (item.who === "person") item.text = quotesRead(item.text, slice[i]);
		});
		// With nothing else said there is nothing to ask.
		if (items.some((item) => item.text === CONFIDENCE_MARK) && items.every((item) => item.who === "assistant" || item.text === CONFIDENCE_MARK)) {
			if (confidences.promised) part.unkept = true;
			return [];
		}
		const byRef = new Map(items.map((item, i) => [item.ref, slice[i].entryId]));
		// Her asks to forget that a later part reads go below this one too, so the rule on them holds for what she said
		// here. They take at most half the notes' share, cut where it ends, so the call still fits; their refs name no source.
		const last = Math.max(...slice.map((row) => read.rows.findIndex((each) => each.entryId === row.entryId)));
		const share = Math.floor(sizes.notes / 2);
		let left = share;
		const later: LearnChatItem[] = [];
		for (const row of read.rows.slice(last + 1)) {
			if ((!row.asksToForget && !(row.who === "person" && asksToForgetTold(row.typed ?? "").length > 0)) || left <= 0) continue;
			const item = itemOf({ ...row, text: quotesRead(row.text, row) }, `L${later.length + 1}`);
			const cost = learnItemTokens(item);
			later.push(cost <= left ? item : { ...item, text: item.text.slice(0, left * 4) });
			left -= cost;
		}
		const laterTokens = share - Math.max(0, left);
		// One call, with no patience behind it: each call is a try the ladder counts, and Memory is asked again before
		// the next one. The model's module is loaded here, not at the top: it reaches the server app's start, and Forget
		// loads this module, so a load at the top would make every room store wait on the app's start (server-app.ts).
		const { resolveAbsorbModel, runIsolatedLifecycleWorker } = await import("./ai-profile-models.js");
		const said = slice.map((row, i) => ({ ref: `M${i + 1}`, who: row.who, text: items[i].text, ...(row.typed === undefined ? {} : { typed: confidences.shown.get(`M${i + 1}`)?.typed ?? typedOf(row, i) }), ...(row.spoken ? { spoken: true as const } : {}) }));
		const before = askedBefore(said, sinceTakenOut(agentId, read.learnedAsks));
		const taken = takenOutSince(agentId, Math.min(...slice.map((row) => row.ts)), new Set(notes.map((note) => note.id))).concat(toldOfForgotten(placesForgotten(agentId), slice));
		const first = read.rows.findIndex((row) => row.entryId === slice[0]?.entryId);
		const doneNow = new Set(learn.parts.filter((each) => each.state === "done").flatMap((each) => each.entryIds));
		// Nothing from before she last took something out, and nothing where this part or a later one asks to forget.
		const earlier = read.rows.some(forgets) ? [] : [...read.readBefore, ...read.rows.slice(0, Math.max(0, first)).filter((row) => doneNow.has(row.entryId))];
		const asks = [justBeforeText(sinceTakenOut(agentId, earlier), slice.find((row) => row.who === "person")?.typed ?? ""), askedBeforeText(before.map((row) => ({ at: row.ts ? localDay(row.ts) : "", typed: row.typed ?? "" }))), takenOutText(taken, localMinute), askedAsSaidText(later.length > 0 || slice.some(forgets) ? [] : said)].filter(Boolean).join("\n\n");
		const shown = new Set(chatLearnNotes(open, notes.filter((note) => !open.includes(note)), items, Math.max(0, sizes.notes - laterTokens - estimateTokens(asks))));
		const hidden = notes.filter((note) => !shown.has(note) && !openIds.has(note.id));
		// Turned on since, it holds for no message of before.
		const since = notesSensitiveSince(agentId);
		const sensitive = since !== null && slice.every((row) => row.ts >= since);
		const result = await runIsolatedLifecycleWorker(learnPrompt(sensitive ? CHAT_LEARN_RULES_SENSITIVE : CHAT_LEARN_RULES, items, [...shown], topics, later, hidden.length > 0, asks, roomLine(roomNameOf(agentId), names?.name ?? "", items.some((item) => item.who === "read"))), learn.model, resolveAbsorbModel, "chat learn worker", learnTrigger(items), "the learn worker produced no text", { agent: agentId, kind: "upkeep" }, { signal, maxTokens: sizes.reply, callKind: "chat-learn", ...(thinkingAgain(again) ? { thinkingLevel: thinkingAgain(again) } : {}) });
		const reply = readLearnOps(result.text);
		if (reply.unreadable) throw new Error("the learn's reply could not be read");
		// A note written in a form nobody can read is asked for once more; on the last ask, what can be read counts.
		if (reply.malformed > 0 && !again) throw new Error("some of the learn's notes could not be read");
		// An old value the person put right further down in this very part is no note.
		const right = withoutPutRight(reply.ops, said);
		reply.ops = caught("put right further down", reply.ops, right.ops);
		// Beside a matter they asked to have forgotten altogether, what they told after it stays.
		const whole = slice.map((row, i) => ({ ref: `M${i + 1}`, who: row.who, text: row.text, ...(row.typed === undefined ? {} : { typed: row.typed }) }));
		const gone = askedGone(whole, { forgetRan: new Set(slice.flatMap((row, i) => (row.asksToForget ? [`M${i + 1}`] : []))), after: writtenAfter(read, slice), notes: notes.map((note) => note.text) });
		// A note may say "Odile" alone: the message it comes from tells which one.
		// Loaded here: at the top it would load in a circle.
		const wordsOfNotes = gone.length === 0 ? null : (await import("./note-message.js")).messageWordsOfNotes;
		const heldIn = new Map(working.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry] as const)));
		const known: Array<LearnNoteInView & { from?: () => string; goesToo?: true; rest?: string }> = notes.map((note) => ({ ...note }));
		if (wordsOfNotes) {
			const placeOf = new Map(read.branch.map((entry, at) => [entry.id, at]));
			const rows = known.flatMap((note) => { const entry = heldIn.get(note.id); return entry ? [{ note, entry, words: learnedWordsOf(conversationId, read, placeOf, entry.parts) }] : []; });
			const elsewhere = rows.filter((row) => !row.words);
			try {
				const theirs = wordsOfNotes(agentId, elsewhere.map((row) => row.entry));
				for (const [at, row] of elsewhere.entries()) row.words = theirs[at]!;
			} catch {
				// A part of the chat that can't be read: the notes that say the name go all the same.
			}
			for (const row of rows) row.note.from = () => row.words;
		}
		// Those that don't name it, told in one message with it: the AI says which are on it too.
		const withIt = toldWithIt(reply.ops, gone, whole, known);
		if (withIt.length > 0) {
			const verdicts = settledVerdicts(withIt, toldWithItVerdicts(withIt, part.withItAsked ? null : await askOnceMore("withItAsked", toldWithItPrompt(withIt), TOLD_WITH_IT_TRIGGER)), gone);
			const restOf = (id: string) => { const verdict = verdicts.get(id); return typeof verdict === "object" ? verdict.rest : undefined; };
			for (const note of known) {
				if (verdicts.get(note.id) === "goes") note.goesToo = true;
				const rest = restOf(note.id);
				if (rest !== undefined) note.rest = rest;
			}
			reply.ops = reply.ops.flatMap((op, n) => (verdicts.get(newId(n)) === "goes" ? [] : [op.op === "add" ? { ...op, text: restOf(newId(n)) ?? op.text } : op]));
			part.keptBeside = [...verdicts].flatMap(([id, verdict]) => (verdict === "unclear" && heldIn.has(id) ? [id] : []));
		}
		// A note already in memory goes only after the person was shown it and said yes, which the room's own step asks
		// (persistent-room-forget-tool.ts): here the ones the ask seems to mean stay, and the chat's line names them.
		const others = new Set(notesLeft(known, gone).map((note) => note.id));
		const meant = known.filter((note) => !others.has(note.id)).map((note) => note.id);
		if (meant.length > 0) part.keptBeside = [...new Set([...(part.keptBeside ?? []), ...meant])];
		const after = toldAfterGone(reply.ops, gone, whole, []);
		reply.ops = caught("told after a forget", reply.ops, after.ops);
		// A standing order in plain words that the reply passed over is a way all the same, by code.
		const lastForget = said.reduce((last, item, at) => (item.who === "person" && asksToForget(item.typed ?? "") ? at : last), -1);
		const touched = waysTouched(reply.ops, said, ways);
		const passedOverWays = later.length === 0 ? waysPassedOver(said.slice(lastForget + 1), ways, touched) : [];
		const askedWays = [...touched, ...passedOverWays];
		const readsNow = waysNow(askedWays, askedWays.length === 0 || part.waysAsked ? null : await askOnceMore("waysAsked", wayNowPrompt(askedWays), WAY_NOW_TRIGGER));
		const takenBack = caught("a wish taken back in passing", [], passedOverOps(passedOverWays, readsNow));
		reply.ops = [...takenBack, ...reply.ops.filter((op) => !("id" in op) || !takenBack.some((each) => "id" in each && each.id === op.id))];
		// What they only told of themselves may have ended a rule that no word of theirs names.
		const unsettled = later.length === 0 ? waysUnsettled(ways, readsNow) : new Map<string, string>(), toldSince = unsettled.size > 0 ? toldOfThemselves(said.slice(lastForget + 1)) : [];
		const outgrown = outgrownDoubts(waysOutgrown(unsettled, toldSince.length === 0 || part.waysOutgrown ? null : await askOnceMore("waysOutgrown", waysOutgrownPrompt(unsettled, toldSince), WAYS_OUTGROWN_TRIGGER)), said, ways, (text) => !sensitive && statesSensitive(text));
		const heard = { ways, askedBefore: before.map((row) => row.typed ?? ""), now: readsNow, isPrivate: (text: string) => !sensitive && statesSensitive(text) };
		// What code can't tell to be right, or to be the person's own wish, is looked at once more. With a "no" both sentences stand.
		const doubts = new Map<string, DoubtedWay>();
		waysJudged(reply.ops, said, { ...heard, doubted: (way) => doubts.set(way.id, way) });
		const doubted = [...outgrown, ...[...doubts.values()].filter((way) => !outgrown.some((each) => each.id === way.id))];
		const rulesRight = waysRight(doubted, doubted.length === 0 || part.waysChecked ? null : await askOnceMore("waysChecked", wayRightPrompt(doubted), WAY_RIGHT_TRIGGER));
		const askedOf = { ...heard, right: rulesRight };
		const over = caught("a wish that no longer fits", [], outgrownOps(outgrown, rulesRight));
		reply.ops = withoutOutgrown(reply.ops, over, outgrown);
		const plain = later.length === 0 ? caught("a plain wish", [], plainWishes(said.slice(lastForget + 1), reply.ops, [...ways.values(), ...taken.map((note) => note.text)], waysJudged(reply.ops, said, askedOf))) : [];
		const listed = later.length === 0 ? caught("rules in a list", [], listedWays(said.slice(lastForget + 1), ways, taken.map((note) => note.text))) : [];
		const isWay = new Set([...plain, ...listed].flatMap((op) => op.sources));
		// What they only told, and what the room said it noted, is asked for once more where no note came of it.
		const leftOut = (typed: string) => !sensitive && !mayAskToKeep(typed) && statesSensitive(typed);
		const passedOver = toldNotNoted(said.map((item, i) => ({ ...item, at: items[i].at })), reply.ops, { forgetsLater: later.length > 0, atOnce: learn.trigger === "now", leftOut, keepsTheOneBefore: asksToKeepTheOneBefore, corrections: [...right.corrections, ...after.again] }).filter((each) => !isWay.has(each.ref));
		const under = later.length > 0 ? [] : toldUnderAPaste(said, reply.ops, notes.map((note) => note.text), leftOut).filter((each) => !isWay.has(each.ref));
		// Where the room said "noted" to such a message, its own word is asked for without the text above it all the same.
		const told = [...under.map((each) => ({ ...each, promised: passedOver.some((other) => other.ref === each.ref && other.promised), ...(passedOver.some((other) => other.ref === each.ref && other.wanted) ? { wanted: true as const } : {}) })), ...passedOver.filter((each) => !under.some((other) => other.ref === each.ref))];
		const halves = told.length === 0 && later.length === 0 ? halfNoted(said, reply.ops, notes.map((note) => note.text)) : [];
		if (halves.length > 0 && !part.toldAsked) {
			const again = await askOnceMore("toldAsked", toldPrompt(halves, said.map((item, i) => ({ ...item, at: items[i].at })), [], topics, sensitive), TOLD_TRIGGER);
			const whole = again === null ? [] : toldOps(halves, readLearnOps(again).ops);
			if (whole.length > 0) reply.ops = caught("half of it noted", reply.ops, [...withoutHalves(reply.ops, halves, whole), ...whole]);
		}
		if (told.length > 0 && !part.toldAsked) {
			const written = reply.ops.flatMap((op, i) => ("text" in op ? [{ id: `new-${i + 1}`, topic: op.op === "add" ? op.topic : "", text: op.text }] : []));
			const again = await askOnceMore("toldAsked", toldPrompt(told, said.map((item, i) => ({ ...item, at: items[i].at })), [...written, ...matchedNotes(notesLeft(known, gone), items.filter((item) => told.some((each) => each.ref === item.ref)), TOLD_NOTES_TOKENS)], topics, sensitive), TOLD_TRIGGER);
			if (again !== null) reply.ops.push(...caught("told, not noted", [], withoutPutRight(toldOps(told, readLearnOps(again).ops, written.map((note) => note.text)), said).ops));
		}
		reply.ops.push(...plain);
		const judged: LearnOp[] = [...over, ...listed.slice(0, Math.max(0, WAYS_MOST - ways.size)), ...waysJudged(reply.ops, said, askedOf).filter((op) => !("text" in op) || !op.way || !listed.some((rule) => op.sources.some((ref) => rule.sources.includes(ref))))];
		// Where the reply's ordinary notes were none: one job's order, a remark on one answer, "don't ask me".
		const ordinary = (ops: readonly LearnOp[]) => ops.flatMap((op) => ("text" in op && !op.way && !(op.op === "add" ? isWaysTopic(op.topic) : ways.has(op.id)) ? [op.text] : []));
		caught("a rule nobody gave", ordinary(reply.ops), ordinary(judged));
		// A way holds the person's own words: none of the asks below, which rewrite notes, is sent one.
		const isJudged = (op: LearnOp) => (op.op === "add" || op.op === "change") && op.way === true;
		const atRef = new Map(items.map((item, i) => [item.ref, slice[i].ts]));
		const typed = items.filter((item) => item.who === "person").map((item) => withoutQuotedWords(item.text));
		const itself = (op: LearnOp): LearnOp => ("text" in op ? { ...op, text: withoutAllRoomsLead(op.text, typed) } : op);
		const typedRefs = new Set(items.flatMap((item) => (item.who === "person" ? [item.ref] : [])));
		let facts = doneOnNotes(judged.filter((op) => !isJudged(op)), notes, (ref) => typedRefs.has(ref));
		const chat = read.branch.flatMap((entry) => (entry.type === "message" ? [entry.message as FileWitness] : entry.type === "custom_message" ? [{ role: "custom", customType: entry.customType, content: entry.content } as FileWitness] : []));
		const fileKnown = (name: string) => notes.some((note) => note.text.toLowerCase().includes(name.toLowerCase())) || fileIsKnown(name, chat, ROOM_STATE_CUSTOM_TYPE);
		const steps: ReadonlyArray<readonly [string, (ops: LearnOp[]) => LearnOp[] | Promise<LearnOp[]>]> = [
			["an old value in another note", (ops) => olderOnce(ops, hidden, items)],
			["still to do", (ops) => doneOnce(ops, said)],
			["too long", shorterOnce],
			["another language", (ops) => rightLanguageOnce(ops, items)],
			["a sum the room made", (ops) => withoutWrongTotals(withoutWrongSumsOfATable(ops, items), items)],
			["a file nobody made", (ops) => withoutFilesNeverMade(ops, fileKnown)],
			["a deed nobody did", (ops) => withoutDeedsNeverDone(ops, deedsLeftUndone(read.branch as readonly BranchEntry[]), (id) => notes.find((note) => note.id === id)?.text)],
			["a word on the note itself", (ops) => withoutAsides(ops, items)],
			["he or she", (ops) => noGuessOnce(ops, items)],
			["a word on the note itself", (ops) => withoutAsides(ops, items)],
			["who somebody is", (ops) => withWhoTheyAre(ops, said)],
			["the person's name", (ops) => withNamesRight(ops, items)],
			["taken out before", (ops) => withoutTakenOut(ops, taken, (ref) => atRef.get(ref))],
		];
		for (const [name, step] of steps) facts = caught(name, facts, await step(facts));
		const noted = [...judged.filter(isJudged).map(itself), ...facts];
		// What they asked to have forgotten altogether becomes no new note, also where the room only said "understood".
		const rowOf = new Map(slice.map((row, i) => [`M${i + 1}`, row]));
		const written = caught("asked to forget", noted, withoutAskedGone(noted, gone, whole, []).filter((op) => op.op !== "add" || op.sources.length === 0 || !bringsBackTheForgotten(op.text, op.sources.flatMap((ref) => rowOf.get(ref) ?? []))));
		const ops = sensitive ? written : caught("sensitive", written, withoutSensitive(written, said, writtenAfter(read, slice), (id) => notes.find((note) => note.id === id)?.text));
		// A reminder that is set stands under Scheduled. An open item beside it would stay open after the task ran or was
		// deleted. One whose card still waits for a press is nowhere yet: the open item is all there is of it.
		const offered = slice.flatMap((row) => row.tasks ?? []);
		const tasks = offered.filter((task) => task.set || offerFate(agentId, { ...task, mail: false }) !== "waits");
		const typedBy = new Map(said.flatMap((item) => (item.who === "person" ? [[item.ref, item.typed ?? ""] as const] : [])));
		const inRoom = scheduledTasks(agentId);
		const readRefs = new Set(items.flatMap((item) => (item.who === "read" || item.who === "summary" ? [item.ref] : [])));
		const unset = caught("a reminder as a note", ops, withoutRemindersNoted(ops, [...tasks, ...inRoom.map((job) => ({ name: job.name, instructions: job.prompt }))], offered.filter((task) => !tasks.includes(task)), typedBy, readRefs));
		if (promiseUnkept(told, ops) || confidences.promised) part.unkept = true;
		const isTask = (op: LearnOp) => op.op === "add" && op.topic === MEMORY_ACTIVE_ITEMS_TOPIC && tasks.some(({ name }) => holdsWords(op.text, name));
		const elsewhere = items.filter((item) => item.who !== "assistant").map((item) => withoutQuotedWords(item.text));
		const isConfidence = (op: LearnOp) => "text" in op && tellsConfidence(op.text, [...confidences.words, ...quotedInConfidence(slice)], elsewhere);
		// A key's name or a session's end, read on the way: a small AI kept some though its rules say not to.
		const theirs = [roomNameOf(agentId), ...said.filter((item) => item.who === "person").map((item) => item.typed ?? item.text)];
		const inPassing = (op: LearnOp) => op.op === "add" && op.way !== true && isPassingDetail(op.text) && !theirs.some((words) => takesUp(words, op.text));
		const passing = caught("a key in passing", unset, unset.filter((op) => !inPassing(op)));
		// One that waited when it was noted, and was created since, has its item taken off the list.
		const nowSet = itemsNowScheduled(working.topics.flatMap((topic) => (topic.section === "Active Items" ? topic.entries : [])), inRoom).filter((id) => !passing.some((op) => "id" in op && op.id === id));
		const kept = [...caught("a reminder said to be set", passing, withoutSetClaims(passing, offered.filter((task) => !tasks.includes(task)))), ...nowSet.map((id): LearnOp => ({ op: "remove", id, sources: [] }))];
		return caught("in confidence", kept, kept.filter((op) => !isConfidence(op))).filter((op) => !isTask(op)).map(({ ...op }) => {
			if (op.op === "add") delete op.find;
			return { ...op, sources: op.sources.flatMap((ref) => byRef.get(ref) ?? []) };
		});
	};
	const names = personNames(agentId);
	const withNamesRight = (written: LearnOp[], items: readonly LearnChatItem[]): LearnOp[] => {
		const typed = items.filter((item) => item.who === "person").map((item) => withoutQuotedWords(item.text));
		const ops = written.map((op) => ("text" in op ? { ...op, text: withoutAllRoomsLead(op.text, typed) } : op));
		if (!names) return ops;
		// What the person wrote and the older notes tell where an earlier name of theirs is a place or a firm too.
		const beside = [...items.map((item) => item.text), ...notes.map((note) => note.text)];
		const known = [names.name, names.calledBy];
		// Whoever they, or the room's notes, still call by a name the person had before is somebody else.
		const others = [...typed, ...notes.map((note) => note.text)].join("\n").toLowerCase(), now = { ...names, was: names.was.filter((old) => !others.includes(old.toLowerCase())) };
		return ops.map((op) => ("text" in op ? { ...op, text: withNameNow(op.text, now, beside) } : op)).filter((op) => !(op.op === "add" && saysOnlyTheName(op.text, known)));
	};
	/** Any one more ask of the part, as before any call: Memory still on, the chat still on the learn's model, and the ask counted before it is made. */
	const askOnceMore = async (counted: "shortened" | "olderAsked" | "languageAsked" | "genderAsked" | "toldAsked" | "doneAsked" | "withItAsked" | "waysAsked" | "waysOutgrown" | "waysChecked", prompt: string, trigger: string): Promise<string | null> => {
		stillOn(agentId, signal);
		const named = learnModelOf(agentId, conversationId).lock;
		if (!named || !persistentAgentModelLocksEqual(named, learn.model)) throw new LearnModelMoved("the chat runs on another model");
		part[counted] = true;
		keepLearn(agentId, conversationId, learn, signal);
		const { resolveAbsorbModel, runIsolatedLifecycleWorker } = await import("./ai-profile-models.js");
		try {
			return (await runIsolatedLifecycleWorker(prompt, learn.model, resolveAbsorbModel, "chat learn worker", trigger, "the learn worker produced no text", { agent: agentId, kind: "upkeep" }, { signal, maxTokens: sizes.reply, callKind: "chat-learn" })).text;
		} catch (error) {
			if (signal.aborted) throw error;
			console.warn(`[memory-learn] one more ask failed (${counted}): the first notes stay (${errorForLog(error)})`);
			return null;
		}
	};
	/**
	 * Where a new note may give a newer value of a note the call was not shown, or reads like one it was shown but for a
	 * name or a figure, one small ask says which: the older note then changes in place of a second one beside it. No ask
	 * where no such note is found.
	 */
	const olderOnce = async (ops: LearnOp[], hidden: readonly LearnNoteInView[], items: readonly LearnChatItem[]): Promise<LearnOp[]> => {
		if (part.olderAsked) return ops;
		const saidFor = (op: LearnOp) => items.filter((item) => item.who === "person" && op.sources.includes(item.ref)).map((item) => item.text).join("\n");
		const older = withWhatWasSaid(withOldValueLeft(ops, withSameButOne(ops, olderNotesFor(ops, hidden, saidFor), notes.filter((note) => !hidden.includes(note))), notes), (at) => saidFor(ops[at]!));
		if (older.length === 0) return ops;
		const reply = await askOnceMore("olderAsked", olderNotesPrompt(older), OLDER_NOTES_TRIGGER);
		return reply === null ? ops : withOlderNotesChanged(ops, older, reply);
	};
	/** A note that calls something still to do that the person just told as done: one small ask says whether it is the same. */
	const doneOnce = async (ops: LearnOp[], said: Parameters<typeof maybeDone>[2]): Promise<LearnOp[]> => {
		const each = part.doneAsked ? [] : maybeDone(ops, notes, said);
		const reply = each.length === 0 ? null : await askOnceMore("doneAsked", stillToDoPrompt(each), STILL_TO_DO_TRIGGER);
		return reply === null ? ops : withDoneTakenOut(ops, each, reply);
	};
	/**
	 * Notes over the limit are asked for once more, once a part, the ask counted before it is made. What that answer
	 * can't give, or a call that fails, leaves the first answer's notes as they were: nothing cuts a note.
	 */
	const shorterOnce = async (ops: LearnOp[]): Promise<LearnOp[]> => {
		const long = overLimit(ops);
		if (long.length === 0 || part.shortened) return ops;
		const again = await askOnceMore("shortened", shortenPrompt(long.map((at) => (ops[at] as WordsOp).text)), SHORTEN_TRIGGER);
		return again === null ? ops : withShorterNotes(ops, long, again, (id) => notes.find((note) => note.id === id)?.topic, (await import("./memory-summaries-to-notes.js")).rewriteLoses);
	};
	/**
	 * Notes that came in another language than the person writes in, or than the note they change was in, are asked for
	 * once more, by the language's name. The rules ask for it, and AIs that keep every other rule still broke this one.
	 */
	const rightLanguageOnce = async (ops: LearnOp[], items: readonly LearnChatItem[]): Promise<LearnOp[]> => {
		if (part.languageAsked) return ops;
		const foreign = inAnotherLanguage(ops, items.map((item) => ({ ...item, text: withoutQuotedWords(item.text) })), (id) => notes.find((note) => note.id === id)?.text);
		if (foreign.length === 0) return ops;
		const again = await askOnceMore("languageAsked", languagePrompt(foreign.map((each) => ({ text: (ops[each.at] as WordsOp).text, language: each.language }))), LANGUAGE_TRIGGER);
		return again === null ? ops : withoutForeign(withRightLanguage(ops, foreign, again), foreign, items, (ref) => items.some((item) => item.ref === ref && item.who !== "assistant" && (item.who !== "person" || tells(item.text))));
	};
	/** No note guesses that someone is a man or a woman: an English one is put right by code, the others are asked for once more. */
	const noGuessOnce = async (ops: LearnOp[], items: readonly LearnChatItem[]): Promise<LearnOp[]> => {
		const told = { texts: items.filter((item) => item.who !== "assistant").map((item) => withoutQuotedWords(item.text)), names: names ? [names.name, names.calledBy, ...names.was] : [], notes: notes.map((note) => note.text), language: mainLanguage(items.filter((item) => item.who === "person").map((item) => withoutQuotedWords(item.text))) };
		const right = withoutGuessedGender(ops, told);
		const guesses = part.genderAsked ? [] : mayGuessGender(right, told);
		const again = guesses.length === 0 ? null : await askOnceMore("genderAsked", genderPrompt(guesses.map((at) => (right[at] as WordsOp).text)), GENDER_TRIGGER);
		return withoutGuessAtStart(again === null ? right : withSameNotes(right, guesses, again), told);
	};
	/**
	 * One paid try, counted before it is made so a stop during the call never buys another. A call the provider never
	 * took is handed back uncounted and the learn waits for its next trigger; a stop ends it counted.
	 */
	const tryCall = async (slice: ChatRow[], again: boolean, count: (step: 1 | -1) => void): Promise<JournalOp[] | null> => {
		stillOn(agentId, signal);
		// Every call goes to the chat's model at that moment, never one the chat moved away from while the learn worked.
		const named = learnModelOf(agentId, conversationId).lock;
		if (!named || !persistentAgentModelLocksEqual(named, learn.model)) throw new LearnModelMoved("the chat runs on another model");
		count(1);
		keepLearn(agentId, conversationId, learn, signal);
		try {
			return await call(slice, again);
		} catch (error) {
			const failure = classifyModelFailure(error, { signal, provider: learn.model.provider });
			if (failure.cause === "cancelled") throw new LearnPaused("stopped");
			if (notTaken(failure, error)) {
				count(-1);
				keepLearn(agentId, conversationId, learn, signal);
				// The account may not have the AI that takes the notes though the list shows it, and one of another account may be
				// out of reach for a reason the chat's isn't: the chat's own model goes on with the learn.
				const chat = getPersistentAgentThread(agentId, conversationId)?.model;
				if (chat && !persistentAgentModelLocksEqual(chat, learn.model) && (chat.provider !== learn.model.provider || (failure.cause === "unreachable" && NOT_THIS_MODEL.has(failure.detail)))) {
					console.warn(`[memory-learn] ${learn.model.provider}/${learn.model.model} didn't take the notes (${failure.cause}${failure.cause === "unreachable" ? `, ${failure.detail}` : ""}): the chat's own model does`);
					notesModelRefused(learn.model, chat.provider);
					const own = learnModelOf(agentId, conversationId).lock;
					if (own && !persistentAgentModelLocksEqual(own, learn.model)) throw new LearnModelMoved("the notes' model was refused");
				}
				console.warn(`[memory-learn] the learn's model didn't take the call (${failure.cause}): it waits for its next trigger`);
				throw new LearnPaused("model out of reach");
			}
			return null;
		}
	};

	while (part.tries < WHOLE_PART_TRIES) {
		// The tries are counted in the part, so a learn resumed after a pause asks again as it would have.
		const ops = await tryCall(rows, part.tries > 0, (step) => { part.tries += step; });
		if (ops) {
			finishPart(part, ops);
			keepLearn(agentId, conversationId, learn, signal);
			return;
		}
	}
	// Then each half once, whatever the other did: a half that answers keeps what it found, and only the entries of a
	// half that failed are skipped. At most one more paid call per part than the whole tries and the first half.
	const half = Math.max(1, Math.ceil(rows.length / 2));
	const halves = [rows.slice(0, half), rows.slice(half)].filter((slice) => slice.length > 0);
	const halfOps = part.halfOps ?? [null, null];
	part.halfOps = halfOps;
	for (const [h, slice] of halves.entries()) {
		if (halfOps[h] || part.halfTries[h] >= 1) continue;
		const ops = await tryCall(slice, true, (step) => { part.halfTries[h] += step; });
		if (ops) halfOps[h] = ops;
		keepLearn(agentId, conversationId, learn, signal);
	}
	const failed = halves.filter((_, h) => !halfOps[h]);
	if (failed.length === halves.length) {
		part.state = "skipped";
		part.ops = [];
	} else {
		finishPart(part, halfOps.flatMap((ops) => ops ?? []));
		if (failed.length > 0) part.skippedIds = failed.flat().map((row) => row.entryId);
	}
	keepLearn(agentId, conversationId, learn, signal);
}

function finishPart(part: JournalPart, ops: JournalOp[]): void {
	part.state = "done";
	part.ops = ops;
}

/** A stopped learn writes nothing more: Forget may have taken its journal. */
function keepLearn(agentId: string, conversationId: string, learn: LearnJournal, signal: AbortSignal): void {
	if (signal.aborted) throw new LearnPaused("learning stopped");
	const file = readJournal(agentId, conversationId);
	writeJournal(agentId, conversationId, { ...file, learn });
}

/**
 * The journal without this learn: memory as it read it goes, with its parts. What the journal keeps besides is ids
 * only. The chat it read stays unlearned, so the conversation's next learn reads it again.
 */
function dropLearnFromJournal(agentId: string, conversationId: string, learnId: string): void {
	const { learn: _learn, ...file } = readJournal(agentId, conversationId);
	const learnIds = (file.learnIds ?? []).filter((id) => id !== learnId);
	const heldFrom = (file.heldFrom ?? []).filter((held) => held.runId !== learnId);
	writeJournal(agentId, conversationId, { ...file, learnIds: learnIds.length ? learnIds : undefined, heldFrom: heldFrom.length ? heldFrom : undefined });
}

/**
 * Locked. A Forget takes every working or waiting learn of the room: each one stops, and its journal keeps no memory
 * as the learn read it. A learn in another process finds the room's change count moved before it saves. As when it
 * finds that, nothing of it waits for her pick: one a cut stopped after its changes waited, before it noted what they
 * came from, would leave them resting on nothing. A journal that can't be read goes whole; it throws only for one that
 * can't be removed either.
 */
export function dropLearnsForForgetLocked(agentIdRaw: string): void {
	if (isSharedServer()) return;
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	const files = learnFolderFiles(createPersistentAgentInstance(agentId).rootDir);
	const journals = files.filter((name) => name.endsWith(".json")).map((file) => path.basename(file, ".json"));
	// Every learn stops first; then each journal on its own, so one that can't be read leaves the others done.
	for (const conversationId of journals) stopLearn(agentId, conversationId);
	let unread = 0;
	for (const conversationId of journals) {
		let learn: JournalFile["learn"];
		try {
			learn = readJournal(agentId, conversationId).learn;
		} catch {
			// Its learn can't be told apart, so it goes, never to replay: the next learn reads the chat as it then stands.
			// The changes waiting for her pick stay. Only one that can't be removed either is owed.
			try {
				fs.rmSync(journalPath(agentId, conversationId), { force: true });
			} catch {
				unread += 1;
			}
			continue;
		}
		if (!learn) continue;
		try {
			eraseHeldChangesLocked(agentId, { runIds: new Set([learn.learnId]) });
			dropLearnFromJournal(agentId, conversationId, learn.learnId);
		} catch {
			unread += 1;
		}
	}
	// A copy a killed write left of a journal holds memory as its learn read it, its journal there or not.
	for (const journal of new Set(files.map((file) => JOURNAL_LEFT_COPY.exec(file)?.[1]).filter((base): base is string => Boolean(base)))) {
		if (!removeLeftCopies(journal)) throw new Error("a copy of a learn's journal a killed write left can't be removed");
	}
	if (unread) throw new Error(`${unread} learning ${unread === 1 ? "record" : "records"} could not be read yet`);
}

const JOURNAL_LEFT_COPY = /^(.+\.json)\.tmp-\d+-\d+$/;

/**
 * No lock. Every file of the room's learn folder: the journals, one per conversation, and any copy a killed write left
 * of one. None when the folder isn't there; a folder that can't be read throws, so a Forget waits rather than pass it.
 */
export function learnFolderFiles(roomDir: string): string[] {
	const dir = path.join(roomDir, "runtime", "learn");
	try {
		return fs.readdirSync(dir).map((name) => path.join(dir, name));
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw error;
	}
}

// --- the ops, applied --------------------------------------------------------------

interface Replayed {
	doc: MemoryDocument;
	archiveAppend: MemoryArchiveAppend[];
	/** The entries of the parts each note written rests on: the apply may hold its change for her. */
	writtenFrom: Map<string, string[]>;
	/** Notes added, by id; notes changed or taken out; notes marked personal; notes from read text with its kind. */
	added: Set<string>;
	changed: Set<string>;
	personal: Set<string>;
	fromRead: Map<string, ReadKind>;
	/** Notes set beside a note of hers or a pinned one, in its place: this save's budget never moves them out. */
	beside: Set<string>;
	/** The notes each part took out or ticked off, so an edit of its words brings them back. */
	removedOf: Map<JournalPart, string[]>;
	/** The entries of the parts replayed, finished or skipped, still readable. */
	entryIds: string[];
	/** The last of them, by place on the path. */
	lastAt: number;
	/** The entries of the parts skipped, still readable: learned, so never paid for again, and unlearned for the room's cut. */
	skippedIds: string[];
	/** The entries read only to the most a learn takes of one message: unlearned for the room's cut too. */
	cutIds: string[];
	/** New open items not written because every message of hers they rest on is over ITEM_MESSAGE_MOST. */
	itemsFromLong: number;
}

/** The person's next two messages below these rows, as they wrote them. */
function writtenAfter(read: ChatRead, rows: readonly ChatRow[]): string[] {
	const last = Math.max(...rows.map((row) => row.at));
	return read.rows.filter((row) => row.who === "person" && row.at > last).slice(0, 2).map((row) => (row.typed === undefined ? row.text : withReplyBlockOf(row.text, row.typed)));
}

/** "That stays between us" may be written while the call works on the message it means: asked again as the notes are saved. */
function withoutConfidences(ops: readonly JournalOp[], rows: readonly ChatRow[], read: ChatRead): readonly JournalOp[] {
	const { shown, words: told, whole } = confidencesIn(rows.map((row) => ({ ref: row.entryId, who: row.who, text: row.text, ...(row.typed === undefined ? {} : { typed: row.typed }) })), writtenAfter(read, rows));
	const words = [...told, ...quotedInConfidence(rows)];
	if (words.length === 0) return ops;
	const hers = new Set(rows.filter((row) => row.who === "person").map((row) => row.entryId));
	const elsewhere = rows.filter((row) => row.who !== "assistant").map((row) => withoutQuotedWords(shown.get(row.entryId)?.text ?? row.text));
	return ops.filter((op) => {
		if (!("text" in op)) return true;
		const on = (op.sources ?? []).filter((id) => hers.has(id));
		return !(on.length > 0 && on.every((id) => whole.has(id))) && !tellsConfidence(op.text, words, elsewhere);
	});
}

const READ_KINDS: ReadonlySet<string> = new Set(["file", "web", "email", "tool"]);

/** What a part says, by role, for where each note came from: her messages and what the room read. */
function evidenceOf(rows: readonly ChatRow[]): PageEvidence {
	return { typed: rows.flatMap((row) => (row.typed ? [row.typed] : [])), read: rows.flatMap((row) => (row.read ? [{ kind: row.read.kind, source: row.read.source, text: row.text }] : [])) };
}

/**
 * The parts' ops applied, in order, onto memory as the learn read it. An op whose sources are gone from the chat, or
 * that would write a secret, is left out. A pinned note, and one she changed since the learn read it (`hersSince`), is
 * kept from the learn: a change to it is saved as a note of its own beside it, in its topic, and a removal or tick of it
 * is refused. A note she wrote and did not pin goes as any other where her own messages alone say so; on anything else
 * (the room's reply, what it read) it is kept as a pinned one is. Nothing waits for her pick. What the learn meant for a
 * note she took out since (`gone`) is dropped, never set down as a new note.
 */
/**
 * The longest message of hers that can give a new open item, in characters as saved: an item is written only when at
 * least one message of hers it rests on is this short. A longer one is a pasted page (minutes, a mail, a list) whose
 * actions are someone else's: in real chats every to-do of her own came from a message of a few hundred characters,
 * often cited beside the paste that followed it, and every one lifted from a paste rested on pastes alone.
 */
export const ITEM_MESSAGE_MOST = 2_000;

/** What stands around a pasted page, in characters: her own words before it and after it. */
const AROUND_A_PASTE = 300;
const LIST_ASKED = /\b(?:put|add|set|note|write)\b[^.!?\n]{0,120}\b(?:on|to|onto|in)\s+(?:my|the)\s+(?:to-?dos?|to-?do list|list|open items)\b|(?<!\p{L})(?:auf|in)\s+(?:meine|die)\s+(?:liste|to-?do\p{L}*|merkliste|aufgabenliste)(?!\p{L})|(?<!\p{L})sur\s+ma\s+liste|(?<!\p{L})(?:a|en)\s+mi\s+lista|(?<!\p{L})(?:alla|nella)\s+mia\s+lista|(?<!\p{L})(?:à|na)\s+minha\s+lista|(?<!\p{L})op\s+(?:mijn|de)\s+lijst/iu;
const longWords = (text: string) => new Set(text.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
/** Whether one text speaks of what a note is about: a longer word or a figure of it. */
const speaksOf = (words: string, note: string): boolean => { const said = longWords(words); return [...longWords(note)].some((word) => said.has(word)) || (note.match(/\d{2,}/g) ?? []).some((figure) => words.includes(figure)); };
/** Whether a long message asks in her own words, before or after what she pasted, to put this on her list. */
const asksForTheList = (message: string, item: string): boolean => [message.trim().slice(0, AROUND_A_PASTE), message.trim().slice(-AROUND_A_PASTE)].some((edge) => LIST_ASKED.test(edge) && speaksOf(edge, item));

function replayParts(agentId: string, conversationId: string, learn: LearnJournal, read: ChatRead, parts: readonly JournalPart[], hersSince: ReadonlySet<string> = new Set(), gone: ReadonlySet<string> = new Set()): Replayed {
	let doc = parseMemoryDocument(learn.sourceL1b);
	const out: Replayed = { doc, archiveAppend: [], writtenFrom: new Map(), added: new Set(), changed: new Set(), personal: new Set(), fromRead: new Map(), beside: new Set(), removedOf: new Map(), entryIds: [], lastAt: -1, skippedIds: [], cutIds: [], itemsFromLong: 0 };
	// Judged on her whole message, not the piece of it a part read, and on her own words: a handoff or notes in front are not hers.
	const long = new Set(read.rows.filter((row) => (row.typed === undefined ? row.cut || row.text.length > ITEM_MESSAGE_MOST : row.typed.length > ITEM_MESSAGE_MOST)).map((row) => row.entryId));
	const newItemOn = (sources: readonly ChatRow[], item: string) => {
		if (sources.some((row) => row.who === "person" && (!long.has(row.entryId) || asksForTheList(row.typed ?? row.text, item)))) return true;
		out.itemsFromLong += 1;
		return false;
	};
	const savedDate = localDay(Date.parse(learn.startedAt));
	const fromBefore = new Set((read.fromBefore ?? []).map((row) => row.entryId));
	// The notes each ask's forget named, by id, from its saves under the call's key: those its shortening made, and those
	// its Undo brought back. Read from every save, however many came since, and only once an op rests on an ask.
	const asks = new Map(read.rows.filter((row) => row.asksToForget).map((row) => [row.entryId, row.asksToForget!]));
	let namedOf: Map<string, string[]> | undefined;
	const forgetNamed = (source: string): ReadonlySet<string> => {
		const calls = asks.get(source);
		if (!calls) return new Set();
		if (!namedOf) {
			namedOf = new Map();
			for (const record of memoryEditRecordsWhere(agentId, (record) => record.entryOperation === "shorten" || record.entryOperation === "restore")) {
				const key = forgottenRowKeyOfSave(record.requestId);
				if (key) namedOf.set(key, [...(namedOf.get(key) ?? []), ...(record.made ?? [])]);
			}
		}
		return new Set(calls.flatMap((call) => namedOf!.get(forgottenRowKey(conversationId, call)) ?? []));
	};
	for (const part of parts) {
		if (part.state === "waiting") continue;
		const rows = partRows(read, part);
		if (rows.length === 0) continue;
		out.entryIds.push(...rows.map((row) => row.entryId));
		out.cutIds.push(...rows.filter((row) => row.cut).map((row) => row.entryId));
		out.lastAt = Math.max(out.lastAt, ...rows.map((row) => row.at));
		if (part.state === "skipped") {
			out.skippedIds.push(...rows.map((row) => row.entryId));
			continue;
		}
		// A half that failed gives nothing: its entries are skipped, and no op of the other half rests on them.
		const skipped = new Set(part.skippedIds ?? []);
		out.skippedIds.push(...rows.filter((row) => skipped.has(row.entryId)).map((row) => row.entryId));
		// Each part's notes are told apart, for the entries a held change rests on.
		const ofPart = { ...out, added: new Set<string>(), changed: new Set<string>() };
		const applied = applyLearnOps(doc, withoutConfidences((part.ops ?? []).map((op) => ("text" in op ? { ...op, text: withoutWrongTotal(op.text, rows.map((row) => row.text)) } : op)), rows, read), { rows: rows.filter((row) => !skipped.has(row.entryId)), sessionId: learn.learnId, savedDate, conversationId, hersSince, gone, newItemOn, fromBefore, forgetNamed, marksLasting: true }, ofPart);
		doc = applied.doc;
		for (const id of ofPart.added) out.added.add(id);
		for (const id of ofPart.changed) out.changed.add(id);
		for (const id of [...ofPart.added, ...ofPart.changed].filter((id) => !applied.removed.includes(id))) out.writtenFrom.set(id, [...new Set([...(out.writtenFrom.get(id) ?? []), ...part.entryIds])]);
		if (applied.removed.length > 0) out.removedOf.set(part, [...(out.removedOf.get(part) ?? []), ...applied.removed]);
	}
	out.doc = notesOfToday(doc, savedDate, new Set([...hersSince, ...gone]), out.changed);
	return out;
}

/** Notes whose change has come since they were written, saying what holds now (until-then.ts): never one of her own, a pinned one, a way or an open item. */
function notesOfToday(doc: MemoryDocument, today: string, keep: ReadonlySet<string>, changed: Set<string>): MemoryDocument {
	const next = cloneDocument(doc);
	for (const topic of next.topics) {
		if (topic.section === "Active Items" || isWaysTopic(topic.title)) continue;
		for (const entry of topic.entries) {
			if (entry.pinned || entry.origin === "you" || keep.has(entry.id) || holdsSecret(entry.text)) continue;
			const now = withTheDayCome(entry.text, today);
			if (!now) continue;
			Object.assign(entry, { text: now.text, updated: today, ...(entry.learned && entry.learned < now.since ? { learned: now.since } : {}) });
			caught("a day that has come", "", now.text);
			changed.add(entry.id);
		}
	}
	return next;
}

/** What a learn's ops say, from the rows they rest on: the chat's, or a saved summary's (memory-summaries-to-notes.ts). */
export interface LearnOpsInput {
	rows: readonly ChatRow[];
	/** The record the notes name as where they came from: the learn, or the summary. */
	sessionId: string;
	savedDate: string;
	/** The chat the rows are in: the notes keep the parts they came from. None for a summary's rows. */
	conversationId?: string;
	/** A summary's conversation, as far as it can still be read: where its words came from, and the parts it was read from. */
	ground?: { evidence?: PageEvidence; parts?: NotePart[] };
	/** A note whose saved day is no floor for these rows: what it says may be older than they are. */
	noFloor?: (entry: MemoryEntry) => boolean;
	/** A note newer than these rows on its own learned day too, as on a later one: what they say never takes its place. */
	newerOnItsDay?: (area: AreaRow) => boolean;
	hersSince: ReadonlySet<string>;
	gone: ReadonlySet<string>;
	/** Whether a new open item may rest on these rows: the chat learn's own judge. None for a summary's rows. */
	newItemOn?: (sources: readonly ChatRow[], item: string) => boolean;
	/**
	 * The rows of the chat from before the update (ChatRead.fromBefore): what an op resting on them alone puts on the
	 * list is a note under the topic its words fit. What was still to do then stands on
	 * the list already, so a learn of the old chat adds nothing to it.
	 */
	fromBefore?: ReadonlySet<string>;
	/** The call was asked to mark a note lasting (note-taking-rules.ts): the chat learn's. A summary's notes stay facts. */
	marksLasting?: true;
	/** Her messages that asked to forget, each with the notes that forget named (shortened, or brought back by its Undo). */
	forgetNamed?: (source: string) => ReadonlySet<string>;
}

/**
 * One part's ops applied onto `doc`, each judged as replayParts says, into `out`; the ids it took out or ticked off.
 */
export function applyLearnOps(doc: MemoryDocument, ops: readonly JournalOp[], input: LearnOpsInput, out: Pick<Replayed, "archiveAppend" | "added" | "changed" | "personal" | "fromRead" | "beside"> & { besideOf?: Map<string, string> }): { doc: MemoryDocument; removed: string[] } {
	const { rows, savedDate, hersSince, gone } = input;
	const removed: string[] = [];
	const byId = new Map(rows.map((row) => [row.entryId, row]));
	const evidence = input.ground ? input.ground.evidence : evidenceOf(rows);
	const partText = rows.map((row) => row.text).join("\n\n");
	// Her own messages are all an op rests on: what may change a note she wrote. A reply can carry what a read text planted.
	const onHerWord = (sources: readonly string[] | undefined) => !!sources?.length && sources.every((id) => byId.get(id)?.who === "person");
	const keptFromLearn = (entry: MemoryEntry) => entry.pinned || hersSince.has(entry.id);
	// The fold reads a note she changed since as pinned: what it is asked to change there lands beside it.
	const areasOf = (from: MemoryDocument) => listAreas(from).map((area) => {
		if (hersSince.has(area.id)) return { ...area, pinned: true };
		const entry = input.noFloor ? findEntryLocation(from, area.id)?.entry : undefined;
		return entry && input.noFloor!(entry) ? { ...area, from: undefined } : area;
	});
	const sameDay = input.newerOnItsDay ? { newerOnItsDay: input.newerOnItsDay } : {};
	for (const op of ops) {
		// A change with no words of its own changes nothing: an open item's settled steps are the upgrade's to apply.
		if (op.op === "change" && !op.text.trim()) continue;
		// A message asking to forget is never a reason to take out, tick off or change a note that forget named: her Undo
		// of it stands, and the learn never finishes one. Any other note is the learn's to change on that message.
		if (op.op !== "add" && (op.sources ?? []).some((id) => input.forgetNamed?.(id).has(op.id))) continue;
		// Shown the notes their ask would delete, they said no: the learn takes out none on that ask, and changes none of those.
		if (op.op !== "add" && (op.sources ?? []).some((id) => { const no = byId.get(id)?.saidNoTo; return no !== undefined && (op.op === "remove" || no.includes(op.id)); })) continue;
		if (op.op === "remove" || op.op === "done") {
			const found = findEntryLocation(doc, op.id);
			// A note with a secret was shown to the learn masked: it never takes it away.
			if (!found || keptFromLearn(found.entry) || (found.entry.origin === "you" && !onHerWord(op.sources)) || holdsSecret(found.entry.text)) continue;
			const item = found.topic.section === "Active Items";
			// A ticked item is finished: it leaves a week after its tick, never by a learn's op.
			if (item && found.entry.status === "done") continue;
			// A note goes only on her own word: the room's reply can still speak of a forget she asked for long ago.
			// One that names no message of theirs rests on nothing, unless a message of theirs in the part speaks of the note.
			const named = op.sources ?? [];
			const on = named.length > 0 ? named.flatMap((id) => byId.get(id) ?? []) : rows.filter((row) => row.who === "person" && speaksOf(row.typed ?? row.text, found.entry.text));
			if (!item && !(named.length > 0 ? on.length === named.length && on.every((row) => row.who === "person") : on.length > 0)) continue;
			// A small AI names no message with it: their No, and what their forget named, hold all the same.
			if (named.length === 0 && on.some((row) => (row.saidNoTo !== undefined && (op.op === "remove" || row.saidNoTo.includes(op.id))) || input.forgetNamed?.(row.entryId).has(op.id))) continue;
			// Nor on an ask to forget that the room has met without it (ask-met-in-chat.ts).
			if (op.op === "remove" && !("asked" in op && op.asked) && onlyOnAnAskMet(found.entry.text, on.filter((row) => row.who === "person"), rows)) continue;
			// Nor on one that has only a name in common with it (only-the-name.ts).
			if (op.op === "remove" && !("asked" in op && op.asked) && goesOnTheNameAlone(on.map((row) => row.typed ?? row.text), found.entry.text, () => rows.filter((row) => row.who === "person" && !row.asksToForget && !asksToForget(row.typed ?? row.text)).map((row) => row.typed ?? row.text).join("\n"))) continue;
			if (op.op === "done") {
				// Only an open item is ticked off.
				if (!item) continue;
				doc = applyUserEdit(doc, { op: "status", id: op.id, status: "done", today: savedDate }).doc;
				out.changed.add(op.id);
				removed.push(op.id);
				continue;
			}
			const next = cloneDocument(doc);
			const at = findEntryLocation(next, op.id)!;
			// Taken out on their ask to forget, it is a forgotten note: no search of the room reads it again.
			// Of a note that is on somebody else too, their part stays as a note of its own: the one that goes is forgotten whole.
			const rest = "rest" in op && op.rest && wordsTakenOut(found.entry.text, op.rest) !== null ? op.rest : undefined;
			if (rest !== undefined) {
				const id = formatEntryId(next.nextEntryNumber++);
				at.topic.entries.splice(at.topic.entries.indexOf(at.entry), 0, { ...structuredClone(found.entry), id, text: `${found.entry.text.match(/^\s*[-*]\s+/)?.[0] ?? ""}${rest}` });
				out.added.add(id);
			}
			const forgotten = ("asked" in op && op.asked) || askedToForget(doc, found.entry, (op.sources ?? []).flatMap((id) => byId.get(id)?.typed ?? []));
			at.topic.entries = at.topic.entries.filter((entry) => entry.id !== op.id);
			out.archiveAppend.push({ entry: structuredClone(found.entry), why: forgotten ? "asked" : "stale", topic: found.topic.title, section: found.topic.section });
			out.changed.add(op.id);
			removed.push(op.id);
			doc = next;
			continue;
		}
		const sources = (op.sources ?? []).map((id) => byId.get(id)).filter((row): row is ChatRow => !!row);
		// A year none of its sources gives (her messages, the days she wrote them, the note it rewrites) is left out of its
		// words, unless it is the nearest for that day; a day the chat gives with its year gets it (years-in-notes.ts).
		const rewrites = op.op === "change" ? findEntryLocation(doc, op.id)?.entry.text : undefined;
		const given = [...sources.map((row) => row.text), ...(rewrites ? [rewrites] : [])];
		const saidOn = sources.flatMap((row) => (row.ts ? [localDay(row.ts)] : []));
		// And one still to come has no year that is over.
		const dated = caught("a day left out", op.text, withDayBack(op.text, sources.flatMap((row) => (row.ts ? [{ text: row.text, on: localDay(row.ts), person: row.who === "person" }] : []))));
		const ofDay = caught("a year nobody gave", dated, withoutYearsNotGiven(dated, [...given, ...saidOn], saidOn));
		const withYear = caught("a year left out", ofDay, withYearsGiven(withYearsGiven(ofDay, given), rows.map((row) => row.text)));
		const ahead = caught("a year that is over", withYear, withYearsAhead(withYear, rows.flatMap((row) => (row.ts && row.who !== "read" ? [{ text: row.text, on: localDay(row.ts), person: row.who === "person" }] : [])), rewrites ? [rewrites] : []));
		// A change that comes later leaves today's value standing until then (until-then.ts).
		const whole = op.op === "change" && !op.way && rewrites ? caught("today's value left out", ahead, withValueUntilThen(rewrites, ahead, savedDate)) : ahead;
		const said = op.op === "add" && !op.way ? caught("a letter's writer left out", whole, withWriterNamed(whole, sources.flatMap((row) => (row.who === "person" && row.typed ? [row.typed] : [])))) : whole;
		// Never a secret, or the mask that stands for one, in a note's words or the topic an add names.
		const words = [said, ...(op.op === "add" && op.topic ? [op.topic] : [])];
		if (sources.length === 0 || sources.length !== (op.sources ?? []).length || words.some((text) => holdsSecret(text) || text.includes(SECRET_MASK))) continue;
		// By day, then place: a summary's passages are placed within their own summary, so a later summary's first
		// passage is newer than an earlier one's last.
		const later = (a: ChatRow, b: ChatRow) => (b.ts ?? 0) > (a.ts ?? 0) || ((b.ts ?? 0) === (a.ts ?? 0) && b.at > a.at);
		const newest = sources.reduce((a, b) => (later(a, b) ? b : a));
		const oldest = sources.reduce((a, b) => (later(b, a) ? b : a));
		const ctx = {
			sessionId: input.sessionId,
			savedDate,
			...(newest.ts ? { sessionDate: localDay(newest.ts) } : {}),
			nextEntryNumber: doc.nextEntryNumber,
			...(evidence ? { evidence } : {}),
			...(input.ground?.parts ? { parts: input.ground.parts } : input.conversationId ? { parts: [{ conversationId: input.conversationId, first: oldest.entryId, last: newest.entryId }] } : {}),
		};
		// Where a note rests on her messages alone, they are asked first whether they tell it. What decides over a note of
		// hers (ownWords, below) is not: there any read text that gives its words stays in the way.
		const ctxTold = evidence && onHerWord(op.sources) ? { ...ctx, evidence: { ...evidence, told: sources.flatMap((row) => (row.typed ? [{ text: row.typed, ts: row.ts }] : [])) } } : ctx;
		// A new note that only repeats one brought from another assistant is no news: that one stands, with its mark.
		if (op.op === "add" && doc.topics.some((topic) => topic.entries.some((entry) => broughtFrom(entry) !== null && saysNoMoreThan(entry.text, said))) && !personStates(said, evidence)) continue;
		// An old message they replied to brings no old day or figure back by itself (old-value-quoted.ts).
		if ("text" in op && !op.way && bringsBackOldValue(said, rewrites, doc.topics.flatMap((topic) => topic.entries.map((entry) => entry.text)), sources)) continue;
		// What the person told changes on their word alone, and the room's own answer, a command's output or a list of search
		// results is no note until they take it up (whose-word.ts). A way has its own judge; a summary's rows have no chat.
		const target = op.op === "change" ? findEntryLocation(doc, op.id)?.entry : undefined;
		// What was still to do at the update stays as it was: the chat from before made that item, and rewrites none.
		if (target?.kind === "item" && input.fromBefore && sources.every((row) => input.fromBefore!.has(row.entryId))) continue;
		let onlyRead = false;
		if (input.marksLasting && !op.way && caught("an answer nobody gave", false, ownAnswer(said, target?.text, sources, rows))) continue;
		if (input.marksLasting && evidence && !op.way && !sources.some((row) => row.who === "summary") && !onTheirWord(said, target?.text, withWhatItIsFrom(said, target?.text, sources, rows), rows)) {
			const from = readOriginOf(said, evidence);
			const told = !target || !READ_KINDS.has(target.origin ?? "chat");
			if (caught("a note nobody told", false, told && worthNoNote(from))) continue;
			if (op.op === "add" && evidence && caught("what a page's writer says of themselves", false, saidOfThemselves(said, evidence.read.map((item) => item.text)))) continue;
			onlyRead = told;
		}
		let fold: FoldOp[];
		if (op.op === "change") {
			// A ticked item is finished: the learn never rewrites it, so the mark it was shown never lands in its words.
			if (!target || target.status === "done" || gone.has(op.id)) continue;
			// One she wrote and did not pin takes her own new words at once (the fold would only set them beside it): only
			// where her messages are all it rests on, and no read text gave its words. Any other change to a note of hers,
			// or to one kept from the learn, the fold sets beside it.
			const ownWords = target.origin === "you" && !keptFromLearn(target) && onHerWord(op.sources) && findEntryLocation(applyFoldOps(doc, [{ op: "update", id: op.id, text: noteWordsOnly(said) }], ctx).doc, op.id)?.entry.origin === "chat";
			fold = ownWords
				? [{ op: "update", id: op.id, text: noteWordsOnly(said) }]
				: decideFoldOps([readFoldOp({ op: "update", id: op.id, text: said }, 0)], areasOf(doc), { text: partText, ...(ctx.sessionDate ? { date: ctx.sessionDate } : {}) }, { ...sameDay }).ops;
		} else {
			// An open item is her own ask: one that rests on no message of hers (what the room read, a summary, the assistant's
			// advice) is a fact, under the topic its words fit.
			const onList = (title: string) => title.trim().toLowerCase() === MEMORY_ACTIVE_ITEMS_TOPIC.toLowerCase() || doc.topics.some((topic) => topic.section === "Active Items" && topic.title.trim().toLowerCase() === title.trim().toLowerCase());
			const topic = onList(op.topic) && !sources.some((row) => row.who === "person") ? placeByCode(doc, said, MEMORY_GENERAL_TOPIC) : op.topic;
			// A way judged is read beside the other ways alone: what an ordinary note says already still becomes one.
			const beside = op.way ? areasOf(doc).filter((area) => isWaysTopic(area.topic)) : areasOf(doc);
			fold = decideFoldOps([readFoldOp({ op: "add", topic, kind: "fact", text: said }, 0)], beside, { text: partText, ...(ctx.sessionDate ? { date: ctx.sessionDate } : {}) }, { homeTopic: topic, ...sameDay }).ops;
			// An add set beside a practice is not one by that alone: only the lasting mark makes a learned note a practice, below.
			fold = fold.map((decided) => (decided.op === "add" && decided.kind === "practice" ? { ...decided, kind: "fact" as const } : decided));
		}
		fold = fold.filter((decided) => !(decided.op === "add" && decided.besideOf !== undefined && gone.has(decided.besideOf)));
		// Read by the room, two notes that disagree look alike, and nothing there says that one is only a page's. So a page
		// that speaks against what the person told in the chat leaves no note. One they wrote by hand has its own rule: beside it.
		if (onlyRead) {
			const against = doc.topics.flatMap((topic) => topic.entries).filter((entry) => entry.origin !== "you" && !READ_KINDS.has(entry.origin ?? "chat") && speaksAgainst(said, entry.text));
			const over = (decided: FoldOp) => against.some((entry) => (decided.op === "add" ? decided.besideOf === entry.id || ofTheSame(said, entry.text) : decided.op === "history" ? decided.of === entry.id : decided.op !== "drop" && decided.id === entry.id));
			fold = caught("a page over a told note", fold, fold.filter((decided) => !over(decided)));
		}
		if (fold.length === 0) continue;
		let applied = applyFoldOps(doc, fold, ctxTold);
		if (input.fromBefore && sources.every((row) => input.fromBefore!.has(row.entryId))) {
			for (const row of applied.record.added) if (findEntryLocation(applied.doc, row.id)?.topic.section === "Active Items") applied = { ...applied, doc: itemAsNote(applied.doc, row.id) };
		}
		const written = [...applied.record.added.map((row) => row.text), ...applied.record.updated.map((row) => row.after), ...applied.record.superseded.map((row) => row.after)];
		// Never a note with a secret, and never over one: the learn saw it masked, so its version would drop the secret.
		const before = [...applied.record.updated.map((row) => row.before), ...applied.record.superseded.map((row) => row.before)];
		if (written.some(holdsSecret) || before.some(holdsSecret)) continue;
		// A new open item comes from her own words: one only the assistant's messages give is not saved.
		const itemAdded = applied.record.added.some((row) => findEntryLocation(applied.doc, row.id)?.topic.section === "Active Items");
		if (!sources.some((row) => row.who === "person") && itemAdded) continue;
		// Nor a new one resting only on messages of hers too long to be her own ask: it is not set down as a note either.
		// The chat from before's are notes already (above), so neither drop reaches them: they are saved as notes.
		if (op.op === "add" && itemAdded && input.newItemOn && !input.newItemOn(sources, said)) continue;
		const prior = doc;
		// A note set beside one she pinned names it, so the room's read and the panel say the two disagree.
		doc = applied.doc;
		for (const row of applied.record.added) {
			if (row.beside !== "pinned" || !row.besideOf || !findEntryLocation(doc, row.besideOf)?.entry.pinned) continue;
			findEntryLocation(doc, row.id)!.entry.disagrees = row.besideOf;
		}
		const ids = [...applied.record.added.map((row) => row.id), ...applied.record.updated.map((row) => row.id), ...applied.record.superseded.map((row) => row.id)];
		for (const row of applied.record.added) {
			out.added.add(row.id);
			if (row.beside) out.beside.add(row.id);
			if (row.beside && row.besideOf) out.besideOf?.set(row.id, row.besideOf);
		}
		for (const row of [...applied.record.updated, ...applied.record.superseded]) out.changed.add(row.id);
		// A lasting note holds until someone changes it, and the size pass weighs it as a practice, so it is among the last
		// to leave. An add's note takes the mark only when its reply gives it; a change's note keeps its own unless the reply
		// says otherwise. Her own notes, pins and open items keep their kind.
		const lasting = op.op === "add" ? (op.lasting === true ? true : undefined) : typeof op.lasting === "boolean" ? op.lasting : undefined;
		if (input.marksLasting && lasting !== undefined) for (const id of ids) {
			const entry = findEntryLocation(doc, id)?.entry;
			if (entry && (entry.kind === "fact" || entry.kind === "practice") && !entry.pinned && findEntryLocation(prior, id)?.entry.origin !== "you") entry.kind = lasting ? "practice" : "fact";
		}
		if (op.way) doc = markedWays(doc, ids, out);
		for (const id of ids) {
			if (op.personal) out.personal.add(id);
			const origin = findEntryLocation(doc, id)?.entry.origin;
			if (origin && READ_KINDS.has(origin)) out.fromRead.set(id, origin as ReadKind);
		}
	}
	return { doc, removed };
}

/** The notes a judged way wrote, marked as ways, and an ordinary note that says the same words gone: it is one now. */
function markedWays(doc: MemoryDocument, ids: readonly string[], out: Pick<Replayed, "archiveAppend" | "changed">): MemoryDocument {
	const next = cloneDocument(doc);
	for (const id of ids) {
		const way = findEntryLocation(next, id);
		if (!way || !isWaysTopic(way.topic.title)) continue;
		way.entry.way = wayMark(way.entry.text);
		for (const topic of next.topics) {
			const same = topic.section === "Deep Memory" ? topic.entries.filter((entry) => entry.id !== id && !entry.pinned && !isWay(topic.title, entry) && wayMark(entry.text) === way.entry.way) : [];
			for (const entry of same) {
				topic.entries.splice(topic.entries.indexOf(entry), 1);
				out.archiveAppend.push({ entry: structuredClone(entry), why: "duplicate", topic: topic.title, section: topic.section });
				out.changed.add(entry.id);
			}
		}
	}
	return next;
}

/**
 * An open item made an ordinary note under the topic its words fit, never under the open items, with its words, its day
 * and where it came from: what a learn of the chat from before the update makes of one it would add.
 */
export function itemAsNote(doc: MemoryDocument, id: string): MemoryDocument {
	const next = cloneDocument(doc);
	const entry = findEntryLocation(next, id)!.entry;
	entry.kind = "fact";
	delete entry.status;
	const fits = placeByCode(next, entry.text, MEMORY_GENERAL_TOPIC);
	return applyUserEdit(next, { op: "move", id, topic: fits.trim().toLowerCase() === MEMORY_ACTIVE_ITEMS_TOPIC.toLowerCase() ? MEMORY_GENERAL_TOPIC : fits }).doc;
}

/**
 * The update's call of the learner over a summary's rows (memory-summaries-to-notes.ts): the learn's own prompt, shown
 * the notes of `doc` closest to the rows, as many as the model's window holds beside them, and the reply's size the
 * learn allows. `read` takes the reply's ops, or null for one nothing can be read from; `sourced` names their sources by
 * the rows' ids; `topicOf` is a shown note's topic, for an ask for shorter notes.
 */
export function learnCallOver(rows: readonly ChatRow[], doc: MemoryDocument, lock: PersistentAgentModelLock, again = false): { prompt: string; shown: string[]; maxTokens: number; read: (reply: string) => LearnOp[] | null; sourced: (ops: readonly LearnOp[]) => JournalOp[]; topicOf: (id: string) => string | undefined } {
	const items = rows.map((row, i) => itemOf(row, `M${i + 1}`));
	const byRef = new Map(items.map((item, i) => [item.ref, rows[i].entryId]));
	const notes: LearnNoteInView[] = doc.topics.flatMap((topic) => topic.entries.map((entry) => ({ id: entry.id, topic: topic.title, text: entry.status === "done" ? doneMarked(entry.text) : entry.text, ...(broughtFrom(entry) ? { broughtFrom: broughtFrom(entry)! } : {}) })));
	const sizes = callSizes(lock);
	// The part's share the rows leave goes to notes: a summary is read beside as much of memory as fits.
	const room = Math.max(sizes.notes, sizes.notes + sizes.part - items.reduce((sum, item) => sum + learnItemTokens(item), 0));
	const shown = matchedNotes(notes, items, room);
	return {
		prompt: learnPrompt(again ? `${LEARN_RULES}\n${SUMMARY_AGAIN_LINE}` : LEARN_RULES, items, shown, [...new Set(notes.map((note) => note.topic))]),
		shown: shown.map((note) => note.id),
		maxTokens: sizes.reply,
		read: (reply) => {
			const read = readLearnOps(reply);
			// A summary is not the person's typed words: nothing in it becomes a way of working.
			if (read.unreadable) return null;
			const ways = new Set(doc.topics.flatMap((topic) => topic.entries.filter((entry) => isWay(topic.title, entry)).map((entry) => entry.id)));
			return read.ops.flatMap((op): LearnOp[] => (op.op === "add" ? [isWaysTopic(op.topic) ? { ...op, topic: MEMORY_GENERAL_TOPIC } : op] : ways.has(op.id) ? [] : [op]));
		},
		sourced: (ops) => ops.map((op) => ({ ...op, sources: op.sources.flatMap((ref) => byRef.get(ref) ?? []), ...(op.op === "change" && op.settled ? { settled: op.settled.flatMap((each) => (byRef.has(each.source) ? [{ ...each, source: byRef.get(each.source)! }] : [])) } : {}) })),
		topicOf: (id) => notes.find((note) => note.id === id)?.topic,
	};
}

/**
 * A reply to saved summaries runs to about two thirds of what it reads: a part of them is sized so its reply stays near
 * half the reply's limit, and a learn's part when that is less.
 */
const SUMMARY_PART_OF_REPLY = 0.45;

/** Saved summaries' rows in the parts one call of the learner holds on this model, its long passages cut where a learn cuts a message. */
export function learnPartsOver(rows: readonly ChatRow[], lock: PersistentAgentModelLock): ChatRow[][] {
	const fitted = rows.map(fitPart);
	return partsOf(fitted, summaryPartTokens(lock)).map((part) => fitted.flatMap((row) => (!part.entryIds.includes(row.entryId) ? [] : part.piece ? [{ ...row, text: row.text.slice(part.piece[0], part.piece[1]) }] : [row])));
}

/**
 * The most of old notes one call of the update's rewrite reads on this model, in estimated tokens: a reply that writes
 * every one of them again, with its ids and sources, stays under half the model's reply limit.
 */
export function oldNotesReadTokens(lock: PersistentAgentModelLock): number {
	return Math.floor(callSizes(lock).reply * OLD_NOTES_PART_OF_REPLY);
}
const OLD_NOTES_PART_OF_REPLY = 0.25;

/** The most of saved summaries one call of the learner reads on this model, in estimated tokens. */
export function summaryPartTokens(lock: PersistentAgentModelLock): number {
	const sizes = callSizes(lock);
	return Math.min(sizes.part, Math.floor(sizes.reply * SUMMARY_PART_OF_REPLY));
}

/** What one row costs in a call. */
export const chatRowTokens = (row: ChatRow) => rowTokens(row);

// --- the save --------------------------------------------------------------------------

/** The screen item the line follows: the last one before her first message after what the learn read; "" for the end. */
function lineAfter(items: readonly ThreadItem[], read: ChatRead, lastAt: number): string {
	const later = read.personAt.filter((at) => at > lastAt).length;
	if (later === 0) return "";
	const hers = items.filter((item) => item.kind === "user" && !/^(scheduled-|sched_)/.test(String(item.id ?? "")));
	if (hers.length < later) return "";
	const at = items.indexOf(hers[hers.length - later]);
	return at > 0 ? String(items[at - 1]?.id ?? "") : "";
}

export function lineIdOf(learnId: string): string {
	return `room_change_${learnId.replace(/[^A-Za-z0-9_]/g, "_")}`;
}

/**
 * Memory within the room's budget: over it, the lowest-ranked notes move out, never a pinned one. Nor one whose words
 * the run changed since `source`: the save may hold that change for her, and moved out it would hold no words. Nor one
 * in `keep`: a note she changed since the run read it, or one a learn set beside a note of hers. `use`, the room's recall
 * counts, ranks a recalled note above one alike: the chat learn's save passes them, the upgrade's ranks without.
 */
export function withinBudget(agentId: string, source: string, doc: MemoryDocument, keep: ReadonlySet<string> = new Set(), use?: MemoryUse): { doc: MemoryDocument; movedOut: MemoryArchiveAppend[] } {
	const budget = memoryBudgetState(agentId, doc);
	if (!budget.overBudget) return { doc, movedOut: [] };
	const before = new Map(parseMemoryDocument(source).topics.flatMap((topic) => topic.entries).map((entry) => [entry.id, entry.text]));
	// A note she typed, edited or pinned never moves out: with only hers left, the room stays over its budget.
	const hers = hersOf(agentId);
	const keepIds = doc.topics.flatMap((topic) => topic.entries).filter((entry) => keep.has(entry.id) || !free(entry, hers) || (before.get(entry.id) ?? entry.text) !== entry.text).map((entry) => entry.id);
	const demoted = demoteToBudget(doc, budget.budgetTokens, { keepIds, today: localDay(Date.now()), ...(use ? { use } : {}) });
	const movedOut = demoted.demoted.map((entry): MemoryArchiveAppend => {
		const found = findEntryLocation(doc, entry.id)!;
		const { score: _score, reason: _reason, ...note } = entry;
		return { entry: note, why: "budget", topic: found.topic.title, section: found.topic.section };
	});
	return { doc: demoted.doc, movedOut };
}

/**
 * The notes she typed or edited. A note says so itself today; the release before marked nothing in the note (an edit
 * kept the summary it came from), so for a note from then her own record of the add or the edit is what says it.
 */
export function hersOf(agentId: string): ReadonlySet<string> {
	const records = readChangeSaves(createPersistentAgentInstance(agentId)).filter((save) => save.kind === "memory-edit").map((save) => save.record);
	return new Set(records.filter((record) => record?.kind === "user_edit" && (record.entryOperation === "add" || record.entryOperation === "edit") && typeof record.entryId === "string").map((record) => entryBaseId(record.entryId)));
}

/** A note that is not hers: not typed or edited by her (`hers`, hersOf) and not pinned. */
export const free = (entry: MemoryEntry, hers: ReadonlySet<string>) => entry.origin !== "you" && !entry.pinned && !hers.has(entryBaseId(entry.id));

/** How long a ticked item stays in memory after its tick, in days. */
const DONE_STAYS_DAYS = 7;

/**
 * <room>/runtime/done-left.json = { "schemaVersion": 1, "left": { "<note id>": "<day of its tick>" } }: the items a learn
 * sent to the archive a week after their tick. One she brought back, by Put back or an Undo, stays for that tick.
 * Ids and days, never her words. Written only under the room's save lock.
 */
function doneLeftPath(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "done-left.json");
}

/** Null for a file that is there and can't be read: then no item leaves, rather than one she brought back leaving again. */
function readDoneLeft(agentId: string): Record<string, string> | null {
	let text: string;
	try {
		text = fs.readFileSync(doneLeftPath(agentId), "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? {} : null;
	}
	try {
		const parsed = JSON.parse(text);
		if (parsed?.schemaVersion !== 1 || typeof parsed.left !== "object" || parsed.left === null) return null;
		return Object.fromEntries(Object.entries(parsed.left).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
	} catch {
		return null;
	}
}

function writeDoneLeft(agentId: string, left: Record<string, string>): void {
	fs.mkdirSync(path.dirname(doneLeftPath(agentId)), { recursive: true });
	writeFileAtomic(doneLeftPath(agentId), `${JSON.stringify({ schemaVersion: 1, left })}\n`);
}

/**
 * The items ticked a week or more ago, out to the archive as done: never a pinned one, one with no day of its tick, one
 * in `keep` (she changed it since the learn read memory), or one that already left for this same tick (`left`).
 */
function doneAWeek(doc: MemoryDocument, keep: ReadonlySet<string>, left: Readonly<Record<string, string>> | null): { doc: MemoryDocument; leave: MemoryArchiveAppend[] } {
	const lastDay = localDay(Date.now() - DONE_STAYS_DAYS * 86_400_000);
	const next = cloneDocument(doc);
	const leave: MemoryArchiveAppend[] = [];
	if (left === null) return { doc: next, leave };
	for (const topic of next.topics) {
		topic.entries = topic.entries.filter((entry) => {
			const goes = entry.status === "done" && !entry.pinned && !keep.has(entry.id) && entry.updated !== undefined && entry.updated <= lastDay && left[entry.id] !== entry.updated;
			if (goes) leave.push({ entry: structuredClone(entry), why: "done", topic: topic.title, section: topic.section });
			return !goes;
		});
	}
	return { doc: next, leave };
}

/**
 * The older words of each note a save changes that held a value (a number, a name, a quote) no note left holds whole: kept
 * in the archive as history, under a version of the note's id. The save's change row of the note then names them, so
 * an Undo of it, or an edit of the message it came from, takes them back with it, and Forget of the note takes them
 * as its own. Never for a change held for her or a pinned note: those keep their words.
 */
function olderValuesKept(agentId: string, source: string, doc: MemoryDocument, appends: readonly MemoryArchiveAppend[], held: ReadonlySet<string>): MemoryArchiveAppend[] {
	const now = new Map(doc.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, entry] as const)));
	const live = [...now.values()].map((entry) => entry.text).join("\n");
	const taken = [...readArchive(agentId).map((row) => row.id), ...appends.map((append) => append.entry.id)];
	const kept: MemoryArchiveAppend[] = [];
	for (const topic of parseMemoryDocument(source).topics) {
		for (const before of topic.entries) {
			const after = now.get(before.id);
			if (!after || after.text === before.text || held.has(before.id) || before.pinned) continue;
			if (noteRepeatValues(before.text).every((value) => saysValue(live, value))) continue;
			const id = nextVersionedEntryId(before.id, [...taken, ...kept.map((append) => append.entry.id)]);
			kept.push({ entry: { ...structuredClone(before), id }, why: "history", until: after.learned ?? localDay(Date.now()), topic: topic.title, section: topic.section });
		}
	}
	return kept;
}

/** What a save that runs by itself says of itself: what started it, its line and its model; `run` holds ids and counts, never words. */
interface ChatLearnOwn {
	runId: string;
	trigger: LearnTrigger | "summaries";
	lineId: string;
	conversationId?: string;
	/** The call the person said all of it in. */
	call?: CallSpan;
	model?: { provider: string; model: string };
	run: (written: ReadonlySet<string>) => Record<string, unknown>;
	archiveAppend: readonly MemoryArchiveAppend[];
}

/** The record of a save under the kind "chat-learn", which Undo and the room's changes read. */
export function chatLearnRecord(agentId: string, own: ChatLearnOwn, input: ApplyEventRecordInput): MemoryEventRecordPlan {
	const instance = createPersistentAgentInstance(agentId);
	const eventRecordPath = path.join(instance.chatLearnEventDir(), `${input.writeId}.json`);
	const written = new Set(input.archiveWrittenIds ?? []);
	return {
		eventRecordPath,
		record: {
			schemaVersion: 1,
			operation: "chat_learn",
			kind: "chat-learn",
			agentId: instance.agentId,
			chatLearnId: input.writeId,
			runId: own.runId,
			...(own.conversationId ? { conversationId: own.conversationId } : {}),
			trigger: own.trigger,
			lineId: own.lineId,
			// Everything the person said in it was said in one call: the changes are listed as that call's.
			...(own.call ? { call: own.call } : {}),
			approvedAt: input.now.toISOString(),
			...(own.model ? { model: own.model } : {}),
			paths: {
				archivedL1bRelPath: instance.rootRelativePath(input.archivedL1bPath),
				updatedL1bRelPath: instance.rootRelativePath(input.updatedL1bPath),
				eventRelPath: instance.rootRelativePath(eventRecordPath),
			},
			result: { l1bFingerprint: l1bStateMetrics(renderMemoryContext(input.writtenL1b)).l1bFingerprint },
			run: {
				...own.run(written),
				archived: own.archiveAppend.filter((append) => written.has(append.entry.id)).map((append) => ({ id: append.entry.id, why: append.why, topic: append.topic, section: append.section })),
				held: input.heldNoteIds ?? [],
			},
			budget: {
				budgetTokens: input.budgetAfter.budgetTokens,
				reviewTargetTokensBefore: input.budgetBefore.reviewTargetTokens,
				reviewTargetTokensAfter: input.budgetAfter.reviewTargetTokens,
				overBudgetBefore: input.budgetBefore.overBudget,
				overBudgetAfter: input.budgetAfter.overBudget,
			},
		},
	};
}

async function saveLearn(agentId: string, conversationId: string, learn: LearnJournal, signal: AbortSignal): Promise<void> {
	stillOn(agentId, signal);
	const saved = await withRoomSaveLock(agentId, (): LearnSaved | null => {
		// A Forget waiting to finish finishes first, so the checks below see what it stopped and the count it raised.
		settleRoom(agentId);
		stillOn(agentId, signal);
		// A Forget since the learn read memory took words it may hold: nothing of it lands, and no line.
		if (roomChangeCountMoved(agentId, learn.changeCount)) {
			dropLearnFromJournal(agentId, conversationId, learn.learnId);
			return null;
		}
		const read = readChat(agentId, conversationId);
		if (!read) throw new LearnPaused("what learning may read can't be told now");
		// A note she changed since the learn read memory is kept from it as a pinned one is: her change is never written
		// over, and nothing waits for her pick.
		const hersSince = notesChangedByHerLocked(agentId, learn.readAt, parseMemoryDocument(learn.sourceL1b));
		const now = loadMemoryDocument(agentId, { migrate: "in-memory" }).doc;
		const gone = new Set([...hersSince].filter((id) => !findEntryLocation(now, id)));
		const replayed = workingDoc(agentId, conversationId, learn, read, learn.parts.length, hersSince, gone);
		console.warn(`[memory-learn] open items not made from long messages: ${replayed.itemsFromLong}`);
		const doneLeft = readDoneLeft(agentId);
		const finished = doneAWeek(replayed.doc, hersSince, doneLeft);
		replayed.archiveAppend.push(...finished.leave);
		// Over budget, the lowest-ranked notes move out: never a pinned one, one she changed since, or one set beside either.
		const fitted = withinBudget(agentId, learn.sourceL1b, finished.doc, new Set([...hersSince, ...replayed.beside]), memoryUseForRanking(agentId));
		const doc = fitted.doc;
		const movedOut = new Set(fitted.movedOut.map((append) => append.entry.id));
		replayed.archiveAppend.push(...fitted.movedOut);
		replayed.archiveAppend.push(...olderValuesKept(agentId, learn.sourceL1b, doc, replayed.archiveAppend, hersSince));
		const rows = runChangeRowsOf(learn.sourceL1b, renderMemoryDocument(doc, "storage"), { archiveAppend: replayed.archiveAppend });
		const learnedIds = new Set(replayed.entryIds);
		const call = theOneCall(openConversation(agentId)?.threadId === conversationId ? openConversation(agentId)!.items : [], read.rows.filter((row) => row.who === "person" && learnedIds.has(row.entryId)).map((row) => row.ts));
		const applied = rows.length > 0
			? applyNoteChangesLocked(agentId, { runKind: "chat-learn", runId: learn.learnId, readAt: learn.readAt, rows, archiveAppend: replayed.archiveAppend }, {
				why: "chat-learn",
				snapshotLabel: "chat-learn",
				unseen: true,
				whileAnswering: "land",
				eventRecord: (input) => chatLearnRecord(agentId, {
					runId: learn.learnId,
					conversationId,
					trigger: learn.trigger,
					lineId: lineIdOf(learn.learnId),
					...(call ? { call } : {}),
					model: { provider: learn.model.provider, model: learn.model.model },
					archiveAppend: replayed.archiveAppend,
					// Ids only: the parts by their entries and the notes they took out or ticked off, so an edit or a Forget finds what
					// came from where.
					run: (written) => {
						const takenOut = new Set(replayed.archiveAppend.map((append) => append.entry.id));
						return {
							parts: learn.parts.map((part) => {
								const removed = (replayed.removedOf.get(part) ?? []).filter((id) => written.has(id) || !takenOut.has(id));
								return { state: part.state, entryIds: part.entryIds, ...(removed.length > 0 ? { removed } : {}) };
							}),
						};
					},
				}, input),
			})
			: null;
		const landed = new Set((applied?.applied ?? []).map((id) => Object.entries(applied?.renamed ?? {}).find(([, now]) => now === id)?.[0] ?? id));
		const archived = new Set(applied?.archivedIds ?? []);
		const leftNow = finished.leave.filter((append) => archived.has(append.entry.id));
		if (doneLeft && leftNow.length > 0) writeDoneLeft(agentId, { ...doneLeft, ...Object.fromEntries(leftNow.map((append) => [append.entry.id, append.entry.updated!])) });
		const counted = (ids: Iterable<string>) => [...ids].filter((id) => landed.has(id));
		const added = counted(replayed.added);
		// What went because they asked it to be forgotten is no change of a note.
		const askedOut = new Set(replayed.archiveAppend.filter((append) => append.why === "asked" && archived.has(append.entry.id)).map((append) => append.entry.id));
		const changed = [...replayed.changed].filter((id) => !replayed.added.has(id) && !askedOut.has(id) && (landed.has(id) || archived.has(id)));
		const fromRead = [...replayed.fromRead.entries()].filter(([id]) => landed.has(id));
		const counts: LearnedCounts = {
			added: added.length,
			changed: changed.length,
			movedOut: new Set([...[...movedOut].filter((id) => archived.has(id)), ...askedOut]).size,
			fromRead: fromRead.length,
			personal: counted(replayed.personal).length,
		};
		const saveId = applied?.written?.memoryEditId ?? null;
		// A learn of one note names it, so the page can say its words while it is in memory: its id, never its words, which
		// a forget must be able to take out of the chat.
		const onlyNote = counts.movedOut === 0 && added.length + changed.length === 1 ? (added[0] ?? changed[0])! : undefined;
		const note = onlyNote && landed.has(onlyNote) ? (applied?.renamed[onlyNote] ?? onlyNote) : undefined;
		// The line goes in before the entries are marked learned: a stop between the two finds them unmarked, and the
		// start replays the learn, its save found already applied and its line put in once (by its id). Marked first,
		// the start would find nothing left to replay, and the line would be lost.
		// A part learned again after her edit gets no line of its own: the first learn's line stands.
		// One she asked for that kept nothing says so (LEARNED_NOTHING_LINE), and so does one after an answer that said "noted".
		const keptBeside = [...new Set(learn.parts.flatMap((part) => part.keptBeside ?? []))].filter((id) => !movedOut.has(id) && !archived.has(id)).slice(0, LEARNED_KEPT_MOST);
		const keptNothing = counts.added + counts.changed + counts.movedOut + keptBeside.length === 0 && replayed.skippedIds.length === 0;
		// After "that stays between us" it doesn't: the answer has said it.
		const lastWritten = read.rows.filter((row) => row.who === "person" && replayed.entryIds.includes(row.entryId)).at(-1)?.typed ?? "";
		if (learn.trigger !== "edit" && (!keptNothing || (learn.trigger === "now" && !meansTheOneBefore(lastWritten)) || learn.parts.some((part) => part.unkept))) {
			const kinds = new Set(fromRead.map(([, kind]) => kind));
			const thread = openConversation(agentId);
			const after = thread?.threadId === conversationId ? lineAfter(thread.items as ThreadItem[], read, replayed.lastAt) : "";
			insertRoomChangeLine(agentId, conversationId, after, (upTo) => roomChangeLineItem({
				kind: "learned",
				saveId,
				upTo,
				counts,
				...(note ? { note } : {}),
				...(keptBeside.length > 0 ? { kept: keptBeside } : {}),
				...(kinds.size === 1 ? { readKind: [...kinds][0] as LearnedReadKind } : {}),
				...(replayed.skippedIds.length > 0 ? { skipped: true as const } : {}),
				...(keptNothing ? { nothing: true as const } : {}),
			}, Date.now(), lineIdOf(learn.learnId)));
		}
		// Skipped first: a stop between the two leaves them unlearned, and the replay marks them again.
		for (const file of read.sessionFiles) {
			addSkippedEntries(file, [...replayed.skippedIds, ...replayed.cutIds]);
			addLearnedEntries(file, replayed.entryIds);
		}
		readByLearn(conversationId, read.rows.filter((row) => replayed.entryIds.includes(row.entryId) && !replayed.skippedIds.includes(row.entryId)).map((row) => row.entryId));
		if (read.fromBefore?.every((row) => replayed.entryIds.includes(row.entryId))) chatFromBeforeLearnedLocked(agentId);
		// What earlier learns left waiting for her pick stays named while it waits: Forget and an edit still find it.
		const file = readJournal(agentId, conversationId);
		const stillHeld = readHeldChanges(agentId);
		const waiting = new Set(stillHeld.map((change) => change.runId));
		const learnIds = (file.learnIds ?? []).filter((id) => waiting.has(id));
		// Every change of this learn still waiting rests on what it came from: the apply held it because she changed the note
		// meanwhile. One whose part is unknown rests on all the learn read.
		const restsOn = (noteId: string) => replayed.writtenFrom.get(noteId) ?? replayed.entryIds;
		const ofThisLearn = stillHeld.filter((change) => change.runId === learn.learnId).map((change) => ({ runId: learn.learnId, noteId: change.noteId, entryIds: restsOn(change.noteId) }));
		const heldFrom = [...(file.heldFrom ?? []).filter((held) => held.runId !== learn.learnId), ...ofThisLearn].filter((held) => stillHeld.some((change) => change.runId === held.runId && change.noteId === held.noteId));
		writeJournal(agentId, conversationId, { schemaVersion: 1, ...(file.quietAfter ? { quietAfter: file.quietAfter } : {}), ...(file.relearn?.length ? { relearn: file.relearn } : {}), ...(file.again ? { again: file.again } : {}), ...(learnIds.length ? { learnIds } : {}), ...(heldFrom.length ? { heldFrom } : {}) });
		const before = parseMemoryDocument(learn.sourceL1b);
		const known = new Set(before.topics.map((topic) => `${topic.section}\u0000${topic.title}`));
		const newTopics = doc.topics
			.filter((topic) => !known.has(`${topic.section}\u0000${topic.title}`))
			.map((topic) => ({ topic: topic.title, notes: topic.entries.filter((entry) => landed.has(entry.id)) }))
			.filter((topic) => topic.notes.length > 0)
			.map((topic) => ({ topic: topic.topic, noteIds: topic.notes.map((entry) => applied?.renamed[entry.id] ?? entry.id), origins: topic.notes.map((entry) => entry.origin ?? "chat") }));
		return { agentId, conversationId, trigger: learn.trigger, saveId, learnedEntryIds: replayed.entryIds, newTopics };
	});
	if (!saved) return;
	for (const listener of savedListeners) {
		try {
			listener(saved);
		} catch (error) {
			console.warn(`[memory-learn] a listener failed: ${errorForLog(error)}`);
		}
	}
}

// --- the quiet spell and the start ----------------------------------------------------

/**
 * Asks for the quiet spell's learn where the conversation has been quiet for QUIET_SPELL_MS with QUIET_MIN_TOKENS or
 * more not learned: once per spell, read from the journal.
 */
export function learnIfQuiet(agentIdRaw: string, conversationId: string, now = Date.now()): void {
	if (isSharedServer()) return;
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	if (!memoryOn(agentId)) return;
	// What only an older version answered waits for the person's next message there.
	if (!answeredSinceUpdate(agentId, conversationId)) return;
	const read = readChat(agentId, conversationId);
	const last = read?.rows[read.rows.length - 1];
	if (!read || !last || now - last.ts < QUIET_SPELL_MS || read.rows.reduce((sum, row) => sum + rowTokens(row), 0) < QUIET_MIN_TOKENS) return;
	let file: JournalFile;
	try {
		file = readJournal(agentId, conversationId);
	} catch {
		return;
	}
	if (file.quietAfter === last.entryId) return;
	writeJournal(agentId, conversationId, { ...file, quietAfter: last.entryId });
	requestLearn(agentId, conversationId, "quiet");
}

/** Rooms that answered in this process, by their open conversation: the quiet spell watches these. */
const quietWatch = new Map<string, string>();
/** Whether the pass over every room ran since start: once, behind the first answer, for an app that was closed through a quiet spell. */
let startPassDone = false;
/** How often the quiet spell is looked for. */
const QUIET_CHECK_MS = 10 * 60 * 1000;

function watchQuiet(agentId: string, conversationId: string): void {
	quietWatch.set(agentId, conversationId);
	if (startPassDone) return;
	startPassDone = true;
	void (async () => {
		for (const roomId of listPersistentAgentIds()) {
			// One room at a time, off the answer's path.
			await new Promise((resolve) => setImmediate(resolve));
			try {
				const open = openConversation(roomId);
				if (open) learnIfQuiet(roomId, open.threadId);
			} catch { /* a room that can't be read learns at its own next answer */ }
		}
	})();
}

/** Looks for quiet spells in the rooms that answered since start; returns its stop. Never on a shared server. */
export function startQuietLearning(): () => void {
	if (isSharedServer()) return () => undefined;
	let looking = false;
	const timer = setInterval(() => {
		if (looking) return;
		looking = true;
		void (async () => {
			for (const [agentId, conversationId] of [...quietWatch]) {
				// One room at a time, so no answer waits behind the whole pass.
				await new Promise((resolve) => setImmediate(resolve));
				try {
					learnIfQuiet(agentId, conversationId);
				} catch { /* looked for again at the next check */ }
			}
		})().finally(() => { looking = false; });
	}, QUIET_CHECK_MS);
	timer.unref?.();
	return () => clearInterval(timer);
}

/** The conversations of the room with a learn cut short, as their journals say. */
/** Whether a learn of the room has read its notes and not saved yet: nothing else may change them under it. */
export const learnUnderWay = (agentId: string): boolean => cutLearns(agentId).length > 0;

function cutLearns(agentId: string): string[] {
	let names: string[];
	try {
		names = fs.readdirSync(journalDir(agentId));
	} catch {
		return [];
	}
	return names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)).filter((conversationId) => {
		try {
			return !!readJournal(agentId, conversationId).learn;
		} catch {
			return false;
		}
	});
}

// A cut learn goes on at the next start, only with Memory on, on the chat's model then.
registerStartupResume("chat-learn", async (agentId) => {
	if (!memoryOn(agentId)) return;
	for (const conversationId of cutLearns(agentId)) await queueLearn(agentId, conversationId, "resume");
});
