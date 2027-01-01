import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { rowUsageOf } from "./call-usage.js";
import { reportBriefFor } from "./scheduled-report-brief.js";
import { noticeUnopenedReports } from "./scheduled-report-offers.js";
import { noteRunFailed } from "./tasks-after-limit.js";
import { AI_DID_NOT_ANSWER, AiDidNotAnswerError } from "./unattended-failure.js";
import { isTickedOff, reminderSaid } from "./due-reminders.js";
import { lineWhenDue, reminderName, remindsOf } from "./room-jobs/reminder-words.js";
import { isMailWaitRun } from "./everyday-apps/mail-wait-offer.js";
import { readMailWaits } from "./everyday-apps/mail-waits.js";
import { isFolderWaitRun } from "./folder-waits/folder-wait-offer.js";
import { arrivedFor, readFolderWaits } from "./folder-waits/folder-waits.js";
import { isWaitRun } from "./folder-waits/wait-run.js";
import { WATCH_PROMPT_MARK } from "./room-browser/watch-prompt.js";
import { stillWanted } from "./asked-by-app.js";
import { RUN_STOPPED_REASON, runsNow } from "./scheduled-runs-now.js";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
	claimBackgroundRunLease,
	extendBackgroundRunLease,
	generateBackgroundRunLeaseToken,
	claimableNewestScheduledPromptRuns,
	recoverExpiredBackgroundRunLeases,
	reviveTransientlyBlockedBackgroundRuns,
	readBackgroundRun,
	updateClaimedBackgroundRunStatus,
	type BackgroundRunArtifacts,
	type BackgroundRunRecord,
	type BackgroundRunStatus,
	type BackgroundRunTarget,
} from "./background-runs.js";
import { executePersistentRoomBackgroundPrompt, type PersistentRoomBackgroundExecutionResult, type PersistentRoomBackgroundSpend } from "./persistent-room-background-execution.js";
import { RUN_AWAY, RUN_QUESTION_DECLINED, RUN_STEP_KEPT } from "./scheduled-run-question-declined.js";
import { livePathHasTurns } from "./scheduled-run-nothing-new.js";
import { QUESTION_NOT_NOW_REASON, QUESTION_UNANSWERED_REASON, type RunAccount } from "./scheduled-run-questions.js";
import { whileReserved, type AnswerAsker } from "./room-answer-asker.js";
import { createPersistentAgentInstance, deletePersistentAgentThread, recordPersistentAgentUnseenLandedAnswer } from "./persistent-agents.js";
import { spendingStop } from "./spending-limit.js";
import { SPENDING_LIMIT_CODE, spendingStopRunSentence } from "./spending-limit-words.js";
import { appendUsageOnce, resolveUsageAuthType, USAGE_ROW_UNCHECKED, usageMovedNothing } from "./usage-log.js";
import { INTERRUPTED_SCHEDULED_RUN_SENTENCE, SERVER_STOPPED_REASON, SERVER_STOPPING_CODE, serverStopping } from "./server-stop.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { giveRoomTo, roomCanGiveWay } from "./room-gives-way.js";
import { ROOM_HOST_ENDED, cardWaitsIn, hostHoldingRoom, roomHosts } from "./room-live-sessions.js";
import { activePersistentRoomLock } from "./persistent-agent-store.js";
import {
	inspectScheduledPromptBackgroundRunIdempotency,
	mergeScheduledPromptBackgroundRunArtifacts,
	scheduledPromptBackgroundRunArtifactPaths,
	scheduledPromptBackgroundRunHasInputArtifact,
	scheduledPromptBackgroundRunHasOutputArtifact,
	writeScheduledPromptBackgroundRunInputArtifact,
	writeScheduledPromptBackgroundRunOutputArtifact,
} from "./scheduled-prompt-background-artifacts.js";
import { checkScheduledPromptBackgroundRunExecutionReadiness, SCHEDULE_CHANGED_REASON, scheduleChangedMessage, scheduledRunMetCurrentConversation } from "./scheduled-prompt-background-readiness.js";
import {
	persistentRoomScheduleOccurrenceBeforeStart,
	readPersistentRoomScheduleStore,
	validatePersistentRoomScheduleRoomId,
	type PersistentRoomScheduleJob,
} from "../../../pi-package/extensions/schedule-prompt/index.js";

