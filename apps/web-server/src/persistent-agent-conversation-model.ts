import crypto from "node:crypto";
import fs from "node:fs";
import { estimateTokensFromChars, estimateTokens } from "./token-estimate.js";
import path from "node:path";
import { SessionManager } from "@exxeta/exxperts-runtime";
import { persistentAgentModelLocksEqual } from "./persistent-agent-ai-profiles.js";
import { persistentRoomRuntimeCwdForEffectiveWorkspacePolicy, resolvePersistentRoomEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import { REPO_ROOT } from "./server-install-root.js";
import { parsePersistentRoomInstructionsLayerFingerprint } from "./persistent-room-instructions-text.js";
import type { PersistentAgentModelLock, PersistentAgentPiSessionJsonlThreadRuntime, PersistentAgentThreadRecord } from "./persistent-agent-types.js";
import type { L1bSourceFingerprint } from "./persistent-agent-memory-types.js";
import type { RoomChange } from "./thread-items-by-id.js";
import { assertPersistentAgentThreadNotInFlight, createPersistentAgentInstance, ensureDir, getPersistentAgentActiveTurnState, getPersistentAgentRuntimeState, persistentAgentConflictError, safeRuntimeThreadId, writeFileAtomic } from "./persistent-agent-store.js";
import { getPersistentAgentThread, piSessionHasNoMessages, threadHasUserVisibleTurns, writePersistentAgentRuntimeState } from "./persistent-agent-threads.js";
import { assertNoRememberGeneration } from "./persistent-agent-turns.js";
import { SWITCH_WHILE_ANSWERING_MESSAGE } from "./room-live-sessions.js";
import { isLinkedRoomId } from "./room-content-source.js";
import { memorySwitchChangedAt } from "./memory-switch.js";
import { isSharedServer } from "./server-hooks.js";
import { buildPersistentAgentBootContext, type PersistentAgentBootFit, buildPersistentAgentPiSessionJsonlThreadRuntime, type CreatePersistentAgentPiSessionJsonlThreadRuntimeInput, emptyPersistentAgentThread, fingerprintPersistentAgentBootContextL1b, persistentAgentPiSessionJsonlPaths, writePersistentAgentBootPromptSnapshot } from "./persistent-agent-boot.js";

export interface PersistentAgentBootSnapshotRefresh {
	thread: PersistentAgentThreadRecord;
	/** Set when the snapshot was rebuilt: the memory fingerprints it moved between, and how many notes it leaves out to fit the model. */
	rebuilt: { before: L1bSourceFingerprint; after: L1bSourceFingerprint; notesCut: number } | null;
}

/**
 * A prepared conversation (the fresh thread Remember or Forget leaves behind)
 * boots from a frozen prompt snapshot that carries the room's memory as it
 * was when the thread was prepared. While nobody has said anything in it yet,
 * that freeze protects nothing: when the memory has moved on since (Memorize,
 * Review, a rename, a hand edit), the snapshot is rebuilt in place from the
 * memory as it is now, under the same thread id and runtime paths, and the
 * record's fingerprints follow so the next bind finds nothing to do. A thread
 * with anything in it (a message in the transcript or in the Pi session, or a
 * turn in flight) keeps its snapshot frozen, by design. Call it with the room
 * held (the bind path holds the room lock).
 *
 * Order matters for a crash mid-way: the snapshot is replaced atomically
 * first, then the record. A crash between the two leaves the record's old
 * fingerprint behind, which still differs from the memory, so the next bind
 * simply rebuilds again.
 */
export function refreshEmptyPersistentAgentThreadBootSnapshot(agentIdRaw: string, threadIdRaw: string, fit: PersistentAgentBootFit = {}): PersistentAgentBootSnapshotRefresh | null {
	return refreshBootSnapshot(agentIdRaw, threadIdRaw, false, fit);
}

/**
 * A linked room's conversation (room-content-source.ts) reads the memory of
 * the room it is linked to as it is at each message, turns or none: its
 * snapshot is rebuilt the same way whenever that memory moved, never while a
 * turn runs. The caller then rebinds its session on the new snapshot. Null
 * for any other room.
 */
export function refreshLinkedPersistentAgentThreadBootSnapshot(agentIdRaw: string, threadIdRaw: string, fit: PersistentAgentBootFit = {}): PersistentAgentBootSnapshotRefresh | null {
	return isLinkedRoomId(String(agentIdRaw ?? "").trim()) ? refreshBootSnapshot(agentIdRaw, threadIdRaw, true, fit) : null;
}

/**
 * On the desktop, a conversation whose start text was written before the room's Memory switch last moved is rebuilt
 * in place, turns or none, so its rules say what is now true (persistent-agent-constitution.ts memoryRulesFor), and so
 * is one whose rebuild a kill cut between the start text and its record. Never while a turn runs. Null where nothing is owed.
 */
export function refreshPersistentAgentThreadForMemorySwitch(agentIdRaw: string, threadIdRaw: string, fit: PersistentAgentBootFit = {}): PersistentAgentBootSnapshotRefresh | null {
	if (isSharedServer()) return null;
	const instance = createPersistentAgentInstance(agentIdRaw);
	const changedAt = memorySwitchChangedAt(instance.agentId);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!changedAt || !threadId) return null;
	const runtime = getPersistentAgentThread(instance.agentId, threadId)?.runtime;
	if (runtime?.kind !== "pi-session-jsonl") return null;
	let writtenAt: number;
	let committed: boolean;
	try {
		const snapshot = instance.resolveRootRelativePath(runtime.bootPromptSnapshotRelPath, "persistent-agent boot prompt snapshot path");
		writtenAt = fs.statSync(snapshot).mtimeMs;
		// The record's hash commits the start text: a kill between the two writes leaves a newer text the record doesn't name.
		committed = crypto.createHash("sha256").update(fs.readFileSync(snapshot, "utf-8"), "utf-8").digest("hex") === runtime.bootPromptSha256;
	} catch {
		return null;
	}
	return writtenAt < changedAt.getTime() || !committed ? refreshBootSnapshot(instance.agentId, threadId, true, fit, true) : null;
}

