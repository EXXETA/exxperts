// A turn sent while the room's Memory is off, or from a page that still
// showed it off, is kept out of learning for good: every entry it added to the
// session path, her message, the answer and its steps, goes on the learningOff
// list beside its session file (room-segment-marks.ts), which every learn,
// recall and search honours (session-path-reader.ts). Both the live turn (room-socket.ts) and a
// scheduled run in its own session (persistent-room-background-execution.ts)
// call it, as the turn ends and before any close carries its marks. A
// scheduled run's prompt and steps are kept out of learning by their own mark.
// A conversation of the old format has no session file: its turn's items are
// marked by their ids instead, as it is sent (old-conversation-marks.ts).

import crypto from "node:crypto";
import fs from "node:fs";
import { withRoomSaveLock } from "./memory-commit.js";
import { entriesAfter, type OffTurn, offTurnFileOf, readOffTurn } from "./room-segments.js";
import { memoryOn } from "./memory-switch.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { addMarks, readMarks } from "./room-segment-marks.js";
import { addOldConversationMarks, bringsAnswerJoinedOff, hasOldConversationMarks, joinedOffSignature, messageKeptOut, tasksCarriedBy, type FromInTurn, turnKeptOut, withoutItemsKeptOut } from "./old-conversation-marks.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * The mark before a scheduled run's prompt, in the room's live session and in a run's own: what follows is the app's, not
 * hers, so no learn reads the prompt or the run's steps, only its last answer (memory-learn.ts). A mark of its own, not
 * the runtime's APP_PROMPT_MARK, so edit, the web reader and the picture budget read a scheduled run as they did.
 */
export const SCHEDULED_PROMPT_MARK = "scheduled-prompt";

/** Right before a scheduled run's prompt is sent. `byAi`: an AI wrote the task's words, and the person only pressed Create. */
export function markScheduledPrompt(manager: { appendCustomEntry(customType: string, data?: unknown): string }, byAi = false): void {
	manager.appendCustomEntry(SCHEDULED_PROMPT_MARK, byAi ? { byAi: true } : {});
}

/** Whether a saved entry is the mark before a task's words that an AI wrote. */
export const isTaskByAiMark = (entry: { type?: string; customType?: string; data?: unknown }): boolean => entry.type === "custom" && entry.customType === SCHEDULED_PROMPT_MARK && (entry.data as { byAi?: unknown } | undefined)?.byAi === true;

/** What a turn notes as it is sent: whether Memory was off, the path's last entry before it, and when. */
export interface TurnAtSend {
	memoryOff: boolean;
	leafBefore: string | null;
	sentAt: number;
}

/**
 * As the turn is sent. `shownOff`: the page showed Memory off as the person sent the message, which decides whatever the
 * switch is by now: it can keep words out of learning, never let them in. Never off on a shared server, where no room learns.
 */
export function turnAtSend(agentId: string, leafId: string | null | undefined, shownOff = false): TurnAtSend {
	return { memoryOff: !isSharedServer() && (shownOff || !memoryOn(agentId)), leafBefore: leafId ?? null, sentAt: Date.now() };
}

/**
 * As a Try again is sent: it carries on the turn of the message it answers, so only that message's own decision counts
 * (answersMessageSentOff), never the switch or the page as they are now. Never off on a shared server.
 */
export function carriedOnTurn(leafId: string | null | undefined, messageSentOff: boolean): TurnAtSend {
	return { memoryOff: !isSharedServer() && messageSentOff, leafBefore: leafId ?? null, sentAt: Date.now() };
}

/** How many messages' decisions a conversation keeps: Try again sends again only a message near the chat's end. */
const DECISIONS_KEPT = 200;

/**
 * Each message's own Memory decision as it first reached the assistant, by the page's id for it, so a Try again that
 * sends it again whole finds it whatever was said since, or after a restart. Its own file, named after the conversation,
 * which Forget of the whole chat erases with it; nothing in the conversation record, which an older release rewrites.
 */
function decisionsFileOf(agentId: string, conversationId: string): string {
	return createPersistentAgentInstance(agentId).runtimePiSessionPath(conversationId).replace(/\.jsonl$/, ".memory-at-send.json");
}

/** The decisions kept, oldest first; none when the file is missing or can't be read, so a message in it reads as not found. */
function readDecisions(file: string): Array<[string, boolean]> {
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
		if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.messages)) return [];
		return parsed.messages.filter((entry: unknown): entry is [string, boolean] => Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "boolean");
	} catch {
		return [];
	}
}

/**
 * As a message is sent: its decision, kept by its id. No lock: one turn at a time writes a conversation's file, and a
 * write a race lost reads as not found, which keeps the message out. Nothing on a shared server, where no room learns.
 */
