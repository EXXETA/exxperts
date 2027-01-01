import { allRoomsRoomGone } from "./all-rooms-notes.js";
import fs from "node:fs";
import path from "node:path";
import { syncFolder } from "@exxeta/exxperts-runtime";
import { readShelfFilesWithOrigin } from "./persistent-room-shelf.js";
import { migrateMemoryDocument, parseMemoryDocument } from "./memory-entries.js";
import { taskLedgerRecordFrom } from "./persistent-room-task-ledger.js";
import { backgroundRunsDirectoryPath, damagedRunHead, isValidBackgroundRunId, RUN_FILES_NAMING_ITS_ROOM, wholeBackgroundRunRecord } from "./background-runs.js";
import { artifactRoot } from "../../../pi-package/extensions/artifacts/index.js";
import { endNotesOf } from "./call-notes/live.js";
import { restRoomJobs, roomJobsRunningIn } from "./room-jobs/jobs-running.js";
import { listRoomJobs } from "./room-jobs/jobs-store.js";
import { readPersistentRoomScheduleStore, parsePersistentRoomSchedule, computePersistentRoomScheduleDueOccurrence, onceJobRan, writePersistentRoomScheduleStore } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import type { PersistentAgentId } from "./persistent-agent-types.js";
import { activePersistentRoomLock, type AgentJson, createPersistentAgentInstance, ensureDir, getPersistentAgentRuntimeState, isPersistentAgentArchived, PERSISTENT_AGENTS_ROOT, persistentAgentActiveTurns, persistentRoomLock, writeFileAtomic } from "./persistent-agent-store.js";
import { oneChatOn } from "./one-chat-switch.js";
import { getPersistentAgentThread, writePersistentAgentRuntimeState } from "./persistent-agent-threads.js";
import { forgetPersistentRoomProtection } from "./persistent-room-protection.js";
import { clearPersistentAgentUnseenLandedAnswer, hasPersistentAgentTurnInFlight } from "./persistent-agent-turns.js";
import { assertPersistentAgentDisplayNameAvailable, collapseHumanWhitespace, PURGE_TOMBSTONE_INFIX, roomStepLockOwner } from "./persistent-agent-create.js";
import { type RoomViewer, roomIdsForViewer } from "./persistent-agent-status.js";
import { dropRoomLinux } from "./room-linux/room-linux.js";
import { dropAnswersCiting } from "./ask-chat-store.js";
import { deleteFolderAtNextStart, ownFolderOf, ownFolderToDelete, putOwnFolderAway, removeEmptyOwnFolder } from "./room-own-folder.js";
import { endWorkOfDeletedRoom } from "./room-deleted.js";
import { settleRoom } from "./room-settle.js";
import { invalidateRoomCorpus } from "./memory-search-sources.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { cutAnswerOf, dropConsultsOfRoom, liveRoomIds, roomHosts } from "./room-live-sessions.js";
import { contentRoomOf, isLinkedRoomId } from "./room-content-source.js";

export interface PersistentAgentArchiveOptions {
	confirmation: string;
	reason?: string;
	archivedBy?: string;
	/** In-process signal from the web server: a detached turn is still cooking for this room. */
	detachedCooking?: boolean;
}

export interface PersistentAgentArchiveResult {
	agentId: PersistentAgentId;
	archivedAt: number;
	status: "archived";
}

