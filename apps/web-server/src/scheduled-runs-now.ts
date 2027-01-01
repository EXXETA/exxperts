// The scheduled runs answering now in this process, apart from what runs them, so whoever takes a task back can stop its run.

/** A scheduled run answering now, as the lists of running work show it. */
export interface ScheduledRunNow { runId: string; roomId: string; taskId: string; name: string; startedAt: number }
export const runsNow = new Map<string, ScheduledRunNow & { limit: AbortController }>();

/** The code of a run the person stopped. */
export const RUN_STOPPED_REASON = "stopped_by_person";

export const scheduledRunsNow = (): ScheduledRunNow[] => [...runsNow.values()].map(({ limit: _limit, ...run }) => run);

/** The person's Stop on a scheduled run: it ends as its time limit ends it, with what it said so far kept. False when it no longer runs. */
export function stopScheduledRun(roomId: string, runId: string): boolean {
	const run = runsNow.get(runId);
	if (run?.roomId !== roomId) return false;
	run.limit.abort(Object.assign(new Error("You stopped this scheduled run."), { code: RUN_STOPPED_REASON }));
	return true;
}