// When a forget in a conversation last took notes out (persistent-room-forget-tool.ts): one file per conversation.
function forgetMovedFile(agentIdRaw: string, threadId: string): string {
	return forgetMovedFileIn(createPersistentAgentInstance(agentIdRaw).runtimeDir(), threadId);
}
const forgetMovedFileIn = (runtimeDir: string, threadId: string): string => path.join(runtimeDir, "forgets", `${threadId}.json`);

/**
 * Drops the start text a chat of a room not yet in place names: the app makes its own before the chat's next message, as
 * after a forget. Changes the record given; false where that names another place than the one for start texts.
 */
export function dropStartText(roomDir: string, threadId: string, runtime: { kind?: unknown; bootPromptSnapshotRelPath?: unknown; bootPromptSha256?: unknown } | undefined): boolean {
	if (runtime?.kind !== "pi-session-jsonl") return true;
	const place = String(runtime.bootPromptSnapshotRelPath);
	if (!/^runtime\/pi-sessions\/[^/\\]+\.boot-prompt\.txt$/.test(place)) return false;
	const file = path.join(roomDir, place), moved = forgetMovedFileIn(path.join(roomDir, "runtime"), threadId);
	for (const each of [file, moved]) ensureDir(path.dirname(each));
	fs.writeFileSync(file, "", { mode: 0o600 });
	// Older than the notes too, by which a task's run knows to read them as they are now.
	fs.utimesSync(file, 0, 0);
	runtime.bootPromptSha256 = crypto.createHash("sha256").update("").digest("hex");
	writeFileAtomic(moved, JSON.stringify({ schemaVersion: 1, movedAt: new Date().toISOString() }) + "\n");
	return true;
}

/** Written before a forget's move, so a kill after the move still leaves it: the conversation's start text is rebuilt before its next message. */
export function noteForgetMoved(agentIdRaw: string, threadIdRaw: string, at = new Date()): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	const file = forgetMovedFile(agentIdRaw, threadId);
	ensureDir(path.dirname(file));
	writeFileAtomic(file, JSON.stringify({ schemaVersion: 1, movedAt: at.toISOString() }) + "\n");
}

// What changed in memory that a conversation's chat says otherwise, to tell the model with the next message there
// (cut-answer-note.ts withMemoryChanged): one file per change, named by its key's hash, so a change written while a
// message takes the ones before it is never lost, and the same change written twice is one. It holds note ids, never
// words: a note deleted again before the message leaves nothing of itself here, and is not told.
function memoryToTellDir(agentIdRaw: string, threadId: string): string {
	return path.join(createPersistentAgentInstance(agentIdRaw).runtimeDir(), "memory-to-tell", threadId);
}
const memoryToTellName = (key: string): string => `${crypto.createHash("sha256").update(key, "utf-8").digest("hex").slice(0, 32)}.json`;

/**
 * A change in memory owed to a conversation: the ids of the notes an Undo there brought back, of the notes she added or
 * reworded by hand, that she changed it by hand in a way no note names (an Undo in History), or where the Memory switch
 * now stands. `file` is its name, for memoryTold.
 */
export interface MemoryToTell { readonly file: string; readonly at: string; readonly back: readonly string[]; readonly byHand?: readonly string[]; readonly changedByHand?: true; readonly switched?: boolean }

// One file for the switch: only where it stands last is told.
const SWITCH_KEY = "memory-switch";

/**
 * Notes an Undo under a forget's answer brought back: the conversation's start text is rebuilt before its next message,
 * which also tells the model they are back. `key` is the Undo's (the answer's row key).
 */
