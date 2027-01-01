import fs from "node:fs";
import path from "node:path";
import { consultHandoffBlocksIn, readConsultHandoffQueue, validateConsultHandoffQueue } from "./consult-handoff.js";
import { specialistHandoffBlocksIn } from "./specialist-handoff.js";
import { persistentAgentModelLocksEqual } from "./persistent-agent-ai-profiles.js";
import type { PersistentAgentActiveThreadSummary, PersistentAgentId, PersistentAgentPiSessionJsonlThreadRuntime, PersistentAgentRuntimeBoundaryReason, PersistentAgentRuntimeState, PersistentAgentRuntimeStateValue, PersistentAgentThreadClosedReason, PersistentAgentThreadModelHistoryEntry, PersistentAgentThreadOrigin, PersistentAgentThreadRecord, PersistentAgentThreadRuntime, PersistentAgentThreadStateValue, PersistentAgentThreadWriteInput, PersistentAgentThreadWriteOptions } from "./persistent-agent-types.js";
import type { L1bSourceFingerprint } from "./persistent-agent-memory-types.js";
import { heldMessageFiles } from "./held-messages-store.js";
import { KEEPS_MESSAGES_CODE } from "./held-message-limits.js";
import { dropConsultsLeftBehind, pagesOnConversation, persistentRoomLiveSessions, roomHosts } from "./room-live-sessions.js";
import { addTakenTransfers, readDeletedItemIds, readTakenTransfers, transferId, turnPieceFiles } from "./turn-pieces-store.js";
import { applyCuts, type CardClosing, hasUserMessage, isRoomChangeLine, isShared, lineCarriesOn, readCardClosing, type ThreadItem, withAnsweredCards, withStopLineOnce } from "./thread-items-by-id.js";
import { holdRoomLines, takeHeldRoomLines } from "./held-room-lines.js";
import { firstJobTaken, heldQuoteTaken, isQuoteLine, takeHeldQuote } from "./room-from-room.js";
import { persistentRoomConversationCwd } from "./persistent-agent-conversation-model.js";
import { oneChatOn } from "./one-chat-switch.js";
import { withoutClosedItems } from "./room-segment-close.js";
import { hasOwnClosedParts } from "./room-segments.js";
import { savedJsonOrThrow } from "./saved-text.js";
import { assertOfferedRoomModel, assertPersistentAgentThreadNotInFlight, createPersistentAgentInstance, ensureDir, getPersistentAgentActiveTurnState, getPersistentAgentRuntimeState, normalizePersistentAgentRootRelativePath, normalizeRuntimeModel, PERSISTENT_AGENT_THREAD_EARLIER_ITEMS_NOTICE, PERSISTENT_AGENT_THREAD_EARLIER_ITEMS_NOTICE_ID, PERSISTENT_AGENT_THREAD_ITEM_CAP, persistentAgentConflictError, type PersistentAgentInstance, persistentAgentModelLockLabel, readJson, safePersistentAgentEventRecordId, safeRuntimeThreadId, writeFileAtomic } from "./persistent-agent-store.js";

export interface PersistentAgentRuntimeStateWriteOptions {
	allowInFlightActiveThread?: boolean;
	/**
	 * Skip the active-AI-profile model approval gate. ONLY for
	 * runtime-boundary-only writes that never invoke a model (Memento): the
	 * fresh thread inherits the old thread's immutable model lock, which may
	 * legitimately belong to a profile that is no longer active. Prompting,
	 * checkpoints, scheduled runs and room entry keep full enforcement.
	 */
	allowInactiveProfileModel?: boolean;
}

export function writePersistentAgentRuntimeState(agentIdRaw: string, input: Partial<PersistentAgentRuntimeState> & { state: PersistentAgentRuntimeStateValue }, options: PersistentAgentRuntimeStateWriteOptions = {}): PersistentAgentRuntimeState {
	const instance = createPersistentAgentInstance(agentIdRaw);
	if (input.state !== "idle" && input.state !== "active" && input.state !== "standby") throw new Error("runtime state must be idle, active, or standby");
	const existing = getPersistentAgentRuntimeState(instance.agentId);
	const activeThreadId = input.state === "idle" ? null : safeRuntimeThreadId(input.activeThreadId ?? existing.activeThreadId);
	if (input.state !== "idle" && !activeThreadId) throw new Error("activeThreadId is required for active or standby runtime state");
	const model = input.state === "idle" ? null : normalizeRuntimeModel(input.model ?? existing.model);
	if (!options.allowInFlightActiveThread && existing.state !== "idle" && existing.activeThreadId) {
		const changingCurrentRuntime = input.state === "idle"
			|| activeThreadId !== existing.activeThreadId
			|| input.state !== existing.state
			|| (model && existing.model ? !persistentAgentModelLocksEqual(model, existing.model) : model !== existing.model);
		if (changingCurrentRuntime) assertPersistentAgentThreadNotInFlight(instance.agentId, existing.activeThreadId);
	}
	if (input.state !== "idle") {
		if (!model) throw new Error("runtime model is required for active or standby runtime state");
		// No curated-list check here: the model must equal the active thread's
		// immutable lock (below), and that lock was gated when the thread was
		// created. A conversation keeps its model after the model leaves the list.
		const thread = getPersistentAgentThread(instance.agentId, activeThreadId!);
		if (!thread || thread.state === "closed") throw persistentAgentConflictError("persistent-agent runtime activeThread is missing or closed");
		if (!persistentAgentModelLocksEqual(model, thread.model)) {
			throw persistentAgentConflictError(`persistent-agent runtime model ${persistentAgentModelLockLabel(model)} does not match activeThread model ${persistentAgentModelLockLabel(thread.model)}`);
		}
	}
	const next: PersistentAgentRuntimeState = {
		schemaVersion: 1,
		agentId: instance.agentId,
		state: input.state,
		activeThreadId,
		model,
		updatedAt: Date.now(),
	};
	const file = instance.runtimeStatePath();
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n");
	// The room's one live session on a shared server follows the room, with every page on it.
	const host = roomHosts.get(instance.agentId);
	if (host && activeThreadId && activeThreadId !== host.conversationId) host.pointerMoved(activeThreadId);
	// A consult belongs to its conversation: a new one (Remember, Forget, a new conversation) or none ends it, with no page open too.
	dropConsultsLeftBehind(instance.agentId, activeThreadId);
	return next;
}

function normalizePersistentAgentThreadOrigin(raw: unknown): PersistentAgentThreadOrigin {
	return raw === "launcher" || raw === "home" || raw === "sidequest" || raw === "checkpoint" || raw === "memento" || raw === "unknown" ? raw : "unknown";
}

function normalizePersistentAgentThreadState(raw: unknown): PersistentAgentThreadStateValue | null {
	return raw === "active" || raw === "standby" || raw === "closed" ? raw : null;
}

const isEarlierItemsNotice = (item: unknown): boolean => Boolean(item && typeof item === "object" && (item as { id?: unknown }).id === PERSISTENT_AGENT_THREAD_EARLIER_ITEMS_NOTICE_ID);

/**
 * How many items a conversation keeps besides the notice that older ones were cut and the lines a later step still
 * needs (lineCarriesOn: a note the AI was not given, a proposal not decided, bounded by the notes' own limits): a write
 * past it drops the oldest of the others.
 */
export function threadItemsKept(items: readonly unknown[]): number {
	return items.filter((item) => !isEarlierItemsNotice(item) && !lineCarriesOn(item)).length;
}

/** Whether a conversation of these items is more than it keeps. */
export function overThreadItemCap(items: readonly unknown[]): boolean {
	return threadItemsKept(items) > PERSISTENT_AGENT_THREAD_ITEM_CAP;
}

