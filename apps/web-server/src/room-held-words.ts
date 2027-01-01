// The one owner of a room's waiting, held and offered words: every move of them
// goes through here, nothing else writes the waiting line or the held lists, and
// the room's code reads them only through here (held-messages-store.ts keeps
// their files). A move works from the files alone
// and keeps nothing between calls; the room's host (room-socket.ts) acts on what
// it returns: it tells the pages, ends an offer, pauses its line.

import fs from "node:fs";
import path from "node:path";
import { beganInLinesLeftBehind, clearResending, conversationsWithWords, dropHeldMessages, dropLineEntries, heldFileKeepsWords, heldIdFor, heldInListsLeftBehind, heldMessageFiles, heldWordsFiles, type HeldCause, type HeldMessage, holdInPlaceOf, type TakenCopy, holdMoved, keepBegunEntries, keepBegunEntry, type LineEntry, lineMayHoldMessages, lineWordsOf, readHeldMessages, readKnownHeld, readKnownLine, readLine, type RecordLink, withLinksOf, wordsInWordFile } from "./held-messages-store.js";
import { bubbleIdOf } from "./steer-route.js";
import { dropForgetNoticeOf, type ForgetWords, forgetNoticeHolders, forgetNoticeOf, forgetNoticeShown, readForgetCleanup } from "./forget-purge-store.js";
import { MAX_HELD_MESSAGES, MAX_QUEUED_MESSAGE_CHARS } from "./held-message-limits.js";
import { eraseStepBack, type ErasingManager, handedStepBacks, returnedPromptOf, type ReturnedPrompt, settleReturnedPrompt } from "./failed-prompt-step-back.js";
import { lastMessageAuthor } from "./edit-last-message.js";
import { openPersistentAgentPiSessionManager, persistentRoomConversationCwd } from "./persistent-agent-conversation-model.js";
import { modelNotOffered } from "./model-not-offered.js";
import { modelNotOnAccount } from "./model-not-on-account.js";
import { getPersistentAgentThread, removeEditedAwayItems } from "./persistent-agent-threads.js";
import { createPersistentAgentInstance, getPersistentAgentActiveTurnState, getPersistentAgentRuntimeState } from "./persistent-agent-store.js";
import { persistentAgentRootPath } from "./persistent-room-workspace-policy.js";
import { dropKeptLanding, keptLandingConversations, keptLandingFiles, keptLandingsByConversation, readKeptLanding, readRunningTurn, runningTurnConversations, turnPieceFiles, type UntakenMessage, withdrawKeptWordsOf, withdrawUntakenOf } from "./turn-pieces-store.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { type ClosedSegmentSession, closedSegmentFiles, readClosedSegment } from "./room-segments.js";
import { type MessageAuthor, readMessageAuthor, sameAuthor } from "./thread-items-by-id.js";

// The moves that are one write each.
export { changeLineEntry, claimLineHead, clearResending, lineChangeRefused, dropCredentialCauses, dropHeldMessages, dropLineEntries, holdEditOf, holdMessages, holdMoved, holdRefusedInPlaceOf, joinLine, markLineEntryBegun, markResending, takeHeldMessages, unclaimLineEntry } from "./held-messages-store.js";
// The reads of the line and the held lists, and their shapes.
export { heldAsShown, heldIdFor, heldMessageOf, type HeldCause, type HeldMessage, offWins, unheldAsShown, type LineChange, type LineEntry, lineMayHoldMessages, lineWordsOf, readHeldMessageList, readHeldMessages, readKnownLine, readLine, readTakenCopies, stillWaiting, type TakenCopy } from "./held-messages-store.js";

type Log = { warn(fields: Record<string, unknown>, line: string): void };

// One writer's words: a person's on a shared server, the one person's on the desktop, where no message names one.
const sameWriter = (a: MessageAuthor | undefined, b: MessageAuthor | undefined): boolean => (a || b ? sameAuthor(a, b) : true);

/** Whether a waiting message's sender may still use the room (server-hooks.ts personMayUseRoom): anything but yes is no. */
export function senderMayUseRoom(roomId: string, author: MessageAuthor): boolean {
	try { return serverHooks().personMayUseRoom?.(roomId, author) === true; } catch { return false; }
}

/**
 * Whether a conversation still keeps people's words, the question a retire asks: messages waiting for their answer (a
 * line that can't be read may hold some), or words on disk (a held list with a message in it, a line, a write a crash cut short, or folders
 * that can't be listed). Remember and a switch ask only about waiting messages (held-messages-store.ts lineMayHoldMessages).
 */
export function keepsWords(agentId: string, conversationId: string): boolean {
	if (lineMayHoldMessages(agentId, conversationId)) return true;
	try {
		return heldMessageFiles(persistentAgentRootPath(agentId), conversationId, true).some(heldFileKeepsWords);
	} catch {
		return true;
	}
}

/**
 * Whether a new message may enter the room (a prompt, a message to the running answer, a line join): the one place the
 * held words' bound is kept. Every later move of its words (a failure, a Stop, a hand-back, a take-back) holds them past
 * the limits, so a sender at MAX_HELD_MESSAGES sends nothing new until they send on or remove one (`replacing`: the held
 * messages the new one leaves in place of, an edit's or those it is sent in place of, which go as it comes). On a shared server a message is also no longer
 * than one the line or the held list keeps (MAX_QUEUED_MESSAGE_CHARS); the desktop's disk is its person's own.
 * A held list that can't be read counts as none: a write to it is refused anyway.
 */
export function newMessageRefusal(agentId: string, conversationId: string, writer: MessageAuthor | undefined, text: string, replacing: readonly string[] = []): "held-full" | "too-long" | null {
	if (tooLongRefusal(text)) return "too-long";
	const theirs = readHeldMessages(agentId, conversationId).filter((message) => !replacing.includes(message.id) && !message.resending && sameWriter(message.author, writer));
	return theirs.length >= MAX_HELD_MESSAGES ? "held-full" : null;
}

/**
 * The words of a message sent in place of held messages (`inPlaceOf`, in its order) without those of the ones gone: its
 * words are theirs joined, as the page sends queued messages together (outgoing-messages.ts nextBatch). Each part is
 * told by its held copy's words (`copies`) or, taken already, by its length (`taken`); one id with neither, never held,
 * is the sender's own words and takes the rest. Undefined when none is left, or when its words can't be told apart.
 */
export function wordsWithout(words: string, inPlaceOf: readonly string[], copies: readonly HeldMessage[], taken: readonly TakenCopy[], gone: readonly string[]): string | undefined {
	const textOf = new Map(copies.map((copy) => [copy.id, copy.text]));
	const sizeOf = new Map(taken.map((copy) => [copy.id, copy.size]));
	const size = (id: string): number | undefined => textOf.get(id)?.length ?? sizeOf.get(id);
	const unknown = inPlaceOf.filter((id) => size(id) === undefined);
	if (unknown.length > 1) return undefined;
	const known = inPlaceOf.reduce((sum, id) => sum + (size(id) ?? 0), 0) + 2 * (inPlaceOf.length - 1);
	if (known > words.length || (!unknown.length && known !== words.length)) return undefined;
	const parts: string[] = [];
	let at = 0;
	for (const [n, id] of inPlaceOf.entries()) {
		if (n > 0) {
			if (words.slice(at, at + 2) !== "\n\n") return undefined;
			at += 2;
		}
		const part = words.slice(at, at + (size(id) ?? words.length - known));
		if (textOf.has(id) && part !== textOf.get(id)) return undefined;
		parts.push(part);
		at += part.length;
	}
	const left = parts.filter((_part, n) => !gone.includes(inPlaceOf[n]!));
	return left.length ? left.join("\n\n") : undefined;
}

/** An edit of the newest message holds no new one, so only the length bound is its: a held copy of it is read back whole. */
export function tooLongRefusal(text: string): "too-long" | null {
	return isSharedServer() && text.length > MAX_QUEUED_MESSAGE_CHARS ? "too-long" : null;
}

/** The names of the files a waiting message was sent with, as a held message names them: sent again with it. */
export const filesOfEntry = (entry: LineEntry): Pick<HeldMessage, "files"> => (entry.shown?.files.length ? { files: entry.shown.files.map((file) => file.name) } : {});