/** Whether an AI wrote what the task says to do: it was made from a card in the chat, or waits for a mail or a file as such a card says. */
function wordsByAi(roomId: string, job: PersistentRoomScheduleJob): boolean {
	const from = isMailWaitRun(job) ? readMailWaits(roomId).find((wait) => job.prompt.includes(wait.instructions))?.requestId : isFolderWaitRun(job) ? readFolderWaits(roomId).find((wait) => job.prompt.includes(wait.instructions))?.requestId : job.requestId;
	return from?.startsWith("offer-") === true;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = process.env.EXXETA_HOME ? path.resolve(process.env.EXXETA_HOME) : path.resolve(__dirname, "..", "..", "..");
const roomLock = createRequire(import.meta.url)(path.join(REPO_ROOT, "bin", "lib", "room-lock.cjs")) as {
	tryAcquire: (agentId: string, owner: Record<string, unknown>) => { ok: boolean; heldBy?: { surface?: string; acquiredAt?: number } };
	heartbeat: (agentId: string, owner: Record<string, unknown>) => void;
	release: (agentId: string, owner: Record<string, unknown>) => void;
};

export interface ScheduledPromptBackgroundExecutionTransitionSummary {
	runId: string;
	previousStatus: BackgroundRunStatus;
	finalStatus: BackgroundRunStatus;
	reason: string;
	threadId?: string;
}

export interface ScheduledPromptBackgroundExecutionRecoverySummary {
	runId: string;
	finalStatus: BackgroundRunStatus;
	reason: string;
}

/** A run the tick stopped waiting for while its card waits: it keeps its room's lock and lease, and records its own end. */
export interface ScheduledPromptBackgroundParkedRun {
	runId: string;
	/** Its end as the tick would have read it; null when the run's record could not be read after it threw. */
	ended: Promise<ScheduledPromptBackgroundExecutionTransitionSummary | null>;
}

export interface ScheduledPromptBackgroundExecutionSummary {
	workerId: string;
	recovered: ScheduledPromptBackgroundExecutionRecoverySummary[];
	processed: ScheduledPromptBackgroundExecutionTransitionSummary[];
	parked: ScheduledPromptBackgroundParkedRun[];
	skipped: Array<{ runId: string; reason: string }>;
	counts: {
		recovered: number;
		claimed: number;
		processed: number;
		parked: number;
		skipped: number;
		succeeded: number;
		failed: number;
		deferred: number;
		blocked: number;
		cancelled: number;
	};
}

export interface ProcessScheduledPromptBackgroundRunExecutionOnceInput {
	workerId?: string;
	now?: Date;
	limit?: number;
	leaseMs?: number;
	heartbeatMs?: number;
	executePrompt?: typeof executePersistentRoomBackgroundPrompt;
	/** How long a run's turn may take; without it, the edition's limit, none on the desktop. */
	runLimitMs?: number;
	/** After this long a run goes on by itself, and the other rooms' tasks no longer wait for it. */
	setAsideMs?: number;
	/** Whether a run whose lease ran out runs again; without it, the edition's rule, yes on the desktop. */
	retriesInterrupted?: boolean;
	/** The server's logger, for the lines an operator's alerts read. */
	logger?: ScheduledRunLogger;
}

export interface ScheduledRunLogger {
	warn?: (value: unknown, message?: string) => void;
}

export const SCHEDULED_RUN_TIME_LIMIT_REASON = "time_limit";
export const INTERRUPTED_BY_RESTART_REASON = "interrupted_by_restart";

// The ends of a run through its limit whose message is the sentence the person reads in the room.
const LIMIT_ENDS: ReadonlySet<string> = new Set([SCHEDULED_RUN_TIME_LIMIT_REASON, QUESTION_NOT_NOW_REASON, QUESTION_UNANSWERED_REASON, RUN_STOPPED_REASON, AI_DID_NOT_ANSWER]);

export function scheduledRunTimeLimitSentence(limitMs: number): string {
	const minutes = Math.max(1, Math.round(limitMs / 60_000));
	return `exxperts stopped this scheduled task after ${minutes} minute${minutes === 1 ? "" : "s"}, this server's limit. Split it into smaller tasks, or ask your admin to raise the limit.`;
}

const DEFAULT_EXECUTION_LIMIT = 1;
const HELD_ROOM_RETRY_MS = 60 * 1000;
const SET_ASIDE_AFTER_MS = 10 * 60 * 1000;
const DEFAULT_EXECUTION_LEASE_MS = 5 * 60 * 1000;
const DEFAULT_EXECUTION_HEARTBEAT_MS = 30 * 1000;
// How often a run through the room's host looks for a card of its answer waiting.
const WAITING_CARD_CHECK_MS = 1000;
const PROCESS_RANDOM = crypto.randomBytes(8).toString("hex");

export function createScheduledPromptBackgroundExecutionWorkerId(): string {
	const host = os.hostname().replace(/[^a-zA-Z0-9_.:-]+/g, "_").slice(0, 80) || "unknown-host";
	return `scheduler-execution:${host}:${process.pid}:${PROCESS_RANDOM}`;
}

function normalizeNow(now: Date | undefined): Date {
	const date = now ? new Date(now) : new Date();
	if (Number.isNaN(date.getTime())) throw new Error("invalid scheduled prompt background execution reference time");
	return date;
}

function normalizeLimit(value: unknown): number {
	if (value === undefined || value === null) return DEFAULT_EXECUTION_LIMIT;
	const limit = Number(value);
	if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("invalid scheduled prompt background execution limit");
	return Math.min(limit, 10);
}

function normalizeLeaseMs(value: unknown): number {
	if (value === undefined || value === null) return DEFAULT_EXECUTION_LEASE_MS;
	const leaseMs = Number(value);
	if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0) throw new Error("invalid scheduled prompt background execution lease duration");
	return leaseMs;
}

function normalizeHeartbeatMs(value: unknown, leaseMs: number): number {
	if (value === undefined || value === null) return Math.min(DEFAULT_EXECUTION_HEARTBEAT_MS, Math.max(1_000, Math.floor(leaseMs / 2)));
	const heartbeatMs = Number(value);
	if (!Number.isSafeInteger(heartbeatMs) || heartbeatMs <= 0) throw new Error("invalid scheduled prompt background execution heartbeat interval");
	return Math.min(heartbeatMs, Math.max(1_000, Math.floor(leaseMs / 2)));
}

