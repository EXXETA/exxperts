// The update to one continuous chat with Memory, for the chat each desktop room
// has open. Each step is safe to repeat, and a kill at any point leaves the room
// readable:
//   1. where learning starts written down: the open conversation's newest entry now;
//   2. every other conversation of the room becomes an earlier part of the open
//      one, oldest first, read in place (room-segment-close.ts adopterLocked);
//   3. the one-chat switch on;
//   4. Memory on, where the room's switch was never written;
//   5. the room's update marked done, for the open conversation.
// Until step 3 the page shows no earlier part, and until step 4 nothing learns,
// so a room cut part way reads as it did before. A room with saved
// conversations and no open one waits for its next open, where the pass runs
// again before the session binds (room-socket.ts) and before the page is told
// what came earlier (room-runtime-routes.ts). Another conversation open later
// with conversations no chat holds (an older release ran in between) runs it
// again. A room created on the desktop from now on is marked done at its
// creation (prepareNewRoomMemory).
//
// Years of chat never hold the server up: the conversations are adopted a few at
// a time, the room's save lock let go and other requests answered in between.
//
// File: <room>/runtime/memory-update.json =
//   { "schemaVersion": 1, "learnsFrom": { "conversationId": "<id>", "entryId": "<session entry id>", "learned"?: true } | null,
//     "chat"?: "<id of the open conversation it was done for>", "doneAt"?: "<ISO time the first update ended, kept by every later run>",
//     "answersMarked"?: true, "unread"?: ["<id of a conversation whose file couldn't be read then>"] }
// Ids and times only, never her words. learnsFrom null: the room had no chat
// when it was written, so all of its chat is from after. learned: the chat from before is learned (memory-learn.ts),
// so no closed part is searched for it again. answersMarked: the room was made by a version that marks its answers, so no
// chat in it is an older version's (answered-since-update.ts). unread: tried again at each start and open of the room, as a
// drive or a virus scanner may have held the file for that moment only. This module is its one writer.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { withRoomSaveLock } from "./memory-commit.js";
import { memorySwitchWritten, setMemoryOn } from "./memory-switch.js";
import { oneChatOn, setOneChat } from "./one-chat-switch.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { createPersistentAgentInstance, getPersistentAgentRuntimeState } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import type { PersistentAgentThreadRecord } from "./persistent-agent-types.js";
import { assembleProposedRecentContext, CHECKPOINT_COMPRESSION_WORKER_TYPE } from "./checkpoint-compression.js";
import { analyzeRecentContextIds } from "./recent-context-entries.js";
import { appendRecentContextEntry, l1bStateMetrics, recentContextEntryEventMetrics, stableRecentContextEntry } from "./persistent-agent-memory-files.js";
import { loadMemoryDocument, writeMemoryDocument } from "./memory-entries-store.js";
import { maskSecrets } from "./memory-learn-mask.js";
import { MEMORY_PAGE_MAX_CHARS, memoryTypedText } from "./memory-typed-text.js";
import { localDay, renderMemoryContext, renderMemoryDocument } from "./memory-entries.js";
import type { CheckpointEventRecord } from "./persistent-agent-memory-types.js";
import type { PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { adopterLocked, sessionPathOf } from "./room-segment-close.js";
import { adoptionClaims, conversationRecord } from "./room-segments.js";
import { isSharedServer } from "./server-hooks.js";
import { settleRoom } from "./room-settle.js";

/** Whether a room created on the desktop from now on starts with Memory on. Open with the project owner. */
export const MEMORY_ON_FOR_NEW_ROOMS = true;

const ID = /^[A-Za-z0-9_-]{1,160}$/;

type LearnsFrom = { conversationId: string; entryId: string; learned?: true } | null;
type UpdateRecord = { kind: "none" } | ({ kind: "started" | "done" } & WrittenRecord);
type WrittenRecord = { learnsFrom: LearnsFrom; chat: string | null; doneAt?: string; answersMarked?: true; unread?: string[] };
/** What one saved summary keeps of the chat's own, its heading and labels aside. */
const SUMMARY_CHARS = MEMORY_PAGE_MAX_CHARS - 500;
/** How long the pass works before it lets other requests through. */
const SPAN_MS = 50;
const pause = () => new Promise((resolve) => setImmediate(resolve));

function recordFile(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "memory-update.json");
}

