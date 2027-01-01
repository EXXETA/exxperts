// Deleting a message for good: one she typed, with the room's own reply to it. What the
// room already learned from it stays: notes, and changes waiting for her pick.
//
// What goes is worked out from the room's files under the save lock, never from
// what a page holds: the screen items, the session entries with the earlier
// versions an edit or a resend left off the path, and every summary covering
// any of them. The chat is the live part, its own closed segments and the
// earlier conversations read in place (room-segments.ts), read newest first and
// only as far back as the delete reaches.
//
// A screen item finds its session entry by the mark written after the entry
// (edit-last-message.ts markScreenItem). An older one is matched by its words,
// order and time within its own part; anything less certain is refused.
//
// A place on the path decides only a message's own answer: what follows it up to the next message, with the model's
// failed tries hanging off it. The rest is found by links, in every part read (takeMessage): a step back by its `from`,
// its handed or kept mark by the entry it hangs from, a handed-back message's failed try below it, the first try of a
// message sent again by its held copy's `from` and that item's screen mark, an earlier version by the edit's mark on the
// message's own line, and a scheduled run's mark by the run's prompt below it, which a delete of hers never takes.
//
// The erase is one save (memory-commit.ts): an intent, then each place, each
// step safe to run twice; a crash leaves it to the next start, which finishes
// it. Nothing is undone. The intent holds ids. Never on a shared server.
//
// Whatever it takes, a delete never leaves a part's record ending in the middle of an answer (cutsAnswer): it refuses.
//
// The request takes one item (readDeleteMessagesRequest), and a delete takes no other room's answer that joined the
// chat (takenBy), so the code for a stretch of time and for other rooms' answers carried by a message that stays is
// never reached: planDelete writes no stretch and no answers into an intent. A delete touches no note.
//
// What she had the room forget in a message that goes stays forgotten: where the chat told it is kept first
// (forgotten-past-its-ask.ts).

import fs from "node:fs";
import { parseSessionEntries } from "@exxeta/exxperts-runtime";

import { discardAbsorbRunForForget } from "./absorb-run.js";
import { consultHandoffBlocksIn } from "./consult-handoff.js";
import { deletableMessages, isScheduledItem } from "./deletable-message.js";
import { withoutMessageFromMarkers } from "./cut-answer-note.js";
import { answerGoesOn } from "./answer-goes-on.js";
import { isAppPromptMark, readScreenItemMark, sentMessageText, SUMMARY_ENTRY_TYPES, typedMessageText } from "./edit-last-message.js";
import { attemptKept, type ErasingManager, picked } from "./failed-prompt-step-back.js";
import { keepForgottenPastItsAsk, type PartOfDelete } from "./forgotten-past-its-ask.js";
import { eraseEntryCopies, inRoom, tasksStartedIn } from "./forget-erase.js";
import { withoutQuotesOf } from "./reply-quotes.js";
import { dropReplyQuotes, quotedWordsOf } from "./reply-quotes-store.js";
import { type HeldMessage, heldIdFor, readKnownHeld } from "./held-messages-store.js";
import { clearCommitIntent, commitIntentPath, registerCommitSettler, withRoomSaveLock, writeCommitIntent } from "./memory-commit.js";
import { dropLearnsForForgetLocked } from "./memory-learn.js";
import { SCHEDULED_PROMPT_MARK } from "./memory-off-marks.js";
import { invalidateRoomCorpus } from "./memory-search-sources.js";
import { oneChatOn } from "./one-chat-switch.js";
import { memoryOwedAgain } from "./persistent-agent-conversation-model.js";
import { activePersistentRoomLock, createPersistentAgentInstance, getPersistentAgentActiveTurnState, isValidPersistentAgentId } from "./persistent-agent-store.js";
import { dropDeletedItems, getPersistentAgentThread, joinedConsultOf } from "./persistent-agent-threads.js";
import { deletedBesidePath } from "./recall-forgotten.js";
import { discardRememberDraftsForForget } from "./remember-job.js";
import { clearRememberWork } from "./remember-parts-cache.js";
import { raiseRoomChangeCountLocked, readRoomChangeCount } from "./room-change-count.js";
import { carryReviewRunPastDeleteLocked } from "./review-run.js";
import { throughClosedSegmentWriter, throughRecordWriter } from "./room-held-words.js";
import { closeLiveSegmentQuietlyLocked, halfDoneClose, removeSegmentItemsLocked, type SegmentClosed, tellClosed, ROOM_CUT_DETAILS, sessionPathOf, withoutClosedItems } from "./room-segment-close.js";
import { adoptedIdOf, chatPartFiles, closedSegmentFilesOrThrow, readClosedSegment, roomClaims, type ClosedSegmentFile } from "./room-segments.js";
import { dropConsultsOfConversation, messageOnItsWayIn, persistentRoomLiveSessions, tellDeleted } from "./room-live-sessions.js";
import { cancelOverdueRuns, conversationStillWriting } from "./room-session-end.js";
import { settleRoom } from "./room-settle.js";
import { lineCarriesOn, type ThreadItem } from "./thread-items-by-id.js";
import { addDeletedItemIds, addFinishedStretch, type FinishedStretch, readDeletedItemIds, stretchFinished, transferId } from "./turn-pieces-store.js";

/** A session file's entry, as the erase reads and blanks it. */
interface Entry {
	id: string;
	parentId: string | null;
	type: string;
	timestamp?: string;
	message?: { role?: string; content?: unknown; [field: string]: unknown };
	customType?: string;
	data?: unknown;
	firstKeptEntryId?: string;
	fromId?: string;
	erased?: boolean;
	carried?: boolean;
	[field: string]: unknown;
}

/** One part of the chat: its screen items and its session file, under the conversation that holds them. */
export interface ChatPart {
	holder: string;
	/** Its number among the holder's own closed segments, where it is one. */
	seq?: number;
	items: ThreadItem[];
	entries: Entry[];
	/** The path the runtime opens, root first, and each entry's place on it. */
	path: Entry[];
	placeOf: Map<string, number>;
}

/** The session file's entries; none for a file that is not there. One that can't be read throws: unknown, never empty. */
function readEntries(file: string | null): Entry[] {
	if (!file || !fs.existsSync(file)) return [];
	return (parseSessionEntries(fs.readFileSync(file, "utf-8")) as unknown as Array<Entry | null>).filter((entry): entry is Entry => typeof entry?.id === "string" && entry.type !== "session");
}

function partOf(holder: string, items: readonly unknown[], file: string | null, seq?: number): ChatPart {
	const entries = readEntries(file);
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const path: Entry[] = [];
	for (let at = entries.at(-1); at; at = at.parentId ? byId.get(at.parentId) : undefined) path.push(at);
	path.reverse();
	return { holder, ...(seq === undefined ? {} : { seq }), items: items as ThreadItem[], entries, path, placeOf: new Map(path.map((entry, index) => [entry.id, index])) };
}

/**
 * The chat's closed parts as the page shows them (chatPartFiles), an earlier conversation's own earlier parts included,
 * oldest first, each with its number in the folder of the conversation that holds it. Each of those folders is listed
 * strictly: one that can't be read, or holds a part the walk missed, may hold the words, so nothing is deleted.
 */
function chatFiles(roomDir: string, conversationId: string): ClosedSegmentFile[] {
	const room = roomClaims(roomDir);
	const files = chatPartFiles(roomDir, conversationId, new Set(), room);
	const ownSeq = new Map<string, number>();
	for (const holder of new Set([conversationId, ...files.flatMap((file) => adoptedIdOf(file, room) ?? [])])) {
		for (const file of closedSegmentFilesOrThrow(roomDir, holder)) {
			if (!files.some((each) => each.file === file.file)) throw new Error("a part of the chat could not be read");
			ownSeq.set(file.file, file.seq);
		}
	}
	return files.map((file) => ({ ...file, seq: ownSeq.get(file.file) ?? file.seq }));
}