/** A begun waiting message's words and files as its sender's held message: under an id no turn has used, naming the message they came from. */
const heldCopyOf = (entry: LineEntry): HeldMessage => ({ id: heldIdFor(entry.id), text: lineWordsOf(entry), author: entry.author, from: entry.id, ...(entry.sentAfter ? { sentAfter: entry.sentAfter } : {}), ...filesOfEntry(entry), ...(entry.record?.length ? { record: entry.record } : {}), ...(entry.was?.length ? { was: entry.was } : {}), memoryOff: entry.memoryOff });

/** A waiting message whose answer never began as its sender's held message, under its own id, with its files. */
const heldAsItIs = (entry: LineEntry): HeldMessage => ({ id: entry.id, text: lineWordsOf(entry), author: entry.author, ...filesOfEntry(entry), memoryOff: entry.memoryOff });

/**
 * Whether each sender may use the room now, each asked once: one look at a line. On the desktop no message names a
 * sender, and nothing is held or hidden for one.
 */
export function sendersMayUseRoom(roomId: string): (author: MessageAuthor) => boolean {
	if (!isSharedServer()) return () => true;
	const known = new Map<string, boolean>();
	return (author) => {
		const key = JSON.stringify([author.space, author.person]);
		const may = known.get(key) ?? senderMayUseRoom(roomId, author);
		known.set(key, may);
		return may;
	};
}

/**
 * A person's Stop: their messages waiting their turn, not yet taken, become their held messages under their own ids, with
 * their files, so none starts once the stopped answer ends. Held first, then out of the line, a move the held limits never
 * refuse; a cut between the two leaves the line's copy, which the next settle takes out (settleLine). One whose id is held
 * already with other words stays in the line. Whether any moved.
 */
export function holdWaitingOf(agentId: string, conversationId: string, who: MessageAuthor): boolean {
	const theirs = readLine(agentId, conversationId).filter((entry) => !entry.claimed && !entry.began && sameAuthor(entry.author, who));
	if (theirs.length === 0) return false;
	const refused = holdMoved(agentId, conversationId, theirs.map(heldAsItIs));
	const moved = theirs.map((entry) => entry.id).filter((id) => !refused.includes(id));
	if (moved.length) dropLineEntries(agentId, conversationId, moved);
	return moved.length > 0;
}

/**
 * The messages a running answer had not taken yet when a kill ended it (turn-pieces-store.ts `untaken`), held for their
 * senders after the turn's own message, as a Stop holds them: under their own ids, or under one no message has where
 * theirs is held with other words. A move the held limits never refuse, and none is sent on by itself. Throws when the
 * list can't be written or can't take one; the caller keeps the running record, and the next settle holds them again.
 */
export function holdUntakenOfKilledTurn(agentId: string, conversationId: string, untaken: readonly HeldMessage[], sentAfter: string): void {
	const moved = untaken.map((message) => ({ ...message, sentAfter }));
	const refused = holdMoved(agentId, conversationId, moved);
	const again = moved.filter((message) => refused.includes(message.id)).map((message) => ({ ...message, id: heldIdFor(message.id) }));
	if (again.length && holdMoved(agentId, conversationId, again).length) throw new Error("an untaken message of a killed answer could not be held");
}

/**
 * A person's ending of untaken messages that only a running-turn record names (withdrawUntakenOf): on a shared server
 * each is handed to the deletions list first, under its own id, as a held message's is, so a restore from a pack taken
 * before never holds it again. Whether any went; throws as the list's slot and withdrawUntakenOf do, and nothing goes.
 */
export function endUntakenOf(agentId: string, conversationId: string, theirs: (message: UntakenMessage) => boolean): boolean {
	if (isSharedServer()) for (const message of readRunningTurn(agentId, conversationId)?.untaken?.filter(theirs) ?? []) noteHeldDeletion(agentId, [message.id], message.author);
	return withdrawUntakenOf(agentId, conversationId, theirs);
}

/**
 * Waiting messages whose answer never began, of senders who may not use the room now, held for them as they are: under
 * their own ids, or under one no message has where theirs is held with other words. The held limits never refuse it.
 * The ids held; throws when the list can't be written or can't take one, and the caller then leaves them all in the
 * line, where no page is shown them (room-live-sessions.ts lineShownTo) and none runs, for the next settle.
 */
function holdAway(agentId: string, conversationId: string, away: readonly LineEntry[]): string[] {
	if (away.length === 0) return [];
	const refused = holdMoved(agentId, conversationId, away.map(heldAsItIs));
	const again = away.filter((entry) => refused.includes(entry.id));
	if (again.length && holdMoved(agentId, conversationId, again.map(heldCopyOf)).length) throw new Error("a waiting message of a sender who may not use the room could not be held");
	return away.map((entry) => entry.id);
}

/**
 * The people who may not use the room now (removed, left, switched off, or a role that can't be read): their waiting
 * messages become their held messages (holdAway), so nobody else is shown them and none runs; nothing is deleted for
 * them. Not one claimed for its start, which asks again before it begins (room-socket.ts), unless `claimedToo`: no host
 * runs the line now. Whether the line changed; throws what the hold throws.
 */
export function holdWaitingOfThoseAway(agentId: string, conversationId: string, claimedToo = false): boolean {
	const may = sendersMayUseRoom(agentId);
	const moved = holdAway(agentId, conversationId, readLine(agentId, conversationId).filter((entry) => !entry.began && (claimedToo || !entry.claimed) && !may(entry.author)));
	if (moved.length) dropLineEntries(agentId, conversationId, moved);
	return moved.length > 0;
}

/** Whether the line still holds this message claimed for its start and not begun; undefined when the line can't be read. */
export function claimedInLine(agentId: string, conversationId: string, id: string): boolean | undefined {
	try {
		return readKnownLine(agentId, conversationId).some((entry) => entry.id === id && entry.claimed && !entry.began);
	} catch {
		return undefined;
	}
}

/**
 * A person's waiting messages whose answer never began, in every conversation of the room, claimed for a start or not,
 * held for them as they are (holdAway): an add-back's first step, so nothing of theirs a removal's move left in a line
 * runs once their role is back; a start that claimed one finds it gone (room-socket.ts). `stillAway` is asked again
 * in the same call before each line, so a person given their role back meanwhile keeps what they sent since. Each line
 * is read strictly: throws when a line or a held list can't be read or written, and the caller then gives no role.
 */
export async function holdWaitingOfEverywhere(agentId: string, who: MessageAuthor, stillAway: () => boolean): Promise<void> {
	for (const conversation of (await heldWordsFiles(agentId)).lines) {
		if (!stillAway()) return;
		const moved = holdAway(agentId, conversation, readKnownLine(agentId, conversation).filter((entry) => !entry.began && sameAuthor(entry.author, who)));
		if (moved.length) dropLineEntries(agentId, conversation, moved);
	}
}

/**
 * Messages of people who may not use the room, out of a running answer, whose hold the disk refused: kept in the line,
 * begun, where no page is shown them and none runs, and the next settle holds them for their sender (settleLine), so
 * they outlast the answer and its host. One write, in their order; throws when the line can't be written.
 */
export function keepAwayInLine(agentId: string, conversationId: string, messages: readonly HeldMessage[]): void {
	const at = Date.now();
	keepBegunEntries(agentId, conversationId, messages.filter((message) => message.author).map((message, index) => ({ id: message.id, text: message.text, shown: { text: message.text, files: [] }, author: message.author, at: at + index, ...(message.sentAfter ? { sentAfter: message.sentAfter } : {}), memoryOff: message.memoryOff }) as LineEntry));
}

/**
 * Why a failed message was not sent, kept with its held copy: the kinds and ids its line is worded from, the words of
 * the attempt read here for the kinds they name (a model not on the account, or no longer offered) and never kept. A
 * failure the page cannot word without them (a context limit the words state, Details) reads as its kind alone.
 */
export function heldCauseOf(returned: ReturnedPrompt): HeldCause | undefined {
	const words = (returned.words ?? "").slice(0, 300);
	const failure = returned.failure === "overflow" ? "overflow" : words && modelNotOnAccount(words) ? "not-on-account" : words && modelNotOffered(words) ? "not-offered" : returned.failure;
	const cause: HeldCause = {
		...(failure ? { failure } : {}),
		...(returned.model ? { model: { provider: returned.model.provider, model: returned.model.model } } : {}),
		...(returned.quotaWay ? { quotaWay: returned.quotaWay } : {}),
		...(returned.gatewayFind ? { gatewayFind: returned.gatewayFind } : {}),
		...(returned.notice ? { notice: true as const } : {}),
		...(returned.key ? { key: returned.key } : {}),
		...(returned.stopped ? { stopped: true as const } : {}),
	};
	return Object.keys(cause).length ? cause : undefined;
}