export function archivePersistentAgent(agentIdRaw: string, options: PersistentAgentArchiveOptions): PersistentAgentArchiveResult {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const expectedConfirmation = `DELETE ${instance.agentId}`;
	if (String(options.confirmation ?? "") !== expectedConfirmation) {
		const error = new Error(`confirmation must exactly match: ${expectedConfirmation}`);
		(error as any).statusCode = 400;
		throw error;
	}
	if (!fs.existsSync(instance.rootDir)) {
		const error = new Error(`persistent agent not found: ${instance.agentId}`);
		(error as any).statusCode = 404;
		throw error;
	}
	const agentJsonPath = instance.agentJsonPath();
	const meta = instance.readAgentJson();
	if (!meta) {
		const error = new Error("agent.json is missing or invalid JSON");
		(error as any).statusCode = 409;
		throw error;
	}
	if (meta.temporary) throw Object.assign(new Error("A temporary chat can't be archived. It is deleted when you end it."), { statusCode: 409 });
	if (meta.id && meta.id !== instance.agentId) {
		const error = new Error(`agent.json id mismatch: ${meta.id}`);
		(error as any).statusCode = 409;
		throw error;
	}
	if (isPersistentAgentArchived(meta)) {
		const error = new Error("This room is archived already. You find it under Archived rooms.");
		(error as any).statusCode = 409;
		throw error;
	}
	// Same busy guards as purge: an archive mid-answer would rip the room out
	// from under a running turn (or another surface holding it) exactly like a
	// purge would, just recoverably — refuse with the same honest reasons.
	const lock = activePersistentRoomLock(instance.agentId);
	// On a shared server a page open on the room is no reason to refuse: its pages are told the room went.
	if (lock && !(isSharedServer() && lock.surface === "web")) {
		const where = lock.surface === "web"
			? "is still open in a browser session; leave the room (or close the other session) and try again"
			: `is open or busy in another surface (${lock.surface ?? "unknown"}); close it there before deleting`;
		throw purgeBusyError(`persistent room ${where}: ${instance.agentId}`, "room_lock");
	}
	if (hasPersistentAgentTurnInFlight(instance.agentId)) {
		throw purgeBusyError(`persistent room has a response in flight; stop it or wait for it to finish before deleting: ${instance.agentId}`, "turn_in_flight");
	}
	if (options.detachedCooking) {
		throw purgeBusyError(`persistent room is still finishing a background answer; wait for it to land before deleting: ${instance.agentId}`, "detached_cooking");
	}
	restRoomJobs(instance.agentId);
	endNotesOf(instance.agentId);
	const archivedAt = Date.now();
	const archivedReason = typeof options.reason === "string" ? collapseHumanWhitespace(options.reason).slice(0, 500) : "";
	const openChatId = oneChatOn(instance.agentId) ? getPersistentAgentRuntimeState(instance.agentId).activeThreadId : null;
	const updatedMeta: AgentJson = {
		...(meta as AgentJson),
		status: "archived",
		archivedAt,
		archivedBy: typeof options.archivedBy === "string" && options.archivedBy.trim() ? options.archivedBy.trim().slice(0, 80) : "local-user",
		...(archivedReason ? { archivedReason } : {}),
		...(openChatId ? { archivedChatId: openChatId } : {}),
		updatedAt: archivedAt,
	};
	ensureDir(path.dirname(instance.runtimeStatePath()));
	writePersistentAgentRuntimeState(instance.agentId, { state: "idle" });
	clearPersistentAgentUnseenLandedAnswer(instance.agentId);
	const linked = linkedRoomsLive(instance.agentId);
	writeFileAtomic(agentJsonPath, JSON.stringify(updatedMeta, null, 2) + "\n");
	roomHosts.get(instance.agentId)?.roomGone("archived");
	// A consult asked from this room, or of it, ends: its card wasn't added to any conversation.
	dropConsultsOfRoom(instance.agentId);
	// Its private conversations stay as they are and take no message until a restore (linked-room-turn.ts): each
	// stops, and its pages leave with the room's own line, as the room's do.
	for (const roomId of linked) {
		cutAnswerOf(roomId);
		dropConsultsOfRoom(roomId);
		roomHosts.get(roomId)?.roomGone("archived");
	}
	return { agentId: instance.agentId, archivedAt, status: "archived" };
}

// What a room amounts to on this machine, in the user's vocabulary: the danger
// zone and the archived-rooms list must state real numbers, not adjectives.
// Conversations = thread files, memories = the notes the room's Memory view
// lists (conversations waiting for Memorize are not memories yet), scheduled
// tasks = the room's schedule store, files = the shelf, documents = the shelf
// files the room itself produced.
/** The linked rooms (room-content-source.ts) live in this process now that read this room: a room's private conversations with a page open or an answer running. */
function linkedRoomsLive(roomId: string): string[] {
	return liveRoomIds().filter((live) => isLinkedRoomId(live) && contentRoomOf(live) === roomId);
}

export interface PersistentAgentLifecycleCounts {
	conversations: number;
	memories: number;
	/** Jobs that ran beside the chat, ended ones too. */
	jobs: number;
	scheduledTasks: number;
	files: number;
	documents: number;
}

// A part that is not there at all is truly empty and counts 0. A part there
// but unreadable leaves the counts incomplete: its 0 stands in for what Delete
// still removes, so the danger zone must not state it as a number.
function isMissing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

