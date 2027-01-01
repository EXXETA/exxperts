// A one-chat room's segment close: the writer of the format room-segments.ts
// reads.
//
// A close sets the stretch the model no longer reads aside, as a closed
// segment, and moves the conversation to a new session file seeded with what
// the model reads at that moment, so no session file ever holds months of
// chat. It runs at every shortening, and for storage at 1,500 screen items or
// 30 MiB of them, which changes nothing the model reads.
//
// The seed keeps ids. Every entry it carries keeps its id and type, its parent
// the entry before it in the seed, so note parts, learned ids and marks keep
// naming the same entries; the marks and learned ids that name a carried entry
// are written beside the new file by the close alone (addMarks,
// addLearnedEntries). It opens with the word-free entries that set the model
// and thinking level, then the summary where one is kept, then the kept tail
// and everything after it. The closed segment's stretch ends on the entry
// before the first carried one with words, so each entry is read once across
// the segments.
//
// The order is the reader's: the segment file, the seeded session file with
// its marks and learned ids, the rebuilt start text, then the record naming
// them by its hash. A cut between two writes leaves a duplicate, never a loss:
// the live record still names the session file a closed segment names, and her
// next message, a scheduled run or the next close finishes the close from there. The screen items a closed
// segment holds never come back into the live record: every save drops them
// (withoutClosedItems).
//
// Every write here is synchronous, under withRoomSaveLock, and never while a
// turn runs on the conversation. Never on a shared server.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseSessionEntries, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { markSaidEarlier } from "./held-messages-store.js";
import { addLearnedEntries, addSkippedEntries, addTypedEntries, readLearnedEntries, readSkippedEntries, readTypedEntries } from "./room-learned-mark.js";
import { addMarks, readMarks } from "./room-segment-marks.js";
import { settleOffTurnLocked } from "./memory-off-marks.js";
import { adoptedIdIn, adoptionClaims, chatPartFiles, closedItemIdsFileOf, closedSegmentFiles, closedSegmentFilesOrThrow, conversationRecord, conversationsWithSegments, forgottenWhole, readClosedItemIds, readClosedSegment, segmentsDir, updateWaits, type ClosedSegmentFile, type ClosedSegmentSession } from "./room-segments.js";
import { conversationForgotten } from "./forget-erase.js";
import { buildPersistentAgentBootContext, fingerprintPersistentAgentBootContextL1b } from "./persistent-agent-boot.js";
import type { CheckpointModelWindow } from "./persistent-agent-memory-types.js";
import { createRoomModelCatalog } from "./room-models.js";
import { fingerprintPersistentAgentBootContextInstructions } from "./persistent-agent-conversation-model.js";
import { assertPersistentAgentThreadNotInFlight, createPersistentAgentInstance } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { assertNoRememberGeneration } from "./persistent-agent-turns.js";
import { resolvePersistentRoomEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import { isSharedServer } from "./server-hooks.js";
import { oneChatOn, oneChatSince } from "./one-chat-switch.js";
import { lineCarriesOn } from "./thread-items-by-id.js";
import { readConsultHandoffQueue } from "./consult-handoff.js";
import { transferId } from "./turn-pieces-store.js";
import type { PersistentAgentPiSessionJsonlThreadRuntime, PersistentAgentThreadRecord } from "./persistent-agent-types.js";

/** "model": a pick with nothing to cut, the whole chat carried onto the start text the picked model starts with. */
export type SegmentCloseReason = "shortening" | "items" | "size" | "forget" | "model";

export interface SegmentCloseRequest {
	reason: SegmentCloseReason;
	/** A shortening's close for a pick: the start text built for the picked model, which the conversation goes on to. */
	startTextFor?: { provider: string; model: string };
	/** "forget" only: entries blanked by the erase, which the seed leaves out; a summary entry covering any of them (its firstKeptEntryId after one of them) is left out too. */
	leaveOut?: ReadonlySet<string>;
}

/** The segment that closed, and the session file and start text the conversation goes on in. */
export interface SegmentClosed {
	seq: number;
	sessionFileRelPath: string;
	bootPromptSnapshotRelPath: string;
}

/** The live part closes for storage at this many screen items. */
export const SEGMENT_ITEM_LIMIT = 1_500;
/** Or at this many bytes of screen items. */
export const SEGMENT_SIZE_LIMIT = 30 * 1024 * 1024;

/** What a room's cut writes as its summary where it keeps none: the close then seeds no summary entry, so the model never reads an empty one. */
export const ROOM_CUT_DETAILS = { roomCut: true } as const;

/** A summary entry the room's own cut wrote with no summary in it. */
export function isEmptyRoomCut(entry: { type: string; summary?: unknown; details?: unknown }): boolean {
	return entry.type === "compaction" && (entry.details as { roomCut?: unknown } | undefined)?.roomCut === true && !String(entry.summary ?? "").trim();
}

type Entry = { type: string; id: string; parentId: string | null; timestamp?: string; [key: string]: unknown };

/** Entries that set how the model runs and carry no words. */
const STATE_TYPES = new Set(["model_change", "thinking_level_change", "session_info"]);

/** The session file's entries in file order, its header apart, read as the runtime reads them. */
function readSessionFile(file: string): { header: Record<string, unknown> | null; entries: Entry[] } {
	let header: Record<string, unknown> | null = null;
	const entries: Entry[] = [];
	for (const parsed of parseSessionEntries(fs.readFileSync(file, "utf-8")) as any[]) {
		if (parsed?.type === "session") header = parsed;
		else if (parsed && typeof parsed.id === "string") entries.push(parsed);
	}
	return { header, entries };
}

/** The path from the root to the leaf, the leaf being the file's last entry, as the runtime opens a file. */
function pathOf(entries: readonly Entry[]): Entry[] {
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const path: Entry[] = [];
	for (let at: Entry | undefined = entries.at(-1); at; at = at.parentId ? byId.get(at.parentId) : undefined) path.push(at);
	return path.reverse();
}

/** A session file's path, root first, as the runtime opens it. */
export function sessionPathOf(file: string): Entry[] {
	return pathOf(readSessionFile(file).entries);
}

/** What a close carries into the seed, and where the closed stretch ends; null when nothing would be set aside. */
export interface SeedPlan {
	/** Word-free entries that set the model and thinking level, each kind's newest before the kept part. */
	state: Entry[];
	/** The summary the model reads, kept as an entry; none where the room's cut keeps none. */
	summary: Entry | null;
	/** The kept tail and everything after it, in path order. */
	carried: Entry[];
	/**
	 * Off the path, by the carried entry they sit beside: a custom entry whose `from` names an entry beside it (a step
	 * back, failed-prompt-step-back.ts) keeps that branch, root first, so the app still reads it and its erase finds it.
	 */
	beside: ReadonlyMap<string, Entry[]>;
	stretchEndsAt: string;
}

/** The plan for a path: carried is what the model reads now, from the newest summary's kept tail, or the whole path. */
export function planSeed(path: readonly Entry[], leaveOut: ReadonlySet<string> = new Set(), entries: readonly Entry[] = path): SeedPlan | null {
	let compactionAt = -1;
	for (let index = path.length - 1; index >= 0; index -= 1) if (path[index]!.type === "compaction") { compactionAt = index; break; }
	const compaction = compactionAt >= 0 ? path[compactionAt]! : null;
	const keptFrom = compaction ? path.findIndex((entry) => entry.id === compaction.firstKeptEntryId) : 0;
	const startAt = keptFrom >= 0 ? keptFrom : compactionAt + 1;
	// The first carried entry: the closed stretch ends just before it. The settings entries a session opens with are carried
	// as state, while the custom entries the kept tail starts with (what an edit kept, the app-prompt mark) are carried with
	// the message they sit under.
	const firstCarried = path.findIndex((entry, index) => index >= startAt && index !== compactionAt && !STATE_TYPES.has(entry.type));
	const end = firstCarried < 0 ? path.length : firstCarried;
	if (end === 0) return null;
	const stretchEndsAt = path[end - 1]!.id;
	const carried = path.filter((entry, index) => index >= end && entry.type !== "compaction" && !leaveOut.has(entry.id));
	const newestState = new Map<string, Entry>();
	for (const entry of path.slice(0, end)) if (STATE_TYPES.has(entry.type)) newestState.set(entry.type, entry);
	const coversLeftOut = !!compaction && [...leaveOut].some((id) => {
		const at = path.findIndex((entry) => entry.id === id);
		return at >= 0 && at < keptFrom;
	});
	const summary = compaction && !isEmptyRoomCut(compaction) && !coversLeftOut && carried.length > 0 ? compaction : null;
	return { state: [...newestState.values()], summary, carried, beside: branchesBeside(carried, entries, leaveOut), stretchEndsAt };
}

/** For each carried custom entry whose `from` names an entry off the path beside it: that branch, root first. */
function branchesBeside(carried: readonly Entry[], entries: readonly Entry[], leaveOut: ReadonlySet<string>): Map<string, Entry[]> {
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const onPath = new Set(carried.map((entry) => entry.id));
	const out = new Map<string, Entry[]>();
	for (const entry of carried) {
		const from = entry.type === "custom" ? (entry.data as { from?: unknown } | undefined)?.from : undefined;
		if (typeof from !== "string") continue;
		const branch: Entry[] = [];
		let at = byId.get(from);
		while (at && at.parentId !== entry.parentId && !onPath.has(at.id)) {
			branch.unshift(at);
			at = at.parentId ? byId.get(at.parentId) : undefined;
		}
		if (!at || onPath.has(at.id) || at.parentId !== entry.parentId) continue;
		branch.unshift(at);
		if (!branch.some((each) => leaveOut.has(each.id))) out.set(entry.id, branch);
	}
	return out;
}

/** Every number in a usage record read as zero, its shape kept. */
const zeroed = (value: unknown): unknown => (typeof value === "number" ? 0 : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, zeroed(each)])) : value);