/**
 * A failed message's words back to its sender (`words`, into the conversation `into`), held and marked not sent: a move,
 * never refused for the held limits. Refused only for an id held already with other words; a write that fails keeps a
 * waiting message (`entry`) in the line, begun, and a page's stays with its step back, tried again later (room-socket.ts
 * giveBackOffered): its words are nowhere else.
 */
export function holdFailedWords(agentId: string, conversationId: string, words: HeldMessage, entry: LineEntry | undefined, into: string): { held: boolean } | { unwritten: unknown } {
	// A held message sent again (its copy kept, marked, under the message's own id) that failed again: the new copy takes
	// that copy's links and ids, so its ending erases every try, and that copy goes in the same write. Its words come
	// from that id, or, taken into a running answer, from its bubble's.
	let resent: HeldMessage | undefined;
	try { resent = isSharedServer() && words.from ? readKnownHeld(agentId, conversationId).find((message) => (message.id === words.from || bubbleIdOf(message.id) === words.from) && message.resending) : undefined; } catch {}
	const copy: HeldMessage = resent ? withLinksOf({ ...words, notSent: true }, resent) : { ...words, notSent: true };
	const kept = entry && (copy.record || copy.was) ? { ...entry, ...(copy.record ? { record: copy.record } : {}), ...(copy.was ? { was: copy.was } : {}) } : entry;
	try {
		let held: boolean;
		if (resent && into === conversationId) held = holdInPlaceOf(agentId, into, copy, resent).length === 0;
		else {
			held = holdMoved(agentId, into, [copy]).length === 0;
			// Across a move, the new copy first; a cut between leaves the old one, which the next open drops (settleResending).
			if (held && resent) dropHeldMessages(agentId, conversationId, [resent.id]);
		}
		if (!held && kept) keepBegunEntry(agentId, conversationId, kept);
		return { held };
	} catch (error) {
		if (kept) try { keepBegunEntry(agentId, conversationId, kept); } catch {}
		return { unwritten: error };
	}
}

/**
 * The line made ready for its next head. Out go a claimed entry the conversation or the kept running turn holds (a cut
 * came after its turn took it), a claimed one still offered back that never began (its offer went), and one a Stop or a
 * removal held and a cut left behind (holdWaitingOf). One whose answer began that nothing holds (a cut before its turn's
 * record, or words a failed write kept in the line) is never asked again: its words go to its sender's held list under
 * an id no turn has used; one whose id the list holds with other words stays (`staying`). One not yet begun whose sender
 * may not use the room now (anything but yes) goes to their held list as it is, so nobody else is shown it and it never
 * runs; nothing is deleted for them. Held first, then out of the line, a move the held limits never refuse.
 * `unwritten`: the hold failed, or a sender who may not use the room has a message the held list can't take, and nothing
 * moved: the line waits. `endsOffer`: a begun one still offered back is held now.
 */
export function settleLine(agentId: string, conversationId: string): { out: string[]; held: string[]; staying: string[]; endsOffer: boolean } | { unwritten: unknown } {
	const line = readLine(agentId, conversationId);
	const claimed = line.some((entry) => entry.claimed);
	const taken = claimed ? takenIds(agentId, conversationId) : new Set<string>();
	const offered = claimed ? new Set((readKeptLanding(agentId, conversationId)?.own ?? []).map((item) => String(item.id))) : new Set<string>();
	// A Stop or a removal held these for their sender and was cut before they left the line (holdWaitingOf).
	// Only the same words of the same sender: another message under that id is not this one, which is held as a copy.
	// A copy marked sent again is the held message this entry is on its way from, not one a Stop held.
	let heldHere: ReadonlyMap<string, HeldMessage> = new Map();
	try { heldHere = new Map(readHeldMessages(agentId, conversationId).map((message) => [message.id, message])); } catch {}
	const stopped = (entry: LineEntry): boolean => {
		const there = entry.began ? undefined : heldHere.get(entry.id);
		return there !== undefined && !there.resending && sameAuthor(there.author, entry.author) && there.text === lineWordsOf(entry);
	};
	const gone = line.filter((entry) => (entry.claimed && (taken.has(entry.id) || (!entry.began && offered.has(entry.id)))) || stopped(entry)).map((entry) => entry.id);
	const begun = line.filter((entry) => entry.began && !gone.includes(entry.id));
	const may = sendersMayUseRoom(agentId);
	const away = line.filter((entry) => !entry.began && !gone.includes(entry.id) && !may(entry.author));
	let refused: string[];
	let awayHeld: string[];
	try {
		refused = begun.length ? holdMoved(agentId, conversationId, begun.map(heldCopyOf)) : [];
		awayHeld = holdAway(agentId, conversationId, away);
	} catch (error) {
		return { unwritten: error };
	}
	const staying = begun.map((entry) => entry.id).filter((id) => refused.includes(heldIdFor(id)));
	const out = [...gone, ...awayHeld, ...begun.map((entry) => entry.id).filter((id) => !staying.includes(id))];
	if (out.length) dropLineEntries(agentId, conversationId, out);
	return { out, held: [...begun.map((entry) => entry.id), ...awayHeld], staying, endsOffer: begun.some((entry) => offered.has(entry.id) && !staying.includes(entry.id)) };
}

/** The ids the conversation holds, and the kept running turn's key. */
function takenIds(agentId: string, conversationId: string): Set<string> {
	const ids = new Set(((getPersistentAgentThread(agentId, conversationId)?.items ?? []) as Array<{ id?: unknown }>).map((item) => String(item?.id ?? "")));
	const running = readRunningTurn(agentId, conversationId);
	if (running) ids.add(running.key);
	return ids;
}

/**
 * Whether the room has left this conversation for good, so the words it holds for people belong in the conversation the
 * room is in now: on the desktop, one Remember closed (no page opens it again), and one the room went on from with nothing
 * said in it, as when its first message found no AI and a scheduled run came before the next try: no page lists it (any
 * other a page can open again, its words shown there); on a shared server, any with a record that Forget did not close (a page opens only the room's
 * conversation). Never a forgotten one: Forget erases its words, and one it could not erase yet stays gone. Never one
 * with no record to say it wasn't.
 */
function leftForGood(agentId: string, conversationId: string): boolean {
	const record = getPersistentAgentThread(agentId, conversationId);
	if (!record) return false;
	if (!isSharedServer()) {
		if (record.state === "closed") return record.closedReason === "checkpoint";
		const now = getPersistentAgentRuntimeState(agentId).activeThreadId;
		return !!now && now !== conversationId && !((record.items ?? []) as Array<{ kind?: unknown }>).some((item) => item?.kind === "user" || item?.kind === "assistant");
	}
	return !(record.state === "closed" && record.closedReason === "memento");
}

/**
 * The words the conversations the room has left for good (leftForGood) still hold for people come to the room's
 * conversation now: held lists, and begun waiting messages a line kept, as their sender's held messages. Held first, then
 * out of the old file, so a cut between the two keeps them where they were, and the held limits never refuse the move;
 * each old file is read again right before its move, so only what is still there moves. Nothing is deleted here: the
 * words of a sender who can't use the room now (switched off, or removed and maybe added back) stay where they are, for
 * a later take-back, until deleteWordsOf takes them. Run whenever the room may take them: a
 * host opens, a page joins, a held message leaves (room-socket.ts takeBack).
 * `stillHere`: whether this host still holds the room's conversation; `heldChanged` runs after each list that changed.
 */