/** `uncapped`: a one-chat room's conversation, whose items are set aside into closed segments instead (room-segment-close.ts). */
function normalizePersistentAgentThreadItems(raw: unknown, uncapped = false): unknown[] {
	if (!Array.isArray(raw)) return [];
	// The newest items are the ones that matter: what the person reads last, the
	// answer the room just landed, and what a reconnect compares against.
	// A thread cut once stays cut, so a notice it already carries is kept (once).
	// A line a later step still needs is never cut: its only record is here.
	const items = raw.filter((item) => !isEarlierItemsNotice(item));
	let cut = uncapped ? 0 : Math.max(0, threadItemsKept(items) - PERSISTENT_AGENT_THREAD_ITEM_CAP);
	const left = items.filter((item) => {
		if (cut === 0 || lineCarriesOn(item)) return true;
		cut--;
		return false;
	});
	const capped = left.length < raw.length ? [{ kind: "system", id: PERSISTENT_AGENT_THREAD_EARLIER_ITEMS_NOTICE_ID, text: PERSISTENT_AGENT_THREAD_EARLIER_ITEMS_NOTICE, level: "info" }, ...left] : items;
	try {
		return withStopLineOnce(dropDoubledLandedAnswers(JSON.parse(JSON.stringify(capped)) as unknown[]));
	} catch {
		throw new Error("thread items must be JSON-serializable");
	}
}

// Threads saved before the client save learned to merge with a landing can hold
// one answer twice in a turn: the client's copy and the server's landed one.
// The landed one is whole, so the other copy, equal to it or a piece of it
// once spaces are evened out, goes. An item both sides name alike is never
// such a copy: it is merged by its id. A page that wrote on while its room was
// left saved such a piece too, as stream_….
function dropDoubledLandedAnswers(items: unknown[]): unknown[] {
	const words = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
	const drop = new Set<number>();
	let turnStart = 0;
	for (let i = 0; i <= items.length; i++) {
		if (i < items.length && (items[i] as any)?.kind !== "user") continue;
		const turn = items.slice(turnStart, i).map((item: any, offset) => ({ item, index: turnStart + offset })).filter(({ item }) => item?.kind === "assistant");
		for (const landed of turn.filter(({ item }) => item.landed === true || String(item.id ?? "").startsWith("detached-assistant-"))) {
			const whole = words(landed.item.text);
			for (const other of turn) if (other !== landed && (landed.item.landed !== true || String(other.item.id ?? "").startsWith("stream_")) && !isShared(other.item) && !String(other.item.id ?? "").startsWith("detached-assistant-") && words(other.item.text) && whole.includes(words(other.item.text))) drop.add(other.index);
		}
		turnStart = i + 1;
	}
	return drop.size ? items.filter((_, index) => !drop.has(index)) : items;
}

/**
 * Nothing is in flight when nothing is running: neither a streaming answer nor
 * a tool call waiting for its result.
 *
 * The `streaming` mark is written by the browser as an answer arrives, and the
 * save that clears it again is a debounced one that can be dropped: navigate at
 * the wrong moment and the finished answer stays marked mid-flight on disk
 * forever. That is not cosmetic. The restored-context reader treats a streaming
 * assistant item as an unfinished one and leaves it out, so a room that comes
 * back later resumes without the answer it just gave, and a scheduled run does
 * the same.
 *
 * The write path is the one place every producer passes through, and whether a
 * turn is running is knowable right here, so the invariant is enforced where it
 * cannot be forgotten. A save that lands mid-answer still keeps the mark, which
 * is what lets a reload draw the caret in the right place.
 */
function clearStaleStreamingMarks(items: unknown[], turnInFlight: boolean): unknown[] {
	if (turnInFlight) return items;
	let changed = false;
	const cleared = items.map((item) => {
		if (!item || typeof item !== "object" || Array.isArray(item)) return item;
		const record = item as Record<string, unknown>;
		if (record.kind === "assistant" && record.streaming === true) {
			changed = true;
			const { streaming: _streaming, ...rest } = record;
			return rest;
		}
		// A tool call is the same problem wearing a different field. One that was
		// in flight when the turn ended never gets its result, so it stays
		// "running" in the transcript, spins forever in the room, and is read back
		// later as a live call: the checkpoint prompt says "Status: running" about
		// a tool that stopped days ago. Stopped rather than error, because being
		// interrupted is not a failure.
		if (record.kind === "tool" && record.status === "running") {
			changed = true;
			return { ...record, status: "stopped" };
		}
		return item;
	});
	return changed ? cleared : items;
}

function defaultPersistentAgentThreadRuntime(): PersistentAgentThreadRuntime {
	return { kind: "transcript-recap-v1" };
}

function normalizeSha256Hex(raw: unknown): string | null {
	const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
	return /^[a-f0-9]{64}$/.test(value) ? value : null;
}

function normalizeL1bSourceFingerprint(raw: unknown): L1bSourceFingerprint | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const algorithm = (raw as { algorithm?: unknown }).algorithm;
	const value = normalizeSha256Hex((raw as { value?: unknown }).value);
	return algorithm === "sha256" && value ? { algorithm: "sha256", value } : null;
}

function normalizePersistentAgentRuntimeString(raw: unknown): string | null {
	const value = typeof raw === "string" ? raw.trim() : "";
	return /^[a-zA-Z0-9_.:-]{1,200}$/.test(value) ? value : null;
}

function normalizePersistentAgentThreadRuntime(raw: unknown): PersistentAgentThreadRuntime {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaultPersistentAgentThreadRuntime();
	const runtime = raw as Record<string, unknown>;
	if (runtime.kind === "transcript-recap-v1") return { kind: "transcript-recap-v1" };
	if (runtime.kind === "pi-session-jsonl") {
		const sessionId = normalizePersistentAgentRuntimeString(runtime.sessionId);
		const sessionFileRelPath = normalizePersistentAgentRootRelativePath(runtime.sessionFileRelPath);
		const bootPromptSnapshotRelPath = normalizePersistentAgentRootRelativePath(runtime.bootPromptSnapshotRelPath);
		const bootPromptSha256 = normalizeSha256Hex(runtime.bootPromptSha256);
		const l1bFingerprint = normalizeL1bSourceFingerprint(runtime.l1bFingerprint);
		// Absent on records from before the field existed (→ undefined, the
		// prose fallback); null means "booted without instructions"; a value
		// the code cannot read is unknown too, never a claim about the boot.
		const instructionsFingerprint = !("instructionsFingerprint" in runtime) ? undefined : (runtime.instructionsFingerprint === null ? null : (normalizeSha256Hex(runtime.instructionsFingerprint) ?? undefined));
		const createdAt = Number.isFinite(runtime.createdAt) && Number(runtime.createdAt) > 0 ? Math.floor(Number(runtime.createdAt)) : 0;
		const leafId = runtime.leafId == null ? undefined : normalizePersistentAgentRuntimeString(runtime.leafId);
		if (
			sessionId &&
			sessionFileRelPath &&
			bootPromptSnapshotRelPath &&
			sessionFileRelPath.startsWith("runtime/pi-sessions/") &&
			bootPromptSnapshotRelPath.startsWith("runtime/pi-sessions/") &&
			sessionFileRelPath.endsWith(".jsonl") &&
			bootPromptSnapshotRelPath.endsWith(".boot-prompt.txt") &&
			bootPromptSha256 &&
			l1bFingerprint &&
			createdAt > 0 &&
			(runtime.leafId == null || leafId)
		) {
			return {
				kind: "pi-session-jsonl",
				sessionId,
				sessionFileRelPath,
				bootPromptSnapshotRelPath,
				bootPromptSha256,
				l1bFingerprint,
				...(instructionsFingerprint !== undefined ? { instructionsFingerprint } : {}),
				createdAt,
				...(leafId ? { leafId } : {}),
			};
		}
		throw new Error("invalid persistent-agent pi-session-jsonl runtime metadata");
	}
	return defaultPersistentAgentThreadRuntime();
}