/**
 * An answer's copy in the seed reads no usage. Its usage measured what the model read before the close, and the
 * runtime takes the newest answer's usage as the size of what it reads now, unless a summary entry follows it: a
 * seed with none would be shortened again before the next message. With none, the runtime estimates the seed. The
 * closed part keeps the real usage.
 */
function withoutUsage(entry: Entry): Entry {
	const message = entry.message as { role?: unknown; usage?: unknown } | undefined;
	return entry.type === "message" && message?.role === "assistant" && message.usage ? { ...entry, message: { ...message, usage: zeroed(message.usage) } } : entry;
}

/**
 * The seed's entries: each kept as it was but for an answer's usage (withoutUsage), its parent the entry before it; a
 * summary points at the first carried entry. Each is marked `carried`, so the usage import counts an answer once
 * although two session files hold it.
 */
function seedEntries(plan: SeedPlan): Entry[] {
	const out: Entry[] = [];
	const ordered = [...plan.state, ...(plan.summary ? [plan.summary] : []), ...plan.carried];
	let parentId: string | null = null;
	for (const entry of ordered) {
		// A branch beside an entry hangs from the same parent, so the entry and the branch's root stay siblings.
		(plan.beside.get(entry.id) ?? []).forEach((each, index) => out.push({ ...withoutUsage(each), parentId: index === 0 ? parentId : each.parentId, carried: true }));
		const seeded: Entry = { ...withoutUsage(entry), parentId, carried: true };
		if (entry === plan.summary) seeded.firstKeptEntryId = plan.carried[0]!.id;
		out.push(seeded);
		parentId = seeded.id;
	}
	return out;
}

