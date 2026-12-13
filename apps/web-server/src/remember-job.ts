// Remember as a job on the server.
//
// A Remember used to live inside one long request: a closed tab or a dropped
// connection aborted it, and whatever it had read was lost. Now the request
// starts a job and the job runs to its end on its own (decision 26). Any tab
// sees it: a second start on the same conversation attaches to the running
// job, the progress route reads it, and Cancel stops it from wherever it is
// pressed.
//
// The job's proposal is kept at `<room>/runtime/remember/<conversationId>/
// proposal.json`, beside the parts cache (remember-parts-cache.ts), so a
// reopened dialog shows it after the page reloaded or the job ended with no
// one waiting. Both go at Save, Discard and Forget.
//
// In memory, with a reading mark on disk: a restart ends a running job, and on
// the desktop the start-up pass (memory-resume.ts) continues a job its mark
// names once, on the model the mark recorded; the parts it had read stay in
// the cache, so it pays only for the missing ones. A job cut again, or one
// whose mark names no model (started before marks did), waits for Generate
// again as before.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createPersistentAgentInstance } from "./persistent-agents.js";
import { removeLeftCopies } from "./forget-erase.js";
import { clearRememberPartNotes, clearRememberWork, isRememberConversationId, partsPath, rememberWorkDir, writeRememberFile } from "./remember-parts-cache.js";
import { roomChangeCountAtStart, roomChangeCountMoved } from "./room-change-count.js";
import { MEMORY_RUN_FORGOTTEN_SENTENCE, MESSAGE_DELETED_RUN_SENTENCE } from "./forget-note-words.js";
import { serverHooks } from "./server-hooks.js";

export type RememberJobState = "reading" | "done" | "failed" | "cancelled";

/** Why a Forget or a delete threw a Remember away: a note it may have read was forgotten, or a message of the chat was deleted. */
export type ForgetDiscardReason = "note-forgotten" | "message-deleted";
/** Why a job was stopped: by Cancel (none), because another window saved or forgot its conversation, or by a Forget or a delete. */
export type RememberCancelReason = "saved" | "forgotten" | ForgetDiscardReason;
const isDiscardReason = (value: unknown): value is ForgetDiscardReason => value === "note-forgotten" || value === "message-deleted";

export interface RememberJobView {
	jobId: string;
	state: RememberJobState;
	proposal?: unknown;
	error?: unknown;
	reason?: RememberCancelReason;
}

interface RememberJob {
	jobId: string;
	state: RememberJobState;
	error?: unknown;
	reason?: RememberCancelReason;
	controller: AbortController;
	settled: Promise<void>;
	/** The key the start that made this job sent: a page whose start got no answer stops its job by it. */
	startKey?: string;
}

/** A finished entry this computer would not store (draft). */
export const REMEMBER_NOT_STORED_SENTENCE = "Remember could not store the entry on this computer. Nothing was saved. Generate again.";

/** The reply for a stopped job: a save or a Forget from another window is an outcome, Cancel is "cancelled". */
export function rememberCancelledReply(view: Pick<RememberJobView, "reason">): { error: string; code: string } {
	if (view.reason === "saved") return { error: "This conversation was saved from another window.", code: "remember_saved_elsewhere" };
	if (view.reason === "forgotten") return { error: "This conversation was forgotten from another window.", code: "remember_forgotten_elsewhere" };
	if (view.reason === "note-forgotten") return { error: MEMORY_RUN_FORGOTTEN_SENTENCE, code: "memory_run_forgotten" };
	if (view.reason === "message-deleted") return { error: MESSAGE_DELETED_RUN_SENTENCE, code: "memory_run_forgotten" };
	return { error: "Remember was cancelled. Nothing was saved.", code: "remember_cancelled" };
}

const jobs = new Map<string, RememberJob>();

function roomDir(agentId: string): { agentId: string; rootDir: string } {
	const instance = createPersistentAgentInstance(agentId);
	return { agentId: instance.agentId, rootDir: instance.rootDir };
}

function jobKey(agentId: string, conversationId: string): string {
	return `${roomDir(agentId).agentId}\u0000${conversationId}`;
}

function proposalPath(agentId: string, conversationId: string): string {
	return path.join(rememberWorkDir(roomDir(agentId).rootDir, conversationId), "proposal.json");
}

/** Written while a job reads, removed when it ends: one left behind means a restart cut the job. */
function readingMarkerPath(agentId: string, conversationId: string): string {
	return path.join(rememberWorkDir(roomDir(agentId).rootDir, conversationId), "reading.json");
}

