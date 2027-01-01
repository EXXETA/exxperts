// When a one-chat room shortens what its chat model reads, and what it keeps.
//
// Before her message or a scheduled run is sent, the room asks whether the
// chat in view has reached the net with a cut it may take (shorteningDue): at
// the net, a cut holding anything still to be learned waits for the learn, and
// one no learn will ever take is summarised (nothingLeftToLearn): waiting for
// it would leave the chat to grow to the model's own limit, and be read whole
// with every message. Where the newest messages are always still to be learned,
// as when long ones come one after another, the room cuts what stands before
// them once that is half the chat (settledCut). In a chat with Memory off nothing
// is waited for (NET_CUTS_MEMORY_OFF); the runtime's own threshold and overflow
// stay on as nets behind it. A due cut goes through the session's compact(), as the
// room already shortens a private conversation, and a segment closes after it.
//
// The room's hook decides what the runtime writes at every shortening, its own
// included: where every message the cut takes is learned and none is marked,
// the room's notes stand for them, so no summary call is made: the kept summary
// stays as it is, or goes where everything it covers is learned too. Otherwise
// an AI writes a summary, or the app keeps parts of the messages where none
// can (summary-writers.ts). A summary the room's cut left empty is never sent to
// the model.
//
// A full context is shortened by the runtime itself, unless that would gain
// next to nothing (worthShortening): a long paste in the newest messages stays
// whatever is cut before it, and would have every message pay for a summary.

import { findCutPoint, type ExtensionAPI, type SessionEntry } from "@exxeta/exxperts-runtime";
import { leftOutOfLearning } from "./memory-learn.js";
import { readLearnedEntries, readSkippedEntries } from "./room-learned-mark.js";
import { nextCut, settledCut, summaryBoundary, takesWords, tokensOf } from "./room-next-cut.js";
import { readMarks } from "./room-segment-marks.js";
import { closedSegmentFiles, readClosedSegment } from "./room-segments.js";
import { ROOM_CUT_DETAILS, sessionPathOf } from "./room-segment-close.js";
import { numbersOfSession, type NumberedSession } from "./room-session-settings.js";
import type { MemoryLearns } from "./memory-switch.js";
import { atNet, chatInView, chatMeasured, lastAnswerRead, NET_CUTS_MEMORY_OFF, NET_CUTS_UNLEARNED, shortensAtNet, type RoomNumbers } from "./room-shortening-numbers.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { summaryForgetting } from "./summary-forgetting.js";
import { type SummaryMeter, writeSummary } from "./summary-writers.js";
import { withoutDeclinedTurnsToSummarize } from "./declined-turns.js";

export { nextCut };

/** `keepRecentTokens`: the kept tail of a cut shorter than the runtime's own, which leaves what is still to be learned. */
export type ShorteningDue = { due: false } | { due: true; at: "net" | "pause"; cutLearned: boolean; keepRecentTokens?: number };

/**
 * Pure. Step 6 passes atPause false; step 8 passes memory-pause.ts's answer. With atPause, due only when the view has
 * reached the mark and the cut is learned. netCutsUnlearned defaults to NET_CUTS_UNLEARNED; smokes pass each answer.
 * The net is a net: a view at it is due there whether or not a pause has begun. `nothingToLearn`: no learn will take any of
 * the cut, so the net waits for none; a pause does nothing for such a cut, whose summary is paid for.
 * `measured`: the view by the provider's count (chatMeasured), else the estimate stands.
 */
export function shorteningDue(input: { view: number; measured?: number; numbers: RoomNumbers; cutLearned: boolean; nothingToLearn?: boolean; atPause: boolean; netCutsUnlearned?: boolean }): ShorteningDue {
	const { view, numbers, cutLearned, atPause } = input;
	if (shortensAtNet(view, numbers, cutLearned || input.nothingToLearn === true, input.netCutsUnlearned ?? NET_CUTS_UNLEARNED, input.measured)) return { due: true, at: "net", cutLearned };
	if (atPause && cutLearned && view >= numbers.mark) return { due: true, at: "pause", cutLearned };
	return { due: false };
}

/**
 * Whether a cut splits a turn. The runtime starts a kept tail at the model changes and settings just before a message
 * and reads a cut there as splitting the turn before (compaction.ts findCutPoint); where the first message kept is the
 * person's, the turn before ends whole, so none is split.
 */