export function getPersistentAgentLifecycleCounts(agentIdRaw: string): { counts: PersistentAgentLifecycleCounts; complete: boolean } {
	settleRoom(agentIdRaw);
	const instance = createPersistentAgentInstance(agentIdRaw);
	if (!fs.existsSync(instance.rootDir)) {
		const error = new Error(`persistent agent not found: ${instance.agentId}`);
		(error as any).statusCode = 404;
		throw error;
	}
	let complete = true;
	let conversations = 0;
	try {
		conversations = fs.readdirSync(instance.runtimeThreadsDir()).filter((name) => name.endsWith(".json")).length;
	} catch (error) {
		// no threads dir yet — a fresh or hand-pruned room simply has none
		if (!isMissing(error)) complete = false;
	}
	let memories = 0;
	try {
		// The notes the Memory view lists: the file migrated in memory, which drops
		// the scaffold's template paragraph. Pure on purpose: the view's loader also
		// settles the memory budget, a write an archived room must never get.
		const doc = migrateMemoryDocument(parseMemoryDocument(instance.readL1b()), { fallbackSaved: "" }).doc;
		memories = doc.topics.reduce((sum, topic) => sum + topic.entries.length, 0);
	} catch (error) {
		if (!isMissing(error)) complete = false;
	}
	let scheduledTasks = 0;
	try {
		scheduledTasks = readPersistentRoomScheduleStore(instance.agentId).jobs.length;
	} catch {
		// The reader answers a missing store with no jobs, so a throw is an unreadable one.
		complete = false;
	}
	const jobs = listRoomJobs(instance.agentId).length;
	let files = 0;
	let documents = 0;
	try {
		const shelf = readShelfFilesWithOrigin(instance.agentId);
		files = shelf.entries.length;
		documents = shelf.entries.filter((entry) => entry.origin === "room").length;
		if (!shelf.complete) complete = false;
	} catch {
		complete = false;
	}
	return { counts: { conversations, memories, jobs, scheduledTasks, files, documents }, complete };
}

export interface ArchivedPersistentAgentSummary {
	id: PersistentAgentId;
	displayName?: string;
	archivedAt: number;
	archivedReason?: string;
	counts: PersistentAgentLifecycleCounts;
}

// The archived shadow of listPersistentAgents: everything that listing hides.
// Rows carry the counts the All rooms section states, newest archive first.
/** The archived rooms this person may see, by name alone, for a search that runs on every letter. */
export function archivedRoomsToSearch(viewer: RoomViewer): Array<{ id: string; displayName?: string; lastUsedAt: null; status: "ready" }> {
	return roomIdsForViewer(viewer).flatMap((id) => {
		try {
			const meta = createPersistentAgentInstance(id).readAgentJson();
			return meta && isPersistentAgentArchived(meta) ? [{ id, ...(typeof meta.displayName === "string" ? { displayName: meta.displayName } : {}), lastUsedAt: null, status: "ready" as const }] : [];
		} catch {
			return [];
		}
	});
}

export function listArchivedPersistentAgents(viewer: RoomViewer): ArchivedPersistentAgentSummary[] {
	const rows: ArchivedPersistentAgentSummary[] = [];
	for (const id of roomIdsForViewer(viewer)) {
		try {
			const instance = createPersistentAgentInstance(id);
			const meta = instance.readAgentJson();
			if (!meta || !isPersistentAgentArchived(meta)) continue;
			rows.push({
				id: instance.agentId,
				...(typeof meta.displayName === "string" && meta.displayName ? { displayName: meta.displayName } : {}),
				archivedAt: Number(meta.archivedAt),
				...(typeof meta.archivedReason === "string" && meta.archivedReason ? { archivedReason: meta.archivedReason } : {}),
				counts: getPersistentAgentLifecycleCounts(instance.agentId).counts,
			});
		} catch {
			// one unreadable room must not hide the rest of the archive
		}
	}
	return rows.sort((a, b) => b.archivedAt - a.archivedAt);
}

export interface PersistentAgentRestoreResult {
	agentId: PersistentAgentId;
	restoredAt: number;
	status: "ready";
	/** Enabled schedule jobs that resume with the room — at their next natural time, never immediately. */
	enabledSchedules: number;
	/** One-shot jobs whose time passed while the room was archived: disabled and marked missed, they need a new time. */
	missedOnceSchedules: number;
	/** Set when the schedule store could not be re-anchored — overdue jobs may still fire, and the user deserves to hear it. */
	scheduleNotice?: string;
}

