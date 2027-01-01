// A turn a kill ended says so, with the line a clean stop lands. A keyed turn
// says it runs, with its question, in its room's folder until it finishes
// (turn-pieces-store.ts `running`); a kill leaves that behind. The page saves
// the question some time after it is sent, so after a kill mid-answer it may
// be missing too. The room's settle (room-settle.ts), the step every reader of
// the room runs first, lands the question as a clean stop does (a saved copy
// is only stamped) and STOP_CUT_ANSWER_SENTENCE after the turn's last item,
// under the id a clean stop's landing gives it, and then removes the file, so
// the line lands once and never on a later turn. On a shared server the line
// names who started the turn, so only that person is asked to send again, and the file
// also holds each message the answer took, with who sent it, which lands the
// same way (thread-items-by-id.ts `landTakenMessages`), and each message sent
// into it that it had not taken yet, which goes back to its sender as held,
// never into the conversation and never sent on by itself; held again after a
// kill before the file's removal, it is the same message held once.
//
// The line is marked landed, so a save from a window that still holds the
// copy it had before the kill keeps it. A part of the answer the page saved is
// not: a window open across the kill keeps its own copy of an item of its turn
// the server did not mark (apps/web-ui/src/room-thread-items.ts
// `withShownTurn`), which can be longer, and saves it with the line.
//
// An answer that had ended whole, killed while the runtime's work after it still
// ran, is in the file too (`finished`): it lands as its settle would have
// landed it, without the line.
//
// The notes an answer had deleted from memory at the person's ask are kept
// beside it (`forgot`) until it ends: their step's result alone holds them for
// Undo, and a kill can come before that is saved.
//
// A killed turn's file is older than this process, so one look per room per
// process finds them all, and the room's first settle comes before any turn
// of this process begins there (beginPersistentAgentTurn settles first). A
// look that failed looks again at the next settle, so a conversation this
// process has run a turn in owns its file then: that turn is running, or it
// finished and its file went with it. One whose file could not be removed at
// its end has the room looked at again (lookAgainAt): the end already landed
// it, so that look holds only the messages the file still names that are
// neither held nor in the conversation, and removes the file. Landing
// again after a kill between the line and the file's removal finds the line
// by its id and writes nothing.

import { refuseWhileForgetWaits } from "./memory-commit.js";
import { findMemoryEditRecord } from "./memory-entries-store.js";
import { getPersistentAgentActiveTurnState } from "./persistent-agent-store.js";
import { recordPersistentAgentUnseenLandedAnswer } from "./persistent-agent-turns.js";
import { getPersistentAgentThreadOrThrow, writePersistentAgentThread } from "./persistent-agent-threads.js";
import { forgottenRowKey, PERSISTENT_ROOM_FORGET_TOOL_NAME } from "./persistent-room-tool-policy.js";
import { holdUntakenOfKilledTurn, readHeldMessages } from "./room-held-words.js";
import { failureLineId, landTakenMessages, landTurnItems, type MessageAuthor, ofTurn, partialLineId, stepId, type ThreadItem } from "./thread-items-by-id.js";
import { dropForgotInChat, dropRunningTurn, type ForgotInChat, isResent, readForgotInChat, readTurnItemsMemory, type ResentMessage, runningTurnConversations, type RunningTurn, runningTurnOrThrow, withdrawUntakenOf } from "./turn-pieces-store.js";
import { bubbleIdOf } from "./steer-route.js";
import { STOP_CUT_ANSWER_SENTENCE } from "./turn-ended-by.js";
import { isSharedServer } from "./server-hooks.js";

/** The conversation's items with a killed turn whose answer had ended whole, or null when the kill came after its landing. */
function withFinishedTurn(file: readonly ThreadItem[], turn: RunningTurn, finished: readonly ThreadItem[], recentKeys: readonly string[], removed: ReadonlySet<string>): ThreadItem[] | null {
	const landed = new Set(file.filter((item) => item.landed === true).map((item) => item.id));
	if (finished.every((item) => landed.has(item.id) || removed.has(String(item.id)))) return null;
	return landTurnItems(file, finished, { key: turn.key, continued: turn.continued, startAnchorId: turn.startAnchorId, recentKeys }, removed);
}