export function noteMemoryBack(agentIdRaw: string, threadIdRaw: string, key: string, back: readonly string[] /* note ids */, at = new Date()): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId || back.length === 0) return;
	noteForgetMoved(agentIdRaw, threadId, at);
	const dir = memoryToTellDir(agentIdRaw, threadId);
	ensureDir(dir);
	writeFileAtomic(path.join(dir, memoryToTellName(key)), JSON.stringify({ schemaVersion: 1, at: at.toISOString(), back }) + "\n");
}

/**
 * The Memory switch moved while the conversation was open: its next message tells the model where it stands, unless it
 * stands where the model last knew it (`knew`: before the first flip not yet told), as after off and on again with no
 * message between.
 */
export function noteMemorySwitched(agentIdRaw: string, threadIdRaw: string, on: boolean, at = new Date()): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	const dir = memoryToTellDir(agentIdRaw, threadId);
	const file = path.join(dir, memoryToTellName(SWITCH_KEY));
	let knew = !on;
	try {
		const before = JSON.parse(fs.readFileSync(file, "utf-8"));
		if (typeof before?.knew === "boolean") knew = before.knew;
	} catch { /* no flip waits to be told: the model knew the switch as it was before this one */ }
	ensureDir(dir);
	writeFileAtomic(file, JSON.stringify({ schemaVersion: 1, at: at.toISOString(), back: [], switched: on, knew }) + "\n");
}

/**
 * A note she added or reworded by hand in the Memory tab, owed to the room's open conversation. One file per change, so a
 * change made while a message takes the ones before it is never removed with them.
 */
export function noteMemoryByHand(agentIdRaw: string, threadIdRaw: string, noteId: string, at = new Date()): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	const dir = memoryToTellDir(agentIdRaw, threadId);
	ensureDir(dir);
	writeFileAtomic(path.join(dir, memoryToTellName(`by-hand/${noteId}/${at.toISOString()}/${crypto.randomBytes(4).toString("hex")}`)), JSON.stringify({ schemaVersion: 1, at: at.toISOString(), back: [], byHand: [noteId] }) + "\n");
}

/**
 * She changed memory by hand in a way no note names (an Undo in the Memory tab's history, or the Undo of that Undo): the
 * conversation's start text is rebuilt before its next message, which tells the model in one line that memory changed.
 */
export function noteMemoryChangedByHand(agentIdRaw: string, threadIdRaw: string, at = new Date()): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	noteForgetMoved(agentIdRaw, threadId, at);
	const dir = memoryToTellDir(agentIdRaw, threadId);
	ensureDir(dir);
	writeFileAtomic(path.join(dir, memoryToTellName(`changed-by-hand/${at.toISOString()}/${crypto.randomBytes(4).toString("hex")}`)), JSON.stringify({ schemaVersion: 1, at: at.toISOString(), back: [], changedByHand: true }) + "\n");
}

/** The changes owed to the conversation, oldest first; one that can't be read is left out. */
export function memoryToTell(agentIdRaw: string, threadIdRaw: string): MemoryToTell[] {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return [];
	const dir = memoryToTellDir(agentIdRaw, threadId);
	let files: string[];
	try {
		files = fs.readdirSync(dir).filter((file) => /^[0-9a-f]{32}\.json$/.test(file));
	} catch {
		return [];
	}
	return files.flatMap((file) => {
		try {
			const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8"));
			const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((text: unknown): text is string => typeof text === "string") : []);
			const back = ids(parsed?.back);
			const byHand = ids(parsed?.byHand);
			const switched = typeof parsed?.switched === "boolean" && parsed.switched !== parsed.knew ? { switched: parsed.switched as boolean } : {};
			const changedByHand = parsed?.changedByHand === true ? { changedByHand: true as const } : {};
			return parsed?.schemaVersion === 1 && typeof parsed.at === "string" && (back.length || byHand.length || "switched" in switched || "changedByHand" in changedByHand) ? [{ file, at: parsed.at, back, ...(byHand.length ? { byHand } : {}), ...changedByHand, ...switched }] : [];
		} catch {
			return [];
		}
	}).sort((a, b) => a.at.localeCompare(b.at));
}

/** Where the hand changes told with the message shown as `item` wait, in case that message is deleted. */
const toldWithDir = (agentIdRaw: string, item: string): string => path.join(createPersistentAgentInstance(agentIdRaw).runtimeDir(), "memory-told", memoryToTellName(item).slice(0, -".json".length));

/**
 * The changes the model was told with a message that stayed: they are not told again. A hand change told with the
 * message shown as `item` is kept aside, since only that message told it: a delete of it owes it again (memoryOwedAgain).
 */