/** The chat's parts as the room's files hold them now, newest first, each read when it is asked for. */
export function* chatParts(agentId: string, conversationId: string, roomDir: string): Generator<ChatPart> {
	const live = getPersistentAgentThread(agentId, conversationId);
	// A close a cut left half done wrote its part with items the live record still shows: each is read once, in its part.
	if (live) yield partOf(conversationId, withoutClosedItems(roomDir, conversationId, live.items), inRoom(roomDir, live.runtime.kind === "pi-session-jsonl" ? live.runtime.sessionFileRelPath : null));
	for (const file of chatFiles(roomDir, conversationId).reverse()) {
		const segment = readClosedSegment(file);
		// A part that can't be read may hold the words: unknown, so nothing is deleted.
		if (!segment) throw new Error("a part of the chat could not be read");
		yield partOf(segment.adopted?.conversationId ?? file.conversationId, segment.items, inRoom(roomDir, segment.session.sessionFileRelPath), segment.adopted ? undefined : file.seq);
	}
}

// --- linking a screen item to its entry ----------------------------------------

const isUserItem = (item: ThreadItem): boolean => item.kind === "user";
const timeOf = (item: ThreadItem | undefined): number => (typeof item?.ts === "number" ? item.ts : 0);
const sameWords = (a: string, b: string): boolean => withoutMessageFromMarkers(a.trim()) === withoutMessageFromMarkers(b.trim());

/** Whether an entry on the path is the person's (or a scheduled run's) message, not a prompt the server sent inside an answer. */
export function isMessageAt(part: ChatPart, at: number): boolean {
	const entry = part.path[at];
	if (entry?.type !== "message" || entry.message?.role !== "user") return false;
	for (let before = at - 1; before >= 0 && part.path[before]!.type !== "message" && !SUMMARY_ENTRY_TYPES.has(part.path[before]!.type); before -= 1) {
		if (isAppPromptMark(part.path[before]!)) return false;
	}
	return true;
}

/**
 * The session entry of a person's message on the screen; none when no entry is certain. A marked item is its mark's
 * entry. An older one is matched by its words among its part's unmarked messages: in order where screen and session
 * hold them equally often, else by time, the one sent between it and the person's next message.
 */
export function entryOfItem(part: ChatPart, item: ThreadItem): string | undefined {
	const marks = part.entries.flatMap((entry) => readScreenItemMark(entry) ?? []);
	const marked = marks.find((mark) => mark.item === item.id);
	if (marked) return marked.for;
	const markedItems = new Set(marks.map((mark) => mark.item));
	const markedEntries = new Set(marks.map((mark) => mark.for));
	const users = part.items.filter(isUserItem);
	const words = String(item.text ?? "");
	const items = users.filter((each) => !markedItems.has(String(each.id)) && sameWords(String(each.text ?? ""), words));
	const entries = part.path.filter((entry, at) => {
		if (markedEntries.has(entry.id) || entry.erased || !isMessageAt(part, at)) return false;
		const shown = typedMessageText(entry.message?.content) ?? sentMessageText(entry.message?.content);
		return shown !== undefined && sameWords(shown, words);
	});
	if (items.length === entries.length) return entries[items.indexOf(item)]?.id;
	const next = timeOf(users[users.indexOf(item) + 1]) || Infinity;
	const between = entries.filter((entry) => timeOf(item) > 0 && Date.parse(entry.timestamp ?? "") >= timeOf(item) && Date.parse(entry.timestamp ?? "") < next);
	return between.length === 1 ? between[0]!.id : undefined;
}

// --- what a delete takes -------------------------------------------------------

/**
 * What the person deletes: one of their messages with its answer, or everything since a time (0: all of it), up to and
 * with the answer to `upTo`, the newest message their question counted: one sent after it stays. `holder`: the
 * conversation that holds the message named, as an earlier conversation read in place may hold the same id as this one.
 */
export type DeleteWhat = ({ item: string } | { since: number; upTo?: string }) & { holder?: string };

const EDIT_KEPT = "edit-kept-steps";
const STEP_BACK = "failed-prompt-returned";
const HANDED = "failed-prompt-handed";
const KEPT = "failed-prompt-kept";
/** The marks a message's turn starts with, before the message itself: a scheduled run's, an edit's and a resend's. No answer takes one by its place. */
const LEADS_IN = new Set([SCHEDULED_PROMPT_MARK, EDIT_KEPT, STEP_BACK, HANDED, KEPT]);

/** What one delete takes, by the conversation that holds it. */
interface Taken {
	/** `handoffs`: the blocks of other rooms' answers that joined among the items, by their transfer ids. */
	holders: Map<string, { items: Set<string>; entries: Set<string>; handoffs: Set<string> }>;
	/** The parts read, oldest first. */
	parts: ChatPart[];
	/** By the conversation that holds them, the oldest of its own closed segments it reaches; none for one whose live part alone it reaches. */
	fromSeq: Map<string, number>;
	/** The newest of the person's messages it takes, with the conversation that holds it. */
	newest: { id: string; holder: string };
}

/** The branches off the path that hang from an entry, or from none (null: the runtime's tree move from the first message), each with everything below it. */
function branchesOff(part: ChatPart): (from: Entry | null) => Entry[][] {
	const below = new Map<string | null, Entry[]>();
	for (const entry of part.entries) {
		if (entry.type === "session") continue;
		const parent = entry.parentId ?? null;
		const siblings = below.get(parent);
		if (siblings) siblings.push(entry);
		else below.set(parent, [entry]);
	}
	return (from) => (below.get(from?.id ?? null) ?? []).filter((child) => !part.placeOf.has(child.id)).map((child) => {
		const branch = [child];
		for (let at = 0; at < branch.length; at += 1) branch.push(...(below.get(branch[at]!.id) ?? []));
		return branch;
	});
}

/** A scheduled run's own turn, stepped back off the path when it had nothing new: its mark comes before its prompt. */
function isRunTurn(branch: readonly Entry[]): boolean {
	const prompt = branch.findIndex((entry) => entry.type === "message");
	return branch.slice(0, prompt < 0 ? branch.length : prompt).some((entry) => entry.type === "custom" && entry.customType === SCHEDULED_PROMPT_MARK);
}

/**
 * Who speaks first in a branch off the path tells an earlier version of a message (the person) from a failed try at its
 * answer (the model); a branch of marks alone is neither. A scheduled run's turn is neither: it goes only with a stretch
 * that goes on past it.
 */
const firstSpeaker = (branch: readonly Entry[]): string | undefined => (isRunTurn(branch) ? undefined : branch.find((entry) => entry.type === "message")?.message?.role);
const startsWithPerson = (branch: readonly Entry[]): boolean => firstSpeaker(branch) === "user";
const isFailedTry = (branch: readonly Entry[]): boolean => { const role = firstSpeaker(branch); return role !== undefined && role !== "user"; };

/** What a bind writes about how the model runs. */
const BIND = new Set(["model_change", "thinking_level_change", "session_info"]);
/** That, and a summary, which goes only when it covers what goes (summariesCovering). */
const STAYS = new Set([...BIND, ...SUMMARY_ENTRY_TYPES]);

/**
 * Adds a part's entries to `entries` from place `from` to the part's end, with every branch off the path along the way:
 * a stretch takes all of it. `message`: the place is the message itself, and what an edit or a resend left right before
 * it goes too (its marks, and the earlier versions with their answers). `keeping`: `entries` is what stays (keepFrom),
 * and a scheduled run's turn right before the message stays with it.
 */
function takeFrom(part: ChatPart, from: number, entries: Set<string>, options: { message: boolean; keeping?: boolean }): void {
	const branches = branchesOff(part);
	const take = (taken: readonly Entry[]) => taken.forEach((entry) => { if (!STAYS.has(entry.type)) entries.add(entry.id); });
	if (options.message) {
		let before = from - 1;
		// A branch summary sits where the chat went on, below the entry its dropped branch hangs from: the walk passes it.
		while (before >= 0 && part.path[before]!.type !== "message" && part.path[before]!.type !== "compaction") before -= 1;
		take(part.path.slice(before + 1, from).filter((entry) => entry.customType === EDIT_KEPT || entry.customType === STEP_BACK));
		const leadIn = (branch: readonly Entry[]) => startsWithPerson(branch) || (options.keeping === true && isRunTurn(branch));
		for (const entry of part.path.slice(Math.max(before, 0), from)) branches(entry).filter(leadIn).forEach(take);
		if (before < 0) branches(null).filter(leadIn).forEach(take);
	}
	for (let at = from; at < part.path.length; at += 1) {
		take([part.path[at]!]);
		branches(part.path[at]!).forEach(take);
	}
}

