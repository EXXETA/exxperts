// When a one-chat room shortens what its chat model reads, and what it keeps.
//
// Before her message or a scheduled run is sent, the room asks whether the
// chat in view has reached the net with a cut it may take (shorteningDue): at
// the net, a cut holding anything not learned is taken only where
// NET_CUTS_UNLEARNED says so; the runtime's own threshold and overflow stay on
// as nets behind it. A due cut goes through the session's compact(), as the
// room already shortens a private conversation, and a segment closes after it.
//
// The room's hook decides what the runtime writes at every shortening, its own
// included: where every message the cut takes is learned and none is marked,
// the room's notes stand for them, so no summary call is made: the kept summary
// stays as it is, or goes where everything it covers is learned too. Otherwise
// the runtime writes its summary, as today. A summary the room's cut left empty
// is never sent to the model.

import { estimateTokens, findCutPoint, type ExtensionAPI, type SessionEntry } from "@exxeta/exxperts-runtime";
import { leftOutOfLearning } from "./memory-learn.js";
import { readLearnedEntries, readSkippedEntries } from "./room-learned-mark.js";
import { readMarks } from "./room-segment-marks.js";
import { closedSegmentFiles, readClosedSegment } from "./room-segments.js";
import { ROOM_CUT_DETAILS, sessionPathOf } from "./room-segment-close.js";
import { numbersOfSession, type NumberedSession } from "./room-session-settings.js";
import { chatInView, NET_CUTS_UNLEARNED, shortensAtNet, type RoomNumbers } from "./room-shortening-numbers.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";

export type ShorteningDue = { due: false } | { due: true; at: "net" | "pause"; cutLearned: boolean };

/**
 * Pure. Step 6 passes atPause false; step 8 passes memory-pause.ts's answer. With atPause, due only when the view has
 * reached the mark and the cut is learned. netCutsUnlearned defaults to NET_CUTS_UNLEARNED; smokes pass each answer.
 * The net is a net: a view at it is due there whether or not a pause has begun.
 */
export function shorteningDue(input: { view: number; numbers: RoomNumbers; cutLearned: boolean; atPause: boolean; netCutsUnlearned?: boolean }): ShorteningDue {
	const { view, numbers, cutLearned, atPause } = input;
	if (shortensAtNet(view, numbers, cutLearned, input.netCutsUnlearned ?? NET_CUTS_UNLEARNED)) return { due: true, at: "net", cutLearned };
	if (atPause && cutLearned && view >= numbers.mark) return { due: true, at: "pause", cutLearned };
	return { due: false };
}

/** Entries whose words a learn reads. */
const takesWords = (entry: { type: string }): boolean => entry.type === "message" || entry.type === "custom_message";

/** The part before the newest summary's kept tail, where a summary covers it, else nothing: [0, boundary). */
function summaryBoundary(branch: readonly SessionEntry[]): number {
	for (let index = branch.length - 1; index >= 0; index -= 1) {
		const entry = branch[index]!;
		if (entry.type !== "compaction") continue;
		const kept = branch.findIndex((each) => each.id === entry.firstKeptEntryId);
		return kept >= 0 ? kept : index + 1;
	}
	return 0;
}

/**
 * What the runtime's next shortening of this path would cut, by its own cut point (compaction.ts prepareCompaction,
 * which it does not export): the entries with words from the newest summary's kept tail to the new one. Null when it
 * would cut nothing.
 */