export function memoryTold(agentIdRaw: string, threadIdRaw: string, told: readonly MemoryToTell[], item?: string): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	for (const { file, byHand, changedByHand } of told) {
		const from = path.join(memoryToTellDir(agentIdRaw, threadId), file);
		if (item && (byHand?.length || changedByHand) && fs.existsSync(from)) {
			ensureDir(toldWithDir(agentIdRaw, item));
			fs.renameSync(from, path.join(toldWithDir(agentIdRaw, item), file));
		} else fs.rmSync(from, { force: true });
	}
}

/** The hand changes told with messages now deleted, owed to the open conversation again. Safe to run twice. */
export function memoryOwedAgain(agentIdRaw: string, threadIdRaw: string, items: readonly string[]): void {
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	for (const item of items) {
		const aside = toldWithDir(agentIdRaw, item);
		if (!fs.existsSync(aside)) continue;
		ensureDir(memoryToTellDir(agentIdRaw, threadId));
		for (const file of fs.readdirSync(aside)) fs.renameSync(path.join(aside, file), path.join(memoryToTellDir(agentIdRaw, threadId), file));
		fs.rmSync(aside, { recursive: true, force: true });
	}
}

/**
 * A conversation whose start text was written before a forget in it took notes out is rebuilt in place, as a linked
 * room's is, so the notes it took out are no longer in what the room reads, and so is one whose rebuild a kill cut between
 * the start text and its record. Never while a turn runs. Null where nothing is owed.
 */
export function refreshPersistentAgentThreadAfterForget(agentIdRaw: string, threadIdRaw: string, fit: PersistentAgentBootFit = {}): PersistentAgentBootSnapshotRefresh | null {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return null;
	let movedAt: number;
	try {
		const parsed = JSON.parse(fs.readFileSync(forgetMovedFile(instance.agentId, threadId), "utf-8"));
		movedAt = new Date(String(parsed?.movedAt)).getTime();
		if (parsed?.schemaVersion !== 1 || Number.isNaN(movedAt)) return null;
	} catch {
		return null;
	}
	const runtime = getPersistentAgentThread(instance.agentId, threadId)?.runtime;
	if (runtime?.kind !== "pi-session-jsonl") return null;
	let writtenAt: number;
	let committed: boolean;
	try {
		const snapshot = instance.resolveRootRelativePath(runtime.bootPromptSnapshotRelPath, "persistent-agent boot prompt snapshot path");
		writtenAt = fs.statSync(snapshot).mtimeMs;
		// A kill between the rebuilt start text and its record leaves a newer text the record doesn't name: rebuilt again.
		committed = crypto.createHash("sha256").update(fs.readFileSync(snapshot, "utf-8"), "utf-8").digest("hex") === runtime.bootPromptSha256;
	} catch {
		return null;
	}
	// Rebuilt even where the notes came back since, so it is rebuilt once.
	return writtenAt < movedAt || !committed ? refreshBootSnapshot(instance.agentId, threadId, true, fit, true) : null;
}

// With a window (the model the conversation binds on), the rebuilt start text holds the notes that fit it: a model
// that reads less than the room's notes gets a cut start text, and its fingerprint differs, so a move between models
// rebuilds it too.
// `always`: rebuilt even where the memory it carries is unchanged, since the rules around it moved.
function refreshBootSnapshot(agentIdRaw: string, threadIdRaw: string, withTurns: boolean, fit: PersistentAgentBootFit, always = false): PersistentAgentBootSnapshotRefresh | null {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return null;
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed") return null;
	const runtime = thread.runtime;
	if (runtime.kind !== "pi-session-jsonl") return { thread, rebuilt: null };
	if (!withTurns && threadHasUserVisibleTurns(thread.items)) return { thread, rebuilt: null };
	const turn = getPersistentAgentActiveTurnState(instance.agentId, threadId);
	if (turn.state === "running" || turn.state === "cancelling") return { thread, rebuilt: null };
	if (!withTurns && !piSessionHasNoMessages(instance.agentId, runtime)) return { thread, rebuilt: null };
	const workspaceCapability = resolvePersistentRoomEffectiveWorkspacePolicy(instance.agentId, threadId)?.capability;
	const bootContext = buildPersistentAgentBootContext({
		agentId: instance.agentId,
		conversationId: threadId,
		sessionId: null,
		model: thread.model,
		...(workspaceCapability ? { workspaceCapability } : {}),
	}, fit);
	const l1bFingerprint = fingerprintPersistentAgentBootContextL1b(bootContext);
	if (!always && l1bFingerprint.algorithm === runtime.l1bFingerprint.algorithm && l1bFingerprint.value === runtime.l1bFingerprint.value) return { thread, rebuilt: null };
	const snapshotPath = instance.resolveRootRelativePath(runtime.bootPromptSnapshotRelPath, "persistent-agent boot prompt snapshot path");
	const temporaryPath = `${snapshotPath}.${process.pid}.${Date.now().toString(36)}.tmp`;
	fs.writeFileSync(temporaryPath, bootContext.systemPrompt, { mode: 0o600, flag: "wx", flush: true });
	fs.renameSync(temporaryPath, snapshotPath);
	const refreshed: PersistentAgentThreadRecord = {
		...thread,
		runtime: {
			...runtime,
			bootPromptSha256: crypto.createHash("sha256").update(bootContext.systemPrompt, "utf-8").digest("hex"),
			l1bFingerprint,
			instructionsFingerprint: fingerprintPersistentAgentBootContextInstructions(bootContext),
		},
		updatedAt: Date.now(),
	};
	const file = instance.runtimeThreadPath(threadId);
	writeFileAtomic(file, JSON.stringify(refreshed, null, 2) + "\n");
	return { thread: refreshed, rebuilt: { before: runtime.l1bFingerprint, after: l1bFingerprint, notesCut: bootContext.notesCut } };
}