/** The screen marks a part holds: which entry each screen item shows. */
const screenMarksOf = (part: ChatPart): Array<{ item: string; for: string }> => part.entries.flatMap((entry) => readScreenItemMark(entry) ?? []);

/** The entry above this one that is no bind's: what a mark was written after. */
function markedAfter(byId: ReadonlyMap<string, Entry>, entry: Entry): Entry | undefined {
	let up = entry.parentId ? byId.get(entry.parentId) : undefined;
	while (up && BIND.has(up.type)) up = up.parentId ? byId.get(up.parentId) : undefined;
	return up;
}

/**
 * The person's message a step back handed back: up from where the conversation was (its `from`) to the entry that stands
 * beside it, as eraseStepBack finds it. One with no `from` (an older release's): the one person's message beside it.
 */
function handedBackMessage(part: ChatPart, byId: ReadonlyMap<string, Entry>, stepBack: Entry): string | undefined {
	const isPersons = (entry: Entry | undefined) => entry?.type === "message" && entry.message?.role === "user";
	const from = (stepBack.data as { from?: unknown } | undefined)?.from;
	if (typeof from !== "string") {
		const beside = part.entries.filter((entry) => entry.id !== stepBack.id && (entry.parentId ?? null) === (stepBack.parentId ?? null) && isPersons(entry));
		return beside.length === 1 ? beside[0]!.id : undefined;
	}
	for (let at = byId.get(from); at; at = at.parentId ? byId.get(at.parentId) : undefined) {
		if ((at.parentId ?? null) === (stepBack.parentId ?? null)) return isPersons(at) ? at.id : undefined;
	}
	return undefined;
}

/**
 * Adds to `gone` the message's own answer in a part: from its place up to the next message on the path, with the
 * model's failed tries hanging off it, passing every lead-in mark (LEADS_IN), which is the next message's. True when the
 * answer ran to the part's end, so it may go on in the next.
 */
function answerFrom(part: ChatPart, from: number, gone: Set<string>, branches: ReturnType<typeof branchesOff>): boolean {
	for (let at = from; at < part.path.length; at += 1) {
		const entry = part.path[at]!;
		if (at > from && isMessageAt(part, at)) return false;
		if (entry.type === "custom" && LEADS_IN.has(entry.customType ?? "")) continue;
		if (!STAYS.has(entry.type)) gone.add(entry.id);
		for (const branch of branches(entry).filter(isFailedTry)) for (const each of branch) if (!STAYS.has(each.type)) gone.add(each.id);
	}
	return true;
}

/**
 * In one part, what the messages in `messages` take by their links: each one's own answer by its place (answerFrom), or,
 * off the path, everything below it; the edit's mark on its own line, with the earlier versions hanging where that edit
 * stepped back to (each added to `messages`, as their own links go with them); and each step back that handed one of
 * them back, with its handed or kept mark. A version a step back leads to is that step back's failed message, not an
 * earlier version.
 */
function takeLinkedIn(part: ChatPart, messages: Set<string>, gone: Set<string>): void {
	const byId = new Map(part.entries.map((entry) => [entry.id, entry]));
	const branches = branchesOff(part);
	const take = (entries: readonly Entry[]) => entries.forEach((entry) => { if (!STAYS.has(entry.type)) gone.add(entry.id); });
	const stepBacks = part.entries.filter((entry) => entry.type === "custom" && entry.customType === STEP_BACK).map((entry) => ({ entry, message: handedBackMessage(part, byId, entry) }));
	const handedBack = new Set(stepBacks.flatMap(({ message }) => message ?? []));
	for (const id of [...messages]) {
		const message = byId.get(id);
		if (!message) continue;
		gone.add(id);
		const place = part.placeOf.get(id);
		if (place !== undefined) answerFrom(part, place, gone, branches);
		else {
			const above = message.parentId ? byId.get(message.parentId) : null;
			if (above !== undefined) take(branches(above).find((branch) => branch[0]!.id === id) ?? []);
		}
		// Its own line up to the message before: an edit's mark, or the runtime's summary of the branch it dropped (its tree
		// move, which names where that branch hangs), leads to the earlier versions.
		for (let up = message.parentId ? byId.get(message.parentId) : undefined; up && up.type !== "message" && up.type !== "compaction"; up = up.parentId ? byId.get(up.parentId) : undefined) {
			const edit = up.type === "custom" && up.customType === EDIT_KEPT;
			if (!edit && up.type !== "branch_summary") continue;
			if (edit) gone.add(up.id);
			const hangsFrom = edit ? up.parentId : up.fromId === "root" ? null : up.fromId;
			const steppedTo = hangsFrom ? byId.get(hangsFrom) : null;
			if (steppedTo === undefined) continue;
			for (const branch of branches(steppedTo)) {
				const version = branch.find((entry) => entry.type === "message");
				if (!startsWithPerson(branch) || !version || handedBack.has(version.id)) continue;
				take(branch);
				messages.add(version.id);
			}
		}
	}
	for (const { entry, message } of stepBacks) {
		if (!message || !messages.has(message)) continue;
		gone.add(entry.id);
		const from = (entry.data as { from?: unknown } | undefined)?.from;
		for (const mark of part.entries) {
			if (mark.type !== "custom" || (mark.customType !== HANDED && mark.customType !== KEPT)) continue;
			const after = markedAfter(byId, mark);
			if (after && (after.id === entry.id || after.id === from)) gone.add(mark.id);
		}
	}
}

/** The conversation's held copies; undefined when their list can't be read, as a delete still goes then (DeleteOwed). */
function heldOrUnknown(agentId: string, conversationId: string): HeldMessage[] | undefined {
	try {
		return readKnownHeld(agentId, conversationId);
	} catch {
		return undefined;
	}
}

/** The form of an id a message's words are held under (heldIdFor): a message sent under one is a held message sent again. */
const HELD_ID = /^h_[0-9a-f]{24}$/;

/**
 * What one message of hers takes, by the rule in this module's header, into `gone`, in the conversation `holder`. The
 * first try of a message sent again is found by the id its words were held under, which it is sent under: made from the
 * first try's screen item or its step back (heldIdFor), or named by a held copy still kept (its `from`, through that
 * item's screen mark); again for a message sent again more than once. One sent again with none of these links (an id
 * made otherwise) takes the step back on its own line, unless a held copy still waits on that step back's message; with
 * `held` unknown (its list can't be read), it takes it. Older parts are read while a link leads there: a message sent
 * again whose first try is not found yet, or a taken entry the oldest part read holds as carried, whose first copy sits
 * in the file before with the entries no close carried. The answer goes on into the next parts when it ran to a part's
 * end. The newest part read that holds the message, by its index in `parts`; -1 when none does.
 */