export function noteMessageAtSend(agentId: string, conversationId: string, messageId: string | undefined, sent: TurnAtSend): void {
	if (!messageId || isSharedServer()) return;
	const file = decisionsFileOf(agentId, conversationId);
	const kept = readDecisions(file).filter(([id]) => id !== messageId);
	const messages = [...kept, [messageId, sent.memoryOff]].slice(-DECISIONS_KEPT);
	const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
	fs.writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, messages })}\n`, { mode: 0o600 });
	fs.renameSync(tmp, file);
}

/**
 * A Try again that sends a message again whole follows that message's own decision. One the room can't find (no id, an
 * older page's, or one sent before this was kept) stays out: nothing can show it was said with Memory on.
 */
export function messageSentOff(agentId: string, conversationId: string, messageId: string | undefined): boolean {
	if (isSharedServer()) return false;
	let found: [string, boolean] | undefined;
	try {
		found = messageId ? readDecisions(decisionsFileOf(agentId, conversationId)).find(([id]) => id === messageId) : undefined;
	} catch {
		found = undefined;
	}
	return found ? found[1] : true;
}

type PathEntry = { id: string; timestamp?: string };

/**
 * A Try again carries on the turn of the message it answers, so the switch as that message first reached the assistant
 * decides for it: sent while off (marked, or under an off turn not yet marked), what the Try again adds stays out too.
 * An off turn marks every entry it added, so its newest one tells too where a close inside the turn left her message in
 * a closed part. Never on a shared server, where no room learns.
 */
export function answersMessageSentOff(sessionFile: string | undefined, branch: readonly (PathEntry & { type?: string; message?: { role?: string } })[]): boolean {
	if (!sessionFile || isSharedServer()) return false;
	if (readOffTurn(sessionFile)) return true;
	const messages = branch.filter((entry) => entry.type === "message");
	const told = [messages.at(-1), [...messages].reverse().find((entry) => entry.message?.role === "user")].filter((entry) => entry !== undefined);
	const marked = readMarks(sessionFile).learningOff;
	return told.some((entry) => marked.has(entry.id));
}

/**
 * The same in a conversation of the old format: its newest item, or her newest message, is kept out. Only what comes
 * before `arriving`, the key of the message being sent, counts: the page may save that message before its turn starts.
 * Marks that can't be read keep it out.
 */
export function answersOldMessageSentOff(agentId: string, conversationId: string, arriving?: string): boolean {
	if (isSharedServer()) return false;
	try {
		const items = (getPersistentAgentThread(agentId, conversationId)?.items ?? []) as Array<{ kind?: unknown; id?: unknown } | null>;
		const at = arriving ? items.findIndex((item) => item?.id === arriving) : -1;
		const before = at >= 0 ? items.slice(0, at) : items;
		const told = [before.at(-1), [...before].reverse().find((item) => item?.kind === "user")].filter((item) => item !== undefined);
		const read = new Set(withoutItemsKeptOut(agentId, conversationId, items));
		return told.some((item) => !read.has(item));
	} catch {
		return true;
	}
}

/**
 * As a turn of a conversation of the old format is sent while off: every item a keyed turn makes is named from its key;
 * with no key, everything after `anchor`, the conversation's last item as the message arrived, stays out; and so do
 * the task results its `text` carries. Written before the turn runs, so a stop or a kill keeps what it adds out too.
 */
export function noteOldTurnAtSend(agentId: string, conversationId: string, key: string | undefined, anchor: string | null | undefined, text: string, sent: TurnAtSend): void {
	if (!sent.memoryOff) return;
	addOldConversationMarks(agentId, conversationId, { ...(key ? { turns: [key] } : { after: anchor ?? null }), transfers: tasksCarriedBy(text) });
}

/**
 * The task results the server puts in front of a message of a conversation of the old format (the page lists them beside
 * its text, so its text doesn't hold them): kept out with a turn sent while off.
 */
export function noteOldTransfersAtSend(agentId: string, conversationId: string, blocks: readonly string[], sent: TurnAtSend): void {
	if (!sent.memoryOff || !blocks.length) return;
	addOldConversationMarks(agentId, conversationId, { transfers: tasksCarriedBy(blocks.join("\n\n")) });
}

/**
 * The blocks a message sent into an answer brings. An answer among them that joined while off keeps the message and what
 * the answer adds from here on out, in either format; in a conversation of the old format its task results stay out when
 * the message does (noteSentIntoAnswer marks it first). Throws when the marks can't be read.
 */
export function noteSteerTransfers(agentId: string, conversationId: string, steer: Omit<SteerAtSend, "memoryOff">, blocks: readonly string[]): void {
	if (isSharedServer() || !blocks.length) return;
	if (bringsAnswerJoinedOff(agentId, conversationId, blocks)) noteSentIntoAnswer(agentId, conversationId, { ...steer, memoryOff: true });
	if (!steer.oldFormat || !messageKeptOut(agentId, conversationId, steer.bubble)) return;
	addOldConversationMarks(agentId, conversationId, { transfers: tasksCarriedBy(blocks.join("\n\n")) });
}

/**
 * Before another room's answer joins a conversation by itself: asked while off (`askedOff` also when its chat held what
 * learning keeps out, chatHeldKeptOut), or joining while off, it stays out. In a conversation of the old format its item,
 * and with the marks there Remember reads none of its consults; in either format its block, so the message that brings
 * it to the assistant is sent as while off (sentAsWhileOff). Written before the join, so a kill between them keeps it
 * out. Throws, writing nothing, when the marks can't be read.
 */
export function noteConsultAtJoin(agentId: string, conversationId: string, join: { itemId: string; block: string }, askedOff: boolean): void {
	if (!askedOff && !turnAtSend(agentId, null).memoryOff) return;
	addOldConversationMarks(agentId, conversationId, { items: [join.itemId], transfers: [joinedOffSignature(join.block)] });
}

/**
 * Whether the chat sent along with a question to another room held what learning keeps out, so the answer, which can
 * repeat it, joins kept out too (noteConsultAtJoin): a message learning's own reader keeps out (`heldKeptOut`, from
 * consultChatOf), or an answer that joined while off and waits for the next message (`pending`, the blocks the chat
 * read from the queue). In a conversation of the old format the marks name items, not the chat's entries, so any mark
 * there counts: a note lost, never one let in. Marks that can't be read count.
 */
export function chatHeldKeptOut(agentId: string, conversationId: string, read: { heldKeptOut: boolean }, pending: readonly string[], oldFormat: boolean): boolean {
	if (read.heldKeptOut) return true;
	try {
		return bringsAnswerJoinedOff(agentId, conversationId, pending) || (oldFormat && hasOldConversationMarks(agentId, conversationId));
	} catch {
		return true;
	}
}

/**
 * A turn that brings an answer which joined while off is sent as while off, in either format: that message's note is
 * lost, never the answer let in. Marks that can't be read count as such an answer.
 */
export function sentAsWhileOff(agentId: string, conversationId: string, blocks: readonly string[], sent: TurnAtSend): TurnAtSend {
	if (sent.memoryOff || !blocks.length || isSharedServer()) return sent;
	let brings = true;
	try {
		brings = bringsAnswerJoinedOff(agentId, conversationId, blocks);
	} catch {}
	return brings ? { ...sent, memoryOff: true } : sent;
}

/**
 * Before the turn is sent: an earlier off turn a stop or a kill left without its marks gets them first, from the path as
 * it stands; then a turn sent while off is written down beside the session file, so a kill before its end still keeps
 * what it adds out (session-path-reader.ts reads it, settleOffTurnLocked marks it). A temporary file renamed over the old one.
 */
export async function noteTurnAtSend(agentId: string, sessionFile: string | undefined, sent: TurnAtSend, branch: readonly PathEntry[]): Promise<void> {
	// No lock where there is nothing to note or settle (every turn on a shared server, most on the desktop): a save
	// that waits for the room to go quiet holds the lock, and this turn must not wait behind it.
	if (!sessionFile || (!sent.memoryOff && !fs.existsSync(offTurnFileOf(sessionFile)))) return;
	await withRoomSaveLock(agentId, () => {
		settleOffTurnLocked(sessionFile, branch);
		if (sent.memoryOff) writeOffTurn(sessionFile, sent);
	});
}

function writeOffTurn(sessionFile: string, sent: OffTurn): void {
	const file = offTurnFileOf(sessionFile);
	const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
	fs.writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, leafBefore: sent.leafBefore, sentAt: sent.sentAt })}\n`, { mode: 0o600 });
	fs.renameSync(tmp, file);
}