/**
 * A conversation nobody has spoken in yet (the one Remember or Forget
 * prepares, or any other that is still empty) boots on the room's
 * conversation model as it is at its first boot, not as it was when the
 * conversation was prepared: a pick made in Room settings in between is the
 * one it runs on. This is the one place a stored lock changes outside the
 * switch, and only while the conversation is empty (no message in the
 * transcript or the Pi session, no turn in flight). The Pi session follows on
 * its own: the runtime records the model a session binds on while it holds no
 * messages. Returns the thread and, when the lock moved, the old and new lock.
 */
/**
 * The room's pick an empty conversation would move to at a bind now, or null
 * when it stays on its lock: the rule refreshEmptyPersistentAgentThreadModel
 * applies (Pi-backed, no turn anyone can see, no turn running, no message in
 * its session). The pick is resolved only once the conversation is known to
 * be empty, so a conversation with turns costs one thread read.
 */
export function emptyPersistentAgentThreadModelTarget(agentIdRaw: string, threadIdRaw: string, resolvePick: () => PersistentAgentModelLock | null): PersistentAgentModelLock | null {
	const thread = emptyPersistentAgentThread(agentIdRaw, threadIdRaw);
	if (!thread || thread.modelChosen) return null;
	const pick = resolvePick();
	return pick && !persistentAgentModelLocksEqual(thread.model, pick) ? pick : null;
}

/** Whether a conversation still follows the room's pick under the same rule: while the room's model cannot run, such a conversation waits with the room. A model picked for it (its mark) ends the following. */
export function persistentAgentThreadFollowsConversationPick(agentIdRaw: string, threadIdRaw: string): boolean {
	const thread = emptyPersistentAgentThread(agentIdRaw, threadIdRaw);
	return thread !== null && !thread.modelChosen;
}

/** Whether nobody has spoken in a conversation yet (no message in the transcript or its session, no turn running). */
export function persistentAgentThreadIsEmpty(agentIdRaw: string, threadIdRaw: string): boolean {
	return emptyPersistentAgentThread(agentIdRaw, threadIdRaw) !== null;
}

/** Marks the conversation's model as picked for it, with no line and no history: a pick of the model it is already on ends its following the room's pick too. */
export function markPersistentAgentThreadModelChosen(agentIdRaw: string, threadIdRaw: string): void {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return;
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed" || thread.modelChosen) return;
	writeFileAtomic(instance.runtimeThreadPath(threadId), JSON.stringify({ ...thread, modelChosen: true, updatedAt: Date.now() }, null, 2) + "\n");
}

export function refreshEmptyPersistentAgentThreadModel(agentIdRaw: string, threadIdRaw: string, lock: PersistentAgentModelLock): { thread: PersistentAgentThreadRecord; moved: { before: PersistentAgentModelLock; after: PersistentAgentModelLock } | null } | null {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return null;
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed") return null;
	if (persistentAgentModelLocksEqual(thread.model, lock)) return { thread, moved: null };
	if (thread.modelChosen) return { thread, moved: null };
	if (thread.runtime.kind !== "pi-session-jsonl") return { thread, moved: null };
	if (threadHasUserVisibleTurns(thread.items)) return { thread, moved: null };
	const turn = getPersistentAgentActiveTurnState(instance.agentId, threadId);
	if (turn.state === "running" || turn.state === "cancelling") return { thread, moved: null };
	if (!piSessionHasNoMessages(instance.agentId, thread.runtime)) return { thread, moved: null };
	const refreshed: PersistentAgentThreadRecord = { ...thread, model: { provider: lock.provider, model: lock.model }, updatedAt: Date.now() };
	writeFileAtomic(instance.runtimeThreadPath(threadId), JSON.stringify(refreshed, null, 2) + "\n");
	const runtime = getPersistentAgentRuntimeState(instance.agentId);
	if (runtime.state !== "idle" && runtime.activeThreadId === threadId) {
		writePersistentAgentRuntimeState(instance.agentId, { state: runtime.state, activeThreadId: threadId, model: refreshed.model }, { allowInFlightActiveThread: true });
	}
	return { thread: refreshed, moved: { before: thread.model, after: refreshed.model } };
}