function roomScope(run: BackgroundRunRecord): { roomId: string; schedulerJobId: string } {
	if (run.kind !== "scheduled-prompt") throw new Error("background run is not a scheduled prompt run");
	if (run.scope.kind !== "persistent-room") throw new Error("scheduled prompt run is not scoped to a persistent room");
	const roomId = validatePersistentRoomScheduleRoomId(run.scope.roomId);
	const schedulerJobId = String(run.source.schedulerJobId ?? "").trim();
	if (!schedulerJobId) throw new Error("scheduled prompt run is missing scheduler job id");
	return { roomId, schedulerJobId };
}

function safeErrorMessage(error: unknown): string {
	const message = (error as Error)?.message ? String((error as Error).message) : String(error);
	return message.trim().slice(0, 1000) || "unknown error";
}

function safeErrorCode(error: unknown): string {
	const code = String((error as any)?.code ?? "").trim();
	return code && /^[a-zA-Z0-9_.:-]+$/.test(code) ? code.slice(0, 120) : "execution_failed";
}

// Whose connectors a run may use, read from the job at each run: its setter, "nobody" for a setter that can't be
// read, and the room owner's for a job from before setters were kept (room-answer-asker.ts); a run fixes that owner
// when it starts (accountOf).
function setterOf(job: PersistentRoomScheduleJob): { setUpBy?: AnswerAsker } {
	return job.setUpBy === undefined ? {} : { setUpBy: job.setUpBy === "unknown" ? "nobody" : job.setUpBy };
}

// Whose account a run's connector steps act under, recorded as the run starts and never looked up again while its
// questions wait: its setter, or for a job from before setters were kept, the owner on the room's record now (the
// desktop's room owner, where rooms name no one); "nobody" where neither can be read. On a shared server the run is
// for that person (whileReserved), so its connectors are never more than theirs: a card is theirs to say yes to, and
// the call it lets through uses only connectors they may use, even when the room changes owner while the run waits.
function accountOf(roomId: string, job: PersistentRoomScheduleJob): RunAccount {
	const { setUpBy } = setterOf(job);
	if (setUpBy !== undefined) return setUpBy;
	if (!isSharedServer()) return "room owner";
	try {
		return serverHooks().roomOwnerOnRecord?.(roomId) ?? "nobody";
	} catch {
		return "nobody";
	}
}

function readEnabledSchedulePrompt(run: BackgroundRunRecord): { job: PersistentRoomScheduleJob; prompt: string } | { status: "cancelled"; reason: string; message: string } | { status: "blocked"; reason: string; message: string } {
	const { roomId, schedulerJobId } = roomScope(run);
	try {
		const job = readPersistentRoomScheduleStore(roomId).jobs.find((candidate) => candidate.id === schedulerJobId) ?? null;
		if (!job) return { status: "cancelled", reason: "schedule_missing", message: `Scheduled prompt no longer exists: ${schedulerJobId}.` };
		if (!job.enabled) return { status: "cancelled", reason: "schedule_disabled", message: `Scheduled prompt is disabled: ${job.name} (${job.id}).` };
		if (persistentRoomScheduleOccurrenceBeforeStart(job, run.source.dueAt)) return { status: "cancelled", reason: SCHEDULE_CHANGED_REASON, message: scheduleChangedMessage(job) };
		const paused = job.setUpBy === undefined || job.setUpBy === "unknown" ? undefined : serverHooks().scheduledRunPause?.(roomId, undefined, job.setUpBy);
		if (paused) return { status: "blocked", reason: "owner_paused", message: paused };
		return { job, prompt: job.prompt };
	} catch (error) {
		return { status: "blocked", reason: "schedule_store_unreadable", message: `Scheduled prompt store cannot be read safely: ${safeErrorMessage(error)}` };
	}
}

function statusCountKey(status: BackgroundRunStatus): "succeeded" | "failed" | "deferred" | "blocked" | "cancelled" | null {
	if (status === "succeeded" || status === "failed" || status === "deferred" || status === "blocked" || status === "cancelled") return status;
	return null;
}

function schedulerLockOwner(input: { runId: string; token: string; lockId: string }): Record<string, unknown> {
	return {
		surface: "scheduler",
		pid: process.pid,
		lockId: input.lockId,
		runId: input.runId,
		label: `scheduled background run ${input.runId}`,
	};
}

function updateRunningReason(input: { run: BackgroundRunRecord; token: string; now: Date; target?: BackgroundRunTarget; artifacts?: BackgroundRunArtifacts }): BackgroundRunRecord {
	return updateClaimedBackgroundRunStatus({
		runId: input.run.runId,
		token: input.token,
		status: "running",
		reason: "claimed_for_execution",
		message: null,
		...(input.target ? { target: input.target } : {}),
		...(input.artifacts ? { artifacts: input.artifacts } : {}),
		now: input.now,
		clearLease: false,
	});
}

function terminalUpdate(input: {
	run: BackgroundRunRecord;
	token: string;
	status: BackgroundRunStatus;
	reason: string;
	message?: string;
	target?: BackgroundRunTarget | null;
	artifacts?: BackgroundRunArtifacts;
	warnings?: string[];
	error?: { code: string; message: string } | null;
	now?: Date;
}): BackgroundRunRecord {
	return updateClaimedBackgroundRunStatus({
		runId: input.run.runId,
		token: input.token,
		status: input.status,
		reason: input.reason,
		...(input.message !== undefined ? { message: input.message } : {}),
		...(input.target !== undefined ? { target: input.target } : {}),
		...(input.artifacts ? { artifacts: input.artifacts } : {}),
		...(input.warnings ? { warnings: input.warnings } : {}),
		...(input.error !== undefined ? { error: input.error } : {}),
		now: input.now,
	});
}