/** A kept proposal a Forget discarded leaves this in its place, ids only, so every tab's dialog says why it went. */
interface DiscardedProposal {
	jobId: string;
	discarded: ForgetDiscardReason;
}

/** What a job needs to run again after a restart, kept in its reading mark: the start's key, its request, its folder and its model. */
export interface RememberJobRecord {
	startKey?: string;
	request: Record<string, unknown>;
	runtimeCwd: string;
	model: { provider: string; model: string };
	/** The start-up pass had its one go at this job, continuing it or leaving it: at any later start it waits for Generate again. */
	continued?: true;
}

/** A job a restart cut, as its reading mark keeps it. */
export interface CutRememberJob {
	conversationId: string;
	jobId: string;
	record: RememberJobRecord;
}

function recordOf(marker: any): RememberJobRecord | null {
	const model = marker?.model;
	if (!model || typeof model.provider !== "string" || typeof model.model !== "string") return null;
	if (!marker.request || typeof marker.request !== "object" || typeof marker.runtimeCwd !== "string") return null;
	return { ...(typeof marker.startKey === "string" ? { startKey: marker.startKey } : {}), request: marker.request, runtimeCwd: marker.runtimeCwd, model: { provider: model.provider, model: model.model }, ...(marker.continued === true ? { continued: true as const } : {}) };
}

/**
 * The room's jobs a restart cut that the start-up pass may continue: a reading mark with no job reading now, a record
 * whole, and not continued before.
 */
export function cutRememberJobs(agentId: string): CutRememberJob[] {
	const dir = path.join(roomDir(agentId).rootDir, "runtime", "remember");
	let conversations: string[];
	try {
		conversations = fs.readdirSync(dir);
	} catch {
		return [];
	}
	const cut: CutRememberJob[] = [];
	for (const conversationId of conversations) {
		try {
			if (jobs.has(jobKey(agentId, conversationId))) continue;
			const marker = JSON.parse(fs.readFileSync(readingMarkerPath(agentId, conversationId), "utf-8"));
			const record = recordOf(marker);
			if (record && !record.continued && typeof marker.jobId === "string") cut.push({ conversationId, jobId: marker.jobId, record });
		} catch {
			// No mark, or one that can't be read: nothing to continue.
		}
	}
	return cut;
}

/** The start-up pass leaves this cut job as the restart left it (its model can't run, its conversation moved on): a later start leaves it too. */
export function passOverCutRememberJob(agentId: string, conversationId: string): void {
	const marker = readingMarkerPath(agentId, conversationId);
	try {
		const kept = JSON.parse(fs.readFileSync(marker, "utf-8"));
		writeRememberFile(marker, { ...kept, continued: true });
	} catch {
		// No mark, or one that can't be read: cutRememberJobs passes it over anyway.
	}
}

function readKeptProposal(agentId: string, conversationId: string): RememberJobView | null {
	try {
		const kept = JSON.parse(fs.readFileSync(proposalPath(agentId, conversationId), "utf-8")) as { jobId?: unknown; proposal?: unknown; discarded?: unknown };
		if (typeof kept.jobId === "string" && isDiscardReason(kept.discarded)) return { jobId: kept.jobId, state: "cancelled", reason: kept.discarded };
		if (typeof kept.jobId !== "string" || !kept.proposal) return null;
		return { jobId: kept.jobId, state: "done", proposal: kept.proposal };
	} catch {
		return null;
	}
}

/**
 * Starts a Remember on this conversation, or attaches to the one already
 * reading it. `run` gets the job's signal, which only Cancel aborts. A job
 * Cancel stopped is never attached to: the new one starts once it has ended.
 * `startKey` is kept with a job this start makes, never with one it attaches to.
 */