function takeMessage(parts: ChatPart[], readOlder: () => boolean, holder: string, named: { entry: string; item: string }, held: readonly HeldMessage[] | undefined, gone: Set<string>): number {
	const messages = new Set([named.entry]);
	const heldIds = (copy: HeldMessage) => [copy.id, ...(copy.was ?? [])];
	for (let exhausted = false; ;) {
		const own = parts.filter((part) => part.holder === holder);
		const marks = own.flatMap(screenMarksOf);
		const itemsOf = (entry: string) => new Set([...(entry === named.entry ? [named.item] : []), ...marks.filter((mark) => mark.for === entry).map((mark) => mark.item)]);
		const views = own.map((part) => ({ part, byId: new Map(part.entries.map((entry) => [entry.id, entry])) }));
		const stepBacks = views.flatMap(({ part, byId }) => part.entries.filter((entry) => entry.type === "custom" && entry.customType === STEP_BACK).map((entry) => ({ entry, message: handedBackMessage(part, byId, entry) })));
		let wanted = false;
		for (let size = -1; size !== messages.size + gone.size; ) {
			size = messages.size + gone.size;
			for (const message of [...messages]) {
				const items = itemsOf(message);
				const heldFrom = (id: string) => items.has(heldIdFor(id));
				const firsts = [
					...marks.filter((mark) => heldFrom(mark.item)).map((mark) => mark.for),
					...stepBacks.filter(({ entry }) => heldFrom(entry.id)).flatMap(({ message: first }) => first ?? []),
					...(held ?? []).filter((copy) => typeof copy.from === "string" && heldIds(copy).some((id) => items.has(id))).flatMap((copy) => marks.filter((mark) => mark.item === copy.from).map((mark) => mark.for)),
				];
				firsts.forEach((first) => messages.add(first));
				if (firsts.length > 0) continue;
				// Sent again under a held id with no link found yet: an older part may hold its first try. Any other message
				// with no link, one sent in place of a held copy or an edit of one, which the page names by a new id: the
				// step back on its own line, unless a held copy still waits on it.
				if ([...items].some((id) => HELD_ID.test(id)) && !exhausted) {
					wanted = true;
					continue;
				}
				for (const { part, byId } of views) {
					for (let up = byId.get(message) && markedAfter(byId, byId.get(message)!); up && up.type === "custom"; up = markedAfter(byId, up)) {
						if (up.customType !== STEP_BACK) continue;
						const first = handedBackMessage(part, byId, up);
						const firstItems = first === undefined ? new Set<string>() : itemsOf(first);
						const waits = (held ?? []).some((copy) => (typeof copy.from === "string" && firstItems.has(copy.from)) || copy.id === heldIdFor(up!.id) || [...firstItems].some((item) => copy.id === heldIdFor(item)));
						if (first && !waits) messages.add(first);
					}
				}
			}
			for (const part of own) takeLinkedIn(part, messages, gone);
		}
		const oldest = own[0];
		if (!(wanted || oldest?.entries.some((entry) => entry.carried === true && gone.has(entry.id)))) break;
		if (!readOlder()) {
			if (exhausted || !wanted) break;
			exhausted = true;
		}
	}
	// The answer goes on past the newest part that holds the message while it ran to that part's end.
	const home = parts.reduce((newest, part, index) => (part.holder === holder && part.placeOf.has(named.entry) ? index : newest), -1);
	if (home < 0) return -1;
	let on = answerFrom(parts[home]!, parts[home]!.placeOf.get(named.entry)!, gone, branchesOff(parts[home]!));
	for (const part of parts.slice(home + 1)) {
		if (!on || part.holder !== holder || isMessageAt(part, 0)) break;
		on = answerFrom(part, 0, gone, branchesOff(part));
	}
	return home;
}

/**
 * The part's summaries that cover any of these entries: a compaction covers what lies before its kept tail on its own
 * line back to the start, a branch summary its branch. `later`: the part is newer than the one they sit in, and its every
 * compaction goes back past them.
 */
function summariesCovering(part: ChatPart, gone: ReadonlySet<string>, later: boolean): string[] {
	const byId = new Map(part.entries.map((entry) => [entry.id, entry]));
	return part.entries.filter((entry) => {
		if (entry.type === "compaction") {
			if (later) return true;
			// Its own line, newest first: one off the path (made during a scheduled run that had nothing new, then stepped
			// back with the run's turn) summarised that line, not the path.
			const line: Entry[] = [];
			for (let up = entry.parentId ? byId.get(entry.parentId) : undefined; up; up = up.parentId ? byId.get(up.parentId) : undefined) line.push(up);
			const kept = line.findIndex((on) => on.id === entry.firstKeptEntryId);
			return line.slice(kept + 1).some((on) => gone.has(on.id));
		}
		if (entry.type !== "branch_summary") return false;
		// The runtime's tree move names the entry the dropped branch hangs from ("root" for none): one that goes off the
		// path, followed up to the path, reaches it. What goes on the path is no part of a dropped branch.
		return [...gone].some((id) => {
			if (part.placeOf.has(id)) return false;
			for (let up = byId.get(id); up; up = up.parentId ? byId.get(up.parentId) : undefined) {
				if (up.id === entry.fromId) return true;
				if (part.placeOf.has(up.id)) return false;
			}
			return entry.fromId === "root";
		});
	}).map((entry) => entry.id);
}

/**
 * What a delete takes, from the room's files now. "unlinked": the message can't be tied to its entry for certain.
 * "changed": a stretch's newest counted message is gone, and this stretch never finished. "not typed": the item named
 * is no message she typed, or one that carried another room's answer to the model (deletableMessages). "cuts answer":
 * what goes would leave the record ending in the middle of an answer (cutsAnswer). Null: there is nothing to delete.
 */
function takenBy(agentId: string, conversationId: string, roomDir: string, what: DeleteWhat): Taken | "unlinked" | "changed" | "not typed" | "cuts answer" | null {
	const holders: Taken["holders"] = new Map();
	const of = (holder: string) => {
		if (!holders.has(holder)) holders.set(holder, { items: new Set(), entries: new Set(), handoffs: new Set() });
		return holders.get(holder)!;
	};
	const reading = chatParts(agentId, conversationId, roomDir);
	const parts: ChatPart[] = [];
	const readOlder = (): boolean => {
		const next = reading.next();
		if (!next.done) parts.unshift(next.value);
		return !next.done;
	};
	const all = "since" in what;
	const everything = all && what.since <= 0;
	const named = (item: ThreadItem, part: ChatPart, id: string | undefined) => item.id === id && (what.holder === undefined || part.holder === what.holder);
	const starts = (item: ThreadItem, part: ChatPart) => isUserItem(item) && (all ? timeOf(item) >= what.since : named(item, part, what.item));
	// Back to the part that shows the message, or to one with a message from before the time.
	const reached = (part: ChatPart) => part.items.some((item) => (all ? isUserItem(item) && !starts(item, part) : named(item, part, what.item)));
	while (readOlder() && (everything || !reached(parts[0]!))) { /* reads on */ }

	const shown = parts.flatMap((part) => part.items.map((item) => ({ item, part })));
	if (!all) {
		const asked = shown.find((each) => named(each.item, each.part, what.item));
		if (asked && !deletableMessages(shown.map((each) => each.item)).has(asked.item)) return "not typed";
	}
	const from = shown.findIndex((each) => starts(each.item, each.part));
	// A stretch ends with the answer to the newest message its question counted; the person's next message stays.
	const bound = all ? what.upTo : undefined;
	const counted = bound ? shown.findIndex((each) => named(each.item, each.part, bound)) : -1;
	// Once that message is gone, no clock tells where it stood: a device's is its own, and the computer's can be set
	// back. Only this very stretch, finished already (its answer was lost), goes on, and takes nothing more; one whose
	// message another window deleted refuses.
	if (all && bound && counted < 0 && from >= 0) return stretchFinished(agentId, conversationId, { since: what.since, upTo: bound }) ? null : "changed";
	const stopAt = counted >= 0 ? shown.findIndex((each, index) => index > counted && isUserItem(each.item)) : -1;
	const stop = stopAt < 0 ? undefined : shown[stopAt]!;
	const whole = everything && !stop;
	const at = whole ? 0 : from;
	const first = shown[at];
	if (!first || (stop && stopAt <= at)) return null;
	const takes = shown.slice(at, stop ? stopAt : undefined);
	const last = [...takes].reverse().find((each) => isUserItem(each.item)) ?? first;
	const newest = { id: String(last.item.id), holder: last.part.holder };
	for (const [index, { item, part }] of takes.entries()) {
		if (!all && index > 0 && isUserItem(item)) break;
		// A note or proposal not decided yet is the room's, not this chat's; another room's answer stays in the chat, and
		// so does a scheduled run's line that landed after her answer.
		if (lineCarriesOn(item) || item.kind === "consult" || (!all && isScheduledItem(item))) continue;
		of(part.holder).items.add(String(item.id));
		const joined = joinedConsultOf(item);
		if (joined) of(part.holder).handoffs.add(joined.handoffId);
	}
	if (whole) {
		for (const part of parts) for (const entry of part.entries) if (SUMMARY_ENTRY_TYPES.has(entry.type) || !STAYS.has(entry.type)) of(part.holder).entries.add(entry.id);
	} else {
		// Everything since a time needs no match by words: what was sent since is what goes.
		const entryId = entryOfItem(first.part, first.item) ?? (all ? first.part.path.find((entry, place) => isMessageAt(first.part, place) && Date.parse(entry.timestamp ?? "") >= timeOf(first.item))?.id : undefined);
		if (!entryId) return "unlinked";
		if (!all && carriesAnswer(first.part.entries.find((entry) => entry.id === entryId))) return "not typed";
		const gone = of(first.part.holder).entries;
		let home: number;
		if (!all) home = takeMessage(parts, readOlder, first.part.holder, { entry: entryId, item: String(first.item.id) }, heldOrUnknown(agentId, first.part.holder), gone);
		else {
			const holds = (part: ChatPart | undefined) => (part?.holder === first.part.holder ? part.placeOf.get(entryId) : undefined);
			// A carried entry's older copy sits in the file before, with the earlier versions no close carries.
			for (let place = holds(parts[0]); place !== undefined && parts[0]!.path[place]!.carried && readOlder(); ) place = holds(parts[0]);
			home = parts.reduce((newest, part, index) => (holds(part) === undefined ? newest : index), -1);
			for (const part of parts) if (holds(part) !== undefined) takeFrom(part, holds(part)!, gone, { message: true });
			for (const part of parts.slice(home + 1)) takeFrom(part, 0, of(part.holder).entries, { message: false });
		}
		if (home < 0) return "unlinked";
		if (stop && !keepFrom(parts, stop, holders)) return "unlinked";
		// In every conversation that loses entries. Past the one the message is in, what goes starts at a part's start, so
		// every summary there may cover some of it.
		for (const [holder, { entries: lost }] of holders) {
			if (lost.size === 0) continue;
			for (const [index, part] of parts.entries()) if (part.holder === holder) for (const id of summariesCovering(part, lost, holder !== first.part.holder || index > home)) lost.add(id);
		}
	}
	// A message of hers that stays loses the blocks of other rooms' answers and the quotes that go (withoutCarried), but a summary made
	// of it holds their words too: each one covering it goes, and in the conversation's newer parts every summary, as
	// a close carries a summary on into the next file.
	const quoted = quotedWordsOf(agentId, new Set([...holders.values()].flatMap(({ items }) => [...items])));
	for (const [holder, { entries: lost, handoffs }] of holders) {
		if (handoffs.size === 0 && quoted.size === 0) continue;
		const carriers = new Set<string>();
		for (const part of parts) {
			if (part.holder !== holder) continue;
			const newer = carriers.size > 0;
			for (const entry of part.entries) if (!lost.has(entry.id) && withoutCarried(entry, handoffs, quoted)) carriers.add(entry.id);
			if (carriers.size > 0) for (const id of summariesCovering(part, carriers, newer)) lost.add(id);
		}
	}
	if (cutsAnswer(parts, holders)) return "cuts answer";
	const fromSeq = new Map<string, number>();
	for (const { holder, seq } of parts) if (seq !== undefined) fromSeq.set(holder, Math.min(seq, fromSeq.get(holder) ?? Infinity));
	return { holders, parts, newest, fromSeq };
}