// Restore must never fire a schedule the moment the user clicks it: the store
// kept stale nextRunAt anchors through the archive, and re-admitting the room
// to the schedule scan would make every overdue job immediately due. Each
// enabled job is re-anchored to its next natural FUTURE slot instead — an
// interval restarts from now, a one-shot whose time already passed is disabled
// and marked missed (visible, never silently dropped), and a daily cron gets
// its created-at fence moved up so occurrences from the archived stretch are
// skipped with a note rather than fired as catch-up.
function reanchorPersistentRoomSchedulesOnRestore(agentId: PersistentAgentId, restoredAt: number): { enabledSchedules: number; missedOnceSchedules: number; scheduleNotice?: string } {
	let enabledSchedules = 0;
	let missedOnceSchedules = 0;
	try {
		const store = readPersistentRoomScheduleStore(agentId);
		const now = new Date(restoredAt);
		const nowIso = now.toISOString();
		let dirty = false;
		for (const job of store.jobs) {
			if (!job.enabled) continue;
			if (job.type === "once") {
				// It ran before the room was put away: nothing was missed.
				if (job.nextRunAt && onceJobRan(job, new Date(job.nextRunAt).toISOString())) continue;
				const at = job.nextRunAt ? Date.parse(job.nextRunAt) : NaN;
				if (!Number.isFinite(at) || at <= restoredAt) {
					job.enabled = false;
					job.lastStatus = "missed";
					job.lastError = "Its scheduled time passed while the room was archived. Give it a new time to run it.";
					job.updatedAt = nowIso;
					dirty = true;
					missedOnceSchedules += 1;
					continue;
				}
				enabledSchedules += 1;
				continue;
			}
			if (job.type === "interval") {
				const anchor = job.nextRunAt ? Date.parse(job.nextRunAt) : NaN;
				if (!Number.isFinite(anchor) || anchor <= restoredAt) {
					try {
						job.nextRunAt = parsePersistentRoomSchedule(job.schedule, "interval", { now }).nextRunAt;
						job.updatedAt = nowIso;
						dirty = true;
					} catch {
						// an unparseable interval was never runnable; leave it as stored
					}
				}
				enabledSchedules += 1;
				continue;
			}
			// cron: due-ness is fenced by createdAt (no occurrences from before the
			// job existed) — moving that fence to the restore moment is exactly
			// "skip the archived stretch". The missed marker only lands on a job
			// with no real outcome yet: a genuinely completed or failed last run
			// stays on the record, the fence move alone is what stops the fire.
			try {
				if (computePersistentRoomScheduleDueOccurrence(job, { now }).due) {
					job.createdAt = nowIso;
					if (job.lastStatus === null || job.lastStatus === "never_run") {
						job.lastStatus = "missed";
						job.lastError = "Runs were skipped while the room was archived. The next run happens at its usual time.";
					}
					job.updatedAt = nowIso;
					dirty = true;
				}
			} catch {
				// a job the due calculation cannot read cannot fire either
			}
			enabledSchedules += 1;
		}
		if (dirty) writePersistentRoomScheduleStore(store);
	} catch {
		// The store exists but could not be read or rewritten: the scanner may
		// still act on its stale anchors, so the restore response says so
		// instead of silently hoping.
		return {
			enabledSchedules: 0,
			missedOnceSchedules: 0,
			scheduleNotice: "The room's schedule list could not be updated. Overdue scheduled tasks may still run once. Check Scheduled tasks in the room settings.",
		};
	}
	return { enabledSchedules, missedOnceSchedules };
}

/** The room is one chat: it goes on where it was, and the lists say its last words. One that can't be read stays above, as an earlier part. */
function reopenChat(agentId: string, chatId: string): void {
	try {
		const chat = getPersistentAgentThread(agentId, chatId);
		if (!oneChatOn(agentId) || !chat || chat.state === "closed") return;
		writePersistentAgentRuntimeState(agentId, { state: "standby", activeThreadId: chatId, model: chat.model });
	} catch (error) {
		console.warn(`The chat of a restored room could not be opened again: ${(error as Error).message}`);
	}
}

export function restorePersistentAgent(agentIdRaw: string, options: { viewer?: RoomViewer } = {}): PersistentAgentRestoreResult {
	const instance = createPersistentAgentInstance(agentIdRaw);
	if (!fs.existsSync(instance.rootDir)) {
		const error = new Error(`persistent agent not found: ${instance.agentId}`);
		(error as any).statusCode = 404;
		throw error;
	}
	const meta = instance.readAgentJson();
	if (!meta) {
		const error = new Error("agent.json is missing or invalid JSON");
		(error as any).statusCode = 409;
		throw error;
	}
	if (meta.id && meta.id !== instance.agentId) {
		const error = new Error(`agent.json id mismatch: ${meta.id}`);
		(error as any).statusCode = 409;
		throw error;
	}
	if (!isPersistentAgentArchived(meta)) {
		const error = new Error(`persistent agent is not archived: ${instance.agentId}`);
		(error as any).statusCode = 409;
		throw error;
	}
	// Creation only guards against ACTIVE names, so an archived room's name can
	// have been re-taken since — restoring then would put two identical names
	// on All rooms, exactly what the uniqueness rule exists to prevent.
	if (typeof meta.displayName === "string") {
		try {
			assertPersistentAgentDisplayNameAvailable(meta.displayName, { excludeAgentId: instance.agentId, viewer: options.viewer });
		} catch {
			const error = new Error(`An active room is already named ${collapseHumanWhitespace(meta.displayName)}. Rename that room first, then restore this one.`);
			(error as any).statusCode = 409;
			(error as any).code = "display_name_taken";
			throw error;
		}
	}
	const restoredAt = Date.now();
	// The agent.json write goes FIRST: mutating the schedule store and then
	// failing the restore would leave irreversible schedule changes on a room
	// that is still archived. The cost is a milliseconds-wide window in which
	// a scan tick could see stale anchors — chosen over the alternative,
	// where a failed restore silently rewires an archived room's schedules.
	const { archivedAt: _archivedAt, archivedBy: _archivedBy, archivedReason: _archivedReason, archivedChatId, ...rest } = meta as AgentJson;
	const updatedMeta: AgentJson = { ...rest, status: "ready", updatedAt: restoredAt };
	writeFileAtomic(instance.agentJsonPath(), JSON.stringify(updatedMeta, null, 2) + "\n");
	if (archivedChatId) reopenChat(instance.agentId, archivedChatId);
	const { enabledSchedules, missedOnceSchedules, scheduleNotice } = reanchorPersistentRoomSchedulesOnRestore(instance.agentId, restoredAt);
	return { agentId: instance.agentId, restoredAt, status: "ready", enabledSchedules, missedOnceSchedules, ...(scheduleNotice ? { scheduleNotice } : {}) };
}