// A run through the room's host holds no lock of its own: only its lease beats.
function startHeartbeat(input: { roomId: string; lockOwner: Record<string, unknown> | undefined; runId: string; token: string; leaseMs: number; heartbeatMs: number }): () => void {
	const timer = setInterval(() => {
		try { extendBackgroundRunLease({ runId: input.runId, token: input.token, leaseMs: input.leaseMs }); } catch {}
		if (input.lockOwner) try { roomLock.heartbeat(input.roomId, input.lockOwner); } catch {}
	}, input.heartbeatMs);
	return () => clearInterval(timer);
}

function completedArtifactsForEvidence(run: BackgroundRunRecord): BackgroundRunArtifacts {
	const paths = scheduledPromptBackgroundRunArtifactPaths(run.runId);
	return mergeScheduledPromptBackgroundRunArtifacts(run.artifacts, {
		...(run.artifacts?.inputRelPath || !scheduledPromptBackgroundRunHasInputArtifact(run) ? {} : { inputRelPath: paths.inputRelPath }),
		...(run.artifacts?.outputRelPath || !scheduledPromptBackgroundRunHasOutputArtifact(run) ? {} : { outputRelPath: paths.outputRelPath }),
	});
}

/**
 * Removes the conversation a quiet run made for itself. The run's own turn is still in its session file, off the path
 * the step back left, which the delete every leave uses counts as a turn: so the file goes first, only while that path
 * holds none, then the delete runs with all its checks. A failure leaves an empty conversation, logged by kind only;
 * the run, its answer kept and paid for, stays done.
 */
function dropRunThread(roomId: string, threadId: string, logger: ScheduledRunLogger | undefined): void {
	try {
		const session = createPersistentAgentInstance(roomId).runtimePiSessionPath(threadId);
		if (!livePathHasTurns(session)) fs.rmSync(session, { force: true });
		deletePersistentAgentThread(roomId, threadId);
	} catch (error) {
		logger?.warn?.({ kind: (error as Error)?.name }, "a quiet run's own conversation could not be removed");
	}
}

/**
 * What a run spent that isn't in the shared ledger yet, as one row: a run through the room's host.
 * One here writes each call as it ends (persistent-room-background-execution.ts). Provider auth just succeeded, so the authType lookup can assume
 * configured. Keyed on the run id so a re-executed run can never bill the same
 * occurrence twice; a row written without that check is told to the operator.
 */
function billRun(runId: string, roomId: string, { model, usage }: PersistentRoomBackgroundSpend, logger: ScheduledRunLogger | undefined): void {
	if (!usage) return;
	const unreadable = appendUsageOnce({
		ts: Date.now(),
		agent: roomId,
		persona: "business",
		model: model.model,
		provider: model.provider,
		authType: resolveUsageAuthType(model.provider, true),
		kind: "scheduled",
		...rowUsageOf(usage),
		runId,
		...(usage.calls ? { calls: usage.calls } : {}),
	}, (message) => console.warn(message));
	if (unreadable) logger?.warn?.({ err: unreadable }, USAGE_ROW_UNCHECKED);
}