/**
 * The items with each step of the killed turn that deleted notes from memory as its result would have it, so its row
 * stands under the answer with Undo: the page may have saved the step without its result, or not at all. A new one goes
 * after the turn's last item, at `at`. Answers the items and where the turn ends now.
 */
function withForgotNotes(items: ThreadItem[], at: number, key: string, removed: ReadonlySet<string>, steps: readonly ForgotInChat[]): { items: ThreadItem[]; at: number } {
	for (const { callId, notes } of steps) {
		const told = { status: "done", details: { outcome: "deleted", deleted: notes }, landed: true };
		if (items.some((item) => item.kind === "tool" && item.callId === callId)) {
			items = items.map((item) => (item.kind === "tool" && item.callId === callId && item.details === undefined ? { ...item, ...told } : item));
			continue;
		}
		let n = 1;
		while (removed.has(stepId(key, n)) || items.some((item) => item.id === stepId(key, n))) n += 1;
		items = [...items.slice(0, at + 1), { kind: "tool", id: stepId(key, n), name: PERSISTENT_ROOM_FORGET_TOOL_NAME, args: {}, callId, ...told }, ...items.slice(at + 1)];
		at += 1;
	}
	return { items, at };
}

/**
 * The conversation's items with the killed turn's question and the clean stop's line after the turn's last item, or null when its line is there already.
 * `askedBy`, on a shared server: who started the turn (null for nobody or not known); only that person is served the line whole (thread-items-by-id.ts `itemsAsShown`).
 */
function withStopLine(file: readonly ThreadItem[], turn: RunningTurn, recentKeys: readonly string[], removed: ReadonlySet<string>, forgotten: readonly ForgotInChat[], askedBy?: MessageAuthor | null): ThreadItem[] | null {
	const { key } = turn;
	// The messages the answer took (on a shared server, with who sent them) land apart: they came after answer parts the record does not hold.
	const first = turn.own.filter((item) => item.steered !== true);
	const taken = turn.own.filter((item) => item.steered === true);
	const takenIds = new Set(taken.map((item) => item.id));
	let items = landTakenMessages(first.length ? landTurnItems(file, first, { key, continued: turn.continued, startAnchorId: turn.startAnchorId, recentKeys }, removed) : [...file], taken, key, removed);
	const answered = items.some((item) => item.kind === "assistant" && ofTurn(item, key) && String(item.text ?? "").trim());
	const id = answered ? partialLineId(key) : failureLineId(key);
	if (items.some((item) => item.id === id)) return null;
	// After the turn's last item; a Try again the page saved nothing of goes after the item it continues.
	let at = -1;
	items.forEach((item, index) => { if (ofTurn(item, key) || takenIds.has(item.id)) at = index; });
	if (at < 0 && turn.startAnchorId) at = items.findIndex((item) => item.id === turn.startAnchorId);
	if (at < 0) at = items.length - 1;
	const forgot = withForgotNotes(items, at, key, removed, forgotten);
	[items, at] = [forgot.items, forgot.at];
	return [...items.slice(0, at + 1), { kind: "system", id, text: STOP_CUT_ANSWER_SENTENCE, level: "error", landed: true, ...(askedBy !== undefined ? { askedBy } : {}) }, ...items.slice(at + 1)];
}

const LOOKED = new Set<string>();

/** A turn of this process ended in the room and its running-turn file could not be removed: the next settle looks again. */
export function lookAgainAt(roomDir: string): void {
	LOOKED.delete(roomDir);
}

/**
 * Lands the line of every turn of this room a kill ended: one folder read, at the room's first settle in this process.
 * `resent`: the message a turn about to begin sends again; an ended answer's record keeps it, held nowhere, for the new
 * turn's record to take its place, so a start refused after this leaves it for the next settle.
 */