/**
 * Whether what goes would leave a part's record ending in the middle of an answer: the last message on its path that
 * stays is a step's result, or the model's message calling a step (answerGoesOn), or messages of hers taken in right
 * after one, and a message after it goes. A record that ended so before the delete, with nothing after it going, is not
 * this delete's doing.
 */
function cutsAnswer(parts: readonly ChatPart[], holders: Taken["holders"]): boolean {
	return parts.some((part) => {
		const lost = holders.get(part.holder)?.entries;
		if (!lost?.size) return false;
		const staysOn = (entry: Entry) => entry.type === "message" && entry.erased !== true && !lost.has(entry.id);
		let stays = part.path.length - 1;
		while (stays >= 0 && !staysOn(part.path[stays]!)) stays -= 1;
		if (stays < 0 || !part.path.slice(stays + 1).some((entry) => entry.type === "message" && lost.has(entry.id))) return false;
		let before = stays;
		while (before >= 0 && (!staysOn(part.path[before]!) || part.path[before]!.message?.role === "user")) before -= 1;
		return before >= 0 && answerGoesOn(part.path[before]!.message);
	});
}

/**
 * Leaves out of what goes the person's message `stop` and everything after it, its earlier versions included, as a
 * stretch from it would take them. False when its entry can't be found.
 */
function keepFrom(parts: readonly ChatPart[], stop: { item: ThreadItem; part: ChatPart }, holders: Taken["holders"]): boolean {
	const entryId = entryOfItem(stop.part, stop.item) ?? stop.part.path.find((entry, place) => isMessageAt(stop.part, place) && Date.parse(entry.timestamp ?? "") >= timeOf(stop.item))?.id;
	if (!entryId) return false;
	const kept = new Map<string, Set<string>>();
	const keptOf = (holder: string) => kept.get(holder) ?? kept.set(holder, new Set()).get(holder)!;
	let from = -1;
	for (const [index, part] of parts.entries()) {
		const place = part.holder === stop.part.holder ? part.placeOf.get(entryId) : undefined;
		if (place === undefined) continue;
		takeFrom(part, place, keptOf(part.holder), { message: true, keeping: true });
		from = index;
	}
	if (from < 0) return false;
	for (const part of parts.slice(from + 1)) takeFrom(part, 0, keptOf(part.holder), { message: false });
	for (const [holder, ids] of kept) for (const id of ids) holders.get(holder)?.entries.delete(id);
	return true;
}

/** Whether her message carried another room's answer to the model ahead of her own words (composeOutgoingPromptWithHandoffs). */
function carriesAnswer(entry: Entry | undefined): boolean {
	const content = entry?.message?.content;
	const texts = typeof content === "string" ? [content] : Array.isArray(content) ? content.flatMap((part) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : [])) : [];
	return texts.some((text) => consultHandoffBlocksIn(text).length > 0);
}

// --- blanking ------------------------------------------------------------------

// What an erased attempt keeps is what eraseStepBack keeps (failed-prompt-step-back.ts); a tool's result keeps its call's names.
const TOOL_RESULT_KEPT = ["role", "toolCallId", "toolName", "isError", "timestamp"] as const;

/** An entry with its words taken out: id, parent and type stay, so the tree and its readers stay whole. Undefined: nothing to change. */
function blankedEntry(entry: Entry): Entry | undefined {
	if (entry.erased === true) return undefined;
	const base = { ...picked(entry, ["id", "parentId", "type", "timestamp", "carried"]), erased: true } as unknown as Entry;
	switch (entry.type) {
		case "message": {
			const role = entry.message?.role;
			if (role === "user") return { ...base, message: { role, content: [{ type: "text", text: "" }], ...picked(entry.message, ["timestamp"]) } };
			return { ...base, message: { ...picked(entry.message, role === "assistant" ? attemptKept(entry.message) : role === "toolResult" ? TOOL_RESULT_KEPT : ["role", "timestamp"]), content: [] } };
		}
		// As the room's own cut writes one with no summary, so no close seeds an empty one.
		case "compaction": return { ...base, summary: "", details: ROOM_CUT_DETAILS, ...picked(entry, ["firstKeptEntryId", "tokensBefore"]) };
		case "branch_summary": return { ...base, summary: "", ...picked(entry, ["fromId"]) };
		case "custom": return { ...base, customType: entry.customType, data: { erased: true } };
		case "custom_message": return { ...base, customType: entry.customType, content: "", display: false };
		default: return undefined;
	}
}

/**
 * Her message that stays, without the blocks of other rooms' answers that went, which it carried to the model ahead of
 * her own words (composeOutgoingPromptWithHandoffs), and without the quotes of messages that went (`quoted`: their
 * words). Undefined: it carries none of them.
 */
function withoutCarried(entry: Entry, handoffs: ReadonlySet<string>, quoted: ReadonlySet<string>): Entry | undefined {
	if ((handoffs.size === 0 && quoted.size === 0) || entry.erased === true || entry.type !== "message" || entry.message?.role !== "user") return undefined;
	const strip = (text: string) => withoutQuotesOf(withoutBlocks(text), quoted);
	const withoutBlocks = (text: string) => consultHandoffBlocksIn(text).filter((block) => handoffs.has(transferId(block))).reduce((now, block) => now.replace(`${block}\n\n`, "").replace(block, ""), text);
	const content = entry.message.content;
	const next = typeof content === "string" ? strip(content) : Array.isArray(content) ? content.map((part) => (part?.type === "text" && typeof part.text === "string" ? { ...part, text: strip(part.text) } : part)) : content;
	return JSON.stringify(next) === JSON.stringify(content) ? undefined : { ...entry, message: { ...entry.message, content: next } };
}

// --- the erase -----------------------------------------------------------------