/** The record as written; throws when it is missing or can't be read. */
function readRecordStrict(agentId: string): WrittenRecord {
	const parsed = JSON.parse(fs.readFileSync(recordFile(agentId), "utf-8"));
	if (parsed?.schemaVersion !== 1 || !("learnsFrom" in parsed)) throw new Error("where learning starts in this room could not be read");
	const from = parsed.learnsFrom;
	const ids = Array.isArray(parsed.unread) ? parsed.unread.filter((id: unknown) => typeof id === "string" && ID.test(id)) : [];
	const rest = {
		...(typeof parsed.doneAt === "string" && Number.isFinite(Date.parse(parsed.doneAt)) ? { doneAt: parsed.doneAt as string } : {}),
		...(parsed.answersMarked === true ? { answersMarked: true as const } : {}),
		...(ids.length > 0 ? { unread: ids as string[] } : {}),
	};
	const chat = typeof parsed.chat === "string" ? parsed.chat : null;
	if (from === null) return { learnsFrom: null, chat, ...rest };
	if (typeof from?.conversationId !== "string" || !ID.test(from.conversationId) || typeof from.entryId !== "string" || !ID.test(from.entryId)) throw new Error("where learning starts in this room could not be read");
	return { learnsFrom: { conversationId: from.conversationId, entryId: from.entryId, ...(from.learned === true ? { learned: true as const } : {}) }, chat, ...rest };
}

/** A missing or unreadable record is "none": the pass writes it again, from the newest entry, so the start only moves forward. */
function readRecord(agentId: string): UpdateRecord {
	try {
		const read = readRecordStrict(agentId);
		return { kind: read.doneAt ? "done" : "started", ...read };
	} catch {
		return { kind: "none" };
	}
}