const sha256 = (text: string): string => crypto.createHash("sha256").update(text, "utf-8").digest("hex");
const seqName = (seq: number): string => String(seq).padStart(6, "0");

/** The next segment number: one past every record the conversation's folder holds, adopted parts included. A folder that can't be listed now throws: taken for empty, the next part would be written over the first. */
function nextSeq(roomDir: string, conversationId: string): number {
	return closedSegmentFilesOrThrow(roomDir, conversationId).reduce((max, file) => Math.max(max, file.seq), 0) + 1;
}

/** Writes a file to a temporary name renamed into place. */
function writeWhole(file: string, content: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, content);
}

/**
 * Writes a part of the conversation's own, then the ids of its items beside it (room-segments.ts). A cut between the
 * two leaves the ids missing or out of step, which costs one read of the part, never a wrong id.
 */
function writeOwnPart(file: string, record: { items: readonly unknown[] }): void {
	const content = `${JSON.stringify(record, null, 2)}\n`;
	writeWhole(file, content);
	const ids = record.items.flatMap((item) => {
		const id = (item as { id?: unknown } | null)?.id;
		return typeof id === "string" && id ? [id] : [];
	});
	writeWhole(closedItemIdsFileOf(file), `${JSON.stringify({ schemaVersion: 1, size: Buffer.byteLength(content, "utf-8"), ids })}\n`);
}

/**
 * Screen items split at a close: the live record keeps her newest message and what follows it when the seed carries
 * that message, and the lines a later step still needs: another room's answer whose block still waits for the next
 * message among them, which the person can still take out (removeJoinedConsult reads the live items).
 */
function splitItems(items: readonly unknown[], newestUserCarried: boolean, waitingBlocks: ReadonlySet<string>): { closed: unknown[]; live: unknown[] } {
	const isUser = (item: unknown) => (item as { kind?: unknown } | null)?.kind === "user";
	let from = items.length;
	if (newestUserCarried) for (let index = items.length - 1; index >= 0; index -= 1) if (isUser(items[index])) { from = index; break; }
	const closed: unknown[] = [];
	const live: unknown[] = [];
	items.forEach((item, index) => {
		const id = (item as { id?: unknown } | null)?.id;
		const waitingAnswer = (item as { kind?: unknown; joined?: unknown; handoffId?: unknown } | null)?.kind === "consult" && (item as { joined?: unknown }).joined === true && waitingBlocks.has(String((item as { handoffId?: unknown }).handoffId));
		if (index >= from || lineCarriesOn(item) || waitingAnswer) live.push(item);
		else if (typeof id === "string" && id && typeof (item as { kind?: unknown }).kind === "string" && !id.startsWith("thread-earlier-items")) closed.push(item);
	});
	return { closed, live };
}

/**
 * The screen item ids the conversation's own closed segments hold, by segment file, read again only when a file changed.
 * An adopted segment holds none of them: its items are another conversation's, whose ids may be the same (a tool step's
 * is the provider's call id).
 */
const CLOSED_IDS = new Map<string, { mtimeMs: number; size: number; ids: ReadonlySet<string> }>();

/** Every part's ids together, by conversation folder, while no part changed: years of chat hold a million of them. */
const ALL_CLOSED_IDS = new Map<string, { parts: string; ids: ReadonlySet<string> }>();

function closedItemIds(roomDir: string, conversationId: string): ReadonlySet<string> {
	const sets: ReadonlySet<string>[] = [];
	const parts: string[] = [];
	for (const file of closedSegmentFiles(roomDir, conversationId)) {
		const stat = fs.statSync(file.file, { throwIfNoEntry: false });
		if (!stat) continue;
		let cached = CLOSED_IDS.get(file.file);
		if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
			// The ids beside the part, where they are in step with it. Else the part itself; an adopted part's own record is
			// not read only to leave its items out: with years of chat that is every save's first wait.
			const beside = readClosedItemIds(file.file, stat.size);
			const segment = beside || adoptedIdIn(file) ? null : readClosedSegment(file);
			cached = { mtimeMs: stat.mtimeMs, size: stat.size, ids: new Set(beside ?? (segment?.items ?? []).map((item) => String((item as { id?: unknown }).id))) };
			CLOSED_IDS.set(file.file, cached);
		}
		sets.push(cached.ids);
		parts.push(`${file.file}\0${stat.size}\0${stat.mtimeMs}`);
	}
	const key = path.join(roomDir, "runtime", "segments", conversationId);
	const known = ALL_CLOSED_IDS.get(key);
	const stamp = parts.join("\n");
	if (known?.parts === stamp) return known.ids;
	const all = new Set<string>();
	for (const ids of sets) for (const id of ids) all.add(id);
	ALL_CLOSED_IDS.set(key, { parts: stamp, ids: all });
	return all;
}