const PURGE_TOMBSTONE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,119}\.purging-\d+$/;

/**
 * Finish the deletes a crash or a refusing OS cut short. A tombstone is a
 * fully detached room dir renamed to <id>.purging-<ts>; its dot makes it
 * invisible to every id-validated reader. It goes last in a delete, so one
 * still here says the room's other stores may be too. Runs at boot, before
 * any scheduled task is looked for.
 */
export function sweepPersistentAgentPurgeTombstones(): number {
	let swept = 0;
	try {
		if (!fs.existsSync(PERSISTENT_AGENTS_ROOT)) return 0;
		for (const entry of fs.readdirSync(PERSISTENT_AGENTS_ROOT, { withFileTypes: true })) {
			if (!entry.isDirectory() || !PURGE_TOMBSTONE_PATTERN.test(entry.name)) continue;
			try {
				const agentId = entry.name.slice(0, entry.name.indexOf(PURGE_TOMBSTONE_INFIX));
				const rootDir = path.join(PERSISTENT_AGENTS_ROOT, agentId);
				const lockOwner = roomStepLockOwner("purge");
				if (!persistentRoomLock.tryAcquire(agentId, lockOwner).ok) continue;
				try {
					// Only lstat's undefined says no room is there: a folder that cannot be looked at throws, and the tombstone waits.
					const roomThere = fs.lstatSync(rootDir, { throwIfNoEntry: false }) !== undefined;
					// Renamed, it is this sweep's alone; gone, another server finished it. No new room takes the id while it is there.
					const tombstone = `${rootDir}${PURGE_TOMBSTONE_INFIX}${Date.now()}`;
					fs.renameSync(path.join(PERSISTENT_AGENTS_ROOT, entry.name), tombstone);
					// A room made with the same id since owns the stores under that id.
					if (roomThere) fs.rmSync(tombstone, { recursive: true, force: true });
					else if (finishPurge(agentId, tombstone, lockOwner).failed.length > 0) {
						console.warn("A deleted room's leftovers could not all be removed: the next start tries again.");
						continue;
					}
					swept += 1;
				} finally {
					persistentRoomLock.release(agentId, lockOwner);
				}
			} catch {
				// still refusing — the next boot tries again
			}
		}
	} catch {
		// unscannable root — nothing to sweep
	}
	return swept;
}

export interface PersistentAgentPurgeOptions {
	confirmation: string;
	/** In-process signal from the web server: a detached turn is still cooking for this room. */
	detachedCooking?: boolean;
	/** The person said to delete the room's own folder with what is in it (ownFolderToDelete says where that may be). */
	withOwnFolder?: boolean;
}

export interface PersistentAgentPurgeResult {
	agentId: PersistentAgentId;
	purgedAt: number;
	status: "purged";
	removedTaskFolders: number;
	removedBackgroundRuns: number;
	/** What became of the room's own folder where its files were to go too: "later" where the disk refused, so the next start deletes it, "kept" where it may not be deleted and is still at `keptAt`. */
	ownFolder?: "deleted" | "later" | "kept";
	keptAt?: string;
	/**
	 * Targets the OS refused to remove after the room dir was already gone
	 * (locked file, permissions) — the purge continues past them and reports
	 * instead of pretending. Reasons are error codes, never paths.
	 */
	failed: { target: string; reason: string }[];
}

export type PersistentAgentPurgeBusyReason = "room_lock" | "turn_in_flight" | "detached_cooking" | "specialist_running";

function purgeBusyError(message: string, reason: PersistentAgentPurgeBusyReason): Error {
	const error = new Error(message);
	(error as any).statusCode = 409;
	(error as any).purgeBusyReason = reason;
	return error;
}

/**
 * Permanent delete. Removes the room directory and every per-room store that
 * lives outside it: the task folders its ledger names under artifacts/tasks/,
 * its room-lock file, its schedule store, its stream traces, and its
 * background-run records. Deletion targets are containment-checked against
 * their own store roots; workspace roots named in the room's workspace
 * policies are ordinary user folders elsewhere on disk and are never touched
 * (removing the room only removes the policy files that pointed at them),
 * the room's own folder goes with its files only when the person said so,
 * and nothing under the agent-state side (~/.exxperts/agent) is involved.
 * Works on active rooms (after the busy guards) and archived rooms alike.
 */