async function executeClaimedRun(input: {
	claimed: BackgroundRunRecord;
	token: string;
	workerId: string;
	now: Date;
	leaseMs: number;
	heartbeatMs: number;
	executePrompt: typeof executePersistentRoomBackgroundPrompt;
	runLimitMs: number | undefined;
	setAsideMs: number;
	logger: ScheduledRunLogger | undefined;
	/** Called when the run's first card waits, or it takes long: the tick stops waiting for it. */
	parked: () => void;
	/** The conversation a page has just left to this run. */
	left: string | undefined;
}): Promise<ScheduledPromptBackgroundExecutionTransitionSummary> {
	let run = updateRunningReason({ run: input.claimed, token: input.token, now: input.now });
	const previousStatus = input.claimed.status;
	const { roomId } = roomScope(run);
	const preReadiness = checkScheduledPromptBackgroundRunExecutionReadiness({ run, now: input.now, workerId: input.workerId, left: input.left });
	if (preReadiness.status !== "queued" || preReadiness.readiness.result !== "ready" || !preReadiness.target || preReadiness.target.kind === "none") {
		const updated = updateClaimedBackgroundRunStatus({
			runId: run.runId,
			token: input.token,
			status: preReadiness.status,
			reason: preReadiness.reason,
			message: preReadiness.message,
			target: preReadiness.target ?? null,
			readiness: preReadiness.readiness,
			now: input.now,
		});
		return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? preReadiness.reason };
	}

	const target = preReadiness.target;
	// On a shared server a room with open pages runs the prompt through their live session, which holds the room's lock.
	const host = isSharedServer() && target.kind === "resume-thread" ? roomHosts.get(roomId) : undefined;
	const throughHost = host && host.conversationId === target.threadId ? host : undefined;
	const lockId = `scheduler_${run.runId}_${crypto.randomBytes(8).toString("hex")}`;
	const owner = throughHost ? undefined : schedulerLockOwner({ runId: run.runId, token: input.token, lockId });
	const acquired = owner ? roomLock.tryAcquire(roomId, owner) : { ok: true };
	if (!acquired.ok) {
		const updated = terminalUpdate({
			run,
			token: input.token,
			status: "deferred",
			reason: "room_in_use",
			message: "Persistent room is currently open or locked by another surface; scheduled background execution should retry later.",
			target,
			now: input.now,
		});
		return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? "room_in_use" };
	}

	let stopHeartbeat: (() => void) | null = null;
	let limitTimer: ReturnType<typeof setTimeout> | undefined;
	let setAside: ReturnType<typeof setTimeout> | undefined;
	let cardCheck: ReturnType<typeof setInterval> | undefined;
	try {
		const postReadiness = throughHost ? preReadiness : checkScheduledPromptBackgroundRunExecutionReadiness({ run, now: new Date(), workerId: input.workerId, expectedSchedulerLockId: lockId, left: input.left });
		if (postReadiness.status !== "queued" || postReadiness.readiness.result !== "ready" || !postReadiness.target || postReadiness.target.kind === "none") {
			const updated = updateClaimedBackgroundRunStatus({
				runId: run.runId,
				token: input.token,
				status: postReadiness.status,
				reason: postReadiness.reason,
				message: postReadiness.message,
				target: postReadiness.target ?? null,
				readiness: postReadiness.readiness,
				now: new Date(),
			});
			return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? postReadiness.reason };
		}
		const finalTarget = postReadiness.target;
		run = updateRunningReason({ run, token: input.token, now: new Date(), target: finalTarget });

		const schedule = readEnabledSchedulePrompt(run);
		if ("status" in schedule) {
			const updated = terminalUpdate({
				run,
				token: input.token,
				status: schedule.status,
				reason: schedule.reason,
				message: schedule.message,
				target: finalTarget,
				now: new Date(),
			});
			return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? schedule.reason };
		}

		const evidence = inspectScheduledPromptBackgroundRunIdempotency({ run, threadId: finalTarget.threadId });
		if (evidence.alreadyCompleted) {
			const updated = terminalUpdate({
				run,
				token: input.token,
				status: "succeeded",
				reason: "already_completed",
				message: "Scheduled prompt background run already has completed output evidence; no duplicate execution was performed.",
				target: finalTarget,
				artifacts: completedArtifactsForEvidence(run),
				now: new Date(),
			});
			return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? "already_completed", ...(evidence.threadId ? { threadId: evidence.threadId } : {}) };
		}

		// A plain reminder is said by the app itself, also where no AI may be asked any more.
		const reminder = !isSharedServer() && remindsOf(schedule.job.prompt) !== null, line = reminder ? lineWhenDue(schedule.job.prompt, schedule.job.type === "once") : null;
		const overLimit = line !== null ? null : await spendingStop(roomId, finalTarget.model?.provider);
		if (overLimit) {
			const updated = terminalUpdate({ run, token: input.token, status: "blocked", reason: SPENDING_LIMIT_CODE, message: spendingStopRunSentence(overLimit), target: finalTarget, now: new Date() });
			return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? SPENDING_LIMIT_CODE };
		}

		const inputArtifacts = writeScheduledPromptBackgroundRunInputArtifact({ run, prompt: schedule.prompt, snapshottedAt: new Date() });
		run = updateRunningReason({ run, token: input.token, now: new Date(), target: finalTarget, artifacts: inputArtifacts });
		stopHeartbeat = startHeartbeat({ roomId, lockOwner: owner, runId: run.runId, token: input.token, leaseMs: input.leaseMs, heartbeatMs: input.heartbeatMs });
		const turnId = `scheduled_${run.runId}`;
		const limit = new AbortController();
		runsNow.set(run.runId, { runId: run.runId, roomId, taskId: schedule.job.id, name: schedule.job.name, startedAt: Date.now(), limit });
		setAside = setTimeout(input.parked, input.setAsideMs);
		const runLimitMs = input.runLimitMs;
		if (runLimitMs !== undefined) {
			limitTimer = setTimeout(() => limit.abort(Object.assign(new Error(scheduledRunTimeLimitSentence(runLimitMs)), { code: SCHEDULED_RUN_TIME_LIMIT_REASON })), runLimitMs);
		}
		// Through the room's host, a cut or failed run paid for what it did so far; here each call is in the log as it ends.
		// One that moved nothing is no turn, as a failed call is none.
		const onCut = (spent: PersistentRoomBackgroundSpend) => {
			if (spent.usage && !usageMovedNothing(spent.usage)) billRun(run.runId, roomId, spent, input.logger);
		};
		// On a shared server the run is for the person whose account it acts under: the room is theirs to answer in until it ends,
		// in a closed room here, and through an open room's session as that session's reservation (room-socket.ts).
		const account = accountOf(roomId, schedule.job);
		const runHere = <T>(answer: () => Promise<T>): Promise<T> => isSharedServer() ? whileReserved(roomId, `scheduled:${run.runId}`, account === "room owner" ? undefined : account, answer) : answer();
		// Through the room's host, its answer's cards are the room's: the first one seen waiting parks the run. The check
		// reads the room's running answer, whichever it is: another answer's card, in the moment before this one is
		// refused, parks a run that then ends deferred, which the readiness check above makes a race only.
		if (throughHost) {
			cardCheck = setInterval(() => {
				if (!cardWaitsIn(roomId)) return;
				clearInterval(cardCheck);
				input.parked();
			}, WAITING_CARD_CHECK_MS);
			cardCheck.unref?.();
		}
		const result = throughHost
			? await throughHost.runScheduled({ runId: run.runId, prompt: schedule.prompt, byAi: wordsByAi(roomId, schedule.job), signal: limit.signal, onCut, account })
			: await runHere(() => input.executePrompt({
				roomId,
				target: finalTarget,
				prompt: schedule.prompt,
				executionId: run.runId,
				turnId,
				connectionId: `scheduler:${run.runId}`,
				signal: limit.signal,
				// Not now and an unanswered question end the run as the time limit does.
				questions: { taskName: schedule.job.name, account, stop: (reason) => limit.abort(reason), cardOpened: input.parked },
				tellOnlyNew: schedule.job.tellOnlyNew === true && !isSharedServer(),
				memoryOff: schedule.job.memoryOff === true,
				byAi: wordsByAi(roomId, schedule.job),
				arrived: isSharedServer() ? null : arrivedFor(roomId, schedule.job),
				...(reminder ? { reminder: { line } } : isSharedServer() ? {} : { brief: reportBriefFor(run, schedule.job) }),
				task: { name: schedule.job.name, ...(run.source.dueAt ? { dueAt: run.source.dueAt } : {}) },
			}));
		// A page, a mail or a file nobody waits for any more is told to nobody, also where its run had just ended.
		const unwanted = (isWaitRun(schedule.job) || schedule.job.prompt.startsWith(WATCH_PROMPT_MARK)) && !stillWanted(roomId, schedule.job.id);
		const nothingNew = unwanted || ("nothingNew" in result && result.nothingNew === true);
		// The output artifact is the idempotency evidence: it must land before the usage row so a
		// crash in between makes lease recovery short-circuit to already_completed instead of
		// generating (and billing) the same run a second time.
		const outputArtifacts = writeScheduledPromptBackgroundRunOutputArtifact({ run, assistantText: result.assistantText, nothingNew, closedPages: (result as Partial<PersistentRoomBackgroundExecutionResult>).closedPages, completedAt: new Date() });
		billRun(run.runId, roomId, result, input.logger);
		// Kept with the run, its conversation made for it alone can go: a cut before this leaves it, the answer still in it.
		if ("dropThread" in result && result.dropThread === true) dropRunThread(roomId, result.threadId, input.logger);
		// Nobody was in the room while this ran, so the answer would otherwise
		// only be found by opening the room. Record the same unseen-landed-answer
		// marker the detached-turn landing writes, so the room card badges it and
		// the badge survives a restart. Best-effort: a completed, paid run must
		// never fail on this bookkeeping.
		// Through the room's session the host marks it, and tells its pages.
		// A reminder is told by itself, and one ticked off before its room had answered leaves nothing to look at.
		if (!throughHost && !nothingNew && !(reminder && isTickedOff(schedule.job.id, run.source.dueAt))) try {
			if (reminder) reminderSaid(roomId, { turnId, id: schedule.job.id, name: reminderName(schedule.job) });
			recordPersistentAgentUnseenLandedAnswer(roomId, {
				threadId: result.threadId,
				turnId,
				terminalReason: "completed",
				origin: "scheduled-run",
				...(reminder ? { reminder: { id: schedule.job.id, name: reminderName(schedule.job) } } : {}),
			});
		} catch (error) {
			console.warn(`failed to record unseen landed-answer marker for scheduled run ${run.runId}: ${safeErrorMessage(error)}`);
		}
		if (!nothingNew && !reminder) noticeUnopenedReports(roomId, schedule.job, run.runId);
		const declinedQuestions = Array.isArray(result.declinedQuestions) ? result.declinedQuestions : [];
		const succeededTarget: BackgroundRunTarget = {
			...finalTarget,
			threadId: result.threadId,
			model: result.model,
		};
		const updated = terminalUpdate({
			run,
			token: input.token,
			status: "succeeded",
			reason: "completed",
			// The question titles stay out of the run record (it is a public
			// projection); the conversation carries them.
			message: declinedQuestions.length === 0
				? "Scheduled prompt background run completed."
				: declinedQuestions.length === 1
					? "Scheduled prompt background run completed. A question came up during the run and was answered with a safe default; the conversation says which one."
					: "Scheduled prompt background run completed. Questions came up during the run and were answered with safe defaults; the conversation says which ones.",
			target: succeededTarget,
			artifacts: outputArtifacts,
			...(declinedQuestions.length || result.keptSteps || result.away ? { warnings: [...run.warnings, ...(declinedQuestions.length ? [RUN_QUESTION_DECLINED] : []), ...(result.keptSteps ? [RUN_STEP_KEPT] : []), ...(result.away ?? []).map((app) => RUN_AWAY[app])] } : {}),
			now: new Date(),
		});
		return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? "completed", threadId: result.threadId };
	} catch (error) {
		// A page's answer took the room first, or its pages left: the schedule waits for the next tick.
		if (throughHost && (safeErrorCode(error) === "turn_running" || safeErrorCode(error) === ROOM_HOST_ENDED)) {
			const updated = terminalUpdate({
				run,
				token: input.token,
				status: "deferred",
				reason: "room_in_use",
				message: "Persistent room is open and was in use recently; background work should retry later.",
				target: run.target ?? target,
				now: new Date(),
			});
			return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? "room_in_use" };
		}
		// The server began to stop before the answer through the room began: nothing ran, so it waits for the server's next start.
		if (throughHost && safeErrorCode(error) === SERVER_STOPPING_CODE) {
			const updated = terminalUpdate({
				run,
				token: input.token,
				status: "deferred",
				reason: SERVER_STOPPING_CODE,
				message: "The server was stopping before the scheduled prompt began; it runs after the server starts again.",
				target: run.target ?? target,
				now: new Date(),
			});
			return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? SERVER_STOPPING_CODE };
		}
		const message = LIMIT_ENDS.has(safeErrorCode(error)) ? safeErrorMessage(error) : `Scheduled prompt background execution failed: ${safeErrorMessage(error)}`;
		let updated: BackgroundRunRecord;
		// A run a server stop ended is cancelled, its lease cleared, so it is not run again.
		const stoppedByServer = (error as { code?: unknown } | null)?.code === SERVER_STOPPED_REASON;
		try {
			updated = stoppedByServer ? terminalUpdate({
				run,
				token: input.token,
				status: "cancelled",
				reason: SERVER_STOPPED_REASON,
				message: "Scheduled prompt background run stopped when the server stopped.",
				target: run.target ?? target,
				...(run.artifacts ? { artifacts: run.artifacts } : {}),
				now: new Date(),
			}) : terminalUpdate({
				run,
				token: input.token,
				status: "failed",
				reason: safeErrorCode(error),
				message,
				target: run.target ?? target,
				...(run.artifacts ? { artifacts: run.artifacts } : {}),
				error: { code: safeErrorCode(error), message, ...(error instanceof AiDidNotAnswerError ? { ai: error.ai } : {}) },
				now: new Date(),
			});
		} catch {
			throw error;
		}
		noteRunFailed(updated);
		return { runId: updated.runId, previousStatus, finalStatus: updated.status, reason: updated.reason ?? "execution_failed", ...(updated.target?.threadId ? { threadId: updated.target.threadId } : {}) };
	} finally {
		clearTimeout(limitTimer);
		clearTimeout(setAside);
		clearInterval(cardCheck);
		runsNow.delete(run.runId);
		if (stopHeartbeat) stopHeartbeat();
		if (owner) try { roomLock.release(roomId, owner); } catch {}
	}
}