function normalizePersistentAgentThreadRecord(raw: any, agentId: PersistentAgentId, threadId: string): PersistentAgentThreadRecord | null {
	if (!raw || raw.threadId !== threadId) return null;
	const state = normalizePersistentAgentThreadState(raw.state);
	const model = normalizeRuntimeModel(raw.model);
	if (!state || !model) return null;
	const createdAt = Number.isFinite(raw.createdAt) && raw.createdAt > 0 ? Math.floor(raw.createdAt) : Date.now();
	const updatedAt = Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? Math.floor(raw.updatedAt) : createdAt;
	const closedAt = Number.isFinite(raw.closedAt) && raw.closedAt > 0 ? Math.floor(raw.closedAt) : undefined;
	const closedByCheckpointId = typeof raw.closedByCheckpointId === "string" && raw.closedByCheckpointId.trim() ? safePersistentAgentEventRecordId(raw.closedByCheckpointId, "closed checkpoint id") : undefined;
	const closedByMementoId = typeof raw.closedByMementoId === "string" && raw.closedByMementoId.trim() ? safePersistentAgentEventRecordId(raw.closedByMementoId, "closed memento id") : undefined;
	const closedReason = raw.closedReason === "checkpoint" || raw.closedReason === "memento" ? raw.closedReason as PersistentAgentThreadClosedReason : undefined;
	return {
		schemaVersion: 1,
		threadId,
		agentId,
		state,
		...(state === "closed" && closedReason ? { closedReason } : {}),
		...(state === "closed" && closedAt ? { closedAt } : {}),
		...(state === "closed" && closedByCheckpointId ? { closedByCheckpointId } : {}),
		...(state === "closed" && closedByMementoId ? { closedByMementoId } : {}),
		origin: normalizePersistentAgentThreadOrigin(raw.origin),
		model,
		...((): { modelHistory?: PersistentAgentThreadModelHistoryEntry[] } => {
			const history = Array.isArray(raw.modelHistory)
				? raw.modelHistory.flatMap((entry: any) => {
					const lock = normalizeRuntimeModel(entry);
					const until = Number(entry?.until);
					return lock && Number.isFinite(until) && until > 0 ? [{ provider: lock.provider, model: lock.model, until: Math.floor(until) }] : [];
				})
				: [];
			return history.length ? { modelHistory: history } : {};
		})(),
		...(raw.modelChosen === true ? { modelChosen: true as const } : {}),
		runtime: normalizePersistentAgentThreadRuntime(raw.runtime),
		items: normalizePersistentAgentThreadItems(raw.items, oneChatOn(agentId)),
		...(readConsultHandoffQueue(raw.pendingHandoffs).length ? { pendingHandoffs: readConsultHandoffQueue(raw.pendingHandoffs) } : {}),
		...(readEditedAway(raw.editedAway).length ? { editedAway: readEditedAway(raw.editedAway) } : {}),
		...(readEditedAway(raw.removedHandoffs).length ? { removedHandoffs: readEditedAway(raw.removedHandoffs) } : {}),
		...(Object.keys(readAnsweredCards(raw.answeredCards)).length ? { answeredCards: readAnsweredCards(raw.answeredCards) } : {}),
		createdAt,
		updatedAt,
	};
}

export const getPersistentAgentThread = (agentIdRaw: string, threadIdRaw: string): PersistentAgentThreadRecord | null => threadFrom(readJson, agentIdRaw, threadIdRaw);
/** For who puts something into it: throws where the disk doesn't give the record just now, which is no chat that is gone. */
export const getPersistentAgentThreadOrThrow = (agentIdRaw: string, threadIdRaw: string): PersistentAgentThreadRecord | null => threadFrom(savedJsonOrThrow, agentIdRaw, threadIdRaw);

function threadFrom(read: (file: string) => unknown, agentIdRaw: string, threadIdRaw: string): PersistentAgentThreadRecord | null {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const file = instance.runtimeThreadPath(threadId);
	if (!fs.existsSync(file)) return null;
	const thread = normalizePersistentAgentThreadRecord(read(file), instance.agentId, threadId);
	return thread ? { ...thread, items: withAcceptedCuts(cutsKey(instance.agentId, threadId), thread.items) } : null;
}

/**
 * Stops the socket accepted for landed answer parts, by conversation (part id
 * to the characters kept). Every read of the conversation applies them, and
 * every writer builds its record from a read, so a cut whose own write failed
 * is not lost and a writer that keeps the stored items keeps the cut; a save
 * of the page's items is cut again on its way in. They are kept after a
 * write, so a later save that brings the whole part back is cut again. The
 * newest 50 per conversation, in memory: a restart forgets them.
 */
const acceptedAnswerCuts = new Map<string, Map<string, number>>();
const ACCEPTED_CUTS_KEPT = 50;
const cutsKey = (agentId: string, threadId: string) => `${agentId}\u0000${threadId}`;

/** Lines about changes to the room written into the host's conversation: every page shows them, each in its reader's words. */
export function tellHostOfRoomLines(agentId: string, threadId: string, lines: readonly ThreadItem[]): void {
	const host = roomHosts.get(agentId);
	if (!host || host.conversationId !== threadId || lines.length === 0) return;
	host.roomChangeLines(lines);
}

/**
 * A line put into the conversation right after the item `after` names (a learn's, memory-learn.ts), or, with no
 * `after`, a line rewritten where it is: a shared server's host tells every page, each in its reader's words; on the
 * desktop, every open page of the room on that conversation, an older window's too, each once through its own connection.
 */
export function tellRoomOfLinesAfter(agentId: string, threadId: string, lines: readonly ThreadItem[], after?: string): void {
	if (lines.length === 0) return;
	const host = roomHosts.get(agentId);
	if (host) {
		if (host.conversationId === threadId) host.roomChangeLines(lines, after);
		return;
	}
	const live = persistentRoomLiveSessions.get(agentId);
	for (const page of pagesOnConversation(agentId, threadId, live?.conversationId === threadId ? live : undefined)) page.roomChangeLines(lines, after);
}

/** A room's conversations by id, as the held lines' take reads them: whether one exists and the ids it holds. */
function threadLookup(agentId: string): { exists(id: string): boolean; ids(id: string): ReadonlySet<string> } {
	const read = (id: string) => { try { return getPersistentAgentThread(agentId, id); } catch { return null; } };
	return { exists: (id) => !!read(id), ids: (id) => new Set((read(id)?.items ?? []).map((item: any) => String(item?.id ?? ""))) };
}

// The stored queue is the one truth on a shared server: every writer of it
// tells the room's host when it changed, and the host tells every page.
function tellHostOfPendingTransfers(agentId: string, threadId: string, before: readonly string[], after: readonly string[]): void {
	const host = roomHosts.get(agentId);
	if (!host || host.conversationId !== threadId) return;
	if (before.length === after.length && before.every((block, index) => block === after[index])) return;
	host.pendingTransfersChanged(after);
}

export function acceptAnswerCut(agentIdRaw: string, threadIdRaw: string, partId: string, kept: number): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	const key = cutsKey(createPersistentAgentInstance(agentIdRaw).agentId, threadId);
	const cuts = acceptedAnswerCuts.get(key) ?? new Map<string, number>();
	const next = Math.min(kept, cuts.get(partId) ?? kept);
	cuts.delete(partId);
	cuts.set(partId, next);
	for (const oldest of cuts.keys()) {
		if (cuts.size <= ACCEPTED_CUTS_KEPT) break;
		cuts.delete(oldest);
	}
	acceptedAnswerCuts.set(key, cuts);
}