/**
 * An answer a tool keeps out of learning once it runs (a forget in the chat, persistent-room-forget-tool.ts): its note
 * is written at once, from where `sent` says (for a forget, right after her message, which stays to be learned), so a
 * kill before the turn's end still keeps what the answer adds out; markTurnSentWhileOff marks it as the turn ends, or
 * the next turn settles it. A note already there gives way
 * only when the turn's start keeps out all it keeps out of the path as it stands, and more (a message sent into the
 * answer while off notes only what follows it); otherwise it stays. Never on a shared server, where no room learns. No
 * lock: an answer runs, so no turn starts and no close moves the file, and a message sent into it writes its note in
 * this process, never while this runs.
 */
export function noteAnswerOutOfLearning(sessionFile: string | undefined, sent: TurnAtSend, branch: readonly PathEntry[]): void {
	if (!sessionFile || isSharedServer()) return;
	const noted = readOffTurn(sessionFile);
	if (noted) {
		const notedOut = entriesAfter(branch, noted);
		const turnOut = new Set(entriesAfter(branch, sent));
		if (notedOut.length >= turnOut.size || !notedOut.every((id) => turnOut.has(id))) return;
	}
	writeOffTurn(sessionFile, sent);
}

/** No entry's id, so what the note keeps out is told by when it was written (entriesAfter). */
const SENT_INTO_ANSWER = "sent-into-answer";