/** The items without those a closed segment of the conversation's own holds: what every save of the live record keeps. */
export function withoutClosedItems(roomDir: string, conversationId: string, items: readonly unknown[]): unknown[] {
	if (!segmentsDir(roomDir, conversationId) || closedSegmentFiles(roomDir, conversationId).length === 0) return [...items];
	const closed = closedItemIds(roomDir, conversationId);
	return closed.size === 0 ? [...items] : items.filter((item) => !closed.has(String((item as { id?: unknown } | null)?.id ?? "")));
}

/** Whether the live part is due to close for storage: its screen items by count, then by size. */
export function storageCloseDue(items: readonly unknown[]): "items" | "size" | null {
	if (items.length >= SEGMENT_ITEM_LIMIT) return "items";
	return Buffer.byteLength(JSON.stringify(items), "utf-8") >= SEGMENT_SIZE_LIMIT ? "size" : null;
}

/** Start texts of the conversation no record or segment names: a cut close left them. None goes while a segment can't be read, since it may name one. */
function pruneStartTexts(roomDir: string, conversationId: string, keep: ReadonlySet<string>): void {
	const dir = path.join(roomDir, "runtime", "pi-sessions");
	for (const segment of closedSegmentFiles(roomDir, conversationId)) {
		// An adopted part names its own conversation's start text, never one of these.
		if (adoptedIdIn(segment)) continue;
		const read = readClosedSegment(segment);
		if (!read) return;
		keep = new Set([...keep, read.session.bootPromptSnapshotRelPath]);
	}
	let names: string[] = [];
	try { names = fs.readdirSync(dir); } catch { return; }
	for (const name of names) {
		if (!name.startsWith(`${conversationId}.`) || !name.endsWith(".boot-prompt.txt")) continue;
		if (!keep.has(`runtime/pi-sessions/${name}`)) fs.rmSync(path.join(dir, name), { force: true });
	}
}

/** The listeners each open host registers, by room and conversation. Only open connections live here. */
const closeListeners = new Map<string, Set<(closed: SegmentClosed) => void>>();
const listenerKey = (agentId: string, conversationId: string): string => `${agentId}\0${conversationId}`;

/** The close hook: an open host registers to move its live session to the new file after the lock is let go. Returns the call that takes it back. */
export function onSegmentClosed(agentId: string, conversationId: string, listener: (closed: SegmentClosed) => void): () => void {
	const key = listenerKey(agentId, conversationId);
	const set = closeListeners.get(key) ?? new Set();
	set.add(listener);
	closeListeners.set(key, set);
	return () => {
		set.delete(listener);
		if (set.size === 0 && closeListeners.get(key) === set) closeListeners.delete(key);
	};
}

/**
 * Whether a session path holds a shortening no close has set aside: a compaction entry the seed did not carry over,
 * written since the room became one chat. One from before (a room from before the switch, an old shortening by hand)
 * owes nothing, so turning the switch on closes nothing and the conversation can still be adopted.
 */
export function shorteningOwed(sessionPath: readonly Entry[], since: Date): boolean {
	return sessionPath.some((entry) => entry.type === "compaction" && entry.carried !== true && Date.parse(String(entry.timestamp)) >= since.getTime());
}

/**
 * Locked, and no turn runs on the conversation. The close the live session file owes, read from the file: a
 * shortening on its path no close has set aside, else, with `storage`, one for 1,500 items or 30 MiB. A summary the
 * runtime writes after a turn or a run has ended lands in the file whatever memory saw meanwhile, and a crash between
 * it and its close leaves it there, so every place that closes reads this. Null when nothing is owed or closed, and
 * while the room's update has not been done for this chat: a part of its own would leave no place for the earlier ones.
 */
export function closeOwedLocked(agentId: string, conversationId: string, options: { storage: boolean; startTextFor?: { provider: string; model: string } }): SegmentClosed | null {
	if (isSharedServer() || !oneChatOn(agentId)) return null;
	const since = oneChatSince(agentId);
	const instance = createPersistentAgentInstance(agentId);
	if (updateWaits(instance.rootDir, conversationId)) return null;
	const thread = getPersistentAgentThread(instance.agentId, conversationId);
	if (!thread || thread.runtime.kind !== "pi-session-jsonl") return null;
	const sessionFile = instance.resolveRootRelativePath(thread.runtime.sessionFileRelPath, "persistent-agent Pi session path");
	const owed = !!since && fs.existsSync(sessionFile) && shorteningOwed(pathOf(readSessionFile(sessionFile).entries), since);
	const reason = owed ? "shortening" : options.storage ? storageCloseDue(thread.items ?? []) : null;
	return reason ? closeLiveSegmentLocked(agentId, conversationId, { reason, ...(options.startTextFor ? { startTextFor: options.startTextFor } : {}) }) : null;
}