export function writePersistentAgentThread(agentIdRaw: string, threadIdRaw: string, input: PersistentAgentThreadWriteInput, options: PersistentAgentThreadWriteOptions = {}): { thread: PersistentAgentThreadRecord; runtime: PersistentAgentRuntimeState } {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const state = normalizePersistentAgentThreadState(input.state);
	if (!state || state === "closed") throw new Error("thread state must be active or standby");
	// Throws where the disk doesn't give the record just now: taken for a new chat, it would lose all that was said.
	const existing = getPersistentAgentThreadOrThrow(instance.agentId, threadId);
	if (existing?.state === "closed") throw new Error(`persistent-agent thread is closed and non-resumable: ${threadId}`);
	// Preserve-if-absent (Consult MR-5 §2.3): an omitted pendingHandoffs keeps the
	// stored queue (so unrelated saves never clobber it); a provided value (incl.
	// []) replaces it. Validated up-front, before any runtime side effect, so junk
	// is rejected cleanly without materialising a boot/session artifact.
	const pendingHandoffs = input.pendingHandoffs !== undefined
		? validateConsultHandoffQueue(input.pendingHandoffs)
		: readConsultHandoffQueue(existing?.pendingHandoffs);
	const model = normalizeRuntimeModel(input.model ?? existing?.model);
	if (!model) throw new Error("thread model is required");
	// The curated list gates a NEW lock only. An existing thread keeps the
	// model it started on even after that model left the list (its lock is
	// immutable below anyway); a fresh thread must start on a curated model.
	if (!existing && !options.allowInactiveProfileModel) assertOfferedRoomModel(model, "persistent-agent thread writes");
	if (existing && !persistentAgentModelLocksEqual(model, existing.model)) {
		throw persistentAgentConflictError(`persistent-agent thread model lock is immutable; create a fresh runtime boundary to change ${persistentAgentModelLockLabel(existing.model)} to ${persistentAgentModelLockLabel(model)}`);
	}
	const existingRuntime = getPersistentAgentRuntimeState(instance.agentId);
	// Parking the room's open conversation waits for its answer, which parks it at its end if nobody watched. A save
	// that opens a parked one is taken while an answer runs, as a page in the room saves it, and the answer lands in
	// whatever state it finds; while a Stop is ending the answer, the conversation stays as it is until it has.
	if (existingRuntime.state !== "idle" && existingRuntime.activeThreadId === threadId && existing && state !== existing.state) {
		const opensWhileAnswering = state === "active" && getPersistentAgentActiveTurnState(instance.agentId, threadId).state === "running";
		if (!opensWhileAnswering) assertPersistentAgentThreadNotInFlight(instance.agentId, threadId);
	}
	const now = Date.now();
	let threadRuntime = existing?.runtime ?? options.createRuntime?.({ instance, threadId, model, now }) ?? defaultPersistentAgentThreadRuntime();
	const editedAway = existing?.editedAway ?? [];
	const removedHandoffs = existing?.removedHandoffs ?? [];
	const answeredCards = existing?.answeredCards;
	// A conversation the room opens takes the lines held while it had none open (held-room-lines.ts): a new one first,
	// or the room's own fresh one after, which Start fresh and Remember make before the closing one hands its lines on.
	const opensRoom = state === "active" && (!existing || existingRuntime.activeThreadId === threadId);
	const heldLines = opensRoom ? takeHeldRoomLines(instance.runtimeDir(), threadId, threadLookup(instance.agentId)) : undefined;
	const givenItems = input.items ?? existing?.items ?? [];
	// A room started from another opens its first conversation with the quote of what was said there (room-from-room.ts).
	const quote = opensRoom && !existing && threadRuntime.kind === "pi-session-jsonl" ? takeHeldQuote(instance.agentId, threadId, threadRuntime.sessionFileRelPath, threadRuntime.sessionId, persistentRoomConversationCwd(instance.agentId, threadId)) : null;
	if (quote && threadRuntime.kind === "pi-session-jsonl") threadRuntime = { ...threadRuntime, ...(quote.leafId ? { leafId: quote.leafId } : {}) };
	const heldNew = [...(heldLines?.lines.filter((line) => !givenItems.some((item: any) => String(item?.id ?? "") === line.id)) ?? []), ...(quote ? [quote.line] : [])];
	const joined = heldNew.length ? (existing ? [...givenItems, ...heldNew] : [...heldNew, ...givenItems]) : givenItems;
	const oneChat = oneChatOn(instance.agentId);
	// A page held open across a close still sends the items a closed segment holds: they never come back.
	const startItems = oneChat ? withoutClosedItems(instance.rootDir, threadId, joined) : joined;
	const thread: PersistentAgentThreadRecord = {
		schemaVersion: 1,
		threadId,
		agentId: instance.agentId,
		state,
		// "unknown" keeps what is known: the client's debounced and pagehide saves do not know the origin.
		origin: normalizePersistentAgentThreadOrigin(input.origin === undefined || input.origin === "unknown" ? existing?.origin ?? input.origin : input.origin),
		model,
		...(existing?.modelHistory ? { modelHistory: existing.modelHistory } : {}),
		...((existing ? existing.modelChosen : input.modelChosen) ? { modelChosen: true as const } : {}),
		runtime: threadRuntime,
		items: clearStaleStreamingMarks(
			// What an edit or a delete took out stays out, whatever copy this write brings.
			normalizePersistentAgentThreadItems(withAnsweredCards(withoutEditedAway(withoutDeleted(instance.agentId, threadId, withAcceptedCuts(cutsKey(instance.agentId, threadId), startItems)), editedAway), answeredCards), oneChat),
			(() => {
				const turn = getPersistentAgentActiveTurnState(instance.agentId, threadId);
				return turn.state === "running" || turn.state === "cancelling";
			})(),
		),
		...(pendingHandoffs.length ? { pendingHandoffs } : {}),
		...(editedAway.length ? { editedAway } : {}),
		...(removedHandoffs.length ? { removedHandoffs } : {}),
		...(answeredCards ? { answeredCards } : {}),
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(thread, null, 2) + "\n");
	// A cut between the write above and the hand-off left the held copy: the next save of the conversation holding the quote drops it.
	if (quote || thread.items.some(isQuoteLine)) heldQuoteTaken(instance.agentId);
	if (thread.items.some((item) => !isRoomChangeLine(item))) firstJobTaken(instance.agentId);
	if (heldLines?.lines.length) {
		heldLines.taken();
		tellHostOfRoomLines(instance.agentId, threadId, heldLines.lines);
	}
	tellHostOfPendingTransfers(instance.agentId, threadId, readConsultHandoffQueue(existing?.pendingHandoffs), pendingHandoffs);
	// The room moved on to another conversation while this one was being
	// written (a turn that landed after the switch, a late standby save):
	// the answer is kept in the conversation it belongs to and the pointer
	// stays where the person went, so the next message there is not refused.
	if (options.keepRuntimeIfMoved && existingRuntime.state !== "idle" && existingRuntime.activeThreadId !== threadId) {
		return { thread, runtime: existingRuntime };
	}
	const runtime = writePersistentAgentRuntimeState(instance.agentId, { state, activeThreadId: threadId, model }, { allowInFlightActiveThread: true, ...(options.allowInactiveProfileModel ? { allowInactiveProfileModel: true } : {}) });
	return { thread, runtime };
}

function readEditedAway(raw: unknown): string[] {
	return Array.isArray(raw) ? [...new Set(raw.filter((id): id is string => typeof id === "string" && id !== ""))] : [];
}

function withoutEditedAway(items: unknown[], editedAway: readonly string[]): unknown[] {
	if (editedAway.length === 0 || !Array.isArray(items)) return items;
	const gone = new Set(editedAway);
	return items.filter((item) => !gone.has(String((item as { id?: unknown } | null)?.id ?? "")));
}

/**
 * The blocks of answers taken back out, added to those the conversation keeps out for good, in the write that takes
 * them out: a page's save that still holds one never queues it again, however late it arrives. Unbounded, as
 * `editedAway` is: one per answer the person took out.
 */
function withRemovedHandoffs(existing: PersistentAgentThreadRecord, handoffIds: readonly string[]): { removedHandoffs?: string[] } {
	const removedHandoffs = readEditedAway([...(existing.removedHandoffs ?? []), ...handoffIds]);
	return removedHandoffs.length ? { removedHandoffs } : {};
}