/**
 * A message sent into a running answer. For a conversation of the old format (`oldFormat`: its session has no file):
 * its bubble's id, the running turn's key and where its answer is (the step log's fromNow), and the turn's anchor
 * (noteOldTurnAtSend).
 */
export type SteerAtSend = { memoryOff: boolean; oldFormat: boolean; bubble: string; key?: string; from?: Omit<FromInTurn, "key">; anchor?: string | null };

/**
 * A message sent into a running answer from a page that showed Memory off: what the answer adds from here on stays out,
 * marked by the next message or the close. No lock: an answer runs, so no turn starts and no close moves the file. In a
 * conversation of the old format the message and what the answer adds from here on are marked now, and a message taken
 * into an answer kept out so, or into a turn sent while off, is marked too.
 */
export function noteSentIntoAnswer(agentId: string, conversationId: string, steer: SteerAtSend): void {
	if (isSharedServer()) return;
	if (steer.oldFormat) return noteSentIntoOldAnswer(agentId, conversationId, steer);
	if (!steer.memoryOff) return;
	const runtime = getPersistentAgentThread(agentId, conversationId)?.runtime;
	if (runtime?.kind !== "pi-session-jsonl") return;
	const file = createPersistentAgentInstance(agentId).resolveRootRelativePath(runtime.sessionFileRelPath, "persistent-agent Pi session path");
	// An answer begun while off has its note, from before its first entry.
	if (readOffTurn(file)) return;
	writeOffTurn(file, { leafBefore: SENT_INTO_ANSWER, sentAt: Date.now() });
}

function noteSentIntoOldAnswer(agentId: string, conversationId: string, steer: SteerAtSend): void {
	// A turn with no key sent while off keeps out everything after its anchor, this message included.
	if (!steer.key) {
		if (steer.memoryOff) addOldConversationMarks(agentId, conversationId, { after: steer.anchor ?? null });
		return;
	}
	const keptOut = turnKeptOut(agentId, conversationId, steer.key);
	if (!steer.memoryOff && !keptOut) return;
	const from = steer.memoryOff && !keptOut ? { from: { key: steer.key, ...(steer.from ?? { part: 1, step: 1, search: 1 }) } } : {};
	addOldConversationMarks(agentId, conversationId, { items: [steer.bubble], ...from });
}

/**
 * Locked: an off turn a stop or a kill left without its marks gets them now, from the path as it stands, before
 * anything else is added to it. Safe to repeat.
 */
export function settleOffTurnLocked(sessionFile: string | undefined, branch: readonly PathEntry[]): void {
	if (!sessionFile) return;
	const pending = readOffTurn(sessionFile);
	if (!pending) return;
	const ids = entriesAfter(branch, pending);
	if (ids.length) addMarks(sessionFile, "learningOff", ids);
	fs.rmSync(offTurnFileOf(sessionFile), { force: true });
}

/**
 * As a turn kept out only until its outcome was known ends with something to tell (a scheduled run that may have had
 * nothing new): its note goes, and what it added is learned as any other turn's. Safe to repeat.
 */
export async function letTurnIn(agentId: string, sessionFile: string | undefined): Promise<void> {
	if (!sessionFile) return;
	await withRoomSaveLock(agentId, () => fs.rmSync(offTurnFileOf(sessionFile), { force: true }));
}

/**
 * As the turn ends: a turn sent while off marks what it added to the path, and its note before sending goes. A note
 * that is an earlier turn's (a turn stopped before it was sent never wrote its own) gets its marks first. Safe to repeat.
 */
export async function markTurnSentWhileOff(agentId: string, sessionFile: string | undefined, sent: TurnAtSend, branch: readonly PathEntry[]): Promise<void> {
	if (!sent.memoryOff || !sessionFile) return;
	await withRoomSaveLock(agentId, () => {
		settleOffTurnLocked(sessionFile, branch);
		const ids = entriesAfter(branch, sent);
		if (ids.length) addMarks(sessionFile, "learningOff", ids);
	});
}