/** The sentence a switch refusal gets while a Remember reads the conversation. */
export const SWITCH_WHILE_REMEMBERING_MESSAGE = "Remember is reading this conversation. Switch the model when it has finished, or cancel it.";

/**
 * Moves an open conversation to another model between turns: the
 * conversation's lock becomes the new model (the old one goes to its history),
 * the Pi session gets the model_change entry the runtime reads the model from,
 * the runtime state follows, and the display cache gets one quiet line
 * ("Continued on <model>"). The line is a display item only: it is never a
 * message in the model's context and never a line Remember reads. When the
 * conversation's last item is such a line (a switch right after another, no
 * message between), the new line replaces it, and `replaces` names the one
 * that went. The conversation is marked as chosen, so an empty one keeps this
 * model instead of following the room's pick.
 *
 * The caller has already disposed any live session on this conversation (the
 * session file has one writer at a time), checked the fit, and refuses a turn
 * in flight; this refuses them again, plus a Remember that is reading the
 * conversation, and a conversation that is not Pi-backed.
 */
export function switchPersistentAgentThreadModel(agentIdRaw: string, threadIdRaw: string, lock: PersistentAgentModelLock, options: { notice: string; runtimeCwd?: string; now?: number; change?: RoomChange }): { thread: PersistentAgentThreadRecord; before: PersistentAgentModelLock; replaces: string | null } {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed") throw persistentAgentConflictError("the conversation to switch is missing or closed");
	if (thread.runtime.kind !== "pi-session-jsonl") throw persistentAgentConflictError(isSharedServer() ? "this conversation was started by an older version and cannot switch its model; start a new one with Forget or Remember" : "This conversation was started by an older version and can't switch its model. Delete conversation in the room's menu starts a new one.");
	// Refusals before anything is written carry a code, so a caller knows the conversation is unchanged.
	try {
		assertPersistentAgentThreadNotInFlight(instance.agentId, threadId);
	} catch {
		throw Object.assign(persistentAgentConflictError(SWITCH_WHILE_ANSWERING_MESSAGE), { code: "switch_answering" });
	}
	try {
		assertNoRememberGeneration(instance.agentId, threadId);
	} catch {
		throw Object.assign(persistentAgentConflictError(SWITCH_WHILE_REMEMBERING_MESSAGE), { code: "switch_remembering" });
	}
	if (persistentAgentModelLocksEqual(thread.model, lock)) return { thread, before: thread.model, replaces: null };
	const now = options.now ?? Date.now();
	const session = openPersistentAgentPiSessionManager(instance.agentId, thread.runtime, options.runtimeCwd || process.cwd());
	// "No message between" is read from the session, where every message is
	// written as the turn runs; the display items follow the page's saves later.
	const branch = session.getBranch();
	const lastModelChange = branch.map((entry) => entry.type).lastIndexOf("model_change");
	const messageSinceLastSwitch = branch.slice(lastModelChange + 1).some((entry) => entry.type === "message");
	const last = thread.items[thread.items.length - 1];
	const replaces = isModelSwitchLine(last) && !messageSinceLastSwitch ? last.id : null;
	session.appendModelChange(lock.provider, lock.model);
	const switched: PersistentAgentThreadRecord = {
		...thread,
		model: { provider: lock.provider, model: lock.model },
		modelHistory: [...(thread.modelHistory ?? []), { provider: thread.model.provider, model: thread.model.model, until: now }],
		modelChosen: true,
		items: [...(replaces ? thread.items.slice(0, -1) : thread.items), { ...modelSwitchLineItem(options.notice, now), ...(options.change ? { roomChange: options.change } : {}) }],
		updatedAt: now,
	};
	writeFileAtomic(instance.runtimeThreadPath(threadId), JSON.stringify(switched, null, 2) + "\n");
	const runtime = getPersistentAgentRuntimeState(instance.agentId);
	if (runtime.state !== "idle" && runtime.activeThreadId === threadId) {
		writePersistentAgentRuntimeState(instance.agentId, { state: runtime.state, activeThreadId: threadId, model: switched.model }, { allowInFlightActiveThread: true });
	}
	return { thread: switched, before: thread.model, replaces };
}

/** A switch's line is known by its id, which only a switch (or Remember continuing on a model) writes. */
const MODEL_SWITCH_LINE_ID_PREFIX = "model_switch_";

/** The quiet "Continued on <model>" display line, its id made from when it was written. */
export function modelSwitchLineItem(text: string, at: number): { kind: "system"; id: string; text: string; level: "info" } {
	return { kind: "system", id: `${MODEL_SWITCH_LINE_ID_PREFIX}${at.toString(36)}`, text, level: "info" };
}