export function splitsTurn(branch: readonly SessionEntry[], point: { firstKeptEntryIndex: number; isSplitTurn: boolean }): boolean {
	if (!point.isSplitTurn) return false;
	const first = branch.slice(point.firstKeptEntryIndex).find((entry) => entry.type === "message" || entry.type === "custom_message" || entry.type === "branch_summary");
	return !(first?.type === "message" && first.message.role === "user");
}

/**
 * The kept tail with which a summary of the next cut takes one model call: `tail` where that cut splits no turn; where
 * it splits one, the tail that keeps the whole turn, since the runtime summarises a split turn's start in a second call
 * (compaction.ts compact). Null when nothing would be cut, or when no cut keeps that turn whole.
 */
export function oneCallTail(branch: readonly SessionEntry[], tail: number): number | null {
	if (!nextCut(branch, tail)) return null;
	const start = summaryBoundary(branch);
	// Each step keeps one more turn, until a cut splits none or nothing is left to cut.
	for (let keep = tail; ; ) {
		const point = findCutPoint(branch as SessionEntry[], start, branch.length, keep);
		if (!splitsTurn(branch, point)) return nextCut(branch, keep) ? keep : null;
		const whole = tokensOf(branch.slice(point.turnStartIndex));
		if (whole <= keep) return null;
		keep = whole;
	}
}

/**
 * Whether every entry is learned, and not skipped, or one a learn never reads (`leftOut`, memory-learn.ts
 * leftOutOfLearning), and none is marked, by the files beside the session file; a file that can't be read counts it
 * unlearned. A part a learn gave up on is skipped: a summary takes it, never a cut without one.
 */
function learnedAndUnmarked(sessionFile: string, entries: readonly { id: string }[], leftOut: ReadonlySet<string>): boolean {
	return entries.every(isLearnedAndUnmarked(sessionFile, leftOut));
}

/** The same of one entry, the files read once. */
function isLearnedAndUnmarked(sessionFile: string, leftOut: ReadonlySet<string>): (entry: { id: string }) => boolean {
	try {
		const learned = readLearnedEntries(sessionFile);
		const skipped = readSkippedEntries(sessionFile);
		const marks = readMarks(sessionFile);
		return (entry) => ((learned.has(entry.id) && !skipped.has(entry.id)) || leftOut.has(entry.id)) && !marks.learningOff.has(entry.id) && !marks.forgotten.has(entry.id);
	} catch {
		return () => false;
	}
}

/**
 * Whether a cut of these entries is learned: every message learned, or one a learn never reads, and none marked. `branch`,
 * the path the entries are on, tells a scheduled run's inner steps; without it the entries alone are read.
 */
export function cutIsLearned(sessionFile: string, entries: readonly SessionEntry[], branch: readonly SessionEntry[] = entries): boolean {
	return learnedAndUnmarked(sessionFile, entries.filter(takesWords), leftOutOfLearning(branch));
}

/**
 * Whether no learn will ever take anything of these entries that it hasn't: each is learned, given up on, kept out of
 * learning (what the room said before a note was taken out, another room's answer, a turn sent while Memory was off),
 * from before Memory was last switched on (`since`, memory-switch.ts memoryLearns), or one a learn never reads. A file
 * that can't be read counts them as still to be learned.
 */
export function nothingLeftToLearn(sessionFile: string, entries: readonly SessionEntry[], branch: readonly SessionEntry[] = entries, since: number | null = null): boolean {
	return entries.filter(takesWords).every(isNeverToLearn(sessionFile, leftOutOfLearning(branch), since));
}

/** The same of one entry, the files read once. */
function isNeverToLearn(sessionFile: string, leftOut: ReadonlySet<string>, since: number | null): (entry: { id: string; timestamp: string }) => boolean {
	try {
		const learned = readLearnedEntries(sessionFile);
		const keptOut = readMarks(sessionFile).learningOff;
		return (entry) => learned.has(entry.id) || keptOut.has(entry.id) || leftOut.has(entry.id) || (since !== null && Date.parse(entry.timestamp) < since);
	} catch {
		return () => false;
	}
}

/**
 * Whether everything a kept summary covers is learned and unmarked: the live path before the cut, and every closed
 * part of the conversation up to the end of its stretch. Anything that can't be read keeps the summary.
 */