function rememberReading(agentId: string, conversationId: string): boolean {
	try {
		assertNoRememberGeneration(agentId, conversationId);
		return false;
	} catch {
		return true;
	}
}

/** Tells the open hosts after the caller's lock is let go: the lock's chain settles before a new turn of the event loop. */
export function tellClosed(agentId: string, conversationId: string, closed: SegmentClosed): void {
	setImmediate(() => {
		for (const listener of [...(closeListeners.get(listenerKey(agentId, conversationId)) ?? [])]) {
			try { listener(closed); } catch (error) { console.warn(JSON.stringify({ code: "segment_close_listener_failed", msg: error instanceof Error ? error.message : String(error) })); }
		}
	});
}

/**
 * The start text a shortening's close writes for the part that follows, from memory as it stands now: built for the
 * conversation's model as a bind builds it, so a room whose notes are cut to fit keeps them cut. A scheduled run that
 * shortened before its prompt reads the same (persistent-room-background-execution.ts).
 */
export function startTextNow(agentId: string, conversationId: string, model: Parameters<typeof modelWindowOf>[0]) {
	const workspaceCapability = resolvePersistentRoomEffectiveWorkspacePolicy(agentId, conversationId)?.capability;
	const window = modelWindowOf(model);
	return buildPersistentAgentBootContext({ agentId, conversationId, sessionId: null, model, ...(workspaceCapability ? { workspaceCapability } : {}) }, window ? { window } : {});
}

/**
 * Locked, and no turn runs on the conversation. Writes in the reader's order:
 * the segment file, the seeded session file with its carried marks and learned
 * ids, at a shortening the rebuilt start text, then the record naming them by
 * its hash. One synchronous span; the open hosts are told after the caller's
 * lock (tellClosed). Null when there is nothing to close: a shared server, the
 * switch off, a conversation forgotten, closed or not on a session file, or a path with
 * nothing to set aside.
 */
export function closeLiveSegmentLocked(agentId: string, conversationId: string, request: SegmentCloseRequest): SegmentClosed | null {
	const instance = createPersistentAgentInstance(agentId);
	const thread = getPersistentAgentThread(instance.agentId, conversationId);
	const runtime = thread?.runtime.kind === "pi-session-jsonl" ? thread.runtime : null;
	const cut = runtime ? halfDoneClose(instance.rootDir, conversationId, runtime.sessionFileRelPath) : null;
	// A shortening's or a pick's start text is built here, before anything is written, and handed in: the close itself looks
	// up no model. A close left half done may turn into one of those as it finishes, so one is built for it too, and used only then.
	const newStart = !isSharedServer() && oneChatOn(agentId) && thread && runtime && (cut !== null || request.reason === "shortening" || request.reason === "model");
	const boot = newStart ? startTextNow(instance.agentId, conversationId, request.startTextFor ?? thread.model) : null;
	const startText = boot ? { systemPrompt: boot.systemPrompt, l1bFingerprint: fingerprintPersistentAgentBootContextL1b(boot), instructionsFingerprint: fingerprintPersistentAgentBootContextInstructions(boot) } : null;
	const closed = closeLiveSegmentQuietlyLocked(agentId, conversationId, request, startText);
	if (closed) tellClosed(instance.agentId, conversationId, closed);
	return closed;
}

/** A start text built for the part that follows, with the fingerprints its record keeps. */
export interface NewStartText {
	systemPrompt: string;
	l1bFingerprint: PersistentAgentPiSessionJsonlThreadRuntime["l1bFingerprint"];
	instructionsFingerprint: PersistentAgentPiSessionJsonlThreadRuntime["instructionsFingerprint"];
}

/**
 * Locked. closeLiveSegmentLocked's close, telling no open host and building no start text: for a save, which stays
 * synchronous from its intent to its clear (folder-contract.ts) and tells them with tellClosed once its lock is let go.
 * `startTextAfter` is written for the part that follows when the close is a shortening's or a pick's; otherwise, and without one,
 * the part keeps the start text it has.
 */