/**
 * An edit of the last message took these items out: the conversation is
 * written without them, and keeps their ids so that every later write leaves
 * them out too, however many there were and however late an older copy
 * arrives. Only the items and that list change. Run twice, it writes the same
 * file. Another room's answer that joined is never among them: it stays for
 * the edited message to bring.
 */
export function removeEditedAwayItems(agentIdRaw: string, threadIdRaw: string, ids: readonly string[], options: { closedToo?: true } = {}): void {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId || ids.length === 0) return;
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	// `closedToo`: a failed message's question goes from a conversation the room moved on from too (Remember), never from
	// one Forget closed, whose words are erased whole.
	if (!existing || (existing.state === "closed" && (!options.closedToo || existing.closedReason === "memento"))) return;
	const editedAway = readEditedAway([...(existing.editedAway ?? []), ...ids]);
	const next: PersistentAgentThreadRecord = { ...existing, items: withoutEditedAway(existing.items, editedAway), editedAway, updatedAt: Date.now() };
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n");
}

/** The items without those a delete of messages took out (turn-pieces-store.ts `deleted`). */
function withoutDeleted(agentId: string, threadId: string, items: unknown[]): unknown[] {
	const deleted = readDeletedItemIds(agentId, threadId);
	return deleted.size && Array.isArray(items) ? items.filter((item) => !deleted.has(String((item as { id?: unknown } | null)?.id ?? ""))) : items;
}

/**
 * Takes what a delete of messages took out from the conversation's record, an earlier conversation read in place as a
 * part of the chat included. Never one Forget erased whole. Another room's answer that joined goes with its block, which
 * then waits for no message (as removeJoinedConsult takes it out), in the same write; so do `handoffs`, the blocks of
 * answers the delete took from any part. Run twice, it writes the same file.
 */
export function dropDeletedItems(agentIdRaw: string, threadIdRaw: string, handoffs: readonly string[] = []): void {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing || (existing.state === "closed" && existing.closedReason === "memento")) return;
	const items = withoutDeleted(instance.agentId, threadId, existing.items);
	const goneHandoffs = [...new Set([...existing.items.filter((item) => !items.includes(item)).flatMap((item) => joinedConsultOf(item)?.handoffId ?? []), ...handoffs])];
	const stored = readConsultHandoffQueue(existing.pendingHandoffs);
	const pendingHandoffs = stored.filter((block) => !goneHandoffs.includes(transferId(block)));
	const keptOut = new Set(existing.removedHandoffs ?? []);
	if (items.length === existing.items.length && pendingHandoffs.length === stored.length && goneHandoffs.every((id) => keptOut.has(id))) return;
	const { pendingHandoffs: _before, ...rest } = existing;
	const next: PersistentAgentThreadRecord = goneHandoffs.length ? { ...rest, items, ...withRemovedHandoffs(existing, goneHandoffs), ...(pendingHandoffs.length ? { pendingHandoffs } : {}), updatedAt: Date.now() } : { ...existing, items, updatedAt: Date.now() };
	writeFileAtomic(instance.runtimeThreadPath(threadId), JSON.stringify(next, null, 2) + "\n");
	if (goneHandoffs.length) tellHostOfPendingTransfers(instance.agentId, threadId, stored, pendingHandoffs);
}

/** A consult item the server joined into the conversation (joinConsultAnswer): its handoff block's name rides on it. */
export function joinedConsultOf(item: unknown): { id: string; consultId: string; handoffId: string } | null {
	const read = item as { kind?: unknown; id?: unknown; consultId?: unknown; joined?: unknown; handoffId?: unknown } | null;
	if (read?.kind !== "consult" || read.joined !== true || typeof read.id !== "string" || typeof read.consultId !== "string" || typeof read.handoffId !== "string") return null;
	return { id: read.id, consultId: read.consultId, handoffId: read.handoffId };
}

export type ConsultJoin = { joined: true; pendingHandoffs: string[] } | { joined: false; reason: "missing" | "already" | "full" };

/**
 * On the desktop, another room's whole answer joins the conversation: its item, and its block for the next message,
 * in one write (temporary file, then rename). Keyed by the item's id: one already there, or taken out, writes nothing,
 * and a block a message already carried is not queued again, so a repeat changes nothing. A queue already full, or a
 * conversation that is gone or closed, refuses it whole.
 */
export function joinConsultAnswer(agentIdRaw: string, threadIdRaw: string, join: { item: { readonly id: string }; block: string }): ConsultJoin {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return { joined: false, reason: "missing" };
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing || existing.state === "closed") return { joined: false, reason: "missing" };
	const id = join.item.id;
	if (existing.items.some((item) => String((item as { id?: unknown } | null)?.id ?? "") === id) || (existing.editedAway ?? []).includes(id)) return { joined: false, reason: "already" };
	const stored = readConsultHandoffQueue(existing.pendingHandoffs);
	const handoffId = transferId(join.block);
	const queued = stored.includes(join.block) || readTakenTransfers(instance.agentId, threadId).has(handoffId);
	let pendingHandoffs: string[];
	try {
		pendingHandoffs = queued ? stored : validateConsultHandoffQueue([...stored, join.block]);
	} catch {
		return { joined: false, reason: "full" };
	}
	const item = { ...join.item, joined: true, handoffId };
	const next: PersistentAgentThreadRecord = { ...existing, items: normalizePersistentAgentThreadItems([...existing.items, item], oneChatOn(instance.agentId)), ...(pendingHandoffs.length ? { pendingHandoffs } : {}), updatedAt: Date.now() };
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n");
	tellHostOfPendingTransfers(instance.agentId, threadId, stored, pendingHandoffs);
	return { joined: true, pendingHandoffs };
}

/**
 * The person takes a joined answer back out before any message brought it to this chat's model: its item goes, for
 * good (as an edit's do: every later write leaves it out), and its block leaves the queue, in one write. One whose
 * block a message already carried stays, as does anything the server did not join: null, nothing written.
 * `held`: as for settleCarriedTransfers. What the session file holds is settled first, also when the turn that sent it
 * could not settle it; a session file that can't be read, or a record that can't be written, refuses: it throws.
 */
export function removeJoinedConsult(agentIdRaw: string, threadIdRaw: string, consultId: string, claimed: readonly string[] = [], held?: { sessionEntries: readonly unknown[] }): { pendingHandoffs: string[] } | null {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId || !consultId) return null;
	settleCarriedTransfers(instance.agentId, threadId, held, { unreadRefuses: true });
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing || existing.state === "closed") return null;
	const joined = existing.items.map(joinedConsultOf).find((each) => each?.consultId === consultId);
	if (!joined) return null;
	const stored = readConsultHandoffQueue(existing.pendingHandoffs);
	// A block a sent message carries is on its way, as a taken one is: the person sent it with the answer on screen.
	if (claimed.some((block) => transferId(block) === joined.handoffId)) return null;
	const pendingHandoffs = stored.filter((block) => transferId(block) !== joined.handoffId);
	if (pendingHandoffs.length === stored.length) return null;
	const editedAway = readEditedAway([...(existing.editedAway ?? []), joined.id]);
	const { pendingHandoffs: _before, ...rest } = existing;
	const next: PersistentAgentThreadRecord = { ...rest, items: withoutEditedAway(existing.items, editedAway), editedAway, ...withRemovedHandoffs(existing, [joined.handoffId]), ...(pendingHandoffs.length ? { pendingHandoffs } : {}), updatedAt: Date.now() };
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n");
	tellHostOfPendingTransfers(instance.agentId, threadId, stored, pendingHandoffs);
	return { pendingHandoffs };
}

/**
 * How many answered cards a conversation keeps beyond those it holds: the newest, since a card's save can come after
 * its answer. A card the conversation holds keeps its closing for as long as it is there: a card a member's page saved
 * unanswered reads as answered from that closing alone.
 */
const ANSWERED_CARDS_KEPT = 100;