export async function takeBackLeftBehind(agentId: string, conversationId: string, host: { stillHere: () => boolean; heldChanged: () => void; log: Log }): Promise<void> {
	const { log } = host;
	// A Forget erases what its cleanup list names (forget-purge-store.ts): never taken back, even while a file can't go
	// yet, and nothing at all while the list can't be read.
	const forgotten = readForgetCleanup(persistentAgentRootPath(agentId));
	if (!forgotten) {
		log.warn({}, "the room's forget cleanup list can't be read; nothing left behind is taken back");
		return;
	}
	const erasing = (left: { conversationId: string }): boolean => forgotten.conversations.includes(left.conversationId);
	const erased = (left: { conversationId: string }, kind: "held" | "line", id: string): boolean => forgotten.words.some((words) => words.conversation === left.conversationId && words[kind].includes(id));
	const lines = (await beganInLinesLeftBehind(agentId, conversationId)).filter((left) => !erasing(left)).map((left) => ("began" in left ? { ...left, began: left.began.filter((entry) => !erased(left, "line", entry.id)) } : left));
	const lists = (await heldInListsLeftBehind(agentId, conversationId)).filter((left) => !erasing(left)).map((left) => ("held" in left ? { ...left, held: left.held.filter((message) => !erased(left, "held", message.id)) } : left));
	// The room may have moved on while the old files were read: what they hold is then the next host's to take back, into
	// the conversation the room is in, and this one moves nothing.
	if (!host.stillHere() || (isSharedServer() && getPersistentAgentRuntimeState(agentId).activeThreadId !== conversationId)) {
		if (lines.length || lists.length) log.warn({ count: lines.length + lists.length }, "the room moved on while its old lines were read; the next host takes them back");
		return;
	}
	// A sender with no name is the desktop's one person, or a shared server's owner (heldIsTheirs).
	const mayHaveThem = (author: MessageAuthor | undefined): boolean => !author || !isSharedServer() || senderMayUseRoom(agentId, author);
	for (const left of lines) {
		if ("unread" in left) {
			log.warn({ err: left.unread }, "a begun waiting message left behind could not be held for its sender");
			continue;
		}
		try {
			if (!leftForGood(agentId, left.conversationId)) continue;
			// Read again right before the move, in the same synchronous call: what left the old line while it was read
			// (deleted for a person whose period after a removal ended, deleteWordsOf) never comes back.
			const still = readKnownLine(agentId, left.conversationId).filter((entry) => entry.began);
			const kept = left.began.filter((entry) => mayHaveThem(entry.author) && still.some((now) => now.id === entry.id && now.text === entry.text && sameWriter(now.author, entry.author)));
			const refused = kept.length ? holdMoved(agentId, conversationId, kept.map(heldCopyOf)) : [];
			const moved = kept.map((entry) => entry.id).filter((id) => !refused.includes(heldIdFor(id)));
			if (moved.length === 0) continue;
			dropLineEntries(agentId, left.conversationId, moved);
			host.heldChanged();
		} catch (error) {
			log.warn({ err: error }, "a begun waiting message left behind could not be held for its sender");
		}
	}
	for (const left of lists) {
		if ("unread" in left) {
			log.warn({ err: left.unread }, "held messages left behind could not be read");
			continue;
		}
		try {
			if (!leftForGood(agentId, left.conversationId)) continue;
			// Read again right before the move, as the lines are; a list that can't be read now moves nothing.
			const still = readKnownHeld(agentId, left.conversationId);
			const kept = left.held.filter((message) => mayHaveThem(message.author) && still.some((now) => now.id === message.id && now.text === message.text && sameWriter(now.author, message.author)));
			const refused = kept.length ? holdMoved(agentId, conversationId, kept) : [];
			const moved = kept.map((message) => message.id).filter((id) => !refused.includes(id));
			if (moved.length === 0) continue;
			dropHeldMessages(agentId, left.conversationId, moved);
			host.heldChanged();
		} catch (error) {
			log.warn({ err: error }, "held messages left behind could not be held again");
		}
	}
}

// --- The record's copy of a held message's words -------------------------------------
//
// On a shared server a failed message's words stay in its conversation's record (the step back, the message on the branch
// it left, the failed tries) for as long as its held copy does, and go with it: the held copy's ending erases the record's
// copy first (eraseStepBack), then the held copy goes. A resend never ends it (settleResending). Missing is no ending:
// a link whose step back is gone erases nothing.

/** What a room's host lends the erase for the conversation it holds open: its record's own writer, and its way to end an offer withdrawn. */
export interface RecordHost { writer: () => ErasingManager | undefined; endWithdrawnOffer: () => void }

// The open hosts, by room and conversation: a host's own writer, so an erase beside a running answer loses no append.
// Only open connections live here; a restart opens the record from its file.
const recordHosts = new Map<string, RecordHost>();
const hostKey = (agentId: string, conversationId: string): string => `${agentId}\0${conversationId}`;

/** A host lends its record's writer while it holds the conversation; the returned call takes it back. */
export function registerRecordHost(agentId: string, conversationId: string, host: RecordHost): () => void {
	const key = hostKey(agentId, conversationId);
	recordHosts.set(key, host);
	return () => {
		if (recordHosts.get(key) === host) recordHosts.delete(key);
	};
}

/**
 * Runs `use` on the conversation's record through its own writer: `live` (the open host's when none is given), and,
 * when that writer's view is no longer the file (another writer changed it since, so its rewrite would write that
 * change over: SESSION_FILE_CHANGED), again through one opened from the file now. Nothing for a conversation forgotten
 * (Forget erased it whole) or with no record file, read in the same synchronous call as the erase, so it never writes a
 * forgotten record back. A record that is there but can't be opened throws: unknown, never missing.
 */