export function closeLiveSegmentQuietlyLocked(agentId: string, conversationId: string, request: SegmentCloseRequest, startTextAfter: NewStartText | null = null): SegmentClosed | null {
	if (isSharedServer() || !oneChatOn(agentId)) return null;
	const instance = createPersistentAgentInstance(agentId);
	const roomDir = instance.rootDir;
	const thread = getPersistentAgentThread(instance.agentId, conversationId);
	if (!thread || thread.state === "closed" || conversationForgotten(roomDir, conversationId) || thread.runtime.kind !== "pi-session-jsonl") return null;
	// While Remember reads the conversation nothing moves its file: its save compares the file and its leaf. What is owed stays owed.
	// Not for a delete: it raised the room's change count first, so what that Remember read is never saved.
	if (request.reason !== "forget" && rememberReading(instance.agentId, conversationId)) return null;
	assertPersistentAgentThreadNotInFlight(instance.agentId, conversationId);
	const runtime = thread.runtime;
	const sessionFile = instance.resolveRootRelativePath(runtime.sessionFileRelPath, "persistent-agent Pi session path");
	if (!fs.existsSync(sessionFile)) return null;
	const { header, entries } = readSessionFile(sessionFile);
	// A turn sent while Memory was off that a stop or a kill left without its marks gets them before they are carried.
	settleOffTurnLocked(sessionFile, pathOf(entries));
	const plan = planSeed(pathOf(entries), request.leaveOut, entries);
	if (!plan) return null;
	// A close a cut left half done names this session file already: it finishes from its own segment file.
	const cut = halfDoneClose(roomDir, conversationId, runtime.sessionFileRelPath);
	const seq = cut?.seq ?? nextSeq(roomDir, conversationId);
	const newestUser = [...plan.carried].reverse().find((entry) => entry.type === "message" && (entry.message as { role?: unknown } | undefined)?.role === "user");
	const newestUserOnPath = [...pathOf(entries)].reverse().find((entry) => entry.type === "message" && !request.leaveOut?.has(entry.id) && (entry.message as { role?: unknown } | undefined)?.role === "user");
	// A finish writes no segment: its closed items are the ones its segment file already holds, and the rest stay live.
	const current = withoutClosedItems(roomDir, conversationId, thread.items);
	const split = cut ? { closed: [], live: current } : splitItems(current, !!newestUser && newestUser === newestUserOnPath, new Set(readConsultHandoffQueue(thread.pendingHandoffs).map(transferId)));

	// 0. A held message whose line goes into the segment is marked said first: the page looks for its line only in the
	// live part. Marked before the close, a cut leaves the line live and marked, which says nothing twice. Unmarked, a page
	// opening the room says its cause once more, so a held list that can't be written never stops the close.
	const saidIn = split.closed.flatMap((item) => ((item as { kind?: unknown }).kind === "system" && typeof (item as { returnedId?: unknown }).returnedId === "string" ? [(item as { returnedId: string }).returnedId] : []));
	try { markSaidEarlier(instance.agentId, conversationId, saidIn); } catch {}

	// 1. The segment file.
	if (!cut) {
		const session: ClosedSegmentSession = {
			sessionFileRelPath: runtime.sessionFileRelPath,
			sessionId: runtime.sessionId,
			bootPromptSnapshotRelPath: runtime.bootPromptSnapshotRelPath,
			stretchEndsAt: plan.stretchEndsAt,
		};
		const record = { schemaVersion: 1, conversationId, seq, closedAt: new Date().toISOString(), reason: request.reason, items: split.closed, session };
		writeOwnPart(path.join(segmentsDir(roomDir, conversationId)!, `${seqName(seq)}.json`), record);
	} else if (readClosedSegment(cut)?.session.stretchEndsAt !== plan.stretchEndsAt) {
		// The conversation went on in this file after the close stopped, and a shortening there moved the cut: the
		// segment sets aside what the seed now leaves out, so search reads it, and the close is a shortening's.
		const written = JSON.parse(fs.readFileSync(cut.file, "utf-8"));
		const record = { ...written, reason: "shortening", session: { ...written.session, stretchEndsAt: plan.stretchEndsAt } };
		writeOwnPart(cut.file, record);
	}

	// 2. The seeded session file, then the marks and learned ids of what it carries.
	const seedRel = `runtime/pi-sessions/${conversationId}.s${seqName(seq + 1)}.jsonl`;
	const seedFile = instance.resolveRootRelativePath(seedRel, "persistent-agent Pi session path");
	const sessionId = crypto.randomUUID();
	const seeded = seedEntries(plan);
	const seedHeader = { type: "session", version: header?.version ?? 3, id: sessionId, timestamp: new Date().toISOString() };
	writeWhole(seedFile, `${[seedHeader, ...seeded].map((entry) => JSON.stringify(entry)).join("\n")}\n`);
	const carriedIds = new Set(seeded.map((entry) => entry.id));
	const marks = readMarks(sessionFile);
	addMarks(seedFile, "learningOff", [...marks.learningOff].filter((id) => carriedIds.has(id)));
	addMarks(seedFile, "forgotten", [...marks.forgotten].filter((id) => carriedIds.has(id)));
	addSkippedEntries(seedFile, [...readSkippedEntries(sessionFile)].filter((id) => carriedIds.has(id)));
	addTypedEntries(seedFile, [...readTypedEntries(sessionFile)].filter((id) => carriedIds.has(id)));
	addLearnedEntries(seedFile, [...readLearnedEntries(sessionFile)].filter((id) => carriedIds.has(id)));

	// 3. At a shortening or a pick's close, the start text, from memory as it stands now, named after the seeded file: a
	// closed segment's is never written over. A close for storage changes nothing the model reads, so it keeps the one it
	// has, and so does a delete's: it takes no notes, so that text still holds.
	const reason = cut ? reasonOf(cut) : request.reason;
	let startText: Pick<PersistentAgentPiSessionJsonlThreadRuntime, "bootPromptSnapshotRelPath" | "bootPromptSha256" | "l1bFingerprint" | "instructionsFingerprint"> = runtime;
	if ((reason === "shortening" || reason === "model") && startTextAfter) {
		const bootRel = `runtime/pi-sessions/${conversationId}.s${seqName(seq + 1)}.boot-prompt.txt`;
		writeWhole(instance.resolveRootRelativePath(bootRel, "persistent-agent boot prompt snapshot path"), startTextAfter.systemPrompt);
		startText = {
			bootPromptSnapshotRelPath: bootRel,
			bootPromptSha256: sha256(startTextAfter.systemPrompt),
			l1bFingerprint: startTextAfter.l1bFingerprint,
			instructionsFingerprint: startTextAfter.instructionsFingerprint,
		};
	}

	// 4. The record naming them, with the closed items out.
	const nextRuntime: PersistentAgentPiSessionJsonlThreadRuntime = {
		...runtime,
		sessionId,
		sessionFileRelPath: seedRel,
		bootPromptSnapshotRelPath: startText.bootPromptSnapshotRelPath,
		bootPromptSha256: startText.bootPromptSha256,
		l1bFingerprint: startText.l1bFingerprint,
		instructionsFingerprint: startText.instructionsFingerprint,
		...(seeded.length ? { leafId: seeded.at(-1)!.id } : {}),
	};
	const next: PersistentAgentThreadRecord = { ...thread, runtime: nextRuntime, items: split.live, updatedAt: Date.now() };
	writeFileAtomic(instance.runtimeThreadPath(conversationId), `${JSON.stringify(next, null, 2)}\n`);
	pruneStartTexts(roomDir, conversationId, new Set([startText.bootPromptSnapshotRelPath]));
	return { seq, sessionFileRelPath: seedRel, bootPromptSnapshotRelPath: startText.bootPromptSnapshotRelPath };
}