export function purgePersistentAgent(agentIdRaw: string, options: PersistentAgentPurgeOptions): PersistentAgentPurgeResult {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const expectedConfirmation = `DELETE ${instance.agentId} FOREVER`;
	if (String(options.confirmation ?? "") !== expectedConfirmation) {
		const error = new Error(`confirmation must exactly match: ${expectedConfirmation}`);
		(error as any).statusCode = 400;
		throw error;
	}
	if (!fs.existsSync(instance.rootDir)) {
		const error = new Error(`persistent agent not found: ${instance.agentId}`);
		(error as any).statusCode = 404;
		throw error;
	}
	const lock = activePersistentRoomLock(instance.agentId);
	// On a shared server a page open on the room is no reason to refuse: its pages are told the room went.
	if (lock && !(isSharedServer() && lock.surface === "web")) {
		// A web lock's owner may be the very session asking — the client leaves
		// the room before purging, so this wording has to cover both that race
		// and a genuinely different browser session honestly.
		const where = lock.surface === "web"
			? "is still open in a browser session; leave the room (or close the other session) and try again"
			: `is open or busy in another surface (${lock.surface ?? "unknown"}); close it there before deleting`;
		throw purgeBusyError(`persistent room ${where}: ${instance.agentId}`, "room_lock");
	}
	if (hasPersistentAgentTurnInFlight(instance.agentId)) {
		throw purgeBusyError(`persistent room has a response in flight; stop it or wait for it to finish before deleting: ${instance.agentId}`, "turn_in_flight");
	}
	if (options.detachedCooking) {
		throw purgeBusyError(`persistent room is still finishing a background answer; wait for it to land before deleting: ${instance.agentId}`, "detached_cooking");
	}
	// None of the guards above sees a job running on in the background, and one that
	// finished after the purge would make the room's folder again as a ghost.
	if (roomJobsRunningIn(instance.agentId) > 0) {
		throw purgeBusyError(`persistent room still has a task working in the background; stop it or wait for it to finish before deleting: ${instance.agentId}`, "specialist_running");
	}
	const deleteEnds = roomHosts.get(instance.agentId)?.deleteBegins();
	// Read while the room is there: once it went, no private conversation reads it.
	const linked = linkedRoomsLive(instance.agentId);

	const ownFolder = ownFolderOf(instance.agentId);
	const folderToGo = options.withOwnFolder ? ownFolderToDelete(instance.agentId) : null;
	const createdAt = instance.readAgentJson()?.createdAt; // inside the room dir too: the server hook below is told it

	// The guards above are advisory without a lock of our own: a scheduler tick
	// or a fresh connection could take the room between check and delete. The
	// purge therefore holds the room lock itself — scheduler surface with a
	// unique lockId, which no web takeover can steal — and a refused acquire
	// is the same honest room_lock refusal as an up-front held lock.
	const purgeLockOwner = roomStepLockOwner("purge");
	const acquiredLock = persistentRoomLock.tryAcquire(instance.agentId, purgeLockOwner);
	if (!acquiredLock.ok) {
		deleteEnds?.(false);
		throw purgeBusyError(`persistent room was taken by another surface (${acquiredLock.heldBy?.surface ?? "unknown"}) just before deleting; try again: ${instance.agentId}`, "room_lock");
	}

	// 1. The room directory FIRST — and via rename, because a recursive rmSync
	//    is not atomic: a refusal mid-walk would leave a half-eaten, unlisted
	//    shell. The same-volume rename detaches the WHOLE room in one step or
	//    fails with it fully intact; the tombstone name carries a dot no valid
	//    agent id can, so listings and scans never see it, and the boot sweep
	//    finishes the delete of any tombstone a crash or a refusing OS leaves.
	//    Containment follows the scaffold-rollback rule; a violation or a
	//    refused rename is a hard error, never a silent skip.
	const relativePath = path.relative(PERSISTENT_AGENTS_ROOT, instance.rootDir);
	if (!relativePath || relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
		try { persistentRoomLock.release(instance.agentId, purgeLockOwner); } catch {}
		deleteEnds?.(false);
		throw new Error("persistent agent root escaped the agents root; refusing to delete");
	}
	endNotesOf(instance.agentId);
	const tombstone = `${instance.rootDir}${PURGE_TOMBSTONE_INFIX}${Date.now()}`;
	try {
		fs.renameSync(instance.rootDir, tombstone);
	} catch (error) {
		try { persistentRoomLock.release(instance.agentId, purgeLockOwner); } catch {}
		deleteEnds?.(false);
		throw new Error(`persistent room directory could not be detached for deletion (${failureReason(error)})`);
	}
	try {
		// On the disk before anything outside the room goes: a power cut must not bring the room back without its tasks.
		syncFolder(PERSISTENT_AGENTS_ROOT);
	} catch {
		// a disk that cannot flush still has the room detached
	}
	deleteEnds?.(true);
	endWorkOfDeletedRoom(instance.agentId);
	// The search's indexes and copies of its words in this process go with the folder, and a build of them under way ends.
	invalidateRoomCorpus(instance.agentId);
	// A consult asked from this room, or of it, ends: its card wasn't added to any conversation.
	dropConsultsOfRoom(instance.agentId);
	// Its private conversations go with it: each stops and its pages are told now; the code that made them deletes their folders.
	for (const roomId of linked) {
		cutAnswerOf(roomId);
		dropConsultsOfRoom(roomId);
		roomHosts.get(roomId)?.roomGone("deleted");
	}
	forgetPersistentRoomProtection(instance.agentId);
	allRoomsRoomGone(instance.agentId);
	// Only now that the room is gone: a stop in between keeps the files.
	const folderGone = folderToGo !== null && putOwnFolderAway(folderToGo);
	if (folderToGo && !folderGone) deleteFolderAtNextStart(folderToGo);
	if (!folderGone) removeEmptyOwnFolder(ownFolder);
	dropRoomLinux(instance.agentId);
	// A deletion the server hook could not note keeps the detached folder as its proof, which the next start notes before its boot sweep removes it.
	const noted = serverHooks().deletionLanded?.({ kind: "room", roomId: instance.agentId, createdAt, at: new Date().toISOString() }) !== false;

	// Drop the room's in-memory turn bookkeeping so a purged id cannot pin state.
	const turnKeyPrefix = `${instance.agentId}\u0000`;
	for (const key of [...persistentAgentActiveTurns.keys()]) {
		if (key.startsWith(turnKeyPrefix)) persistentAgentActiveTurns.delete(key);
	}

	return { agentId: instance.agentId, purgedAt: Date.now(), status: "purged", ...(options.withOwnFolder ? folderGone ? { ownFolder: "deleted" as const } : folderToGo ? { ownFolder: "later" as const } : ownFolder && fs.existsSync(ownFolder) ? { ownFolder: "kept" as const, keptAt: ownFolder } : {} : {}), ...finishPurge(instance.agentId, tombstone, purgeLockOwner, noted) };
}