function writeRecord(agentId: string, { learnsFrom, chat, doneAt, answersMarked, unread = [] }: WrittenRecord, runtimeDir?: string): void {
	const file = runtimeDir ? path.join(runtimeDir, "memory-update.json") : recordFile(agentId);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, learnsFrom, ...(chat ? { chat } : {}), ...(doneAt ? { doneAt } : {}), ...(answersMarked ? { answersMarked } : {}), ...(unread.length > 0 ? { unread } : {}) }, null, 2)}\n`);
}

/** No lock. Where learning starts in the room. Throws when the record is missing, can't be read or its schemaVersion is not 1: a failed read is unknown, never "from the start", and the caller learns nothing. */
export function learnsFrom(agentId: string): LearnsFrom {
	return readRecordStrict(agentId).learnsFrom;
}

/**
 * No lock. The day learning started in the room: its first update's end, or its creation for a room made since. The
 * earlier of the person's own day, on which every saved day in the memory file is written (memory-entries-store.ts
 * isoDay), and the UTC day, on which they were until then: a note saved a minute after it is never from before it,
 * whatever the zone and the version that saved it. Empty while the update has not ended or the record
 * can't be read: nothing counts as from before it then.
 */
export function learnStartDay(agentId: string): string {
	const record = readRecord(agentId);
	if (record.kind !== "done" || !record.doneAt) return "";
	const done = new Date(record.doneAt);
	const [own, utc] = [localDay(done), done.toISOString().slice(0, 10)];
	return own < utc ? own : utc;
}

/** Locked. The chat from before the update is learned. */
export function chatFromBeforeLearnedLocked(agentId: string): void {
	const record = readRecordStrict(agentId);
	if (record.learnsFrom && !record.learnsFrom.learned) writeRecord(agentId, { ...record, learnsFrom: { ...record.learnsFrom, learned: true } });
}

/** No lock. Whether no chat in the room is from a version that didn't mark its answers. */
export function answersMarkedFromTheStart(agentId: string): boolean {
	const record = readRecord(agentId);
	return record.kind !== "none" && record.answersMarked === true;
}

/** The room's open conversation, or null when it has none. */
function openOf(agentId: string): PersistentAgentThreadRecord | null {
	const runtime = getPersistentAgentRuntimeState(agentId);
	const thread = runtime.state !== "idle" && runtime.activeThreadId ? getPersistentAgentThread(agentId, runtime.activeThreadId) : null;
	return thread && thread.state !== "closed" ? thread : null;
}

/**
 * The room's other conversations on a session file that no chat holds yet, oldest first by when each began;
 * adopterLocked refuses the rest. `unread` takes those whose record is there and can't be read. `only`: just these.
 */
async function earlierConversations(agentId: string, openId: string | null, unread: Set<string>, only: readonly string[] | null): Promise<string[]> {
	const instance = createPersistentAgentInstance(agentId);
	let names: string[];
	try {
		names = only ? only.map((id) => `${id}.json`) : fs.readdirSync(instance.runtimeThreadsDir()).filter((name) => name.endsWith(".json"));
	} catch (error) {
		// No conversations yet. Any other failure says nothing about them, so the update is not marked done over it.
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const held = adoptionClaims(instance.rootDir);
	const found: { id: string; createdAt: number }[] = [];
	let spanEnds = performance.now() + SPAN_MS;
	for (const name of names) {
		const id = name.slice(0, -".json".length);
		if (id === openId || !ID.test(id) || held.has(id)) continue;
		const record = conversationRecord(instance.rootDir, id);
		if (!record && fs.existsSync(instance.runtimeThreadPath(id))) unread.add(id);
		if (record?.runtime?.kind === "pi-session-jsonl" && record.closedReason !== "memento") found.push({ id, createdAt: Number(record.createdAt) || 0 });
		if (performance.now() > spanEnds) {
			await pause();
			spanEnds = performance.now() + SPAN_MS;
		}
	}
	return found.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)).map((each) => each.id);
}

/** The open conversation's newest entry on its path now, or null when it has none. */
function newestEntryOf(agentId: string, thread: PersistentAgentThreadRecord | null): LearnsFrom {
	if (!thread || thread.runtime.kind !== "pi-session-jsonl") return null;
	const file = createPersistentAgentInstance(agentId).resolveRootRelativePath(thread.runtime.sessionFileRelPath, "persistent-agent Pi session path");
	const newest = fs.existsSync(file) ? sessionPathOf(file).at(-1) : undefined;
	return newest?.id && ID.test(newest.id) ? { conversationId: thread.threadId, entryId: newest.id } : null;
}

const summaryRecordOf = (agentId: string, conversationId: string) => createPersistentAgentInstance(agentId).checkpointEventRecordPath(`cp_update_${conversationId}`);

/** Whether the summary an older release had shortened the chat to is saved already. */
export function summaryFromBeforeKept(agentId: string, conversationId: string): boolean {
	return fs.existsSync(summaryRecordOf(agentId, conversationId));
}

/**
 * Locked. The summary an older release had shortened the open chat to, kept as one more saved summary, as "Save to
 * memory" writes one. Once per chat: the save's record says it is done, whatever became of the page since.
 */
export function keepSummaryFromBeforeLocked(agentId: string, conversationId: string, model: PersistentAgentModelLock, summary: string): void {
	const instance = createPersistentAgentInstance(agentId);
	const checkpointId = `cp_update_${conversationId}`;
	const eventRecordPath = summaryRecordOf(agentId, conversationId);
	if (fs.existsSync(eventRecordPath)) return;
	const now = new Date();
	const sessionId = `s_update_${conversationId}`;
	const { doc } = loadMemoryDocument(agentId);
	// A page holds so much and no more; the whole summary stays in the chat, where the assistant reads it.
	const words = memoryTypedText(maskSecrets(summary));
	const body = words.length > SUMMARY_CHARS ? `${words.slice(0, Math.max(words.lastIndexOf("\n", SUMMARY_CHARS), SUMMARY_CHARS / 2))}\n…` : words;
	const draft = assembleProposedRecentContext({ title: "Earlier in this chat", sessionArc: "The first part of this chat, in short.", body, parked: "None" }, now);
	const rcNumber = Math.max(0, ...analyzeRecentContextIds(renderMemoryDocument(doc, "storage")).numericIds) + 1;
	const entry = stableRecentContextEntry(draft, `RC-${String(rcNumber).padStart(4, "0")}`, checkpointId, sessionId, { agentId: instance.agentId, conversationId, model, density: "rich", proposal: {}, approvedRecentContext: draft }, now);
	writeMemoryDocument(agentId, { ...doc, recentContext: appendRecentContextEntry(doc.recentContext, entry) }, {
		why: "chat-learn",
		snapshotLabel: "summary",
		duringTurn: true,
		now,
		eventRecord: (input) => {
			const source = l1bStateMetrics(renderMemoryContext(input.currentL1b));
			const result = l1bStateMetrics(renderMemoryContext(input.writtenL1b));
			const record: CheckpointEventRecord = {
				schemaVersion: 1,
				operation: "checkpoint",
				mutation: { target: "l1b", kind: "recent_context_append", sectionsAffected: ["Chronos", "Recent Context"], sectionsPreserved: ["Deep Memory", "Active Items"] },
				agentId: instance.agentId,
				conversationId,
				sessionId,
				checkpointId,
				recentContextId: `RC-${String(rcNumber).padStart(4, "0")}`,
				approvedAt: now.toISOString(),
				paths: {
					archivedL1bRelPath: instance.rootRelativePath(input.archivedL1bPath),
					updatedL1bRelPath: instance.rootRelativePath(input.updatedL1bPath),
					eventRelPath: instance.rootRelativePath(eventRecordPath),
				},
				process: { type: CHECKPOINT_COMPRESSION_WORKER_TYPE, density: "rich", model },
				source,
				result,
				checkpoint: { recentContextEntryCountBefore: source.recentContextEntryCount, recentContextEntryCountAfter: result.recentContextEntryCount, approvedEntry: recentContextEntryEventMetrics(entry) },
				validation: { valid: true, warnings: [], errors: [] },
				warnings: [],
			};
			return { eventRecordPath, record };
		},
	});
}

export type UpdateOutcome = "done" | "waiting" | "shared-server";

/** Whether the update is done for the chat the room has open now. A room done before and no longer one chat is left as it is. */
function doneNow(agentId: string): boolean {
	const record = readRecord(agentId);
	if (record.kind !== "done") return false;
	const open = getPersistentAgentRuntimeState(agentId).activeThreadId;
	return !open || !oneChatOn(agentId) || (record.chat === open && !record.unread);
}

/** What an update done for this chat couldn't read then, which is all that is left to do for it; null while more is. */
function onlyUnread(record: UpdateRecord, openId: string | null): readonly string[] | null {
	return record.kind === "done" && openId !== null && record.chat === openId ? record.unread ?? null : null;
}

/**
 * Locked: the caller holds withRoomSaveLock for the room. The update's steps, each skipped where it is done already,
 * adopting from `earlier` for one span: "more" where some are left. "waiting" for a room with conversations to adopt and
 * no open one. "moved" when the room has another conversation open than the one `earlier` was listed for. `unread`
 * gathers, over the spans, what can't be read now.
 */
function runSpanLocked(agentId: string, openId: string | null, earlier: string[], unread: Set<string>): "done" | "waiting" | "more" | "moved" {
	const now = new Date();
	const open = openOf(agentId);
	if ((open?.threadId ?? null) !== openId) return "moved";
	if (!open && earlier.length > 0) return "waiting";
	const record = readRecord(agentId);
	const again = onlyUnread(record, openId);
	let from = record.kind === "none" ? null : record.learnsFrom;
	// Where learning starts is written first and kept by every later span. A room done before moves it only where
	// another release left conversations to take in: a fresh chat after a Forget is all from after, and so is what was
	// said here since a conversation couldn't be read.
	if (record.kind === "none" || (record.kind === "done" && !again && earlier.length > 0 && from?.conversationId !== openId)) {
		from = newestEntryOf(agentId, open);
		writeRecord(agentId, record.kind === "none" ? { learnsFrom: from, chat: openId } : { learnsFrom: from, chat: record.chat, doneAt: record.doneAt, unread: record.unread });
	}
	if (open) {
		const adopt = adopterLocked(agentId, open.threadId, unread);
		const spanEnds = performance.now() + SPAN_MS;
		while (earlier.length > 0 && performance.now() < spanEnds) adopt(earlier.shift()!);
		if (earlier.length > 0) return "more";
	}
	// The switches are the first update's alone.
	if (record.kind !== "done") {
		setOneChat(agentId, true, now);
		// A switch she set, or one that can't be read, stays as it is.
		if (!memorySwitchWritten(agentId)) setMemoryOn(agentId, true, now, { byUpdate: true });
	}
	// When learning started is the first update's end, kept by every later span: a fresh chat after a Forget, and the
	// conversations another release left, move where learning starts in the chat, never what is from before it.
	const left = [...unread].sort();
	if (!again || JSON.stringify(left) !== JSON.stringify(record.kind === "done" ? record.unread : [])) {
		writeRecord(agentId, {
			learnsFrom: from,
			chat: openId,
			doneAt: (record.kind === "done" && record.doneAt) || now.toISOString(),
			// Conversations another release left are no longer all from here: the record written for them above has no mark,
			// and one that couldn't be read then takes it away as it comes in.
			...(!again && answersMarkedFromTheStart(agentId) ? { answersMarked: true } : {}),
			unread: left,
		});
	}
	return "done";
}

async function runUpdate(agentId: string): Promise<UpdateOutcome> {
	// A Forget a kill cut short finishes first: the chats it takes would read as free to adopt.
	settleRoom(agentId);
	while (!doneNow(agentId)) {
		const openId = openOf(agentId)?.threadId ?? null;
		const unread = new Set<string>();
		const earlier = await earlierConversations(agentId, openId, unread, onlyUnread(readRecord(agentId), openId));
		let outcome: ReturnType<typeof runSpanLocked>;
		while ((outcome = await withRoomSaveLock(agentId, () => runSpanLocked(agentId, openId, earlier, unread))) === "more") await pause();
		if (outcome !== "moved") return outcome;
	}
	return "done";
}

/** The run under way for a room: its start, its open and the page's ask for what came earlier share one. */
const running = new Map<string, Promise<UpdateOutcome>>();

/** The update of one room, in short holds of its save lock; a room done already, and a shared server, take no lock. */
export function runMemoryUpdate(agentIdRaw: string): Promise<UpdateOutcome> {
	if (isSharedServer()) return Promise.resolve("shared-server");
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	const under = running.get(agentId);
	if (under) return under;
	const run = runUpdate(agentId).finally(() => { running.delete(agentId); });
	running.set(agentId, run);
	return run;
}

/** index.ts calls it once after start, in the background: rooms one at a time, never on a shared server. */
export async function runMemoryUpdatePass(): Promise<void> {
	if (isSharedServer()) return;
	for (const agentId of listPersistentAgentIds()) {
		await pause();
		try {
			await runMemoryUpdate(agentId);
		} catch (error) {
			// The room reads as it did before, and its next open or start tries again.
			console.error(`[memory-update] a room's update did not finish: ${(error as Error)?.name ?? "Error"}`);
		}
	}
}

/**
 * No lock: the room was just made and nothing else holds it. A room created on the desktop is one chat from its start,
 * with Memory as MEMORY_ON_FOR_NEW_ROOMS says, and its update done with no chat before it. Written in that order, so a
 * kill before the record leaves the pass to finish it, keeping the switch as set. `start`: a room made from another room
 * keeps that room's switch, written into its build folder so the room never appears without it.
 */
export function prepareNewRoomMemory(agentId: string, now: Date = new Date(), start: { on?: boolean; runtimeDir?: string } = {}): void {
	if (isSharedServer()) return;
	setMemoryOn(agentId, start.on ?? MEMORY_ON_FOR_NEW_ROOMS, now, { runtimeDir: start.runtimeDir });
	setOneChat(agentId, true, now, start.runtimeDir);
	writeRecord(agentId, { learnsFrom: null, chat: null, doneAt: now.toISOString(), answersMarked: true }, start.runtimeDir);
}