function everythingBeforeLearned(agentId: string, conversationId: string, sessionFile: string, before: readonly SessionEntry[]): boolean {
	if (!learnedAndUnmarked(sessionFile, before.filter(takesWords), leftOutOfLearning(before))) return false;
	const roomDir = createPersistentAgentInstance(agentId).rootDir;
	for (const file of closedSegmentFiles(roomDir, conversationId)) {
		const segment = readClosedSegment(file);
		if (!segment) return false;
		try {
			const closedFile = createPersistentAgentInstance(agentId).resolveRootRelativePath(segment.session.sessionFileRelPath, "persistent-agent Pi session path");
			const path = sessionPathOf(closedFile);
			const end = path.findIndex((entry) => entry.id === segment.session.stretchEndsAt);
			if (!learnedAndUnmarked(closedFile, (end < 0 ? path : path.slice(0, end + 1)).filter(takesWords), leftOutOfLearning(path))) return false;
		} catch {
			return false;
		}
	}
	return true;
}

/**
 * The least a cut that leaves more than the kept tail takes off, as a share of the chat in view: what stays is written to
 * the provider's cache anew, which a small cut never earns back.
 */
const SETTLED_SHARE = 0.5;

/** What the check before a message reads of a bound session: its numbers' parts, its messages, its path and its tail. */
export interface CheckedSession extends NumberedSession {
	messages: Parameters<typeof chatInView>[0];
	sessionManager: { getBranch(): SessionEntry[] };
	settingsManager: { getCompactionSettings(): { keepRecentTokens: number } };
}

/** The check before her message or a scheduled run is sent, for a bound session of a one-chat room. `atPause`: the pause clock's answer (memory-pause.ts chatAtPause). `memory`: whether the room learns, and from when (memory-switch.ts memoryLearns): what it has not learned by now and never will is summarised at the net. */
export function shorteningDueForSession(session: CheckedSession, sessionFile: string, options: { netCutsUnlearned?: boolean; atPause?: boolean; memory?: MemoryLearns } = {}): ShorteningDue {
	const numbers = numbersOfSession(session);
	if (!numbers) return { due: false };
	const tail = session.settingsManager.getCompactionSettings().keepRecentTokens;
	const branch = session.sessionManager.getBranch();
	const cut = nextCut(branch, tail);
	if (!cut) return { due: false };
	const view = chatInView(session.messages);
	const measured = chatMeasured(view, numbers.startText, lastAnswerRead(branch));
	const cutLearned = cutIsLearned(sessionFile, cut.entries, branch);
	const { memory } = options;
	const nothingToLearn = !cutLearned && memory !== undefined && (memory.on ? nothingLeftToLearn(sessionFile, cut.entries, branch, memory.since) : NET_CUTS_MEMORY_OFF);
	const due = shorteningDue({ view, measured, numbers, cutLearned, nothingToLearn, atPause: options.atPause === true, ...(options.netCutsUnlearned === undefined ? {} : { netCutsUnlearned: options.netCutsUnlearned }) });
	if (due.due || !memory?.on || !atNet(view, numbers, measured)) return due;
	// The cut waits for a learn. What stands before the first message still to be learned goes now, without a call where
	// all of it is learned.
	const leftOut = leftOutOfLearning(branch);
	for (const [settled, learned] of [[isLearnedAndUnmarked(sessionFile, leftOut), true], [isNeverToLearn(sessionFile, leftOut, memory.since), false]] as const) {
		const shorter = settledCut(branch, tail, (entry) => !takesWords(entry) || settled(entry));
		if (shorter && tokensOf(shorter.entries) >= view * SETTLED_SHARE) return { due: true, at: "net", cutLearned: learned, keepRecentTokens: shorter.keepRecentTokens };
	}
	return due;
}

/** Whether the session's next shortening is the room's own cut, which makes no call: what it would cut is learned and unmarked. */
export function nextShorteningIsRoomCut(session: Pick<CheckedSession, "sessionManager" | "settingsManager">, sessionFile: string): boolean {
	const cut = nextCut(session.sessionManager.getBranch(), session.settingsManager.getCompactionSettings().keepRecentTokens);
	return cut !== null && cutIsLearned(sessionFile, cut.entries, session.sessionManager.getBranch());
}

/** The least a shortening of a full context has to take off, as a share of the chat in view. */
const WORTH_SHARE = 0.1;
/** A chat no longer than this is shortened whatever comes off: its summary costs next to nothing. */
const CHEAP_VIEW_TOKENS = 8_000;

