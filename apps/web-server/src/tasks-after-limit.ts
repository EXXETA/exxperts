// Runs a task once more by itself when the plan's limit that stopped it has ended (run-after-limit.ts says which and when).
// Worked out from the runs' own records, so a restart meanwhile loses nothing; those are read once, then each run says it as it fails.

import { readPersistentRoomScheduleStore } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { type BackgroundRunRecord, BackgroundRunTakenError, listBackgroundRunsWithNewestPerSchedule } from "./background-runs.js";
import { runsAgainAt, TOO_LATE_AFTER_LIMIT_MS } from "./run-after-limit.js";
import { createScheduledPromptBackgroundRunPreflight } from "./scheduled-prompt-runs.js";

interface Waits { roomId: string; jobId: string; runId: string; at: number }
let waiting: Map<string, Waits> | null = null;

function add(to: Map<string, Waits>, run: BackgroundRunRecord): void {
	const at = runsAgainAt(run), jobId = run.source.schedulerJobId;
	if (at !== null && jobId && run.scope.kind === "persistent-room") to.set(`${run.scope.roomId}\n${jobId}`, { roomId: run.scope.roomId, jobId, runId: run.runId, at });
}

/** A run just failed: one that met a plan's limit waits for its end. */
export function noteRunFailed(run: BackgroundRunRecord): void {
	if (waiting) add(waiting, run);
}

/** Starts what waited for a limit that is over by `now`, unless the task ran since, was switched off or deleted, or the end is long past. */
export function runTasksAfterLimits(now: Date): BackgroundRunRecord[] {
	if (!waiting) {
		const read = new Map<string, Waits>();
		for (const run of listBackgroundRunsWithNewestPerSchedule({ kind: "scheduled-prompt", limit: 1 }).newestPerSchedule) add(read, run);
		waiting = read;
	}
	const started: BackgroundRunRecord[] = [];
	for (const [key, { roomId, jobId, runId, at }] of waiting) {
		if (now.getTime() < at) continue;
		if (now.getTime() > at + TOO_LATE_AFTER_LIMIT_MS) {
			waiting.delete(key);
			continue;
		}
		const newest = listBackgroundRunsWithNewestPerSchedule({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, schedulerJobId: jobId, limit: 1 }).runs[0];
		if (newest?.runId === runId && readPersistentRoomScheduleStore(roomId).jobs.some((job) => job.id === jobId && job.enabled)) {
			try {
				started.push(createScheduledPromptBackgroundRunPreflight({ roomId, scheduleJobId: jobId, trigger: "system", ...(newest.source.dueAt ? { dueAt: newest.source.dueAt } : {}), now }).run);
			} catch (error) {
				// Another copy of the app on this data folder started it. Anything else is tried again at the next look.
				if (!(error instanceof BackgroundRunTakenError)) {
					console.warn(`a task couldn't be run again after its limit: ${error instanceof Error ? error.message : String(error)}`);
					continue;
				}
			}
		}
		waiting.delete(key);
	}
	return started;
}

/** Tests: as after a restart. */
export function forgetTasksAfterLimits(): void { waiting = null; }