function readAnsweredCards(raw: unknown): Record<string, CardClosing> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	return Object.fromEntries(Object.entries(raw).flatMap(([id, closing]): Array<[string, CardClosing]> => {
		const read = id === "" ? undefined : readCardClosing(closing);
		return read ? [[id, read]] : [];
	}));
}

/** The answered cards a write keeps: every one whose card the items hold, and the newest ANSWERED_CARDS_KEPT. */
function answeredCardsKept(answered: Record<string, CardClosing>, items: readonly unknown[]): Record<string, CardClosing> {
	const held = new Set(items.flatMap((item) => {
		const card = item as { kind?: unknown; requestId?: unknown } | null;
		return card?.kind === "approval" && typeof card.requestId === "string" ? [card.requestId] : [];
	}));
	const entries = Object.entries(answered);
	const newest = new Set(entries.slice(-ANSWERED_CARDS_KEPT).map(([id]) => id));
	return Object.fromEntries(entries.filter(([id]) => held.has(id) || newest.has(id)));
}

/**
 * A shared server's card closed as answered or chosen: the conversation keeps
 * how it closed by request id and writes it on the card now and in every later
 * write. Only the items and that list change. Run twice, it writes the same
 * file. A conversation not yet written keeps nothing.
 */
export function keepAnsweredCard(agentIdRaw: string, threadIdRaw: string, requestId: string, closing: CardClosing): void {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId || !requestId) return;
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing || existing.state === "closed") return;
	const { [requestId]: _earlier, ...others } = existing.answeredCards ?? {};
	const answeredCards = answeredCardsKept({ ...others, [requestId]: closing }, existing.items);
	const next: PersistentAgentThreadRecord = { ...existing, items: withAnsweredCards(existing.items, answeredCards), answeredCards, updatedAt: Date.now() };
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n");
}

function withAcceptedCuts<T>(key: string, items: T): T {
	const cuts = acceptedAnswerCuts.get(key);
	return cuts?.size && Array.isArray(items) ? applyCuts(items, cuts).items as T : items;
}

/**
 * Consult MR-5 hardening: clear the pending-transfer queue the instant a prompt
 * consumes it. The client prepends any queued handoff blocks to the outgoing
 * prompt text, so the moment the WS prompt handler receives a prompt the queue
 * is logically consumed — clearing it here, in the same handler, makes consume
 * and clear atomic server-side. Without this the clear rode a separate debounced
 * client PUT, so a crash (or a reordered client save) between the two could leave
 * an already-sent block queued to be injected into the room's context a second
 * time. No-op when the queue is already empty; only the `pendingHandoffs` field
 * is touched — items, state, model, and runtime are preserved verbatim.
 */
export function clearPersistentAgentThreadPendingHandoffs(agentIdRaw: string, threadIdRaw: string): void {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing || !existing.pendingHandoffs || existing.pendingHandoffs.length === 0) return;
	const { pendingHandoffs: _consumed, ...rest } = existing;
	const cleared: PersistentAgentThreadRecord = { ...rest, updatedAt: Date.now() };
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(cleared, null, 2) + "\n");
	tellHostOfPendingTransfers(instance.agentId, threadId, existing.pendingHandoffs, []);
}

/** How many taken transfers a conversation remembers: far more than one queue holds. */
const TAKEN_TRANSFERS_KEPT = 200;

/**
 * The blocks no message of this conversation has carried yet and the person did not take out, in their order; what is
 * not a block stays, for the write's check to refuse.
 */
export function untakenTransfers<T>(agentId: string, threadId: string, blocks: readonly T[]): T[] {
	const taken = readTakenTransfers(agentId, threadId);
	const removed = new Set(getPersistentAgentThread(agentId, threadId)?.removedHandoffs ?? []);
	return blocks.filter((block) => typeof block !== "string" || (!taken.has(transferId(block)) && !removed.has(transferId(block))));
}

/**
 * On a shared server, the transfers one message carries, taken in one step: the stored queue, then those the page
 * lists that the queue lacks and no message carried (its own, not saved yet). They are recorded as taken before the
 * queue clears, so a page that names one again, in a save or a message, never sends it a second time. The stored
 * queue is carried whole, and the page's own join it first: a kill before the queue clears leaves every one of them
 * queued for the next message, recorded or not.
 */
export function takePendingTransfersForMessage(agentIdRaw: string, threadIdRaw: string, listed: unknown): string[] {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return [];
	const stored = readConsultHandoffQueue(getPersistentAgentThread(instance.agentId, threadId)?.pendingHandoffs);
	const own = untakenTransfers(instance.agentId, threadId, readConsultHandoffQueue(listed).filter((block) => !stored.includes(block)));
	for (const block of own) appendPersistentAgentThreadPendingHandoff(instance.agentId, threadId, block);
	const carried = [...stored, ...own];
	addTakenTransfers(instance.agentId, threadId, carried, TAKEN_TRANSFERS_KEPT);
	clearPersistentAgentThreadPendingHandoffs(instance.agentId, threadId);
	return carried;
}

/** The blocks each user message among these session entries carried. */
function carriersIn(entries: readonly unknown[]): string[][] {
	const carriers: string[][] = [];
	for (const entry of entries as any[]) {
		if (entry?.type !== "message" || entry.message?.role !== "user") continue;
		const content = entry.message.content;
		const said = typeof content === "string" ? content : Array.isArray(content) ? content.map((part: any) => (part?.type === "text" && typeof part.text === "string" ? part.text : "")).join("\n") : "";
		const blocks = [...consultHandoffBlocksIn(said), ...specialistHandoffBlocksIn(said)];
		if (blocks.length) carriers.push(blocks);
	}
	return carriers;
}

/**
 * The blocks each saved user message in a conversation's session file carried, read back from the file, every branch
 * included. A line that does not parse (a write cut short) is not saved, as the runtime's own reading skips it. Null when
 * the file can't be read.
 */
function savedCarriers(file: string): string[][] | null {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : null;
	}
	const entries: unknown[] = [];
	for (const line of text.split("\n")) {
		if (!line.includes("[CONSULT HANDOFF FROM @") && !line.includes("[SPECIALIST RESULT: ")) continue;
		try { entries.push(JSON.parse(line)); } catch {}
	}
	return carriersIn(entries);
}

/**
 * On the desktop, the answers a saved message carried, on any branch, as its session file holds them: recorded as taken
 * and out of the queue, by name, so none waits for a message or shows a Remove once the model has it. One whose message
 * was never saved (a refusal, a failure before the save, a kill) stays waiting, in its place. Run twice, it writes nothing
 * new. Whether the queue changed. `held`: the entries of a session no file keeps (an older conversation, whose answers its
 * items carry over a restart, persistent-agent-transcript.ts), counted as they stand. `unreadRefuses`: a session file
 * that can't be read throws instead of counting as one with no message carrying an answer.
 */
export function settleCarriedTransfers(agentIdRaw: string, threadIdRaw: string, held?: { sessionEntries: readonly unknown[] }, options: { unreadRefuses?: boolean } = {}): boolean {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return false;
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	// A message carries only answers that wait (a page's own join the queue first, claimTransfersForMessage): with none
	// waiting there is nothing to settle, and the session file is not read.
	const stored = readConsultHandoffQueue(existing?.pendingHandoffs);
	if (!existing || !stored.length) return false;
	// The file the conversation goes on in: after a segment close, the seeded one its record names.
	const live = existing.runtime.kind === "pi-session-jsonl" ? instance.resolveRootRelativePath(existing.runtime.sessionFileRelPath, "persistent-agent Pi session path") : instance.runtimePiSessionPath(threadId);
	const carriers = held ? carriersIn(held.sessionEntries) : savedCarriers(live);
	if (!carriers && options.unreadRefuses) throw new Error("the conversation's session file could not be read");
	const carried = carriers?.flat() ?? [];
	if (!carried.length) return false;
	const taken = readTakenTransfers(instance.agentId, threadId);
	const fresh = carried.filter((block) => !taken.has(transferId(block)));
	if (fresh.length) addTakenTransfers(instance.agentId, threadId, fresh, TAKEN_TRANSFERS_KEPT);
	if (existing.state === "closed") return false;
	const carriedIds = new Set(carried.map(transferId));
	const pendingHandoffs = stored.filter((block) => !carriedIds.has(transferId(block)));
	if (pendingHandoffs.length === stored.length) return false;
	const { pendingHandoffs: _before, ...rest } = existing;
	const next: PersistentAgentThreadRecord = { ...rest, ...(pendingHandoffs.length ? { pendingHandoffs } : {}), updatedAt: Date.now() };
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n");
	tellHostOfPendingTransfers(instance.agentId, threadId, stored, pendingHandoffs);
	return true;
}