/** Whether the conversation's last model switch has no message after it yet, read from its session, where every message is written as the turn runs. */
export function modelSwitchAwaitsMessage(agentIdRaw: string, threadIdRaw: string, runtimeCwd: string): boolean {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	const thread = threadId ? getPersistentAgentThread(instance.agentId, threadId) : null;
	if (!thread || thread.runtime.kind !== "pi-session-jsonl") return false;
	const branch = openPersistentAgentPiSessionManager(instance.agentId, thread.runtime, runtimeCwd).getBranch();
	const lastModelChange = branch.map((entry) => entry.type).lastIndexOf("model_change");
	return lastModelChange >= 0 && !branch.slice(lastModelChange + 1).some((entry) => entry.type === "message");
}

export function isModelSwitchLine(item: unknown): item is { id: string } {
	const line = item as { kind?: unknown; id?: unknown } | undefined;
	return line?.kind === "system" && typeof line.id === "string" && line.id.startsWith(MODEL_SWITCH_LINE_ID_PREFIX);
}

/**
 * The conversation's size by the one estimator, for the switch's fit test:
 * chars/4 over every message the model is sent (thinking, tool calls and
 * their results included; an image counts as a fixed allowance) plus the
 * conversation's boot prompt read from its snapshot on disk.
 */
export function estimatePersistentAgentThreadContext(agentIdRaw: string, threadIdRaw: string, runtimeCwd?: string): { messagesTokens: number; systemPromptTokens: number } {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.runtime.kind !== "pi-session-jsonl") throw persistentAgentConflictError("This chat can't go on with another AI, so it stays on the one it has. Nothing in it was changed.");
	const session = openPersistentAgentPiSessionManager(instance.agentId, thread.runtime, runtimeCwd || process.cwd());
	let chars = 0;
	let imageTokens = 0;
	for (const message of session.buildSessionContext().messages as any[]) {
		const content = message?.content;
		if (typeof content === "string") chars += content.length;
		else if (Array.isArray(content)) {
			for (const part of content) {
				if (part?.type === "text") chars += String(part.text ?? "").length;
				else if (part?.type === "thinking") chars += String(part.thinking ?? "").length;
				else if (part?.type === "toolCall") chars += JSON.stringify(part.arguments ?? {}).length + String(part.name ?? "").length;
				else if (part?.type === "image") imageTokens += SWITCH_FIT_IMAGE_TOKENS;
			}
		}
		if (typeof message?.summary === "string") chars += message.summary.length;
		if (typeof message?.output === "string") chars += message.output.length;
	}
	const systemPrompt = readPersistentAgentBootPromptSnapshot(instance.agentId, thread.runtime);
	return { messagesTokens: estimateTokensFromChars(chars) + imageTokens, systemPromptTokens: estimateTokens(systemPrompt) };
}

/** What one image in the conversation counts for in the switch's estimate. */
export const SWITCH_FIT_IMAGE_TOKENS = 1_600;

/** The fingerprint of the instructions layer a boot context carries, null when it has none. Read from the layer alone, never from the joined prompt. */
export function fingerprintPersistentAgentBootContextInstructions(bootContext: ReturnType<typeof buildPersistentAgentBootContext>): string | null {
	const layer = bootContext.layers.find((entry) => entry.id === "instructions");
	return layer ? parsePersistentRoomInstructionsLayerFingerprint(layer.content) : null;
}

/** What a room asks of every session header: nothing that ties the room's folder to this disk. The server gives a session its folder when it opens one. */
export const ROOM_SESSION_HEADER = { portableHeader: true } as const;

/** The folder the server gives this conversation, the same one a live connection opens it in. */
export function persistentRoomConversationCwd(agentId: string, threadId: string): string {
	return persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(resolvePersistentRoomEffectiveWorkspacePolicy(agentId, threadId), REPO_ROOT);
}