// A waiting run in a room that is in use is tried again a minute after its last try. Once the room is free, or
// its task is deleted, switched off or given a new time, it is tried on the next tick: the pane stops saying the room is in use,
// and an ended task's runs clear at once.
function waitsForHeldRoom(run: BackgroundRunRecord, now: Date): boolean {
	if (run.status !== "deferred" || run.scope.kind !== "persistent-room") return false;
	if (now.getTime() - new Date(run.updatedAt).getTime() >= HELD_ROOM_RETRY_MS) return false;
	// The lock of a room's open pages holds nothing back: their quiet spell decides, at each tick.
	const lock = activePersistentRoomLock(run.scope.roomId);
	if (!lock || hostHoldingRoom(run.scope.roomId, lock)) return false;
	return "job" in readEnabledSchedulePrompt(run);
}

// A run whose answer reached the room ends already_completed when it is claimed: never superseded, never ended unrun.
function answerLanded(run: BackgroundRunRecord): boolean {
	return inspectScheduledPromptBackgroundRunIdempotency({ run }).alreadyCompleted;
}

// A run cut by an abnormal end is not run again, unless its answer had already landed: that one
// still ends already_completed when it is claimed.
function endInterruptedRun(run: BackgroundRunRecord): { reason: string; message: string } | null {
	if (answerLanded(run)) return null;
	return { reason: INTERRUPTED_BY_RESTART_REASON, message: INTERRUPTED_SCHEDULED_RUN_SENTENCE };
}

