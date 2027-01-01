/** Which time of a scheduled task was left out while this computer slept or exxperts was closed. */
import { computePersistentRoomScheduleDueOccurrence, type PersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { type TimeAway, timesAway } from "./asleep.js";

const DAY_MS = 86_400_000;

/**
 * A task for chosen days is skipped once its day passed more than a day ago (a Monday's review is no use on Thursday): when
 * nothing could run then, this says which time it was, so that nobody waits for an answer that never comes.
 */
export function skippedWhileAway(job: PersistentRoomScheduleJob, run: { source: { dueAt?: string }; createdAt: string } | undefined, away: readonly TimeAway[] = timesAway()): { dueAt: string; why: TimeAway["why"] } | undefined {
	if (job.type !== "cron" || !job.enabled) return undefined;
	// The last long one: a restart or a nap since doesn't make it good.
	const last = away.filter(({ from, to }) => to - from >= DAY_MS).at(-1);
	if (!last || computePersistentRoomScheduleDueOccurrence(job, { now: new Date(last.to) }).due) return undefined;
	// Looked for a day at a time, as each look reaches one day back.
	for (let at = last.to - DAY_MS; at > last.from - DAY_MS && at > last.to - 8 * DAY_MS; at -= DAY_MS) {
		const then = computePersistentRoomScheduleDueOccurrence(job, { now: new Date(at) });
		if (!then.due) continue;
		const due = Date.parse(then.dueAt);
		// A run since, by its own time or by hand, is the newer word.
		return due >= last.from && !(run && Date.parse(run.source.dueAt ?? run.createdAt) >= due) ? { dueAt: then.dueAt, why: last.why } : undefined;
	}
	return undefined;
}