/**
 * Whether the runtime shortens this full context by itself: always where the room's own cut does it, which costs nothing
 * (`oneChat`), else where what it would cut is at least a tenth of the chat in view. Both sides are the same estimate, so a
 * provider that counts more than it says changes nothing. A short chat is always shortened.
 */
export function worthShortening(session: Pick<CheckedSession, "sessionManager" | "settingsManager" | "messages"> & { sessionManager: { getSessionFile?(): string | undefined } }, oneChat: boolean): boolean {
	const branch = session.sessionManager.getBranch();
	const cut = nextCut(branch, session.settingsManager.getCompactionSettings().keepRecentTokens);
	if (!cut) return false;
	const file = session.sessionManager.getSessionFile?.();
	if (oneChat && file && cutIsLearned(file, cut.entries, branch)) return true;
	const view = chatInView(session.messages);
	return view <= CHEAP_VIEW_TOKENS || tokensOf(cut.entries) >= view * WORTH_SHARE;
}

/** What a room's shortening reads of the session around it. */
export interface ShorteningRoom {
	/** The model the person is switching to while the chat is shortened for it. */
	next?: () => { provider: string; model: string } | null;
	/** Whether this shortening comes early, with room left in the context: it waits where no AI can write its summary now. */
	early?: (reason: "manual" | "threshold" | "overflow") => boolean;
	/** What a long job may use for its summary. */
	meter?: SummaryMeter;
	log?: (fields: object, words: string) => void;
}

/**
 * The room's hook. In a one-chat room, the room's cut where the cut is learned, and no empty summary ever sent;
 * everywhere else the summary, by whoever can write it. `conversationId` null: a chat that is not one chat, which has no
 * cut of its own.
 */
export function roomShorteningExtension(agentId: string, conversationId: string | null, room: ShorteningRoom = {}) {
	return (pi: ExtensionAPI) => {
		pi.on("session_before_compact", async (event, ctx) => {
			const file = ctx.sessionManager.getSessionFile();
			const branch = event.branchEntries;
			const preparation = event.preparation;
			withoutDeclinedTurnsToSummarize(event, ctx.model);
			if (file && conversationId !== null) {
				const start = summaryBoundary(branch);
				const firstKept = branch.findIndex((entry) => entry.id === preparation.firstKeptEntryId);
				// A cut the runtime reads as split only for the model changes before the person's message splits no turn: the
				// turn before goes into the one summary, which is made from this same preparation.
				if (preparation.isSplitTurn && firstKept >= 0 && !splitsTurn(branch, { firstKeptEntryIndex: firstKept, isSplitTurn: true })) {
					preparation.messagesToSummarize = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
					preparation.turnPrefixMessages = [];
					preparation.isSplitTurn = false;
				}
				// The next summary is written over the one before from this same preparation, or it is kept as it stands.
				if (preparation.previousSummary) preparation.previousSummary = summaryForgetting(agentId, preparation.previousSummary, branch, ctx.cwd);
				if (firstKept >= 0 && cutIsLearned(file, branch.slice(start, firstKept), branch)) {
					const previous = preparation.previousSummary ?? "";
					const keep = previous.trim() !== "" && !everythingBeforeLearned(agentId, conversationId, file, branch.slice(0, start));
					return { compaction: { summary: keep ? previous : "", firstKeptEntryId: preparation.firstKeptEntryId, tokensBefore: preparation.tokensBefore, details: ROOM_CUT_DETAILS } };
				}
			}
			if (!ctx.model) return undefined;
			const next = room.next?.() ?? undefined;
			const written = await writeSummary({ agentId, chat: { provider: ctx.model.provider, model: ctx.model.id }, ...(next ? { next } : {}), preparation, branch, instructions: event.customInstructions, mayWait: event.reason === "threshold" ? "unreached" : room.early?.(event.reason) ? "unwritten" : undefined, ...(room.meter ? { meter: room.meter } : {}), signal: event.signal, registry: ctx.modelRegistry as never, cwd: ctx.cwd, log: room.log });
			return written ? { compaction: written } : { cancel: true };
		});
		if (conversationId === null) return;
		pi.on("context", (event) => {
			const kept = event.messages.filter((message) => !(message.role === "compactionSummary" && !message.summary.trim()));
			return kept.length === event.messages.length ? undefined : { messages: kept };
		});
	};
}