/** Locked: a close a cut left half done, finished. Null when none was. Called before her message and a scheduled run, before the session reads its file. */
export function finishCutCloseLocked(agentId: string, conversationId: string): SegmentClosed | null {
	if (isSharedServer() || !oneChatOn(agentId)) return null;
	const instance = createPersistentAgentInstance(agentId);
	const thread = getPersistentAgentThread(instance.agentId, conversationId);
	if (!thread || thread.runtime.kind !== "pi-session-jsonl") return null;
	return halfDoneClose(instance.rootDir, conversationId, thread.runtime.sessionFileRelPath) ? closeLiveSegmentLocked(agentId, conversationId, { reason: "shortening" }) : null;
}

/** The window of a conversation's model, as the model list has it; undefined when the list doesn't name it. */
function modelWindowOf(model: { provider: string; model: string }): CheckpointModelWindow | undefined {
	const found = createRoomModelCatalog().registry.find(model.provider, model.model) as { contextWindow?: unknown; maxTokens?: unknown } | undefined;
	const contextWindow = Number(found?.contextWindow);
	const maxOutputTokens = Number(found?.maxTokens);
	return Number.isFinite(contextWindow) && Number.isFinite(maxOutputTokens) ? { contextWindow, maxOutputTokens } : undefined;
}

/** Why a half-done close began, from its segment file: a finish rebuilds the start text only where that close would have. */
function reasonOf(cut: ClosedSegmentFile): SegmentCloseReason {
	try {
		const reason = (JSON.parse(fs.readFileSync(cut.file, "utf-8")) as { reason?: unknown }).reason;
		return reason === "items" || reason === "size" || reason === "forget" || reason === "model" ? reason : "shortening";
	} catch {
		return "shortening";
	}
}

/** The newest segment, where it names the session file the record still names: closes run one after another, so only the newest can be half done. */
export function halfDoneClose(roomDir: string, conversationId: string, sessionFileRelPath: string): ClosedSegmentFile | null {
	const newest = closedSegmentFiles(roomDir, conversationId).at(-1);
	const segment = newest ? readClosedSegment(newest) : null;
	return newest && segment && !segment.adopted && segment.session.sessionFileRelPath === sessionFileRelPath ? newest : null;
}

/**
 * Where a thrown-away chat's record says the adopted conversation's session ended, while that session file is the one
 * the conversation names and unchanged since; null otherwise, and the session is read again.
 */
function endUnchanged(instance: ReturnType<typeof createPersistentAgentInstance>, record: ClosedSegmentFile, runtime: { sessionFileRelPath: string; sessionId: string; bootPromptSnapshotRelPath: string }): string | null {
	try {
		const parsed = JSON.parse(fs.readFileSync(record.file, "utf-8"));
		const session = parsed?.session;
		if (session?.sessionFileRelPath !== runtime.sessionFileRelPath || session.sessionId !== runtime.sessionId || session.bootPromptSnapshotRelPath !== runtime.bootPromptSnapshotRelPath || typeof session.stretchEndsAt !== "string") return null;
		const written = Date.parse(parsed.closedAt);
		return fs.statSync(instance.resolveRootRelativePath(runtime.sessionFileRelPath, "persistent-agent Pi session path")).mtimeMs <= written ? session.stretchEndsAt : null;
	} catch {
		return null;
	}
}

/** A thrown-away chat's record of a conversation another chat holds now, and its folder once nothing is left in it. */
function dropLeft(record: ClosedSegmentFile): void {
	fs.rmSync(record.file, { force: true });
	try {
		fs.rmdirSync(path.dirname(record.file));
	} catch { /* other records are left in it */ }
}

/**
 * Locked. Writes the next segment record of `conversationId` naming `adoptedId`, to a temporary file renamed into
 * place: that conversation's items and files are read in place (room-segments.ts). Where a chat thrown away with it in
 * view had taken it in, that chat's record goes once the new one is written. Null, writing
 * nothing, when adoptedId is conversationId, doesn't match CONVERSATION_ID, has no thread record in this room, is
 * already adopted by any chat, is forgotten ("memento") or has no session file that can be read, when conversationId has
 * closed a segment of its own, and always on a shared server.
 */