/** A delete in flight: ids. `stretch` and `handoffs` are never written now (planDelete), and a settle still reads them. A delete touches no note. */
interface DeleteIntent {
	conversationId: string;
	at: string;
	/** `fromSeq`: as the intent's own, for an earlier conversation's own closed segments; none where it reaches none of them. */
	/** `handoffs`: the blocks of other rooms' answers that go, which a later message of hers that stays may carry. */
	holders: Array<{ id: string; items: string[]; entries: string[]; tasks: string[]; fromSeq?: number; handoffs?: string[] }>;
	/** The closed segments of the conversation's own it reaches start here; every newer one may hold a copy. */
	fromSeq: number;
	/** A delete of everything since a time, noted once it finished. */
	stretch?: FinishedStretch;
	/** What a run of it could not do yet (DeleteOwed); none before its first run. */
	owed?: DeleteOwed;
}

/**
 * What a delete still owes after a run. `live`: the file the open conversation is read from, or its record, still holds
 * the words, so the room takes no message (deleteWaits). `files`: other session files that still hold them, by their
 * path in the room's folder, which recall leaves out meanwhile (filesOwedByDelete). `copies`: anything else, which
 * no page shows and no model reads. `runs`: something that stops what read the words failed. Each is tried again where
 * a delete is settled; none shuts the room but `live`.
 */
export interface DeleteOwed { live: boolean; files: string[]; copies: boolean; runs: boolean }

/**
 * Everything the intent names, each step safe to run twice. What reads the words stops first, so none of it saves; then
 * the entries are blanked in every file that holds them, the screen items leave with their ids kept for good, the
 * model's own file closes without what went, and the copies kept beside the entries go. Notes and changes waiting for
 * her pick stay: a learn that finished made them before the delete.
 */
function finishDelete(agentId: string, roomDir: string, intent: DeleteIntent): { closed: SegmentClosed | null; owed: DeleteOwed | null } {
	// Each step runs whatever another could not do: what it could not is owed, and tried again at the next settle.
	const owed: DeleteOwed = { live: false, files: [], copies: false, runs: false };
	const step = (failed: () => void, run: () => void) => {
		try {
			run();
		} catch {
			failed();
		}
	};
	const copy = () => { owed.copies = true; };
	const live = () => { owed.live = true; };
	const runs = () => { owed.copies = owed.runs = true; };
	// With only a copy left, what read the words has stopped and nothing started since can read them: it goes on.
	const stopsRuns = !intent.owed || intent.owed.live || intent.owed.files.length > 0 || intent.owed.runs !== false;
	// The list of deleted items first, as the delete's route saves it: no page and no save shows one of them again.
	saveDeletedItems(agentId, intent);
	if (stopsRuns) {
		let before: number | undefined;
		try {
			before = readRoomChangeCount(agentId);
		} catch {
			// A count that can't be read carries no Tidy: its Save is refused, as after any erase.
		}
		const after = raiseRoomChangeCountLocked(agentId);
		// A Tidy reads notes only, never the chat: one that saw the count just before this raise goes on. One this can't
		// carry is refused at its Save, as after any erase.
		if (before !== undefined) step(() => {}, () => carryReviewRunPastDeleteLocked(agentId, before, after));
		// A learn whose journal can't be read is stopped all the same, and no learn starts while this delete is owed
		// (memory-learn.ts learnOnce): its journal is dropped at the settle that can read it.
		step(runs, () => dropLearnsForForgetLocked(agentId));
		step(runs, () => discardRememberDraftsForForget(agentId, "message-deleted"));
		// A Memorize reads her words in the chat behind the pages it folds: like Remember's drafts, it goes whatever the notes.
		step(runs, () => discardAbsorbRunForForget(agentId, "message-deleted"));
		// An @ question asked from the chat read it when it began, so its answer still coming would bring the words back
		// when it joins: it stops, as with a Forget of the whole chat.
		step(runs, () => dropConsultsOfConversation(agentId, intent.conversationId));
	}
	// Each conversation's own closed segments the delete reaches, which are not an earlier conversation read in place.
	const ownOf = (holder: DeleteIntent["holders"][number]) => {
		const from = holder.id === intent.conversationId ? intent.fromSeq : holder.fromSeq;
		if (from === undefined) return [];
		return closedSegmentFilesOrThrow(roomDir, holder.id).filter((file) => file.seq >= from).map((file) => {
			const segment = readClosedSegment(file);
			if (!segment) throw new Error("a part of the chat could not be read");
			return { file, segment };
		}).filter(({ segment }) => !segment.adopted);
	};
	// A part that can't be listed or read is one no reader lists or reads either: owed, it shuts nothing.
	const partsOf = (holder: DeleteIntent["holders"][number]) => {
		try {
			return ownOf(holder);
		} catch {
			owed.copies = true;
			return [];
		}
	};
	// A later message may reply to one of these: its quote of it goes too, in every file, and last the room's list of quotes,
	// which names the words to a run that comes back for the rest.
	const goneItems = new Set(intent.holders.flatMap((holder) => holder.items));
	let quoted: ReadonlySet<string> = new Set();
	step(live, () => { quoted = quotedWordsOf(agentId, goneItems); });
	let quoteWent = false;
	for (const holder of intent.holders) {
		const gone = new Set(holder.entries);
		const carried = new Set(holder.handoffs ?? []);
		const blank = (writer: ErasingManager) => writer.rewriteEntries((entry) => {
			if (gone.has(entry.id)) return blankedEntry(entry as unknown as Entry) as never;
			const without = withoutCarried(entry as unknown as Entry, carried, quoted);
			if (without && quoted.size > 0) quoteWent = true;
			return without as never;
		});
		// The open conversation's file is what the room reads next; an earlier conversation's, read in place, recall reads.
		const ownFile = getPersistentAgentThread(agentId, holder.id)?.runtime;
		step(holder.id === intent.conversationId ? live : () => { if (ownFile?.kind === "pi-session-jsonl") owed.files.push(ownFile.sessionFileRelPath); else copy(); }, () => throughRecordWriter(agentId, holder.id, blank));
		for (const { segment } of partsOf(holder)) step(() => owed.files.push(segment.session.sessionFileRelPath), () => throughClosedSegmentWriter(agentId, holder.id, segment.session, blank));
	}
	if (intent.stretch) addFinishedStretch(agentId, intent.conversationId, intent.stretch);
	for (const holder of intent.holders) {
		step(holder.id === intent.conversationId ? live : copy, () => dropDeletedItems(agentId, holder.id, holder.handoffs));
		// A part's own items no page shows once deleted (the earlier-parts route leaves them out by the list).
		for (const { file } of partsOf(holder)) step(copy, () => removeSegmentItemsLocked(agentId, holder.id, file.seq, new Set(holder.items)));
	}
	// A page of the open conversation may still name an answer that went from any part, long after the list of those her
	// messages carried has forgotten it: it stays out there for good.
	step(live, () => dropDeletedItems(agentId, intent.conversationId, intent.holders.flatMap((holder) => holder.handoffs ?? [])));
	let closed: SegmentClosed | null = null;
	step(live, () => { closed = closeWithout(agentId, roomDir, intent, quoteWent); });
	for (const holder of intent.holders) {
		step(copy, () => eraseEntryCopies(agentId, roomDir, holder.id, { entryIds: holder.entries, itemIds: holder.items, taskIds: holder.tasks }));
		if (stopsRuns) step(copy, () => clearRememberWork(roomDir, holder.id));
	}
	// A note she changed by hand was told only with the message that carried it: gone, the next message tells it again.
	step(copy, () => memoryOwedAgain(agentId, intent.conversationId, intent.holders.flatMap((holder) => holder.items)));
	if (!owed.live && owed.files.length === 0) step(copy, () => dropReplyQuotes(agentId, goneItems));
	invalidateRoomCorpus(agentId);
	return { closed, owed: owed.live || owed.copies || owed.files.length > 0 ? owed : null };
}

/** Saves the ids of what the delete takes, each conversation's, so no page and no save shows them again. Throws when it can't. */
function saveDeletedItems(agentId: string, intent: DeleteIntent): void {
	for (const holder of intent.holders) addDeletedItemIds(agentId, holder.id, holder.items);
}

/**
 * While the live file's path still holds what went, the model would read it as empty messages: the part closes, and the
 * chat goes on in a file without them. So it does when another room's answer went from the open conversation, as a
 * message of hers that stays may have carried it (withoutCarried), or a quote from one that stays: the open sessions read that message before. The open
 * hosts are told after the lock and read the new file; at a start none is open yet.
 */