export function landKilledTurnLines(agentId: string, roomDir: string, resent?: ResentMessage): void {
	if (LOOKED.has(roomDir)) return;
	LOOKED.add(roomDir);
	for (const conversationId of runningTurnConversations(roomDir)) {
		let turn: ReturnType<typeof getPersistentAgentActiveTurnState>;
		// A file whose name is no conversation's is nobody's turn: it stays, and the room's other files are looked at.
		try { turn = getPersistentAgentActiveTurnState(agentId, conversationId); } catch { continue; }
		if (turn.state !== "idle") continue;
		try {
			// Ended in this process and its file's removal failed: the end landed the turn and held or handed back each message
			// it had not taken. The record still names only those whose hold failed, or whose hand-back it could not write:
			// each one neither held nor in the conversation is held now, so none is lost and none is both sent and held.
			if (turn.updatedAt > 0) {
				const left = runningTurnOrThrow(agentId, conversationId);
				if (left?.untaken?.length) {
					const held = new Set(readHeldMessages(agentId, conversationId).flatMap((message) => [message.id, message.from ?? ""]));
					const shown = new Set(((getPersistentAgentThreadOrThrow(agentId, conversationId)?.items ?? []) as ThreadItem[]).map((item) => item.id));
					// A message the answer took lands as the bubble it showed as.
					const sendsAgain = (message: (typeof left.untaken)[number]) => isResent(conversationId, message, resent);
					const lost = left.untaken.filter((message) => !sendsAgain(message) && !held.has(message.id) && !shown.has(message.id) && !shown.has(bubbleIdOf(message.id)));
					if (lost.length) holdUntakenOfKilledTurn(agentId, conversationId, lost, left.key);
					// Named no more, so a removal that fails again never holds them a second time: a Remove meanwhile stays one.
					withdrawUntakenOf(agentId, conversationId, (message) => !sendsAgain(message));
					// Left for the new turn's record; a start refused after this settle finds it at the next one.
					if (left.untaken.some(sendsAgain)) {
						LOOKED.delete(roomDir);
						continue;
					}
				}
				dropRunningTurn(agentId, conversationId);
				continue;
			}
			const running = runningTurnOrThrow(agentId, conversationId);
			const memory = readTurnItemsMemory(agentId, conversationId);
			const thread = running ? getPersistentAgentThreadOrThrow(agentId, conversationId) : null;
			const finished = running?.finished;
			// Its save finished by now, if it had begun (room-settle.ts); one that had not deleted nothing. One that could not
			// be finished yet throws: its notes wait here for the next look.
			const forgot = readForgotInChat(agentId, conversationId);
			if (forgot.length > 0) refuseWhileForgetWaits(roomDir);
			const erased = forgot.filter(({ callId }) => findMemoryEditRecord(agentId, (record) => record.kind === "forget" && record.requestId === forgottenRowKey(conversationId, callId)) !== null);
			const items = running && thread && thread.state !== "closed" ? finished ? withFinishedTurn((thread.items ?? []) as ThreadItem[], running, finished, memory.keys, new Set(memory.removed)) : withStopLine((thread.items ?? []) as ThreadItem[], running, memory.keys, new Set(memory.removed), erased, isSharedServer() ? memory.askers.find((asker) => asker.key === running.key)?.by ?? null : undefined) : null;
			// The lists say it too, until a page in view opens the conversation: first, so a kill in between leaves no line nobody is told of.
			if (running && thread && items) recordPersistentAgentUnseenLandedAnswer(agentId, { threadId: conversationId, turnId: running.key, terminalReason: finished ? "completed" : "failed", stoppedEarly: !finished });
			if (thread && items) writePersistentAgentThread(agentId, conversationId, { state: thread.state, origin: thread.origin, model: thread.model, items }, { allowInactiveProfileModel: true, keepRuntimeIfMoved: true });
			// What was sent into the answer and not taken goes back to its senders, held, before the record that names it goes:
			// in a conversation the room left, the held words move on with the room's others (room-held-words.ts).
			if (running?.untaken) holdUntakenOfKilledTurn(agentId, conversationId, running.untaken, running.key);
			dropForgotInChat(agentId, conversationId);
			dropRunningTurn(agentId, conversationId);
		} catch (error) {
			LOOKED.delete(roomDir);
			console.error(`[killed-turn-line] a killed turn in ${agentId} could not be told yet: ${(error as Error)?.name ?? "Error"}`);
		}
	}
}