export function adoptConversationLocked(agentId: string, conversationId: string, adoptedId: string): SegmentClosed | null {
	return adopterLocked(agentId, conversationId)(adoptedId);
}

/**
 * Locked, for one synchronous span: adoptConversationLocked for many conversations of one chat. What the room's records
 * say is read once, here, and kept up as each is adopted. `unread` takes those with a file that can't be read now,
 * which may be readable at the next try.
 */
export function adopterLocked(agentId: string, conversationId: string, unread?: Set<string>): (adoptedId: string) => SegmentClosed | null {
	const instance = createPersistentAgentInstance(agentId);
	const roomDir = instance.rootDir;
	const dir = segmentsDir(roomDir, conversationId);
	const newest = closedSegmentFilesOrThrow(roomDir, conversationId).at(-1);
	// Every part of its own comes after the adopted ones, so the newest tells.
	if (isSharedServer() || !dir || (newest && !adoptedIdIn(newest))) return () => null;
	const taken = new Set(adoptionClaims(roomDir).keys());
	// What chats thrown away with earlier chats in view had taken in, which no chat holds now: the next chat takes each
	// over as it was, so years of chat are not read again at each open. One another chat took over already just goes.
	const left = new Map<string, ClosedSegmentFile>();
	for (const id of conversationsWithSegments(roomDir)) {
		if (id === conversationId || fs.existsSync(instance.runtimeThreadPath(id))) continue;
		for (const file of closedSegmentFiles(roomDir, id)) {
			const adopted = adoptedIdIn(file);
			if (adopted && taken.has(adopted)) dropLeft(file);
			else if (adopted) left.set(adopted, file);
		}
	}
	let last = newest?.seq ?? 0;
	return (adoptedId) => {
		if (adoptedId === conversationId || !segmentsDir(roomDir, adoptedId) || taken.has(adoptedId)) return null;
		const record = conversationRecord(roomDir, adoptedId);
		if (!record && fs.existsSync(instance.runtimeThreadPath(adoptedId))) unread?.add(adoptedId);
		if (!record || forgottenWhole(record)) return null;
		const runtime = record.runtime;
		if (runtime?.kind !== "pi-session-jsonl" || typeof runtime.sessionFileRelPath !== "string" || typeof runtime.bootPromptSnapshotRelPath !== "string" || typeof runtime.sessionId !== "string") return null;
		const before = left.get(adoptedId);
		let stretchEndsAt = before ? endUnchanged(instance, before, runtime) : null;
		if (!stretchEndsAt) {
			try {
				stretchEndsAt = sessionPathOf(instance.resolveRootRelativePath(runtime.sessionFileRelPath, "persistent-agent Pi session path")).at(-1)?.id ?? null;
			} catch {
				// Missing, or too large or damaged to read: it costs this conversation its place, never the others theirs.
				unread?.add(adoptedId);
				return null;
			}
		}
		if (!stretchEndsAt) return null;
		// Its own earlier parts take the numbers just below it (chatPartFiles).
		const seq = last + chatPartFiles(roomDir, adoptedId).length + 1;
		const startedAt = new Date(Number(record.createdAt) || Date.now()).toISOString();
		const session: ClosedSegmentSession = { sessionFileRelPath: runtime.sessionFileRelPath, sessionId: runtime.sessionId, bootPromptSnapshotRelPath: runtime.bootPromptSnapshotRelPath, stretchEndsAt };
		const written = { schemaVersion: 1, conversationId, seq, closedAt: new Date().toISOString(), adopted: { conversationId: adoptedId, startedAt }, items: [], session };
		writeWhole(path.join(dir, `${seqName(seq)}.json`), `${JSON.stringify(written, null, 2)}\n`);
		taken.add(adoptedId);
		if (before) dropLeft(before);
		last = seq;
		return { seq, sessionFileRelPath: runtime.sessionFileRelPath, bootPromptSnapshotRelPath: runtime.bootPromptSnapshotRelPath };
	};
}

/**
 * Locked. Rewrites one of the conversation's own closed segment records without these screen items, to a temporary
 * file renamed into place. Refuses an adopted record (its items live in the adopted conversation's own record), and a
 * record it can't read, and always on a shared server; a number with no record changes nothing. Step 7's Forget is its
 * one caller.
 */
export function removeSegmentItemsLocked(agentId: string, conversationId: string, seq: number, itemIds: ReadonlySet<string>): void {
	if (isSharedServer()) throw new Error("no closed segment is written on a shared server");
	const roomDir = createPersistentAgentInstance(agentId).rootDir;
	const segment = closedSegmentFiles(roomDir, conversationId).find((file) => file.seq === seq);
	if (!segment) return;
	const parsed = JSON.parse(fs.readFileSync(segment.file, "utf-8"));
	if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.items)) throw new Error("the closed segment's record could not be read");
	if (parsed.adopted !== undefined) throw new Error("an adopted part's items are its own conversation's");
	const items = parsed.items.filter((item: { id?: unknown } | null) => !itemIds.has(String(item?.id ?? "")));
	if (items.length === parsed.items.length) return;
	writeOwnPart(segment.file, { ...parsed, items });
}