export function createPersistentAgentPiSessionJsonlThreadRuntime(input: CreatePersistentAgentPiSessionJsonlThreadRuntimeInput): PersistentAgentPiSessionJsonlThreadRuntime {
	const instance = createPersistentAgentInstance(input.agentId);
	const threadId = safeRuntimeThreadId(input.threadId);
	if (!threadId) throw new Error("invalid persistent-agent thread id");
	const paths = persistentAgentPiSessionJsonlPaths(instance.agentId, threadId);
	let wroteBootPromptSnapshot = false;
	let wroteSessionFile = false;
	try {
		const effectiveWorkspacePolicy = input.workspaceCapability ? null : resolvePersistentRoomEffectiveWorkspacePolicy(instance.agentId, threadId);
		const workspaceCapability = input.workspaceCapability ?? effectiveWorkspacePolicy?.capability;
		const bootContext = buildPersistentAgentBootContext({
			agentId: instance.agentId,
			conversationId: threadId,
			sessionId: null,
			model: input.model,
			...(workspaceCapability ? { workspaceCapability } : {}),
		});
		const l1bFingerprint = fingerprintPersistentAgentBootContextL1b(bootContext);
		const instructionsFingerprint = fingerprintPersistentAgentBootContextInstructions(bootContext);
		const bootSnapshot = writePersistentAgentBootPromptSnapshot(instance.agentId, threadId, bootContext.systemPrompt);
		wroteBootPromptSnapshot = true;

		ensureDir(path.dirname(paths.sessionFilePath));
		const sessionManager = SessionManager.open(paths.sessionFilePath, path.dirname(paths.sessionFilePath), input.cwd, ROOM_SESSION_HEADER);
		sessionManager.ensurePersisted();
		wroteSessionFile = true;

		return buildPersistentAgentPiSessionJsonlThreadRuntime(instance.agentId, threadId, {
			sessionId: sessionManager.getSessionId(),
			bootPromptSha256: bootSnapshot.sha256,
			l1bFingerprint,
			instructionsFingerprint,
			createdAt: Date.now(),
			leafId: sessionManager.getLeafId(),
		});
	} catch (error) {
		if (wroteSessionFile && fs.existsSync(paths.sessionFilePath)) fs.rmSync(paths.sessionFilePath, { force: true });
		if (wroteBootPromptSnapshot && fs.existsSync(paths.bootPromptSnapshotPath)) fs.rmSync(paths.bootPromptSnapshotPath, { force: true });
		throw new Error(`failed to create persistent-agent Pi session runtime: ${(error as Error).message}`);
	}
}

export function readPersistentAgentBootPromptSnapshot(agentIdRaw: string, runtime: Pick<PersistentAgentPiSessionJsonlThreadRuntime, "bootPromptSnapshotRelPath" | "bootPromptSha256">): string {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const file = instance.resolveRootRelativePath(runtime.bootPromptSnapshotRelPath, "persistent-agent boot prompt snapshot path");
	if (!fs.existsSync(file)) throw new Error(`persistent-agent boot prompt snapshot is missing: ${runtime.bootPromptSnapshotRelPath}`);
	const text = fs.readFileSync(file, "utf-8");
	const actualSha256 = crypto.createHash("sha256").update(text, "utf-8").digest("hex");
	if (actualSha256 !== runtime.bootPromptSha256) throw new Error("persistent-agent boot prompt snapshot hash mismatch");
	return text;
}

/** A file's first line with words, read from its start only: a session file of years is read once, by the runtime. Null when it has none. */
function firstLineOf(file: string): string | null {
	const fd = fs.openSync(file, "r");
	try {
		const chunk = Buffer.alloc(64 * 1024);
		// Lines are cut at their newline byte before decoding, so a letter split across two chunks is never read as two broken halves.
		let rest = Buffer.alloc(0);
		for (let at = 0; ; ) {
			const read = fs.readSync(fd, chunk, 0, chunk.length, at);
			at += read;
			rest = Buffer.concat([rest, chunk.subarray(0, read)]);
			for (let newline = rest.indexOf(10); newline !== -1; newline = rest.indexOf(10)) {
				const line = rest.subarray(0, newline).toString("utf-8").replace(/\r$/, "");
				if (line.trim()) return line;
				rest = rest.subarray(newline + 1);
			}
			if (read === 0) {
				const last = rest.toString("utf-8");
				return last.trim() ? last : null;
			}
		}
	} finally {
		fs.closeSync(fd);
	}
}

export function openPersistentAgentPiSessionManager(agentIdRaw: string, runtime: Pick<PersistentAgentPiSessionJsonlThreadRuntime, "sessionFileRelPath" | "sessionId">, cwd: string): SessionManager {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const file = instance.resolveRootRelativePath(runtime.sessionFileRelPath, "persistent-agent Pi session path");
	if (!fs.existsSync(file)) throw new Error(`persistent-agent Pi session JSONL is missing: ${runtime.sessionFileRelPath}`);
	const first = firstLineOf(file);
	if (first === null) throw new Error("persistent-agent Pi session JSONL is empty");
	// Only the header decides: a line a kill cut short is skipped when the session loads, so it never costs the next turn.
	let header: any;
	try {
		header = JSON.parse(first);
	} catch {
		throw new Error("persistent-agent Pi session JSONL header is invalid");
	}
	if (header?.type !== "session" || typeof header.id !== "string") throw new Error("persistent-agent Pi session JSONL header is invalid");
	if (header.id !== runtime.sessionId) throw new Error("persistent-agent Pi session id mismatch");
	const sessionManager = SessionManager.open(file, path.dirname(file), cwd, ROOM_SESSION_HEADER);
	if (sessionManager.getSessionId() !== runtime.sessionId) throw new Error("persistent-agent Pi session id mismatch after open");
	return sessionManager;
}