export function startRememberJob(agentId: string, conversationId: string, run: (signal: AbortSignal) => Promise<unknown>, startKey?: string, record?: RememberJobRecord): { jobId: string; attached: boolean } {
	const key = jobKey(agentId, conversationId);
	const running = jobs.get(key);
	if (running?.state === "reading" && !running.controller.signal.aborted) return { jobId: running.jobId, attached: true };
	const controller = new AbortController();
	// The room's change count as the read starts: a Forget since means the proposal may hold words that are gone.
	const changeCount = roomChangeCountAtStart(agentId);
	const job: RememberJob = { jobId: `rj_${crypto.randomBytes(6).toString("hex")}`, state: "reading", controller, settled: Promise.resolve(), ...(startKey ? { startKey } : {}) };
	jobs.set(key, job);
	const marker = readingMarkerPath(agentId, conversationId);
	try {
		writeRememberFile(marker, { jobId: job.jobId, startedAt: new Date().toISOString(), ...(record ?? {}) });
	} catch {
		// Only the restart line depends on it.
	}
	job.settled = (async () => {
		try {
			if (running?.state === "reading") await running.settled;
			const proposal = await run(controller.signal);
			serverHooks().draftReady?.(agentId, controller);
			if (controller.signal.aborted) {
				job.state = "cancelled";
				return;
			}
			if (roomChangeCountMoved(agentId, changeCount)) {
				job.state = "cancelled";
				job.reason = "note-forgotten";
				return;
			}
			try {
				// The count rides inside the proposal too: the page sends it back with Save, so a tab that kept the page
				// after Discard took this file is still refused once a Forget came.
				writeRememberFile(proposalPath(agentId, conversationId), { jobId: job.jobId, savedAt: new Date().toISOString(), changeCount, proposal: { ...(proposal as object), changeCount } });
			} catch (error) {
				// The dialog reads the page from disk: one this computer would not store (a full disk, a file another program holds) is said plainly.
				console.warn(`[remember] the finished entry could not be stored: ${error instanceof Error ? error.message : String(error)}`);
				throw new Error(REMEMBER_NOT_STORED_SENTENCE);
			}
			job.state = "done";
		} catch (error) {
			job.state = controller.signal.aborted ? "cancelled" : "failed";
			job.error = error;
		} finally {
			// A newer job on the same conversation keeps its own marker.
			if (jobs.get(key) === job) {
				try { fs.rmSync(marker, { force: true }); } catch {}
			}
		}
	})();
	return { jobId: job.jobId, attached: false };
}

/**
 * True while a Remember that was reading this conversation as the app stopped
 * is still unfinished: its marker is on disk and no job is reading now. Every
 * tab that opens the room says so, until Generate again starts a new read (its
 * own marker replaces this one) or Discard clears the work. Any proposal an
 * older Remember kept goes at once, since the cut read was newer.
 */
export function takeRestartedRemember(agentId: string, conversationId: string): boolean {
	if (jobs.has(jobKey(agentId, conversationId))) return false;
	if (!fs.existsSync(readingMarkerPath(agentId, conversationId))) return false;
	fs.rmSync(proposalPath(agentId, conversationId), { force: true });
	return true;
}

/** A restart, for smokes: the jobs in memory are gone, what is on disk stays. */
export function forgetRememberJobsForTests(): void {
	jobs.clear();
}

/**
 * The job on this conversation: the one in memory, else the proposal a
 * finished one kept on disk, else null. A read a restart cut is newer than any
 * kept proposal, so then it is null and the restart line is said.
 */
export function getRememberJob(agentId: string, conversationId: string): RememberJobView | null {
	const job = jobs.get(jobKey(agentId, conversationId));
	if (job && job.state !== "done") return { jobId: job.jobId, state: job.state, ...(job.error !== undefined ? { error: job.error } : {}), ...(job.reason ? { reason: job.reason } : {}) };
	if (!job && fs.existsSync(readingMarkerPath(agentId, conversationId))) return null;
	return readKeptProposal(agentId, conversationId);
}

/** Whether this conversation's job is the one a start with this key made. */
export function rememberJobStartedWith(agentId: string, conversationId: string, startKey: string): boolean {
	return jobs.get(jobKey(agentId, conversationId))?.startKey === startKey;
}

/** Stops the running job on this conversation, saying why when a save or a Forget stopped it. False when none is reading. */
export function cancelRememberJob(agentId: string, conversationId: string, reason?: RememberCancelReason): boolean {
	const job = jobs.get(jobKey(agentId, conversationId));
	if (!job || job.state !== "reading") return false;
	if (reason) job.reason = reason;
	job.controller.abort();
	return true;
}

/** The rooms with a job still reading: a shared server's sweep goes on while one of a private conversation runs. */
export function roomsRememberJobsRead(): string[] {
	return [...jobs].flatMap(([key, job]) => (job.state === "reading" ? [key.slice(0, key.indexOf("\u0000"))] : []));
}

/** Stops each running job whose room `which` picks, by the job's key: a shared server's stop for a person whose private conversation they no longer hold. */
export function cancelRememberJobsWhere(which: (agentId: string) => boolean): void {
	for (const [key, job] of jobs) {
		const agentId = key.slice(0, key.indexOf("\u0000"));
		if (job.state === "reading" && which(agentId)) job.controller.abort();
	}
}