function closeWithout(agentId: string, roomDir: string, intent: DeleteIntent, quoteWent: boolean): SegmentClosed | null {
	const runtime = getPersistentAgentThread(agentId, intent.conversationId)?.runtime;
	const file = runtime?.kind === "pi-session-jsonl" ? inRoom(roomDir, runtime.sessionFileRelPath) : null;
	const open = intent.holders.find((holder) => holder.id === intent.conversationId);
	const leaveOut = new Set(open?.entries);
	if (!file || !fs.existsSync(file)) return null;
	return quoteWent || (open?.handoffs?.length ?? 0) > 0 || sessionPathOf(file).some((entry) => leaveOut.has(entry.id)) ? closeLiveSegmentQuietlyLocked(agentId, intent.conversationId, { reason: "forget", leaveOut }) : null;
}

/**
 * Whether an answer runs on the conversation now, a scheduled run's (which works from its own process) included, or
 * a session of it still writes after one (a summary, also once its page has left, or the open page's close at its
 * end): a delete waits for it to end, as what it appends was made from the chat before the delete. An @ question
 * asked from the chat is no answer of the room's: the delete stops it (finishDelete).
 */
function answerRunsOn(agentId: string, conversationId: string): boolean {
	const state = getPersistentAgentActiveTurnState(agentId, conversationId).state;
	const live = persistentRoomLiveSessions.get(agentId);
	return state === "running" || state === "cancelling" || activePersistentRoomLock(agentId)?.surface === "scheduler" || conversationStillWriting(agentId, conversationId) || (live?.conversationId === conversationId && live.stillWriting());
}

/** What a settle of a pending delete did, for the open windows: the part it closed, and what left the chat. */
interface DeleteSettled {
	conversationId: string;
	closed: SegmentClosed | null;
	/** Null while the open conversation's file still holds the words: the windows keep them until a later settle. */
	removedFrom: Record<string, string[]> | null;
}

/**
 * Finishes a delete left pending, never undone; it throws while it can't start, and waits for a running answer as a
 * delete does. One that still owes some of its work keeps its intent with what it owes, for the next settle.
 */
registerCommitSettler("forget-messages", (agentId, roomDir, intent: DeleteIntent): DeleteSettled | null => {
	if (Array.isArray(intent?.holders)) {
		if (answerRunsOn(agentId, intent.conversationId)) throw new Error("a pending delete waits for the answer to end");
		const { closed, owed } = finishDelete(agentId, roomDir, intent);
		const removedFrom = owed?.live || !intent.holders.some((holder) => holder.items.length > 0) ? null : Object.fromEntries(intent.holders.map((holder) => [holder.id, holder.items]));
		const settled = { conversationId: intent.conversationId, closed, removedFrom };
		// The intent with what its run still owes: deleteWaits and recall read it, and the next settle tries again.
		if (owed) {
			writeCommitIntent(roomDir, "forget-messages", { ...intent, owed }, { withinForget: true });
			console.error(`[memory-commit] a pending forget-messages save in ${agentId} could not be finished yet: it still owes some of its work`);
			return settled;
		}
		clearCommitIntent(roomDir, "forget-messages");
		return settled;
	}
	clearCommitIntent(roomDir, "forget-messages");
	return null;
}, (agentId, settled: DeleteSettled | null) => {
	// After the settle, as a delete's own request tells them: the part it closed, then what left the chat.
	if (!settled) return;
	if (settled.closed) tellClosed(agentId, settled.conversationId, settled.closed);
	const { removedFrom } = settled;
	if (removedFrom) setImmediate(() => tellDeleted(agentId, settled.conversationId, removedFrom));
});

// --- the request ---------------------------------------------------------------

/** A delete as the page sends it, read once where it enters: one message of hers, never a span of time or a choice about notes. */
export interface DeleteMessagesRequest {
	what: { item: string; holder?: string };
	/** Only says whether it can go, before the question. */
	preview: boolean;
	/** The room the person confirmed in, which a delete names: one confirmed elsewhere takes nothing. */
	room?: string;
}

/** The request's fields, or undefined for one that is no delete of one message: any other field refuses it. */
export function readDeleteMessagesRequest(raw: unknown): DeleteMessagesRequest | undefined {
	const { item, holder, preview, room, ...rest } = (raw ?? {}) as Record<string, unknown>;
	const id = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,200}$/.test(value);
	if (!id(item) || (holder !== undefined && !id(holder)) || Object.keys(rest).length > 0) return undefined;
	const named = isValidPersistentAgentId(room) ? { room } : room === undefined && preview === true ? {} : undefined;
	return named ? { what: { item, ...(holder === undefined ? {} : { holder }) }, preview: preview === true, ...named } : undefined;
}

/** The refusals as the person reads them. */
export const DELETE_WHILE_ANSWERING = "You can delete this once the answer has finished.";
export const DELETE_UNLINKED = "This older message can't be deleted.";
export const DELETE_NOT_TYPED = "This message can't be deleted.";
export const DELETE_NOT_HERE = "You can't delete messages in this room yet. Open the room again and try once more.";
export const DELETE_FAILED = "That couldn't be deleted. Try again in a moment.";
export const DELETE_NOT_FINISHED = "Some of this isn't deleted yet. Try again in a moment.";
export const DELETE_CHANGED = "The chat changed while you were choosing. Choose again.";

const refusal = (statusCode: number, code: string | undefined, message: string) => Object.assign(new Error(message), { statusCode, code });

/** A failure as the person reads it, one sentence; the cause goes to the log by its kind alone. */
function refusedFor(agentId: string, code: string, message: string, error: unknown): unknown {
	if ((error as { statusCode?: unknown } | null)?.statusCode) return error;
	console.error(`[delete-messages] a delete in ${agentId} did not finish: ${(error as NodeJS.ErrnoException)?.code ?? (error as Error)?.name ?? "Error"}`);
	return refusal(500, code, message);
}

/** Runs a step whose failure the person reads as one sentence (refusedFor). */
function orRefuse<T>(agentId: string, code: string, message: string, step: () => T): T {
	try {
		return step();
	} catch (error) {
		throw refusedFor(agentId, code, message, error);
	}
}

/**
 * Deletes, or with `preview` only says it can. Refused, changing nothing: in a room that is not one continuous chat on
 * the desktop, while an answer runs (it is never stopped for this), for an item that is no message she typed or one
 * that carried another room's answer, for a message that can't be tied to its entry, for a delete that would leave the
 * record ending in the middle of an answer, and for a delete confirmed in another room. `removedFrom`: the screen items
 * gone, by the conversation that held them, as two conversations may hold the same id; for one sent again after a lost
 * answer, every item deletes took out of the chat. `refusedOnceWaited`: the route's own question, asked again once the
 * save lock is held, whether the asker may still make the change (room-thread-routes.ts): a paired device may have
 * been unpaired or made view-only while it waited.
 */