export function nextCut(branch: readonly SessionEntry[], keepRecentTokens: number): { entries: SessionEntry[]; firstKeptEntryId: string } | null {
	if (branch.length === 0 || branch.at(-1)!.type === "compaction") return null;
	const start = summaryBoundary(branch);
	const point = findCutPoint(branch as SessionEntry[], start, branch.length, keepRecentTokens);
	const firstKept = branch[point.firstKeptEntryIndex];
	if (!firstKept?.id) return null;
	const entries = branch.slice(start, point.firstKeptEntryIndex).filter(takesWords);
	return entries.length ? { entries, firstKeptEntryId: firstKept.id } : null;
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
		let whole = 0;
		for (const entry of branch.slice(point.turnStartIndex)) {
			if (entry.type === "message") whole += estimateTokens(entry.message);
			else if (entry.type === "custom_message") whole += Math.ceil(JSON.stringify(entry.content ?? "").length / 4);
		}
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
	try {
		const learned = readLearnedEntries(sessionFile);
		const skipped = readSkippedEntries(sessionFile);
		const marks = readMarks(sessionFile);
		return entries.every((entry) => ((learned.has(entry.id) && !skipped.has(entry.id)) || leftOut.has(entry.id)) && !marks.learningOff.has(entry.id) && !marks.forgotten.has(entry.id));
	} catch {
		return false;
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

/** What the check before a message reads of a bound session: its numbers' parts, its messages, its path and its tail. */
export interface CheckedSession extends NumberedSession {
	messages: Parameters<typeof chatInView>[0];
	sessionManager: { getBranch(): SessionEntry[] };
	settingsManager: { getCompactionSettings(): { keepRecentTokens: number } };
}

/** The check before her message or a scheduled run is sent, for a bound session of a one-chat room. `atPause`: the pause clock's answer (memory-pause.ts chatAtPause). */
export function shorteningDueForSession(session: CheckedSession, sessionFile: string, options: { netCutsUnlearned?: boolean; atPause?: boolean } = {}): ShorteningDue {
	const numbers = numbersOfSession(session);
	if (!numbers) return { due: false };
	const cut = nextCut(session.sessionManager.getBranch(), session.settingsManager.getCompactionSettings().keepRecentTokens);
	if (!cut) return { due: false };
	return shorteningDue({ view: chatInView(session.messages), numbers, cutLearned: cutIsLearned(sessionFile, cut.entries, session.sessionManager.getBranch()), atPause: options.atPause === true, ...(options.netCutsUnlearned === undefined ? {} : { netCutsUnlearned: options.netCutsUnlearned }) });
}

/** Whether the session's next shortening is the room's own cut, which makes no call: what it would cut is learned and unmarked. */
export function nextShorteningIsRoomCut(session: Pick<CheckedSession, "sessionManager" | "settingsManager">, sessionFile: string): boolean {
	const cut = nextCut(session.sessionManager.getBranch(), session.settingsManager.getCompactionSettings().keepRecentTokens);
	return cut !== null && cutIsLearned(sessionFile, cut.entries, session.sessionManager.getBranch());
}

/** The room's hook, for a one-chat room's sessions only: the room's cut where the cut is learned, the runtime's summary elsewhere, and no empty summary ever sent. */
export function roomShorteningExtension(agentId: string, conversationId: string) {
	return (pi: ExtensionAPI) => {
		pi.on("session_before_compact", (event, ctx) => {
			const file = ctx.sessionManager.getSessionFile();
			if (!file) return undefined;
			const branch = event.branchEntries;
			const start = summaryBoundary(branch);
			const firstKept = branch.findIndex((entry) => entry.id === event.preparation.firstKeptEntryId);
			// A cut the runtime reads as split only for the model changes before the person's message splits no turn: the
			// turn before goes into the one summary, which the runtime makes from this same preparation.
			const preparation = event.preparation;
			if (preparation.isSplitTurn && firstKept >= 0 && !splitsTurn(branch, { firstKeptEntryIndex: firstKept, isSplitTurn: true })) {
				preparation.messagesToSummarize = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
				preparation.turnPrefixMessages = [];
				preparation.isSplitTurn = false;
			}
			if (firstKept < 0 || !cutIsLearned(file, branch.slice(start, firstKept), branch)) return undefined;
			const previous = event.preparation.previousSummary ?? "";
			const keep = previous.trim() !== "" && !everythingBeforeLearned(agentId, conversationId, file, branch.slice(0, start));
			return { compaction: { summary: keep ? previous : "", firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: event.preparation.tokensBefore, details: ROOM_CUT_DETAILS } };
		});
		pi.on("context", (event) => {
			const kept = event.messages.filter((message) => !(message.role === "compactionSummary" && !message.summary.trim()));
			return kept.length === event.messages.length ? undefined : { messages: kept };
		});
	};
}