const failureReason = (error: unknown): string => (error as NodeJS.ErrnoException)?.code ?? "unknown";

type ScopeAsRead = { kind?: unknown; roomId?: unknown; sourceRoomId?: unknown; targetRoomId?: unknown } | null | undefined;
const scopeNamesRoom = (scope: ScopeAsRead, agentId: PersistentAgentId): boolean =>
	(scope?.kind === "persistent-room" && scope.roomId === agentId) ||
	(scope?.kind === "room-consult" && (scope.sourceRoomId === agentId || scope.targetRoomId === agentId));

/**
 * The files that say a background run is this room's, read as the due scan reads it: its record when whole, else what
 * names the run in its place (damagedRunHead). A damaged record whose scope still names this room counts too, as it always
 * did. Null when the run is not this room's. A read the disk refuses throws.
 */
function runFilesNamingRoom(runId: string, agentId: PersistentAgentId): readonly string[] | null {
	const record = wholeBackgroundRunRecord(runId);
	if (record) return scopeNamesRoom(record.scope, agentId) ? ["run.json"] : null;
	if (damagedRunHead(runId)?.roomId === agentId) return RUN_FILES_NAMING_ITS_ROOM;
	try {
		return scopeNamesRoom(JSON.parse(fs.readFileSync(path.join(backgroundRunsDirectoryPath(), runId, "run.json"), "utf-8"))?.scope, agentId) ? ["run.json"] : null;
	} catch (error) {
		if (!(error instanceof SyntaxError) && !isMissing(error)) throw error;
		return null;
	}
}