/**
 * On the desktop, the transfers a person's message brings: the stored queue, with the page's own listed ones not yet
 * stored or carried added to it, once those a saved message carried have left it. They stay in the queue until the
 * session file holds the message (settleCarriedTransfers), so a message refused or lost before then leaves them for the
 * next one. A saved message that carried one is never taken off the path the next message continues: an edit or a Try
 * again is offered only for a message with no answer in front of it (typedMessageText, edit-last-message.ts).
 */
export function claimTransfersForMessage(agentIdRaw: string, threadIdRaw: string, listed: unknown): string[] {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return [];
	settleCarriedTransfers(instance.agentId, threadId);
	const stored = readConsultHandoffQueue(getPersistentAgentThread(instance.agentId, threadId)?.pendingHandoffs);
	const own = untakenTransfers(instance.agentId, threadId, readConsultHandoffQueue(listed).filter((block) => !stored.includes(block)));
	for (const block of own) appendPersistentAgentThreadPendingHandoff(instance.agentId, threadId, block);
	return [...stored, ...own];
}

/**
 * Whether a follow-up @ question re-feeds an answer (as the page holds it) that joined this conversation kept out of
 * learning, alone or in its stack: the follow-up's answer may repeat its words, so it joins kept out too.
 */
export function refeedsKeptOutAnswer(agentIdRaw: string, threadIdRaw: string, answers: readonly string[]): boolean {
	const refed = new Set(answers.map((answer) => answer.trim()).filter(Boolean));
	if (!refed.size) return false;
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return false;
	const items = getPersistentAgentThread(createPersistentAgentInstance(agentIdRaw).agentId, threadId)?.items ?? [];
	return items.some((item) => {
		const kept = item as { keptOut?: unknown; answer?: unknown; exchanges?: unknown } | null;
		if (kept?.keptOut !== true || !joinedConsultOf(item)) return false;
		const stack = Array.isArray(kept.exchanges) ? kept.exchanges.map((exchange) => (exchange as { answer?: unknown } | null)?.answer) : [];
		return [kept.answer, ...stack].some((answer) => typeof answer === "string" && refed.has(answer.trim()));
	});
}

/** The answers the server joined that a conversation's items hold, as the page shows them. */
export function joinedConsultItems(items: readonly unknown[] | undefined): unknown[] {
	return (items ?? []).filter((item) => joinedConsultOf(item) !== null);
}

/**
 * The handoff flip (revise-in-place slice): a finished specialist task
 * announces itself by enqueuing its slimmed §2.2 block on the pending-transfer
 * queue, where it rides the user's NEXT prompt — no click, no interruption
 * (exactly how transferred consults are delivered; the click was the only
 * part that retired). Append-one with the queue's own validation as the gate:
 * a full queue (or an over-cap block) refuses rather than evicting a block the
 * user explicitly transferred — honest degradation, because the manifest still
 * lists the file either way. Returns whether the block is now queued, so the
 * caller only mirrors it to a live client when it is truly persisted. A
 * missing or closed thread refuses: closed threads are immutable history.
 */
export function appendPersistentAgentThreadPendingHandoff(agentIdRaw: string, threadIdRaw: string, block: string): boolean {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return false;
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing || existing.state === "closed") return false;
	let pendingHandoffs: string[];
	try {
		pendingHandoffs = validateConsultHandoffQueue([...(existing.pendingHandoffs ?? []), block]);
	} catch {
		return false;
	}
	const next: PersistentAgentThreadRecord = { ...existing, pendingHandoffs, updatedAt: Date.now() };
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(next, null, 2) + "\n");
	tellHostOfPendingTransfers(instance.agentId, threadId, existing.pendingHandoffs ?? [], pendingHandoffs);
	return true;
}

/**
 * The lines a conversation closing with Remember hands on to the next one (lineCarriesOn): held before the close is
 * written, so a cut between the two leaves them held, never lost; the held file keeps one of each id.
 */
function carryLinesOn(runtimeDir: string, items: readonly unknown[]): void {
	const lines = (items as ThreadItem[]).filter(lineCarriesOn);
	if (lines.length) holdRoomLines(runtimeDir, lines);
}

export function closePersistentAgentThreadForCheckpoint(agentIdRaw: string, threadIdRaw: string, checkpointIdRaw: string, closedAtRaw: number = Date.now()): PersistentAgentThreadRecord {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const checkpointId = safePersistentAgentEventRecordId(checkpointIdRaw, "checkpoint id");
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing) throw new Error(`persistent-agent thread not found: ${threadId}`);
	const closedAt = Number.isFinite(closedAtRaw) && closedAtRaw > 0 ? Math.floor(closedAtRaw) : Date.now();
	const thread: PersistentAgentThreadRecord = {
		...existing,
		state: "closed",
		closedReason: "checkpoint",
		closedAt,
		closedByCheckpointId: checkpointId,
		updatedAt: closedAt,
	};
	carryLinesOn(instance.runtimeDir(), existing.items);
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(thread, null, 2) + "\n");
	return thread;
}

export function closePersistentAgentThreadForMemento(agentIdRaw: string, threadIdRaw: string, mementoIdRaw: string, closedAtRaw: number = Date.now()): PersistentAgentThreadRecord {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const mementoId = safePersistentAgentEventRecordId(mementoIdRaw, "memento id");
	const existing = getPersistentAgentThread(instance.agentId, threadId);
	if (!existing) throw new Error(`persistent-agent thread not found: ${threadId}`);
	if (existing.state === "closed") throw new Error(`persistent-agent thread is already closed and non-resumable: ${threadId}`);
	const closedAt = Number.isFinite(closedAtRaw) && closedAtRaw > 0 ? Math.floor(closedAtRaw) : Date.now();
	const thread: PersistentAgentThreadRecord = {
		...existing,
		state: "closed",
		closedReason: "memento",
		closedAt,
		closedByMementoId: mementoId,
		updatedAt: closedAt,
	};
	carryLinesOn(instance.runtimeDir(), existing.items);
	const file = instance.runtimeThreadPath(threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify(thread, null, 2) + "\n");
	return thread;
}

export function deletePersistentAgentThread(agentIdRaw: string, threadIdRaw: string): { ok: true; runtime: PersistentAgentRuntimeState } {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const existingRuntime = getPersistentAgentRuntimeState(instance.agentId);
	if (existingRuntime.activeThreadId === threadId) assertPersistentAgentThreadNotInFlight(instance.agentId, threadId);
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	// One with closed parts of its own is never empty, and this removes only the first part's files.
	assertNothingToKeep(instance, threadId, thread?.items ?? []);
	const file = instance.runtimeThreadPath(threadId);
	// An empty conversation's lines about changes to the room wait for the next one, as a discarded one's do; a quote
	// goes with the session that holds it.
	const lines = thread && !threadHasUserVisibleTurns(thread.items) ? (thread.items as ThreadItem[]).filter((item) => isRoomChangeLine(item) && !isQuoteLine(item)) : [];
	if (lines.length) holdRoomLines(instance.runtimeDir(), lines.map((line) => ({ ...line, from: threadId })));
	// The transcript goes with the record, unless a Remember closed it: search reads it.
	if (thread?.closedReason !== "checkpoint") for (const transcript of [instance.runtimePiSessionPath(threadId), instance.runtimeBootPromptSnapshotPath(threadId)]) fs.rmSync(transcript, { force: true });
	if (fs.existsSync(file)) fs.unlinkSync(file);
	for (const held of [...heldMessageFiles(instance.rootDir, threadId), ...turnPieceFiles(instance.rootDir, threadId)]) fs.rmSync(held, { force: true });
	const runtime = existingRuntime.activeThreadId === threadId ? writePersistentAgentRuntimeState(instance.agentId, { state: "idle" }, { allowInFlightActiveThread: true }) : existingRuntime;
	return { ok: true, runtime };
}