// A run that threw: its end as its record reads now, or null when the record can't be read.
function latestTransition(runId: string, previousStatus: BackgroundRunStatus): ScheduledPromptBackgroundExecutionTransitionSummary | null {
	try {
		const latest = readBackgroundRun(runId);
		return { runId: latest.runId, previousStatus, finalStatus: latest.status, reason: latest.reason ?? "execution_failed", ...(latest.target?.threadId ? { threadId: latest.target.threadId } : {}) };
	} catch {
		return null;
	}
}

export async function processScheduledPromptBackgroundRunExecutionOnce(
	input: ProcessScheduledPromptBackgroundRunExecutionOnceInput = {},
): Promise<ScheduledPromptBackgroundExecutionSummary> {
	const workerId = String(input.workerId ?? createScheduledPromptBackgroundExecutionWorkerId()).trim();
	if (!workerId) throw new Error("scheduled prompt background execution worker id is required");
	const now = normalizeNow(input.now);
	const limit = normalizeLimit(input.limit);
	const leaseMs = normalizeLeaseMs(input.leaseMs);
	const heartbeatMs = normalizeHeartbeatMs(input.heartbeatMs, leaseMs);
	const executePrompt = input.executePrompt ?? executePersistentRoomBackgroundPrompt;
	const runLimitMs = input.runLimitMs ?? serverHooks().scheduledRunLimitMs?.();
	const retriesInterrupted = input.retriesInterrupted ?? serverHooks().retriesInterruptedScheduledRuns?.() ?? true;

	const recoveredRecords = recoverExpiredBackgroundRunLeases({ kind: "scheduled-prompt", now, limit, stillRuns: (runId) => runsNow.has(runId), ...(retriesInterrupted ? {} : { endInsteadOfRetry: endInterruptedRun }) });
	reviveTransientlyBlockedBackgroundRuns({ kind: "scheduled-prompt", now, limit, metCurrentConversation: scheduledRunMetCurrentConversation });
	const recovered = recoveredRecords.map((record) => ({
		runId: record.runId,
		finalStatus: record.status,
		reason: record.reason ?? "lease_expired",
	}));

	const processed: ScheduledPromptBackgroundExecutionTransitionSummary[] = [];
	const parked: ScheduledPromptBackgroundParkedRun[] = [];
	const skipped: Array<{ runId: string; reason: string }> = [];
	const processedRooms = new Set<string>();
	let claimedCount = 0;
	// Only runs that took their turn count toward the limit: a run that waits or ends without running costs a check, not a turn.
	let turnsTaken = 0;
	const counts = { recovered: recovered.length, claimed: 0, processed: 0, parked: 0, skipped: 0, succeeded: 0, failed: 0, deferred: 0, blocked: 0, cancelled: 0 };
	// All of them, so one room's waiting runs never hide the next room's.
	let claimable = claimableNewestScheduledPromptRuns({ now, keep: answerLanded });

	for (let index = 0; index < claimable.length; index += 1) {
		const candidate = claimable[index];
		if (turnsTaken >= limit) break;
		// A stopping server claims no further run; the ones left stay queued.
		if (serverStopping()) break;
		const roomId = candidate.scope.kind === "persistent-room" ? candidate.scope.roomId : null;
		if (roomId && processedRooms.has(roomId)) {
			skipped.push({ runId: candidate.runId, reason: "room_already_processed_this_tick" });
			continue;
		}
		// An open room nobody is using makes way for its task (room-gives-way.ts), and only for one that can run then.
		const due = roomId ? readEnabledSchedulePrompt(candidate) : null;
		let left: string | undefined;
		if (roomId && due && "job" in due) {
			const reminder = remindsOf(due.prompt) !== null;
			if (roomCanGiveWay(roomId, lineWhenDue(due.prompt, due.job.type === "once") !== null) && checkScheduledPromptBackgroundRunExecutionReadiness({ run: candidate, now, workerId, pageLeaves: true }).readiness.result === "ready") left = await giveRoomTo(roomId, { name: reminder ? reminderName(due.job) : due.job.name, runId: candidate.runId });
		}
		if (waitsForHeldRoom(candidate, now)) continue;

		const token = generateBackgroundRunLeaseToken();
		let claimed: BackgroundRunRecord | null = null;
		try {
			claimed = claimBackgroundRunLease({ runId: candidate.runId, workerId, token, now, leaseMs });
		} catch (error) {
			skipped.push({ runId: candidate.runId, reason: `claim_failed:${safeErrorMessage(error)}` });
			continue;
		}
		if (!claimed) {
			skipped.push({ runId: candidate.runId, reason: "not_claimable" });
			continue;
		}

		claimedCount += 1;
		counts.claimed = claimedCount;
		let parks!: () => void;
		const cardWaits = new Promise<true>((resolve) => { parks = () => resolve(true); });
		const running = executeClaimedRun({ claimed, token, workerId, now, leaseMs, heartbeatMs, executePrompt, runLimitMs, setAsideMs: input.setAsideMs ?? SET_ASIDE_AFTER_MS, logger: input.logger, parked: parks, left });
		const setAside = await Promise.race([running.then(() => false, () => false), cardWaits]);
		try {
			let tookTurn: boolean;
			if (setAside) {
				// Its card waits, or it takes long: the tick goes on without it. It keeps its room's lock and lease, so its room
				// is done for the tick and runs nothing else until it ends, and it records its own end.
				parked.push({ runId: claimed.runId, ended: running.catch(() => latestTransition(candidate.runId, candidate.status)) });
				if (roomId) processedRooms.add(roomId);
				tookTurn = true;
			} else {
				const transition = await running;
				processed.push(transition);
				const countKey = statusCountKey(transition.finalStatus);
				if (countKey) counts[countKey] += 1;
				// A room that made its run wait is done for this tick; a run that ended without running leaves its room to the next one.
				tookTurn = transition.finalStatus === "succeeded" || transition.finalStatus === "failed";
				if (roomId && (tookTurn || transition.finalStatus === "deferred")) processedRooms.add(roomId);
			}
			if (tookTurn) {
				turnsTaken += 1;
				// While the turn ran, a task may have come due again: the next turn starts from a fresh read.
				if (turnsTaken < limit) {
					claimable = claimableNewestScheduledPromptRuns({ now, keep: answerLanded });
					index = -1;
				}
			}
		} catch (error) {
			if (roomId) processedRooms.add(roomId);
			turnsTaken += 1;
			const latest = latestTransition(claimed.runId, candidate.status);
			if (latest) {
				processed.push(latest);
				const countKey = statusCountKey(latest.finalStatus);
				if (countKey) counts[countKey] += 1;
			} else {
				skipped.push({ runId: claimed.runId, reason: `execution_failed:${safeErrorMessage(error)}` });
			}
		}
	}

	counts.processed = processed.length;
	counts.parked = parked.length;
	counts.skipped = skipped.length;
	return {
		workerId,
		recovered,
		processed,
		parked,
		skipped,
		counts,
	};
}