/** Deletes what a detached room keeps outside its folder and, last, that folder: a kill in between leaves it, and the boot sweep calls this again. */
function finishPurge(agentId: PersistentAgentId, tombstone: string, purgeLockOwner: ReturnType<typeof roomStepLockOwner>, removeTombstone = true): Pick<PersistentAgentPurgeResult, "removedTaskFolders" | "removedBackgroundRuns" | "failed"> {
	const failed: { target: string; reason: string }[] = [];

	// The room's ledger, in its detached folder, names the task folders outside it.
	const taskIds: string[] = [];
	try {
		const ledger = path.join(tombstone, "runtime", "task-ledger");
		for (const name of fs.readdirSync(ledger)) {
			if (!name.endsWith(".json")) continue;
			try {
				const taskId = taskLedgerRecordFrom(fs.readFileSync(path.join(ledger, name), "utf-8"))?.taskId.trim();
				if (taskId && /^[a-zA-Z0-9_-]{1,80}$/.test(taskId)) taskIds.push(taskId);
			} catch (error) {
				failed.push({ target: "task record", reason: failureReason(error) });
			}
		}
	} catch (error) {
		// A room with no ledger had no tasks; one that cannot be read may name task folders that must go.
		if (!isMissing(error)) failed.push({ target: "task ledger", reason: failureReason(error) });
	}

	// 2. The room's task folders in the global artifact store.
	const tasksRoot = path.resolve(artifactRoot(), "tasks");
	let removedTaskFolders = 0;
	for (const taskId of taskIds) {
		const dir = path.resolve(tasksRoot, taskId);
		if (dir === tasksRoot || !dir.startsWith(tasksRoot + path.sep)) continue;
		try {
			if (!fs.lstatSync(dir, { throwIfNoEntry: false })) continue;
			fs.rmSync(dir, { recursive: true, force: true });
			removedTaskFolders++;
		} catch (error) {
			// One locked folder must not abort the rest — the store GC valve can
			// reclaim it later — but the response says so instead of pretending.
			failed.push({ target: `tasks/${taskId}`, reason: failureReason(error) });
		}
	}

	// 3. The per-room stores that live outside the room dir. Each path is built
	//    from the validated agent id and containment-checked against its store.
	const removeStoreDir = (storeRoot: string, label: string): void => {
		const resolvedRoot = path.resolve(storeRoot);
		const dir = path.resolve(resolvedRoot, agentId);
		if (dir === resolvedRoot || !dir.startsWith(resolvedRoot + path.sep)) {
			// A path that escapes its store root cannot be deleted safely; that
			// is a refusal like any other, not a silent shrug.
			failed.push({ target: label, reason: "containment" });
			return;
		}
		try {
			fs.rmSync(dir, { recursive: true, force: true });
		} catch (error) {
			failed.push({ target: label, reason: failureReason(error) });
		}
	};
	removeStoreDir(productAppStatePath("persistent-room-schedules"), "schedule store");
	removeStoreDir(productAppStatePath("stream-traces"), "stream traces");
	// What Ask your rooms answered from its notes. On a shared server each person's chat is their own, and stays.
	if (!isSharedServer()) {
		try {
			if (!dropAnswersCiting(productAppStatePath("ask-your-rooms"), agentId)) failed.push({ target: "answers in Ask your rooms", reason: "unreadable" });
		} catch (error) {
			failed.push({ target: "answers in Ask your rooms", reason: failureReason(error) });
		}
	}

	// 4. Background-run records scoped to this room. The store is global with the
	//    room only named inside each record, so this is a scan, not a dir drop.
	let removedBackgroundRuns = 0;
	try {
		const runsDir = backgroundRunsDirectoryPath();
		for (const entry of fs.readdirSync(runsDir, { withFileTypes: true })) {
			if (!entry.isDirectory() || !isValidBackgroundRunId(entry.name)) continue;
			try {
				const runDir = path.join(runsDir, entry.name);
				const naming = runFilesNamingRoom(entry.name, agentId);
				if (!naming) continue;
				// What says the run is this room's goes last, with the folder in one step: a run half removed must still say whose it is.
				for (const name of fs.readdirSync(runDir)) if (!naming.includes(name)) fs.rmSync(path.join(runDir, name), { recursive: true, force: true });
				fs.rmSync(runDir, { recursive: true, force: true });
				removedBackgroundRuns++;
			} catch (error) {
				failed.push({ target: `background run ${entry.name}`, reason: failureReason(error) });
			}
		}
	} catch (error) {
		// No background-run store yet has nothing to remove; one that cannot be listed may hold the room's runs.
		if (!isMissing(error)) failed.push({ target: "background runs", reason: failureReason(error) });
	}

	// The purge's own lock comes off once the stores are gone. release is owner-checked
	// in room-lock.cjs: a lock file some other owner wrote in the meantime is
	// never unlinked from here.
	try {
		persistentRoomLock.release(agentId, purgeLockOwner);
	} catch (error) {
		failed.push({ target: "room lock", reason: failureReason(error) });
	}

	if (removeTombstone) {
		try {
			// What was refused is tried again at the next start, which needs the ledger and this folder's name; the rest of the room goes now.
			if (failed.length === 0) fs.rmSync(tombstone, { recursive: true, force: true });
			else for (const dir of [path.join(tombstone, "runtime"), tombstone].filter((dir) => fs.existsSync(dir))) {
				for (const name of fs.readdirSync(dir)) if (name !== "runtime" && name !== "task-ledger") fs.rmSync(path.join(dir, name), { recursive: true, force: true });
			}
		} catch (error) {
			// The room is already gone from every listing; what remains is invisible
			// disk usage the boot sweep reclaims: reported, not hidden.
			failed.push({ target: "room directory remainder", reason: failureReason(error) });
		}
	}
	return { removedTaskFolders, removedBackgroundRuns, failed };
}