export function discardEmptyPreparedBoundaryThread(agentIdRaw: string, threadIdRaw: string): { ok: true; discarded: true; threadId: string; boundary: PersistentAgentRuntimeBoundaryReason; runtime: PersistentAgentRuntimeState } {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const runtime = getPersistentAgentRuntimeState(instance.agentId);
	if ((runtime.state !== "active" && runtime.state !== "standby") || runtime.activeThreadId !== threadId) {
		const error = new Error("empty prepared boundary retirement requires the current activeThread");
		(error as any).statusCode = 409;
		throw error;
	}
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed") {
		const error = new Error("empty prepared boundary retirement target is missing or closed");
		(error as any).statusCode = 409;
		throw error;
	}
	assertNothingToKeep(instance, threadId, thread.items);
	const boundary = thread.origin === "checkpoint" || thread.threadId.startsWith("postcp_")
		? "checkpoint"
		: thread.origin === "memento" || thread.threadId.startsWith("postmem_")
			? "memento"
			: null;
	if (!boundary) {
		const error = new Error("retiring an empty prepared conversation requires a checkpoint or forget boundary");
		(error as any).statusCode = 409;
		throw error;
	}
	assertPersistentAgentThreadNotInFlight(instance.agentId, threadId);
	// Lines about changes to the room wait for the next conversation, marked with this one so a cut never shows them twice.
	const lines = (thread.items as ThreadItem[]).filter(isRoomChangeLine);
	if (lines.length) holdRoomLines(instance.runtimeDir(), lines.map((line) => ({ ...line, from: threadId })));
	const file = instance.runtimeThreadPath(threadId);
	for (const transcript of [instance.runtimePiSessionPath(threadId), instance.runtimeBootPromptSnapshotPath(threadId)]) fs.rmSync(transcript, { force: true });
	if (fs.existsSync(file)) fs.unlinkSync(file);
	const nextRuntime = writePersistentAgentRuntimeState(instance.agentId, { state: "idle" }, { allowInFlightActiveThread: true });
	return { ok: true, discarded: true, threadId, boundary, runtime: nextRuntime };
}

// Another room's answer the conversation took in counts as what the person read: a chat holding only that stays.
function threadHasUserVisibleTurns(items: unknown[]): boolean {
	return items.some((item: any) => {
		const kind = item?.kind;
		if (kind === "consult") return typeof item?.answer === "string" && item.answer.trim().length > 0;
		if (kind !== "user" && kind !== "assistant") return false;
		return typeof item?.text === "string" && item.text.trim().length > 0;
	});
}

/**
 * Refuses clearing a conversation away as empty while it holds a turn of the person's or the model's: on screen, in its
 * session file (sessionFileHasTurns), or in a part a close set aside. Both ways a leave clears one away ask this (the
 * delete, and the retirement after a Remember or a Forget): a leave sent while it looked empty may arrive after a turn
 * reached its session file and before its items were saved. Refused with the code a conversation keeping held messages
 * has: the page keeps the conversation for either.
 */
function assertNothingToKeep(instance: PersistentAgentInstance, threadId: string, items: unknown[]): void {
	if (threadHasUserVisibleTurns(items) || sessionFileHasTurns(instance.runtimePiSessionPath(threadId)) || hasOwnClosedParts(instance.rootDir, threadId)) {
		throw Object.assign(new Error("This conversation has messages, so it stays."), { statusCode: 409, code: KEEPS_MESSAGES_CODE });
	}
}

/**
 * Whether a session file holds a message of the person's or the model's, on the path the conversation reopens on or off
 * it: a step back (failed-prompt-step-back.ts) leaves the message it stepped back from in the file, its words with it.
 * A missing file holds none; one that can't be read, or a line that can't be, counts as holding one. Not
 * piSessionHasNoMessages: it counts a missing file and the room's own notes too, which an empty conversation may have.
 */
function sessionFileHasTurns(file: string): boolean {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "ENOENT";
	}
	return text.split(/\r?\n/).some((line) => {
		if (!line.trim()) return false;
		try {
			const entry = JSON.parse(line);
			return entry?.type === "message" && (entry.message?.role === "user" || entry.message?.role === "assistant");
		} catch {
			return true;
		}
	});
}

/** `read` is handed the conversation's record as it was read here, so a caller that needs more of it reads no file again. */
function activeThreadSummaryForRuntime(agentId: PersistentAgentId, runtime: PersistentAgentRuntimeState, read?: (thread: PersistentAgentThreadRecord) => void): PersistentAgentActiveThreadSummary | null {
	if ((runtime.state !== "active" && runtime.state !== "standby") || !runtime.activeThreadId) return null;
	try {
		const thread = getPersistentAgentThread(agentId, runtime.activeThreadId);
		if (!thread || thread.state === "closed") return null;
		read?.(thread);
		const hasUserVisibleTurns = threadHasUserVisibleTurns(thread.items) || hasOwnClosedParts(createPersistentAgentInstance(agentId).rootDir, thread.threadId);
		const preparedByBoundary = !hasUserVisibleTurns && (thread.origin === "checkpoint" || thread.origin === "memento") ? thread.origin : null;
		const activeTurn = getPersistentAgentActiveTurnState(agentId, thread.threadId);
		const inFlight = activeTurn.state === "running" || activeTurn.state === "cancelling";
		return {
			threadId: thread.threadId,
			state: thread.state,
			origin: thread.origin,
			runtime: thread.runtime,
			itemCount: thread.items.length,
			hasUserVisibleTurns,
			hasUserMessage: hasUserMessage(thread.items),
			preparedByBoundary,
			preparedByCheckpoint: preparedByBoundary === "checkpoint",
			followsConversationPick: !hasUserVisibleTurns && !inFlight && !thread.modelChosen && thread.runtime.kind === "pi-session-jsonl" && piSessionHasNoMessages(agentId, thread.runtime),
			model: { provider: thread.model.provider, model: thread.model.model },
			activeTurn,
			inFlight,
			working: activeTurn.state === "running",
			cancelling: activeTurn.state === "cancelling",
		};
	} catch {
		return null;
	}
}

/** True when the Pi session file holds no conversation entries yet (only its header and bookkeeping). */
function piSessionHasNoMessages(agentIdRaw: string, runtime: PersistentAgentPiSessionJsonlThreadRuntime): boolean {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const file = instance.resolveRootRelativePath(runtime.sessionFileRelPath, "persistent-agent Pi session path");
	if (!fs.existsSync(file)) return false;
	for (const line of fs.readFileSync(file, "utf-8").split(/\r?\n/)) {
		if (!line.trim()) continue;
		try {
			const entry = JSON.parse(line);
			if (entry?.type === "message" || entry?.type === "compaction" || entry?.type === "branch_summary" || entry?.type === "custom_message") return false;
		} catch {
			return false;
		}
	}
	return true;
}

export { activeThreadSummaryForRuntime, normalizeL1bSourceFingerprint, normalizePersistentAgentRuntimeString, normalizePersistentAgentThreadRecord, normalizeSha256Hex, piSessionHasNoMessages, threadHasUserVisibleTurns };