/** Resolves when the job on this conversation has ended (at once when there is none). */
export async function rememberJobSettled(agentId: string, conversationId: string): Promise<void> {
	await jobs.get(jobKey(agentId, conversationId))?.settled;
}

/**
 * Discard: stops a running job and deletes its kept proposal and notes. A
 * stopped job stays until its read has ended, so a Generate right after waits
 * for it instead of meeting its reading mark.
 */
export function discardRememberJob(agentId: string, conversationId: string): void {
	const key = jobKey(agentId, conversationId);
	const job = jobs.get(key);
	if (cancelRememberJob(agentId, conversationId)) void job!.settled.then(() => { if (jobs.get(key) === job) jobs.delete(key); });
	else jobs.delete(key);
	clearRememberWork(roomDir(agentId).rootDir, conversationId);
}

/**
 * A Forget erased words a Remember may have read: each job reading in the room stops, and each proposal kept for a
 * dialog is replaced by a mark that says why it went. Nothing starts again by itself; Generate again reads anew.
 */
export function discardRememberDraftsForForget(agentIdRaw: string, reason: ForgetDiscardReason = "note-forgotten"): void {
	const { agentId, rootDir } = roomDir(agentIdRaw);
	for (const [key, job] of jobs) {
		if (!key.startsWith(`${agentId}\u0000`)) continue;
		if (job.state === "reading") {
			job.reason = reason;
			job.controller.abort();
		} else if (job.state === "done") {
			job.state = "cancelled";
			job.reason = reason;
		}
	}
	// Only a missing folder means nothing kept: one that can't be read leaves the Forget unfinished. A name there that
	// is no conversation's (a file the system put there) holds nothing of ours.
	let conversations: string[];
	try {
		conversations = fs.readdirSync(path.join(rootDir, "runtime", "remember"), { withFileTypes: true }).filter((entry) => entry.isDirectory() && isRememberConversationId(entry.name)).map((entry) => entry.name);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
		throw error;
	}
	for (const conversationId of conversations) {
		const file = path.join(rememberWorkDir(rootDir, conversationId), "proposal.json");
		let text: string | null = null;
		try {
			text = fs.readFileSync(file, "utf-8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
		}
		if (text !== null) {
			let kept: { jobId?: unknown; proposal?: unknown } | null = null;
			try {
				kept = JSON.parse(text);
			} catch {
				// A proposal that is no longer JSON may still hold the words: it goes, and Save is refused by the count.
				fs.rmSync(file, { force: true });
			}
			if (typeof kept?.jobId === "string" && kept.proposal) {
				const mark: DiscardedProposal = { jobId: kept.jobId, discarded: reason };
				writeRememberFile(file, mark);
			}
		}
		// The parts' notes hold the conversation's reading of the forgotten words: they go, every conversation's, with or
		// without a proposal. A job reading now keeps no part's note once it was stopped above. So do the copies a killed
		// write left of either file.
		clearRememberPartNotes(rootDir, conversationId);
		for (const left of [file, partsPath(rootDir, conversationId)]) if (!removeLeftCopies(left)) throw new Error("a copy of a Remember's file a killed write left can't be removed");
	}
}

/**
 * Throws when a Forget discarded this conversation's proposal, or one happened after its read started: its save never
 * lands. `sentCount` is the count inside the proposal the page sent, which still holds when Discard took the file.
 */
export function refuseRememberSaveAfterForget(agentIdRaw: string, conversationId: string, sentCount?: unknown): void {
	const { agentId } = roomDir(agentIdRaw);
	let kept: { discarded?: unknown; changeCount?: unknown } | null = null;
	try {
		kept = JSON.parse(fs.readFileSync(proposalPath(agentId, conversationId), "utf-8"));
	} catch {
		kept = null;
	}
	const job = jobs.get(jobKey(agentId, conversationId));
	const moved = (count: unknown) => typeof count === "number" && roomChangeCountMoved(agentId, count);
	const reason = [kept?.discarded, job?.reason].find(isDiscardReason);
	const discarded = reason !== undefined || moved(kept?.changeCount) || moved(sentCount);
	if (discarded) throw Object.assign(new Error(reason === "message-deleted" ? MESSAGE_DELETED_RUN_SENTENCE : MEMORY_RUN_FORGOTTEN_SENTENCE), { statusCode: 409, code: "memory_run_forgotten" });
}

/** A kept proposal the conversation has moved past: it goes, the notes on the parts stay for the next Generate. */
export function dropKeptProposal(agentId: string, conversationId: string): void {
	jobs.delete(jobKey(agentId, conversationId));
	fs.rmSync(proposalPath(agentId, conversationId), { force: true });
}
