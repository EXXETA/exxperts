/**
 * A one-time task the app itself sets for a room, because a page changed or an awaited mail came. Whoever set it keeps what
 * it is about until it is told: a task is over only when its report landed, or when the scheduler won't run it any more.
 */
import { addPersistentRoomScheduleJob, readPersistentRoomScheduleStore, removePersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { type BackgroundRunRecord, blockedForNow, listBackgroundRunsWithNewestPerSchedule } from "./background-runs.js";
import { stillRunsAgainAt } from "./run-after-limit.js";
import { QUESTION_NOT_NOW_REASON, QUESTION_UNANSWERED_REASON } from "./scheduled-run-questions.js";
import { RUN_STOPPED_REASON, scheduledRunsNow, stopScheduledRun } from "./scheduled-runs-now.js";

export interface AskedRun {
	/** The task is made under this id, so one the app was closed over is found and never made twice. */
	id: string;
	/** The task's own id; not there while it is being made. */
	job?: string;
	/** It is the second try, after a first that failed. A second that fails is the last. */
	again?: true;
}

/** After a run that failed, its news is told once more, this much later: what stopped it may be over by then. */
export const TRY_AGAIN_MS = 15 * 60_000;
const WAITS_OR_RUNS = new Set(["queued", "running", "deferred"]);
/** The person ended it, or was asked and didn't answer: they know of it. */
const endedByPerson = (reason = ""): boolean => reason === RUN_STOPPED_REASON || reason === QUESTION_NOT_NOW_REASON || reason === QUESTION_UNANSWERED_REASON;
/** Cut by the app's own end. */
const CUT = new Set(["interrupted_by_restart", "server_stopped"]);

export const newestRunOf = (roomId: string, jobId: string): BackgroundRunRecord | undefined => listBackgroundRunsWithNewestPerSchedule({ scope: { kind: "persistent-room", roomId }, schedulerJobId: jobId, limit: 1 }).runs[0];

/** `comes`: it waits, runs, or is run again by itself. `told`: its report landed. `over`: the person ended it or took it back. */
export type AskedEnd = { is: "comes" | "told" | "over" } | { is: "failed"; at: number };

export function endOfTask(roomId: string, jobId: string, now = Date.now()): AskedEnd {
	const run = newestRunOf(roomId, jobId);
	if (run?.status === "succeeded") return { is: "told" };
	const there = readPersistentRoomScheduleStore(roomId).jobs.some((job) => job.id === jobId && job.enabled);
	if (!run) return { is: there ? "comes" : "over" };
	if (run.status === "running") return { is: "comes" };
	if (there && (WAITS_OR_RUNS.has(run.status) || blockedForNow(run))) return { is: "comes" };
	if (there && stillRunsAgainAt(run, now) !== null) return { is: "comes" };
	const failed = run.status === "failed" ? !endedByPerson(run.reason) : run.status === "cancelled" ? CUT.has(run.reason ?? "") : there;
	if (!failed) return { is: "over" };
	// Stopped by a plan's limit half way, it is no use before that ends.
	const way = run.error?.ai?.quotaWay, resets = way?.kind === "sign-in" && way.resetsAt ? Date.parse(way.resetsAt) || 0 : 0;
	return { is: "failed", at: Math.max(Date.parse(run.finishedAt ?? run.updatedAt), resets) };
}

/** Whether the scheduler is done with a task, so that it can leave the person's list. */
export const taskIsOver = (roomId: string, jobId: string): boolean => endOfTask(roomId, jobId).is !== "comes";

/** The task set under this id, also one that is done with and has left the list. */
export function askedTaskOf(roomId: string, id: string): string | undefined {
	const { creates = [], jobs } = readPersistentRoomScheduleStore(roomId);
	return creates.find((each) => each.requestId === id)?.jobId ?? jobs.find((job) => job.requestId === id)?.id;
}

/** Sets the task and gives its id; the one set before under the same id, where the app closed, or the disk refused, before it was noted. */
export function setAskedTask(roomId: string, id: string, task: { name: string; prompt: string }, now: number): string {
	return askedTaskOf(roomId, id) ?? addPersistentRoomScheduleJob(roomId, {
		name: task.name, type: "once", schedule: "+1s", prompt: task.prompt, now: new Date(now), requestId: id, sender: "local",
		tellOnlyNew: true,
		// What a mail or a page says isn't what the person told the room.
		memoryOff: true,
	}).id;
}

/** Takes a task back before its report lands. `running`: whether a run under way is stopped too. False where it was left to run. */
export function takeBackTask(roomId: string, jobId: string, running: "stop" | "leave"): boolean {
	const run = scheduledRunsNow().find((each) => each.taskId === jobId);
	if (run && running === "leave") return false;
	if (readPersistentRoomScheduleStore(roomId).jobs.some((job) => job.id === jobId)) removePersistentRoomScheduleJob(roomId, { jobId });
	if (run) stopScheduledRun(roomId, run.runId);
	return true;
}

/** Whether a task that was set is still wanted: asked once more right before its report lands. */
export const stillWanted = (roomId: string, jobId: string): boolean => readPersistentRoomScheduleStore(roomId).jobs.some((job) => job.id === jobId);