export async function deleteMessages(agentIdRaw: string, conversationId: string, request: DeleteMessagesRequest, refusedOnceWaited: () => { status: number; body: { error: string; code?: string } } | undefined = () => undefined, now = new Date()): Promise<{ ok: true; summaryGoes?: true } | { removedFrom: Record<string, string[]> }> {
	const { agentId, rootDir: roomDir } = createPersistentAgentInstance(agentIdRaw);
	let closed: SegmentClosed | null = null;
	// A run the session has owed past the ceiling is cancelled first, never just left out of the count below.
	await cancelOverdueRuns(agentId, conversationId);
	const answer = await withRoomSaveLock(agentId, () => {
		const refused = refusedOnceWaited();
		if (refused) throw refusal(refused.status, refused.body.code, refused.body.error);
		if (!oneChatOn(agentId)) throw refusal(409, "delete_messages_off", DELETE_NOT_HERE);
		const thread = getPersistentAgentThread(agentId, conversationId);
		if (!thread || thread.state === "closed") throw refusal(409, "conversation_not_open", DELETE_NOT_HERE);
		// A question answered after the person moved on to another room is never one about this room's messages.
		if (!request.preview && request.room !== agentId) throw refusal(409, "delete_other_room", DELETE_CHANGED);
		// A message on its way to its turn too, in any page of the room: its session may have read the chat already, and would send it on.
		if (answerRunsOn(agentId, conversationId) || messageOnItsWayIn(agentId)) throw refusal(409, "answer_running", DELETE_WHILE_ANSWERING);
		// One left half done is finished first: this one's intent would take its place.
		settleRoom(agentId);
		if (fs.existsSync(commitIntentPath(roomDir, "forget-messages"))) throw refusal(500, "delete_not_finished", DELETE_NOT_FINISHED);
		const plan = orRefuse(agentId, "delete_failed", DELETE_FAILED, () => planDelete(agentId, conversationId, roomDir, request.what, now));
		if (plan === "unlinked") throw refusal(409, "delete_unlinked", DELETE_UNLINKED);
		if (plan === "changed") throw refusal(409, "delete_changed", DELETE_CHANGED);
		if (plan === "not typed") throw refusal(409, "delete_not_typed", DELETE_NOT_TYPED);
		if (plan === "cuts answer") throw refusal(409, "delete_cuts_answer", DELETE_NOT_TYPED);
		if (request.preview) return { ok: true as const, ...(plan?.summaryGoes ? { summaryGoes: true as const } : {}) };
		if (!plan) return { removedFrom: orRefuse(agentId, "delete_failed", DELETE_FAILED, () => deletedFromChat(agentId, conversationId, roomDir)) };
		// What the person had the room forget with a message that goes stays forgotten: kept first, or nothing is deleted.
		orRefuse(agentId, "delete_failed", DELETE_FAILED, () => keepForgottenPastItsAsk(agentId, plan.messages, new Set(plan.intent.holders.flatMap((holder) => holder.entries))));
		// Synchronous from the intent to its clear: the settle runs outside the lock (memory-commit.ts).
		writeCommitIntent(roomDir, "forget-messages", plan.intent);
		// A list of deleted items that can't be saved: the delete did not happen, and the room is as it was.
		try {
			saveDeletedItems(agentId, plan.intent);
		} catch (error) {
			clearCommitIntent(roomDir, "forget-messages");
			throw refusedFor(agentId, "delete_failed", DELETE_FAILED, error);
		}
		let owed: DeleteOwed | null;
		try {
			({ closed, owed } = finishDelete(agentId, roomDir, plan.intent));
		} catch (error) {
			throw refusedFor(agentId, "delete_not_finished", DELETE_NOT_FINISHED, error);
		}
		const removedFrom = Object.fromEntries(plan.intent.holders.map((holder) => [holder.id, holder.items]));
		// What the run still owes stays in its intent, for the next settle; else the delete has ended.
		if (owed) writeCommitIntent(roomDir, "forget-messages", { ...plan.intent, owed });
		else clearCommitIntent(roomDir, "forget-messages");
		if (!owed) return { removedFrom };
		// The open conversation's file still holds the words: the message stays on her screen, to delete again.
		if (owed.live) throw refusal(500, "delete_not_finished", DELETE_NOT_FINISHED);
		// Gone from the chat, a copy left in a file the system won't let go of yet: she is told, once.
		return { removedFrom, copyLeft: true as const };
	});
	if (closed) tellClosed(agentId, conversationId, closed);
	const removed = "removedFrom" in answer ? answer.removedFrom : undefined;
	if (removed && Object.values(removed).some((ids) => ids.length > 0)) tellDeleted(agentId, conversationId, removed);
	return answer;
}

/**
 * Every item deletes took out of the chat, by the conversation that held it: the open one and each earlier one read in
 * place. A delete sent again after a lost answer finds nothing left, and the page still shows the answer that went.
 */
function deletedFromChat(agentId: string, conversationId: string, roomDir: string): Record<string, string[]> {
	const holders = new Set([conversationId]);
	for (const file of chatFiles(roomDir, conversationId)) {
		const adopted = readClosedSegment(file)?.adopted?.conversationId;
		holders.add(adopted ?? file.conversationId);
	}
	return Object.fromEntries([...holders].map((id) => [id, [...readDeletedItemIds(agentId, id)]]));
}

/**
 * The tasks what goes started: each whose card goes, and each a delegate_task call that goes started, by the id its
 * result's details hold (a task an older release never added to the chat has no card). A failed call started nothing,
 * and words that only name a task, in a message or a result, leave it.
 */
function startedBy(parts: readonly ChatPart[], items: ReadonlySet<string>, entries: ReadonlySet<string>): Set<string> {
	const cards = parts.flatMap((part) => part.items.filter((item) => item.kind === "task" && items.has(String(item.id)) && typeof item.taskId === "string").map((item) => item.taskId as string));
	const going = parts.flatMap((part) => part.entries.filter((entry) => entries.has(entry.id) && entry.type === "message"));
	const calls = new Set(going.flatMap((entry) => (entry.message?.role === "assistant" && Array.isArray(entry.message.content) ? entry.message.content : []).filter((part: any) => part?.type === "toolCall" && part.name === "delegate_task" && typeof part.id === "string").map((part: any) => part.id as string)));
	const started = going.flatMap((entry) => {
		const message = entry.message as any;
		if (message?.role !== "toolResult" || message.toolName !== "delegate_task" || message.isError === true || !calls.has(String(message.toolCallId))) return [];
		return message.details?.outcome === "started" && typeof message.details.taskId === "string" ? [message.details.taskId as string] : [];
	});
	return new Set([...cards, ...started]);
}

/** What the delete takes, as its intent, with no note in it: what the room learned stays. `summaryGoes`: a summary of the earlier chat with words goes with it. `messages`: each part's, as they stand and as the delete leaves them. */
function planDelete(agentId: string, conversationId: string, roomDir: string, what: DeleteWhat, now: Date): { intent: DeleteIntent; summaryGoes: boolean; messages: PartOfDelete[] } | "unlinked" | "changed" | "not typed" | "cuts answer" | null {
	const taken = takenBy(agentId, conversationId, roomDir, what);
	if (!taken || typeof taken === "string") return taken;
	const holders = [...taken.holders].map(([id, { items, entries, handoffs }]) => {
		// The finish adds to each holder's list of deleted items: one that can't be read refuses here, with nothing changed.
		readDeletedItemIds(agentId, id);
		const fromSeq = id === conversationId ? undefined : taken.fromSeq.get(id);
		return { id, items: [...items], entries: [...entries], tasks: tasksStartedIn(roomDir, id, startedBy(taken.parts.filter((part) => part.holder === id), items, entries)), ...(fromSeq === undefined ? {} : { fromSeq }), ...(handoffs.size ? { handoffs: [...handoffs] } : {}) };
	});
	// The question says so when a summary of the earlier chat goes with it: one with words, not erased already.
	const summaryGoes = taken.parts.some((part) => part.entries.some((entry) => SUMMARY_ENTRY_TYPES.has(entry.type) && entry.erased !== true && typeof entry.summary === "string" && entry.summary.trim() !== "" && taken.holders.get(part.holder)?.entries.has(entry.id)));
	const newest = closedSegmentFilesOrThrow(roomDir, conversationId).at(-1)?.seq ?? 0;
	// A close a cut left half done wrote its part with items the live record still shows: what goes from them goes from it too.
	const runtime = getPersistentAgentThread(agentId, conversationId)?.runtime;
	const cut = runtime?.kind === "pi-session-jsonl" ? halfDoneClose(roomDir, conversationId, runtime.sessionFileRelPath)?.seq : undefined;
	const stretch = "since" in what && what.upTo !== undefined ? { stretch: { since: what.since, upTo: what.upTo } } : {};
	// The finish notes the stretch as done: a list of done ones that can't be read refuses here, with nothing changed.
	if (stretch.stretch) stretchFinished(agentId, conversationId, stretch.stretch);
	const messages = taken.parts.map(({ holder, path, entries }): PartOfDelete => {
		const gone = taken.holders.get(holder)?.entries;
		const said = path.filter((entry) => entry.type === "message");
		return { before: said.map((entry) => entry.message), after: said.map((entry) => (gone?.has(entry.id) ? blankedEntry(entry) ?? entry : entry).message), beside: deletedBesidePath(entries.filter((entry) => gone?.has(entry.id)), new Set(path.map(({ id }) => id))) };
	});
	return { messages, intent: { conversationId, at: now.toISOString(), holders, fromSeq: Math.min(taken.fromSeq.get(conversationId) ?? newest + 1, cut ?? Infinity), ...stretch }, summaryGoes };
}