export function throughRecordWriter<T>(agentId: string, conversationId: string, use: (writer: ErasingManager) => T, live?: ErasingManager): { value: T; writer: ErasingManager } | undefined {
	const thread = getPersistentAgentThread(agentId, conversationId);
	if (!thread || (thread.state === "closed" && thread.closedReason === "memento") || thread.runtime?.kind !== "pi-session-jsonl") return undefined;
	const roomDir = persistentAgentRootPath(agentId);
	const file = path.resolve(roomDir, thread.runtime.sessionFileRelPath);
	// No record only when the file is not there: a folder or file that can't be reached throws (unknown, never missing).
	if (!file.startsWith(path.resolve(roomDir) + path.sep)) return undefined;
	try {
		fs.statSync(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	removeRewriteLeftovers(file);
	const host = live ?? recordHosts.get(hostKey(agentId, conversationId))?.writer();
	if (host) {
		try {
			return { value: use(host), writer: host };
		} catch (error) {
			if ((error as { code?: unknown } | undefined)?.code !== "SESSION_FILE_CHANGED") throw error;
		}
	}
	const opened = openPersistentAgentPiSessionManager(agentId, thread.runtime, persistentRoomConversationCwd(agentId, conversationId)) as unknown as ErasingManager;
	return { value: use(opened), writer: opened };
}

/**
 * Runs `use` on one closed segment's session file through a writer opened from that file, never the live host's. The
 * path comes from the segment's ClosedSegmentSession.sessionFileRelPath, must resolve inside the room and be named
 * after the conversation (`<conversation id>.`). The same rules as throughRecordWriter: a forgotten conversation
 * (closedReason "memento") gives nothing; ENOENT counts as missing; removeRewriteLeftovers runs first; the erase blanks
 * through rewriteEntries with `erased: true`. Synchronous.
 */
export function throughClosedSegmentWriter<T>(agentId: string, conversationId: string, session: ClosedSegmentSession, use: (writer: ErasingManager) => T): { value: T; writer: ErasingManager } | undefined {
	const thread = getPersistentAgentThread(agentId, conversationId);
	if (!thread || (thread.state === "closed" && thread.closedReason === "memento")) return undefined;
	const roomDir = path.resolve(persistentAgentRootPath(agentId));
	const file = path.resolve(roomDir, session.sessionFileRelPath);
	if (!file.startsWith(roomDir + path.sep) || !path.basename(file).startsWith(`${conversationId}.`)) return undefined;
	try {
		fs.statSync(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
	removeRewriteLeftovers(file);
	const opened = openPersistentAgentPiSessionManager(agentId, session, persistentRoomConversationCwd(agentId, conversationId)) as unknown as ErasingManager;
	return { value: use(opened), writer: opened };
}

/**
 * A step back's copies in the conversation's own closed segments, newest first: a close keeps the closed file whole and
 * carries the step back with its message into the next file, so one message can sit in several. `handed` once a newer
 * file proved the step back handed: the mark a page writes after a close sits only in the newer file. A part read in
 * place from an earlier conversation is that conversation's, never written here. Whether any copy was erased now.
 */
function eraseInClosedSegments(agentId: string, conversationId: string, stepBack: string, handed: boolean): { erased: boolean; found: boolean } {
	const roomDir = persistentAgentRootPath(agentId);
	let erased = false;
	let found = handed;
	for (const file of closedSegmentFiles(roomDir, conversationId).reverse()) {
		const segment = readClosedSegment(file);
		if (!segment || segment.adopted) continue;
		const done = throughClosedSegmentWriter(agentId, conversationId, segment.session, (writer) => eraseStepBack(writer, stepBack, found ? "withdrawn" : "handed"))?.value;
		if (done === "erased") erased = true;
		if (done === "erased" || done === "already") found = true;
	}
	return { erased, found };
}

/**
 * A whole-file rewrite a kill cut short leaves a full copy of the record beside it, which may hold another message still
 * held: it goes before each erase. Only this process writes them, synchronously, so any found was left by a kill.
 */
function removeRewriteLeftovers(file: string): void {
	const dir = path.dirname(file);
	let names: string[] = [];
	try { names = fs.readdirSync(dir); } catch { return; }
	for (const name of names) if (name.startsWith(`${path.basename(file)}.tmp-`)) fs.rmSync(path.join(dir, name), { force: true });
}

/** Erases the record's copy each link names, through each conversation's writer. How many step backs were blanked now, and how many were not found. */
export function eraseRecordCopies(agentId: string, links: readonly RecordLink[]): { erased: number; missing: number } {
	const counts = { erased: 0, missing: 0 };
	for (const conversation of [...new Set(links.map((link) => link.conversation))]) {
		const mine = links.filter((link) => link.conversation === conversation);
		const live = throughRecordWriter(agentId, conversation, (writer) => mine.map((link) => eraseStepBack(writer, link.stepBack, "handed")))?.value ?? mine.map(() => "missing" as const);
		const done = live.map((each, index) => {
			const closed = eraseInClosedSegments(agentId, conversation, mine[index]!.stepBack, each === "erased" || each === "already");
			return each === "missing" && closed.erased ? ("erased" as const) : each === "missing" && closed.found ? ("already" as const) : each;
		});
		for (const each of done) {
			if (each === "erased") counts.erased += 1;
			if (each === "missing") counts.missing += 1;
		}
	}
	if (counts.missing) console.warn(JSON.stringify({ code: "record_copy_not_found", count: counts.missing, msg: "a held message's ending found no copy of its words in the conversation's record" }));
	return counts;
}

/**
 * A not-sent held copy from before links were kept: its record's copy is the one handed step back of its own
 * conversation with its words, files and writer, looked for in the live file and the conversation's own closed parts,
 * where a close carries one step back under the same id. Exactly one is erased, as a linked copy is, everywhere it
 * sits; none or several are kept, counted.
 */
function eraseUnlinked(agentId: string, conversationId: string, copy: HeldMessage): void {
	const files = JSON.stringify(copy.files ?? []);
	const matching = (writer: ErasingManager) => handedStepBacks(writer).filter((step) => step.text === copy.text && JSON.stringify(step.files) === files && sameWriter(lastMessageAuthor({ sessionManager: writer } as never, step.from), copy.author)).map((step) => step.id);
	const live = throughRecordWriter(agentId, conversationId, matching);
	if (!live) return;
	const ids = new Set(live.value);
	for (const file of closedSegmentFiles(persistentAgentRootPath(agentId), conversationId)) {
		const segment = readClosedSegment(file);
		if (!segment || segment.adopted) continue;
		for (const id of throughClosedSegmentWriter(agentId, conversationId, segment.session, matching)?.value ?? []) ids.add(id);
	}
	if (ids.size === 1) eraseRecordCopies(agentId, [{ conversation: conversationId, stepBack: [...ids][0]! }]);
	else console.warn(JSON.stringify({ code: "record_copy_kept", count: ids.size, msg: "a held message from before its record was linked matched no single copy in the record; the record keeps it" }));
}

/** The record's copy of one held copy's words: through its links, or, for an older not-sent copy, by its words in its own conversation. */
function eraseCopyRecord(agentId: string, conversationId: string, copy: Pick<HeldMessage, "record" | "notSent" | "text" | "files" | "author">): void {
	if (copy.record?.length) eraseRecordCopies(agentId, copy.record);
	else if (copy.notSent) eraseUnlinked(agentId, conversationId, copy as HeldMessage);
}

/**
 * A held message's deletion, handed to the deletions list's slot (server-hooks.ts deletionLanded) under each id it was
 * held under, before anything goes; the edition decides whether it is written for a restore. Throws when the slot
 * answers that one could not be kept, so nothing goes.
 */
function noteHeldDeletion(agentId: string, ids: readonly string[], writer: MessageAuthor | undefined): void {
	const at = new Date().toISOString();
	for (const held of [...new Set(ids)]) {
		if (serverHooks().deletionLanded?.({ kind: "held", roomId: agentId, held, ...(writer ? { writer: { space: writer.space, person: writer.person } } : {}), at }) === false) throw new Error("a held message's deletion could not be kept for a restore");
	}
}

/** The copies a killed write left of the conversation's held list, line and turn pieces: any may hold an ended message. Only this process writes them, synchronously. */
function removeWordCopiesLeft(agentId: string, conversationId: string): void {
	const roomDir = persistentAgentRootPath(agentId);
	const copies = [...heldMessageFiles(roomDir, conversationId).filter((file) => path.basename(file) !== `${conversationId}.json`), ...turnPieceFiles(roomDir, conversationId).filter((file) => path.basename(file).includes(".json.tmp-"))];
	for (const file of copies) fs.rmSync(file, { force: true });
}

/**
 * The person's own ending of their held messages (a held message removed, a waiting or queued message sent again and
 * then withdrawn): on a shared server each is handed to the deletions list first (noteHeldDeletion), the copies a kill left go, the record's copy
 * of its words is erased, and only then does the held copy go, so a cut before that leaves it with its links for the
 * person to remove again. The ids that went. Throws when the list can't be read or written. `copiesLeft` false: the
 * caller removes the copies a cut left by its own rules (deleteWordsOf: only those naming the person, and never one it
 * can't read or a torn one younger than an hour, which may hold other people's words).
 */
export function endHeldCopies(agentId: string, conversationId: string, ids: readonly string[], copiesLeft = true, take = false): string[] {
	const copies = readKnownHeld(agentId, conversationId).filter((message) => ids.includes(message.id));
	if (copies.length === 0) return [];
	if (isSharedServer()) {
		for (const copy of copies) noteHeldDeletion(agentId, [copy.id, ...(copy.was ?? [])], copy.author);
		if (copiesLeft) removeWordCopiesLeft(agentId, conversationId);
		for (const copy of copies) eraseCopyRecord(agentId, conversationId, copy);
	}
	dropHeldMessages(agentId, conversationId, copies.map((copy) => copy.id), undefined, take);
	return copies.map((copy) => copy.id);
}

/**
 * The held copies sent again (marked `resending`) of a conversation, settled from what is known now: one still under way
 * stays; one whose resend's own mark is on the conversation's path (`landed`) goes, with no erase (its record copy is
 * now the conversation's history); one whose question the conversation shows (a cut's landing, no proof) stays hidden
 * with its links; one whose links another held copy of its writer carries already (a cut between the two writes of a
 * move) goes; every other is held again. When unsure, kept. Returns whether the held list changed.
 */
export function settleResending(agentId: string, conversationId: string, known: { landed: ReadonlySet<string>; underWay: (id: string) => boolean }): boolean {
	const held = readKnownHeld(agentId, conversationId);
	const resending = held.filter((message) => message.resending);
	if (resending.length === 0) return false;
	const shown = new Set(((getPersistentAgentThread(agentId, conversationId)?.items ?? []) as Array<{ id?: unknown }>).map((item) => String(item?.id ?? "")));
	const carried = (copy: HeldMessage): boolean => !!copy.record?.length && held.some((other) => other !== copy && !other.resending && sameWriter(other.author, copy.author) && copy.record!.every((link) => other.record?.some((each) => each.conversation === link.conversation && each.stepBack === link.stepBack)));
	// A resend's own mark is on the path from its start: it has landed only once its answer is no longer under way, as
	// that answer may still fail and hold it again, taking this copy's links.
	const gone = resending.filter((copy) => !known.underWay(copy.id) && (known.landed.has(copy.id) || carried(copy))).map((copy) => copy.id);
	// One the conversation shows sent (its own item, or the bubble of one an answer took in) is no held message again: a
	// cut came after that, and its copy stays hidden with its links, never shown twice.
	const again = resending.filter((copy) => !gone.includes(copy.id) && !known.underWay(copy.id) && !shown.has(copy.id) && !shown.has(bubbleIdOf(copy.id))).map((copy) => copy.id);
	if (gone.length) dropHeldMessages(agentId, conversationId, gone);
	if (again.length) clearResending(agentId, conversationId, again);
	return gone.length > 0 || again.length > 0;
}

/**
 * A restore's held deletions applied again to a room, before anyone can sign in (hosted/backup/apply-deletions.ts): in
 * every conversation, each held message the list names (`deleted`, by any id it was held under and its writer), each
 * waiting message held under such an id (its own, or the one a begun one is held under), and each offer whose question
 * would be held under one, each ended as its writer's removal ends it: the record's copy erased, then it goes. Each
 * untaken message of a running-turn record under such an id, which a settle would hold, goes from that record. Then
 * every copy a killed write left of the room's records, held lists, lines and turn pieces goes, which may hold them
 * too. How many copies it ended: one message both held and named by a running-turn record a kill left counts twice.
 * Throws what the disk throws.
 */
export function applyHeldDeletions(agentId: string, deleted: (id: string, writer: MessageAuthor | undefined) => boolean): number {
	const roomDir = persistentAgentRootPath(agentId);
	let ended = 0;
	for (const conversation of conversationsWithWords(roomDir)) {
		const held = readKnownHeld(agentId, conversation).filter((message) => [message.id, ...(message.was ?? [])].some((id) => deleted(id, message.author)));
		for (const copy of held) eraseCopyRecord(agentId, conversation, copy);
		if (held.length) dropHeldMessages(agentId, conversation, held.map((copy) => copy.id));
		const line = readKnownLine(agentId, conversation).filter((entry) => [entry.id, heldIdFor(entry.id), ...(entry.was ?? [])].some((id) => deleted(id, entry.author)));
		for (const entry of line) if (entry.record?.length) eraseRecordCopies(agentId, entry.record);
		if (line.length) dropLineEntries(agentId, conversation, line.map((entry) => entry.id));
		ended += held.length + line.length;
	}
	for (const conversation of keptLandingConversations(roomDir)) {
		const landing = readKeptLanding(agentId, conversation);
		const question = landing?.own.find((item) => item.kind === "user" && String(item.id) === landing.key);
		if (!landing || !question || typeof question.text !== "string" || !deleted(heldIdFor(landing.key), readMessageAuthor(question.author))) continue;
		withdrawKeptWordsOf(agentId, conversation, (item) => String(item.id) === landing.key);
		endWithdrawnOffer(agentId, conversation);
		ended += 1;
	}
	for (const conversation of runningTurnConversations(roomDir)) {
		// Held for its sender under its own id, or under heldIdFor it where that id held other words.
		const gone = (message: UntakenMessage): boolean => [message.id, heldIdFor(message.id)].some((id) => deleted(id, message.author));
		const untaken = readRunningTurn(agentId, conversation)?.untaken?.filter(gone).length ?? 0;
		if (untaken && withdrawUntakenOf(agentId, conversation, gone)) ended += untaken;
	}
	removeLeftoversOfRoom(roomDir);
	return ended;
}

/** Every copy a killed write left in a room's folder of its records, held lists, lines and turn pieces: none is anyone's only copy. */
function removeLeftoversOfRoom(roomDir: string): void {
	const runtime = path.join(roomDir, "runtime");
	const leftover = (folder: string, name: string): boolean => (folder === "pi-sessions" ? /\.jsonl\.tmp-/.test(name) : folder === "turn-pieces" ? /\.json\.tmp-/.test(name) : /\.json\.\d+\.\d+\.tmp$/.test(name));
	for (const folder of ["pi-sessions", "held-messages", "waiting-line", "turn-pieces"]) {
		let names: string[];
		try {
			names = fs.readdirSync(path.join(runtime, folder));
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === "ENOENT") continue;
			throw error;
		}
		for (const name of names) if (leftover(folder, name)) fs.rmSync(path.join(runtime, folder, name), { force: true });
	}
}

/**
 * What a Forget deletes of held words also ends the record's copies they link to: every held or waiting copy of the
 * conversation (`only`: just these ids, in a conversation that keeps the rest) has its links erased first, but those
 * into a conversation Forget closed, which goes whole. A held copy moved by Remember links into the conversation the
 * room left, which Forget never reaches otherwise. A list that can't be read keeps its links; a record's copy that
 * can't be erased throws, before the caller removes the lists, so their links stay for the Forget's next try.
 */
export function eraseLinksForgetDeletes(agentId: string, conversationId: string, only?: { held: readonly string[]; line: readonly string[] }): void {
	if (!isSharedServer()) return;
	const open = (link: RecordLink): boolean => {
		const thread = getPersistentAgentThread(agentId, link.conversation);
		return !!thread && !(thread.state === "closed" && thread.closedReason === "memento");
	};
	const links: RecordLink[] = [];
	try { for (const copy of readKnownHeld(agentId, conversationId)) if (!only || only.held.includes(copy.id)) links.push(...(copy.record ?? [])); } catch {}
	try { for (const entry of readKnownLine(agentId, conversationId)) if (!only || only.line.includes(entry.id)) links.push(...(entry.record ?? [])); } catch {}
	const reached = links.filter(open);
	if (reached.length) eraseRecordCopies(agentId, reached);
}

// --- An offer withdrawn ---------------------------------------------------------------

/**
 * The end of an offer whose words were deleted before any host handed it back (turn-pieces-store.ts withdrawKeptWordsOf),
 * each step safe to repeat after a cut: its question out of the stored conversation, by the landing's key, a
 * conversation Remember closed included; the step back, its message and its tries blanked in the record, through
 * `writer` (the open host's session) or one opened now; the step back settled; and the landing last, as it is what
 * names the question and allows the blanking. Nothing is held for anyone. The landing goes only with the open host's
 * `session`, as every offer's end drops it (room-socket.ts endOffer): it may hold other people's words, which the
 * deletion leaves. With no host it stays withdrawn, holding none of theirs, until the next host or turn.
 */
export function endWithdrawnOffer(agentId: string, conversationId: string, session?: { sessionManager: ErasingManager }): void {
	const landing = readKeptLanding(agentId, conversationId);
	if (!landing?.withdrawn) return;
	// A landing left for the next host is ended again at each look: the stored conversation is written only once.
	if (!getPersistentAgentThread(agentId, conversationId)?.editedAway?.includes(landing.key)) removeEditedAwayItems(agentId, conversationId, [landing.key], { closedToo: true });
	const live = session?.sessionManager ?? recordHosts.get(hostKey(agentId, conversationId))?.writer();
	const erased = throughRecordWriter(agentId, conversationId, (writer) => {
		const offered = returnedPromptOf({ sessionManager: writer });
		if (offered?.id) eraseStepBack(writer, offered.id, "withdrawn");
	}, live);
	// Settled, never offered again: its step back reads as handed (a custom entry, which never reaches the model), through
	// the open host's writer when there is one, so its own reading of the conversation knows. A settle that is not kept
	// never moves the conversation.
	if (erased) void settleReturnedPrompt({ sessionManager: live ?? erased.writer, navigateTree: async () => ({ cancelled: true }) }, false);
	if (session) dropKeptLanding(agentId, conversationId);
}

/**
 * Each of these conversations' withdrawn offers ended: by the open host (it ends it when no turn runs), else here. A
 * conversation with no host and none to end is passed by.
 */
export function endWithdrawnOffers(agentId: string, conversations: readonly string[]): void {
	for (const conversation of conversations) {
		const host = recordHosts.get(hostKey(agentId, conversation));
		try {
			// A host whose session has ended (its last page left and its answer then ended) ends nothing: here instead.
			if (host?.writer()) host.endWithdrawnOffer();
			else endWithdrawnOffer(agentId, conversation);
		} catch (error) {
			console.warn(JSON.stringify({ code: "withdrawn_offer_kept", cause: (error as NodeJS.ErrnoException)?.code ?? null, msg: "an offer whose words were deleted could not be ended yet; the next look tries again" }));
		}
	}
}

/** Every conversation of the room whose kept landing is withdrawn, whoever wrote it: what a look and a start end again, after a cut or while it waits for a host. */
export async function withdrawnOffersIn(agentId: string): Promise<string[]> {
	let kept: string[];
	try { kept = (await keptLandingFiles(agentId)).kept; } catch { return []; }
	return kept.filter((conversation) => readKeptLanding(agentId, conversation)?.withdrawn === true);
}

// --- Deleting a person's words ----------------------------------------------------

/** Every writer a stored value names (an `author` anywhere in it), each once. */
function writersNamedIn(value: unknown, into = new Map<string, MessageAuthor>()): Map<string, MessageAuthor> {
	if (Array.isArray(value)) for (const each of value) writersNamedIn(each, into);
	else if (value && typeof value === "object") {
		const author = readMessageAuthor((value as { author?: unknown }).author);
		if (author) into.set(JSON.stringify([author.space, author.person]), author);
		for (const each of Object.values(value)) if (each && typeof each === "object") writersNamedIn(each, into);
	}
	return into;
}

/**
 * A cut write's temporary copy as read: its value, "garbled" when it reads but can't be parsed (no writer can be read
 * from it), "unread" when it can't be read, or "gone". Read without blocking the server.
 */
async function leftoverOf(file: string): Promise<{ value: unknown } | "garbled" | "unread" | "gone"> {
	let text: string;
	try {
		text = await fs.promises.readFile(file, "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? "gone" : "unread";
	}
	try {
		return { value: JSON.parse(text) };
	} catch {
		return "garbled";
	}
}

/** A file's value as stored, or undefined when it is gone or can't be read or parsed. Read without blocking the server. */
async function storedValueOf(file: string): Promise<{ value: unknown } | undefined> {
	try {
		return { value: JSON.parse(await fs.promises.readFile(file, "utf-8")) };
	} catch {
		return undefined;
	}
}

/**
 * The files of the room's folder that keep people's unsent words: its held lists, lines, kept landings, running-turn
 * records (the messages a killed answer had not taken, until a settle holds them) and the temporary files cut writes left.
 */
async function wordsFilesOf(agentId: string): Promise<{ held: string[]; lines: string[]; kept: string[]; running: string[]; leftovers: string[] }> {
	const [lists, pieces] = [await heldWordsFiles(agentId), await keptLandingFiles(agentId)];
	return { ...lists, kept: pieces.kept, running: pieces.running, leftovers: [...lists.leftovers, ...pieces.leftovers] };
}

/**
 * On a shared server, the people whose unsent words the room's folder keeps in any conversation: held messages,
 * waiting messages, the messages a kept landing offers back, the messages a killed answer had not taken (its
 * running-turn record, until a settle holds them), and temporary copies cut writes left; and the people a
 * Forget's notice waits for (forget-purge-store.ts), which goes with their words (deleteWordsOf). `unread`: the
 * files and folders that could not be read, whose writers stay unknown. Read without blocking the server.
 */
export async function writersOfWords(agentId: string): Promise<{ writers: MessageAuthor[]; unread: number }> {
	let files: Awaited<ReturnType<typeof wordsFilesOf>>;
	try {
		files = await wordsFilesOf(agentId);
	} catch {
		return { writers: [], unread: 1 };
	}
	const root = path.join(persistentAgentRootPath(agentId), "runtime");
	const paths = [...files.held.map((each) => path.join(root, "held-messages", `${each}.json`)), ...files.lines.map((each) => path.join(root, "waiting-line", `${each}.json`)), ...files.kept.map((each) => path.join(root, "turn-pieces", `${each}.kept.json`)), ...files.leftovers];
	const writers = new Map<string, MessageAuthor>();
	let unread = 0;
	for (const file of paths) {
		const stored = await storedValueOf(file);
		if (stored) writersNamedIn(stored.value, writers);
		else if (!files.leftovers.includes(file)) unread += 1;
	}
	// A running-turn record's unsent words are its untaken messages; what it took is in the conversation.
	for (const conversation of files.running) {
		const stored = await storedValueOf(path.join(root, "turn-pieces", `${conversation}.running.json`));
		if (stored) writersNamedIn((stored.value as { value?: { untaken?: unknown } } | null)?.value?.untaken, writers);
		else unread += 1;
	}
	try {
		for (const who of await forgetNoticeHolders(persistentAgentRootPath(agentId))) writers.set(JSON.stringify([who.space, who.person]), who);
	} catch {
		unread += 1;
	}
	return { writers: [...writers.values()], unread };
}

/** How old a temporary copy is before it can't be a write still under way: every write takes far less. */
const DEBRIS_AFTER_MS = 60 * 60 * 1000;

/**
 * On a shared server's look, the temporary copies cut writes left in the room's folder that read but can't be parsed,
 * last written more than an hour ago: debris, since the list each was written over still holds the real state and no
 * reader ever opens one, so it is never anyone's only copy. Removed in any room, whoever is due, so none keeps a
 * removed person's words past the look after their 30 days. How many, and the files and folders that could not be read or removed,
 * a copy that can't be read among them, which stays: its words and its writer are unknown.
 */
export async function dropGarbledLeftovers(agentId: string, now = Date.now()): Promise<{ removed: number; unread: number }> {
	const counts = { removed: 0, unread: 0 };
	let files: Awaited<ReturnType<typeof wordsFilesOf>>;
	try {
		files = await wordsFilesOf(agentId);
	} catch {
		return { removed: 0, unread: 1 };
	}
	for (const file of files.leftovers) {
		try {
			if (now - (await fs.promises.stat(file)).mtimeMs <= DEBRIS_AFTER_MS) continue;
			const read = await leftoverOf(file);
			if (read === "unread") counts.unread += 1;
			if (read !== "garbled") continue;
			fs.rmSync(file, { force: true });
			counts.removed += 1;
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") counts.unread += 1;
		}
	}
	return counts;
}

/**
 * The one deleter of a person's unsent words in a room, for a shared server's look and a late add-back: in every
 * conversation of the room's folder, their held messages, their waiting messages whether begun or not, the words of
 * their messages a kept landing offers back (withdrawn, so no host holds the offer again: turn-pieces-store.ts
 * withdrawKeptWordsOf), the messages a killed answer had not taken that its running-turn record still names
 * (endUntakenOf, noted for a restore; with a turn of this process running there, counted in `unread` for its end), and every temporary
 * copy a cut write left that names them, which no reader ever opens; one
 * that can't be read stays and counts in `unread`, and one that can't be parsed is dropGarbledLeftovers'. Each list is read again and written in one synchronous call, so a move that ran while the folders were
 * listed keeps nothing of theirs and loses nothing of anyone else's. `stillDue` is asked again in that same call before
 * each file, so a person given a role back meanwhile keeps the rest. A Forget's notice waiting for them goes too
 * (forget-purge-store.ts), so nothing of theirs outlasts their words. Each held or waiting message, and each offer
 * withdrawn, is handed to the deletions list first (noteHeldDeletion), then the record's copy of its words is erased (endHeldCopies), then it
 * goes. `changed`: the files changed or removed; `unread`: the lists and folders it could not read, where their words
 * may stay; `withdrawn`: the conversations whose offer it withdrew, for endWithdrawnOffers. Who is the caller's to decide.
 */
export async function deleteWordsOf(agentId: string, who: MessageAuthor, stillDue: () => boolean): Promise<{ changed: number; unread: number; withdrawn: string[] }> {
	const counts = { changed: 0, unread: 0, withdrawn: [] as string[] };
	let files: Awaited<ReturnType<typeof wordsFilesOf>>;
	try {
		files = await wordsFilesOf(agentId);
	} catch {
		return { changed: 0, unread: 1, withdrawn: [] };
	}
	const theirs = (author: unknown): boolean => sameAuthor(readMessageAuthor(author), who);
	const shared = isSharedServer();
	const each = (change: () => boolean): void => {
		try {
			if (stillDue() && change()) counts.changed += 1;
		} catch {
			counts.unread += 1;
		}
	};
	for (const conversation of files.held) {
		each(() => {
			const ids = readKnownHeld(agentId, conversation).filter((message) => theirs(message.author)).map((message) => message.id);
			if (ids.length) endHeldCopies(agentId, conversation, ids, false);
			return ids.length > 0;
		});
	}
	for (const conversation of files.lines) {
		each(() => {
			const entries = readKnownLine(agentId, conversation).filter((entry) => theirs(entry.author));
			if (shared) {
				// A waiting message is held under its own id, a begun one under heldIdFor its id: a restore matches either.
				for (const entry of entries) noteHeldDeletion(agentId, [entry.id, ...(entry.was ?? [])], entry.author);
				for (const entry of entries) if (entry.record?.length) eraseRecordCopies(agentId, entry.record);
			}
			if (entries.length) dropLineEntries(agentId, conversation, entries.map((entry) => entry.id));
			return entries.length > 0;
		});
	}
	for (const conversation of files.kept) {
		each(() => {
			// A kept landing that can't be read is no piece to its readers, yet its words may be theirs.
			const landing = readKeptLanding(agentId, conversation);
			if (!landing && fs.existsSync(path.join(persistentAgentRootPath(agentId), "runtime", "turn-pieces", `${conversation}.kept.json`))) throw new Error("a kept landing could not be read");
			// The offered question is held under the id giveBack gives it: noted first, as a held message's is.
			const question = landing?.own.find((item) => item.kind === "user" && String(item.id) === landing.key && theirs(item.author));
			if (shared && question) noteHeldDeletion(agentId, [heldIdFor(landing!.key)], who);
			const changed = withdrawKeptWordsOf(agentId, conversation, (item) => theirs(item.author));
			if (readKeptLanding(agentId, conversation)?.withdrawn) counts.withdrawn.push(conversation);
			return changed;
		});
	}
	for (const conversation of files.running) {
		each(() => {
			// A turn of this process runs there: what it has not taken is its own, held or handed back at its end, and the
			// record goes with it; the next look finds none.
			if (getPersistentAgentActiveTurnState(agentId, conversation).state !== "idle") {
				if (readRunningTurn(agentId, conversation)?.untaken?.some((message) => theirs(message.author))) throw new Error("a running answer still holds their words");
				return false;
			}
			return endUntakenOf(agentId, conversation, (message) => theirs(message.author));
		});
	}
	for (const file of files.leftovers) {
		// Only a copy that names them: one that can't be read stays, counted, and a garbled one is debris the look
		// removes after an hour (dropGarbledLeftovers).
		const read = await leftoverOf(file);
		if (read === "gone" || read === "garbled") continue;
		if (read === "unread") {
			counts.unread += 1;
			continue;
		}
		if (!writersNamedIn(read.value).has(JSON.stringify([who.space, who.person]))) continue;
		each(() => {
			fs.rmSync(file, { force: true });
			return true;
		});
	}
	each(() => dropForgetNoticeOf(persistentAgentRootPath(agentId), who));
	return counts;
}

/**
 * How many times the room's conversation was forgotten: one record per Forget (persistent-agent-forget.ts). A page that
 * was away when one ran knows by it that the words it still holds for the room died with that conversation. Undefined
 * when the records can't be listed. Read without blocking the server, with the take-back each ready waits for.
 */
export async function forgetsOf(agentId: string): Promise<number | undefined> {
	try {
		return (await fs.promises.readdir(createPersistentAgentInstance(agentId).mementoEventDir())).filter((name) => name.endsWith(".json")).length;
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? 0 : undefined;
	}
}

/**
 * What a Forget on a shared server clears of people's words: the forgotten conversation's held list, waiting line and
 * kept landing whole, whoever wrote them; and in every other conversation of the room, the room's conversation now
 * (`keep`) aside, the held, waiting and offered messages of the people who may use the room now, which a take-back
 * would bring into the forgotten one (takeBackLeftBehind). There a removed or switched-off person's stay theirs, given
 * back when they may use the room again, so such a conversation keeps them and loses the rest by id (`words`),
 * its copies a cut left with them; one that keeps none goes whole (`conversations`). `people`: everyone whose words it
 * clears, each once, whether or not they may use the room now; a held message with no writer is its owner's
 * (heldIsTheirs). A folder that can't be listed, or a file there that can't be read, throws: the Forget is refused
 * rather than erase words whose writers it can't tell.
 */
export function wordsForgetClears(agentId: string, forgotten: string, keep: string): { conversations: string[]; words: ForgetWords[]; people: MessageAuthor[] } {
	const roomDir = persistentAgentRootPath(agentId);
	// A kept landing can outlast its held list and line (a cut between keeping it and holding its words), so it is looked for on its own.
	const kept = keptLandingsByConversation(roomDir);
	const people = new Map<string, MessageAuthor>();
	const add = (who: MessageAuthor | undefined): void => {
		if (who) people.set(JSON.stringify([who.space, who.person]), { person: who.person, space: who.space });
	};
	let owner: MessageAuthor | undefined | null = null;
	const ownerNow = (): MessageAuthor | undefined => {
		if (owner === null) try { owner = readMessageAuthor(serverHooks().roomOwnerOnRecord?.(agentId)); } catch { owner = undefined; }
		return owner ?? undefined;
	};
	const may = (who: MessageAuthor): boolean => senderMayUseRoom(agentId, who);
	const conversations: string[] = [];
	const words: ForgetWords[] = [];
	for (const id of [...new Set([forgotten, ...conversationsWithWords(roomDir), ...kept.keys()])].filter((each) => each !== keep)) {
		// Every word in the conversation's files, a cut's copies included (heldMessageFiles, keptLandingsByConversation).
		const found: Array<{ kind: "held" | "line" | "offered"; id: string; writer: MessageAuthor | undefined; copy: boolean }> = [];
		for (const file of heldMessageFiles(roomDir, id, true)) {
			const read = wordsInWordFile(file, ownerNow);
			for (const word of read.words) found.push({ kind: read.kind, ...word, copy: path.basename(file) !== `${id}.json` });
		}
		// An offered item with no words is one a writer's words went from already (withdrawKeptWordsOf): nothing to clear.
		for (const landing of kept.get(id) ?? []) for (const item of landing.landing.own) if (item.kind === "user" && typeof item.text === "string") found.push({ kind: "offered", id: String(item.id), writer: readMessageAuthor(item.author), copy: landing.copy });
		const theirs = (word: (typeof found)[number]): boolean => !word.copy && !!word.writer && !may(word.writer);
		if (id === forgotten || !found.some(theirs)) {
			conversations.push(id);
			for (const word of found) add(word.writer);
			continue;
		}
		const cleared = found.filter((word) => word.copy || !theirs(word));
		// A copy a cut left goes even when no word in it can be read (a torn one); with none, and only words it keeps, nothing goes.
		const copies = heldMessageFiles(roomDir, id, true).some((file) => path.basename(file) !== `${id}.json`) || turnPieceFiles(roomDir, id, true).some((file) => path.basename(file).startsWith(`${id}.kept.json.`));
		if (cleared.length === 0 && !copies) continue;
		// Told is who loses words: not a person whose copy went while the words it copied stay theirs.
		for (const word of cleared) if (!word.copy || !word.writer || may(word.writer)) add(word.writer);
		const ids = (kind: "held" | "line" | "offered"): string[] => [...new Set(cleared.filter((word) => !word.copy && word.kind === kind).map((word) => word.id))];
		words.push({ conversation: id, held: ids("held"), line: ids("line"), offered: ids("offered") });
	}
	return { conversations, words, people: [...people.values()] };
}

/** Whether a conversation keeps words of its own outside its record: a held list, a waiting line or a kept landing, a cut's temporary copy included. A folder that can't be listed throws. */
export function conversationHoldsWords(agentId: string, conversationId: string): boolean {
	const roomDir = persistentAgentRootPath(agentId);
	return heldMessageFiles(roomDir, conversationId, true).length > 0 || keptLandingConversations(roomDir).includes(conversationId);
}

/** The Forget this page's person is still to be told of (forget-purge-store.ts); none on the desktop, or for a page with no person. */
export function forgetNoticeFor(agentId: string, who: MessageAuthor | undefined): string | undefined {
	if (!who || !isSharedServer()) return undefined;
	try {
		return forgetNoticeOf(persistentAgentRootPath(agentId), who);
	} catch {
		return undefined;
	}
}

/** A page of this person showed the notice of this Forget: they are told, unless a newer one is noted since. */
export function forgetNoticeSeen(agentId: string, who: MessageAuthor | undefined, forget: string): void {
	if (!who || !isSharedServer()) return;
	forgetNoticeShown(persistentAgentRootPath(agentId), who, forget);
}
